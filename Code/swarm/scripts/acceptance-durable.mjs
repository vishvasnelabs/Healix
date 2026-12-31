// Bundle C acceptance · durable schedules, approvals and outbox (stages 4.4 / 4.5)
// A. Temporal schedules exist, skip overlap, pause with the kill switch, and
//    TickWorkflow executes through the worker — no in-process timers remain
// B. approval rows carry requester/deadlines/workflow; SLA breach escalates;
//    a decision records actor/time/comment; expiry closes as needs_human
// C. outbox: written transactionally, signed, retried once with backoff, and
//    de-duplicated by key; notifications are delivered once per outbox row

import http from 'node:http';
import crypto from 'node:crypto';
import { q, pool, withTransaction } from '../src/db.mjs';
import { getClient, taskQueue } from '../src/temporal.mjs';
import { ensureSchedules, scheduleStates, setAutopilotSchedulePaused, TICK_SCHEDULES } from '../src/schedules.mjs';
import { approvalTimings, recordSlaBreach, recordApprovalDecision, recordApprovalExpired } from '../src/activities/index.mjs';
import { createHook } from '../src/webhooks.mjs';
import { emit } from '../src/webhooks.mjs';
import { dispatchOutboxBatch, enqueueOutbox } from '../src/outbox.mjs';
import { notifyIncident } from '../src/notifier.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API = process.env.SWARM_API || 'http://127.0.0.1:3300';
let pass = 0, fail = 0;
const ok = (n, c, d = '') => { c ? (pass++, console.log(`PASS  ${n}${d ? ' — ' + d : ''}`)) : (fail++, console.log(`FAIL  ${n}${d ? ' — ' + d : ''}`)); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function main() {
  const client = await getClient();
  const stamp = Date.now().toString(36);
  const org = (await q('select * from orgs order by created_at limit 1')).rows[0];
  const subj = (await q('select * from subjects where org_id=$1 order by slug limit 1', [org.id])).rows[0];
  const inc = (await q(`insert into incidents(subject_id,kind,severity,title,detail,fingerprint,tier)
      values ($1,'health','medium','Durable approvals probe','sla/outbox acceptance',$2,'T2') returning id`,
    [subj.id, `durable-${stamp}`])).rows[0];
  const hook = await createHook({ orgId: org.id, url: 'http://127.0.0.1:3997/hook', events: ['incident.opened'] });
  const webhookIds = [hook.id];
  const outboxKeys = [];

  try {
    // ── A. schedules ──────────────────────────────────────────
    console.log('--- A · schedules replace timers ---');
    const ens = await ensureSchedules();
    const states = await scheduleStates();
    ok('A1 · all seven Temporal schedules exist with their intervals', ens.ok === true && states.length === 7 && states.every(s => !s.missing),
      states.map(s => `${s.id}@${s.every}`).join(' · '));
    const desc = await client.schedule.getHandle('probe-subjects').describe();
    const overlap = desc.policies?.overlap ?? null;
    ok('A2 · schedules use the SKIP overlap policy', String(overlap).includes('SKIP'), String(overlap));
    await setAutopilotSchedulePaused(true);
    const paused = (await client.schedule.getHandle('autopilot').describe()).state?.paused;
    await setAutopilotSchedulePaused(false);
    const resumed = (await client.schedule.getHandle('autopilot').describe()).state?.paused;
    ok('A3 · the autopilot schedule pauses and resumes cleanly', paused === true && resumed === false, `paused ${paused} → ${resumed}`);
    const tick = await client.workflow.execute('TickWorkflow', {
      taskQueue: taskQueue(), workflowId: `accept-tick-${stamp}`, args: [{ kind: 'outbox' }],
    });
    ok('A4 · TickWorkflow executes an outbox tick through the worker', Boolean(tick) && typeof tick.processed === 'number',
      `processed ${tick?.processed}`);
    const serverSrc = fs.readFileSync(path.join(ROOT, 'src', 'server.mjs'), 'utf8');
    const workerSrc = fs.readFileSync(path.join(ROOT, 'src', 'worker.mjs'), 'utf8');
    ok('A5 · no in-process timer remains in the API or legacy worker', !serverSrc.includes('setInterval') && !workerSrc.includes('setInterval'),
      'server/worker have no setInterval');
    const apiSched = await (await fetch(`${API}/api/schedules`)).json();
    ok('A6 · /api/schedules lists the managed schedules', Array.isArray(apiSched.schedules) && apiSched.schedules.length === 7,
      `${apiSched.schedules?.length || 0} schedule(s)`);

    // ── B. durable approvals ──────────────────────────────────
    console.log('--- B · durable approvals and SLA ---');
    const appr = (await q(`insert into approvals(org_id, subject_id, incident_id, kind, title, level, status, requested_by, payload)
        values ($1,$2,$3,'promote','Durable approval probe',4,'pending','Orchestrator',$4) returning id`,
      [org.id, subj.id, inc.id, JSON.stringify({ deployment: null })])).rows[0];
    const times = await approvalTimings({ incidentId: inc.id, approvalId: appr.id });
    const row0 = (await q('select sla_due_at, expires_at, requested_by from approvals where id=$1', [appr.id])).rows[0];
    const slaHours = (new Date(times.slaDueAt) - new Date(row0.sla_due_at)) / 3600000;
    ok('B1 · an approval carries requester, SLA deadline and 24 h expiry',
      Boolean(row0.requested_by) && Boolean(times.slaDueAt) && Boolean(times.expiresAt) && Math.abs(slaHours) < 0.01,
      `sla ${times.slaDueAt} · expires ${times.expiresAt}`);

    const s1 = await recordSlaBreach({ incidentId: inc.id, approvalId: appr.id });
    const s2 = await recordSlaBreach({ incidentId: inc.id, approvalId: appr.id });
    const steps = (await q(`select count(*)::int n from incident_steps where incident_id=$1 and action='sla-breach'`, [inc.id])).rows[0].n;
    const esc = (await q(`select count(*)::int n from outbox where event='approval.escalated' and dedupe_key=$1`, [`approval.sla:${appr.id}`])).rows[0].n;
    const escRow = (await q(`select escalated_at from approvals where id=$1`, [appr.id])).rows[0];
    ok('B2 · an SLA breach escalates once (escalated_at, ledger step, outbox notification)',
      s1.escalated && s2.escalated && Boolean(escRow.escalated_at) && steps === 1 && esc === 1,
      `steps ${steps} · outbox ${esc}`);

    const dec = await recordApprovalDecision({ incidentId: inc.id, approvalId: appr.id, decision: { decision: 'approved', by: 'zoe', note: 'looks good' } });
    const decRow = (await q('select status, decided_by, note, decided_at from approvals where id=$1', [appr.id])).rows[0];
    const stepRow = (await q(`select payload from incident_steps where incident_id=$1 and action='approval-approved' order by id desc limit 1`, [inc.id])).rows[0];
    const decOut = (await q(`select count(*)::int n from outbox where event='approval.approved' and dedupe_key=$1`, [`approval.decided:${appr.id}`])).rows[0].n;
    ok('B3 · a decision records the actor, time and comment in the approvals table and the ledger',
      dec.approved === true && decRow.status === 'approved' && decRow.decided_by === 'zoe' && decRow.note === 'looks good' && Boolean(decRow.decided_at)
      && stepRow?.payload?.by === 'zoe' && stepRow?.payload?.comment === 'looks good' && decOut === 1,
      `by ${decRow.decided_by}`);

    const appr2 = (await q(`insert into approvals(org_id, subject_id, incident_id, kind, title, level, status, requested_by, payload, sla_due_at, expires_at)
        values ($1,$2,$3,'promote','Durable approval expiry probe',4,'pending','Orchestrator','{}'::jsonb, now() + interval '4 hours', now() + interval '24 hours') returning id`,
      [org.id, subj.id, inc.id])).rows[0];
    await q(`update incidents set status='staged' where id=$1`, [inc.id]);
    const exp = await recordApprovalExpired({ incidentId: inc.id, approvalId: appr2.id });
    const expRow = (await q('select status from approvals where id=$1', [appr2.id])).rows[0];
    const incRow = (await q('select status, needs_human from incidents where id=$1', [inc.id])).rows[0];
    const expOut = (await q(`select count(*)::int n from outbox where event='approval.expired' and dedupe_key=$1`, [`approval.expired:${appr2.id}`])).rows[0].n;
    ok('B4 · an expired approval closes as needs_human and never auto-promotes',
      exp.expired === true && expRow.status === 'expired' && incRow.status === 'needs_human' && /expired/.test(incRow.needs_human || '') && expOut === 1,
      `approval ${expRow.status} · incident ${incRow.status}`);

    // ── C. outbox ─────────────────────────────────────────────
    console.log('--- C · transactional outbox ---');
    const txKey = `accept-tx:${stamp}`;
    let rolled = false;
    try {
      await withTransaction(async (c2) => {
        await enqueueOutbox({ orgId: org.id, kind: 'webhook', event: 'incident.opened', payload: { probe: txKey }, dedupeKey: txKey }, c2);
        throw new Error('simulated state-change failure');
      });
    } catch { rolled = true; }
    const txCount = Number((await q('select count(*)::int n from outbox where dedupe_key=$1', [txKey])).rows[0].n);
    ok('C1 · an outbox row rolls back with its transaction', rolled && txCount === 0, `rows ${txCount}`);

    let calls = 0, sigOk = false, seenBody = '';
    const hookSrv = http.createServer((req, res) => {
      let b = '';
      req.on('data', c => { b += c; });
      req.on('end', () => {
        calls++;
        if (calls === 1) { res.writeHead(500); return res.end('fail once'); }
        seenBody = b;
        const sig = req.headers['x-swarm-signature'];
        sigOk = sig === 'sha256=' + crypto.createHmac('sha256', hook.secret).update(b).digest('hex');
        res.writeHead(204); res.end();
      });
    });
    await new Promise(r => hookSrv.listen(3997, '127.0.0.1', r));
    try {
      const key = `accept-webhook:${stamp}`; outboxKeys.push(key);
      const first = await emit('incident.opened', { probe: stamp }, org.id, { dedupeKey: key });
      const row1 = (await q('select id, status, attempts from outbox where dedupe_key=$1', [key])).rows[0];
      ok('C2 · a failed delivery leaves the outbox row pending with backoff',
        row1?.status === 'pending' && row1?.attempts === 1 && first.length === 1 && first[0].ok === false,
        `status ${row1?.status} · attempts ${row1?.attempts}`);
      await q(`update outbox set available_at=now() where id=$1`, [row1.id]);
      for (let i = 0; i < 15; i++) {
        const st = (await q('select status from outbox where id=$1', [row1.id])).rows[0].status;
        if (st === 'delivered') break;
        await dispatchOutboxBatch({ limit: 5 });
        await sleep(200);
      }
      const row2 = (await q('select status, attempts, delivered_at from outbox where id=$1', [row1.id])).rows[0];
      const dels = (await q('select count(*)::int n from webhook_deliveries where outbox_id=$1', [row1.id])).rows[0].n;
      ok('C3 · the retry succeeds with a valid HMAC signature and is recorded per attempt',
        row2.status === 'delivered' && row2.attempts === 2 && calls === 2 && sigOk && dels === 2,
        `status ${row2.status} · attempts ${row2.attempts} · calls ${calls} · sig ${sigOk}`);
      await dispatchOutboxBatch({ limit: 5 });
      const callsAfter = calls;
      const dup = await emit('incident.opened', { probe: stamp }, org.id, { dedupeKey: key });
      ok('C4 · a delivered row and a duplicate key cause no second delivery',
        callsAfter === 2 && dup.length === 0 && Number((await q('select count(*)::int n from outbox where dedupe_key=$1', [key])).rows[0].n) === 1,
        `calls ${callsAfter} · duplicate returned ${dup.length}`);
    } finally {
      await new Promise(r => hookSrv.close(r));
    }

    const noteBefore = Number((await q(`select count(*)::int n from notifications where fingerprint=$1`, [`notif-${stamp}`])).rows[0].n);
    const n1 = await notifyIncident({ id: inc.id, title: 'notify probe', kind: 'health', severity: 'medium', occurrences: 1, fingerprint: `notif-${stamp}` }, subj);
    const n2 = await notifyIncident({ id: inc.id, title: 'notify probe', kind: 'health', severity: 'medium', occurrences: 1, fingerprint: `notif-${stamp}` }, subj);
    const noteAfter = Number((await q(`select count(*)::int n from notifications where fingerprint=$1 and outbox_id is not null`, [`notif-${stamp}`])).rows[0].n);
    ok('C5 · a notification goes through the outbox once and the quiet window still holds',
      n1.ok === true && n2.quiet === true && noteBefore === 0 && noteAfter === 1,
      `rows ${noteAfter} · second ${n2.quiet ? 'quiet' : 'sent'}`);
  } finally {
    await client.connection.close().catch(() => {});
    await q('delete from notifications where outbox_id in (select id from outbox where event like $1)', ['approval.%']).catch(() => {});
    await q('delete from outbox where event like $1 or dedupe_key like $2 or dedupe_key like $3', ['approval.%', `accept-%`, `notif-%`]).catch(() => {});
    await q('delete from webhook_deliveries where webhook_id = any($1::uuid[])', [webhookIds]).catch(() => {});
    await q('delete from webhooks where id = any($1::uuid[])', [webhookIds]).catch(() => {});
    await q('delete from incident_steps where incident_id=$1', [inc.id]).catch(() => {});
    await q('delete from approvals where incident_id=$1', [inc.id]).catch(() => {});
    await q('delete from notifications where incident_id=$1', [inc.id]).catch(() => {});
    await q('delete from incidents where id=$1', [inc.id]).catch(() => {});
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  return fail === 0;
}

main().then(async (g) => { await pool.end(); process.exit(g ? 0 : 1); })
  .catch(async (e) => { console.error('acceptance error:', e); await pool.end(); process.exit(2); });
