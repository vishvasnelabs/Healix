// Phase 4 acceptance (bundle B) · two-process layout and durable workflows.
// A. readiness reports database + Temporal, and is 503 when either is down
// B. TaskWorkflow runs a queued task in bounded steps and completes in Temporal
// C. IncidentWorkflow starts from /orchestrate, records transitions, and finishes
// D. idempotency ledger remembers a side effect once

import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { q, pool } from '../src/db.mjs';
import { getClient } from '../src/temporal.mjs';
import { emitWebhooks } from '../src/activities/index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API = process.env.SWARM_API || 'http://127.0.0.1:3300';
const DATABASE_URL = process.env.DATABASE_URL || '';
let pass = 0, fail = 0;
const ok = (n, c, d = '') => { c ? (pass++, console.log(`PASS  ${n}${d ? ' — ' + d : ''}`)) : (fail++, console.log(`FAIL  ${n}${d ? ' — ' + d : ''}`)); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function call(url, { method = 'GET', body = null } = {}) {
  const res = await fetch(url, { method, headers: body === null ? {} : { 'content-type': 'application/json' }, body: body === null ? undefined : JSON.stringify(body) });
  let json = null; try { json = await res.json(); } catch { /* no body */ }
  return { status: res.status, json };
}

function startServer(port, env = {}) {
  const child = spawn(process.execPath, ['src/server.mjs'], {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL, PORT: String(port), SWARM_PROBE: '0', SWARM_WORKERS: '0', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', () => {}); child.stderr.on('data', () => {});
  return child;
}
async function waitHealth(port, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) return true; } catch { /* not yet */ }
    await sleep(200);
  }
  return false;
}
async function stop(child) {
  child.kill('SIGTERM');
  await Promise.race([
    new Promise(r => child.on('exit', r)),
    sleep(5000).then(() => { child.kill('SIGKILL'); }),
  ]);
}

async function main() {
  // ── A. readiness ─────────────────────────────────────────────
  console.log('--- A · readiness ---');
  const ready = await call(`${API}/ready`);
  ok('A1 · /ready is 200 when the database and Temporal are reachable',
    ready.status === 200 && ready.json?.ok === true && ready.json?.database === true && ready.json?.temporal === true,
    `status ${ready.status}`);

  const noTemporal = startServer(3392, { TEMPORAL_ADDRESS: '127.0.0.1:7250' });
  try {
    await waitHealth(3392);
    const r = await call('http://127.0.0.1:3392/ready');
    ok('A2 · /ready is 503 when Temporal is unreachable (database still reported)',
      r.status === 503 && r.json?.ok === false && r.json?.database === true && r.json?.temporal === false,
      `status ${r.status} · database ${r.json?.database} · temporal ${r.json?.temporal}`);
  } finally { await stop(noTemporal); }

  const noDb = startServer(3393, { DATABASE_URL: 'postgres://healix@127.0.0.1:5999/swarm_local' });
  try {
    await waitHealth(3393);
    const r = await call('http://127.0.0.1:3393/ready');
    ok('A3 · /ready is 503 when the database is unreachable (no 500)',
      r.status === 503 && r.json?.ok === false && r.json?.database === false && r.json?.temporal === true,
      `status ${r.status} · database ${r.json?.database} · temporal ${r.json?.temporal}`);
  } finally { await stop(noDb); }

  // ── B. TaskWorkflow ──────────────────────────────────────────
  console.log('--- B · TaskWorkflow ---');
  const made = await call(`${API}/api/tasks`, { method: 'POST', body: { agent: 'Orchestrator', title: `Acceptance task ${Date.now()}`, detail: 'no model configured' } });
  const taskId = made.json?.task?.id;
  let taskStatus = 'open';
  for (let i = 0; i < 80 && taskId; i++) {
    const t = (await q('select status from tasks where id=$1', [taskId])).rows[0];
    taskStatus = t?.status || 'missing';
    if (taskStatus === 'done' || taskStatus === 'dropped') break;
    await sleep(250);
  }
  const steps = taskId ? Number((await q('select count(*)::int n from task_steps where task_id=$1', [taskId])).rows[0].n) : 0;
  const trow = taskId ? (await q('select attempts, worker, progress from tasks where id=$1', [taskId])).rows[0] : null;
  const client = await getClient();
  let wfStatus = null;
  try { wfStatus = (await client.workflow.getHandle(`task-${taskId}`).describe()).status?.name || null; } catch { /* missing */ }
  ok('B1 · a task created through the API is worked by the Temporal worker to done',
    Boolean(taskId) && taskStatus === 'done' && steps >= 1 && Number(trow?.progress) === 100,
    `task ${taskId} status ${taskStatus} steps ${steps} progress ${trow?.progress}`);
  ok('B2 · the Temporal workflow is COMPLETED and the task was claimed once', wfStatus === 'COMPLETED' && Number(trow?.attempts) === 1,
    `workflow ${wfStatus} · attempts ${trow?.attempts}`);

  // ── C. IncidentWorkflow ──────────────────────────────────────
  console.log('--- C · IncidentWorkflow ---');
  const subj = (await q(`select s.id, s.slug from subjects s where coalesce(s.repo_path,'')='' order by s.slug limit 1`)).rows[0]
    || (await q(`select id, slug from subjects order by slug limit 1`)).rows[0];
  const inc = (await q(`insert into incidents(subject_id,kind,severity,title,detail,fingerprint,tier)
      values ($1,'health','medium','Phase 4 workflow acceptance probe','no repository attached locally',$2,'T2') returning id`,
    [subj.id, `acc-p4-${Date.now()}`])).rows[0];
  const started = await call(`${API}/api/incidents/${inc.id}/orchestrate`, { method: 'POST' });
  let wfState = null;
  for (let i = 0; i < 80; i++) {
    const r = await call(`${API}/api/incidents/${inc.id}/workflow`);
    wfState = r.json;
    if (wfState?.state === 'finished') break;
    await sleep(250);
  }
  const incRow = (await q(`select status, needs_human from incidents where id=$1`, [inc.id])).rows[0];
  const actions = (await q(`select agent, action from incident_steps where incident_id=$1 order by id`, [inc.id])).rows;
  let incWfStatus = null;
  try { incWfStatus = (await client.workflow.getHandle(`incident-${inc.id}`).describe()).status?.name || null; } catch { /* missing */ }
  ok('C1 · /orchestrate starts an IncidentWorkflow and returns 202 with its id',
    started.status === 202 && started.json?.workflowId === `incident-${inc.id}`, `status ${started.status} · ${started.json?.status}`);
  ok('C2 · the workflow diagnoses, records the transition to needs_human and finishes',
    wfState?.state === 'finished' && incRow?.status === 'needs_human' && actions.some(a => a.action === 'transition') && incWfStatus === 'COMPLETED',
    `workflow state ${wfState?.state} · incident ${incRow?.status} · steps ${actions.length}`);
  const wfQuery = await call(`${API}/api/incidents/${inc.id}/workflow`);
  ok('C3 · the workflow endpoint exposes the durable state', wfQuery.status === 200 && Boolean(wfQuery.json?.workflowId),
    `${wfQuery.json?.state || 'none'}`);

  // ── D. idempotency ───────────────────────────────────────────
  console.log('--- D · idempotency ledger ---');
  const key = `acceptance:webhook:${Date.now()}`;
  const first = await emitWebhooks({ event: 'patch.opened', payload: { probe: key }, orgId: null, key });
  const second = await emitWebhooks({ event: 'patch.opened', payload: { probe: key }, orgId: null, key });
  const ledger = (await q(`select count(*)::int n from side_effects where idempotency_key=$1`, [key])).rows[0].n;
  ok('D1 · re-running an activity with the same key does not repeat the side effect',
    first.ok && second.ok && ledger === 1, `ledger rows ${ledger}`);

  await client.connection.close().catch(() => {});
  // cleanup test rows
  if (taskId) {
    await q('delete from task_steps where task_id=$1', [taskId]).catch(() => {});
    await q('delete from agent_messages where task_id=$1', [taskId]).catch(() => {});
    await q('delete from tasks where id=$1', [taskId]).catch(() => {});
    await q('delete from side_effects where task_id=$1', [taskId]).catch(() => {});
  }
  await q('delete from incident_steps where incident_id=$1', [inc.id]).catch(() => {});
  await q('delete from incidents where id=$1', [inc.id]).catch(() => {});
  await q('delete from side_effects where idempotency_key like $1', [`acceptance:webhook:${key.slice(-13)}%`]).catch(() => {});
  await q('delete from side_effects where idempotency_key=$1', [key]).catch(() => {});

  console.log(`\n${pass} passed, ${fail} failed`);
  return fail === 0;
}

main().then(async (g) => { await pool.end(); process.exit(g ? 0 : 1); })
  .catch(async (e) => { console.error('acceptance error:', e); await pool.end(); process.exit(2); });
