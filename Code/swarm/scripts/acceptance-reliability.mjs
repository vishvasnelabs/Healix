#!/usr/bin/env node
// R3 reliability acceptance: repeatable local chaos/soak suite.
//
//   npm run acceptance:reliability
//   node scripts/acceptance-reliability.mjs [--soak-count 24] [--soak-ms 5000]
//
// Scenarios:
//   A. soak — synthetic non-actionable incidents through the real Temporal worker
//   B. duplicate webhook — same dedupe key delivers once and hits the receiver once
//   C. kill switch mid-incident — writes disabled, actionable incident finishes refused
//   D. worker outage — kill worker, queue workflow, start replacement, completes once
//   E. Temporal restart — stop worker, queue workflow, restart Temporal, resume once
//
// Local-only safety: refuses non-local API/DB or production-looking environments.
// No model calls, no GitHub writes, no PRs and no deployments are created.
// Temporary subject/incidents are removed at the end; the local worker is left running.

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { q, pool } from '../src/db.mjs';
import { reindex } from '../src/indexer.mjs';
import { startIncidentWorkflow, getIncidentWorkflowState } from '../src/temporal.mjs';
import { getClient, taskQueue, temporalEnabled } from '../src/temporal.mjs';
import { setWrites, writesOn } from '../src/writes.mjs';
import { createHook } from '../src/webhooks.mjs';
import { emit } from '../src/webhooks.mjs';
import { dispatchOutboxBatch } from '../src/outbox.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API = (process.env.SWARM_API || 'http://127.0.0.1:3300').replace(/\/$/, '');
const FIXTURE = path.join(ROOT, 'tests', 'eval', 'fixture-repo');
const STAMP = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14) + '-' + crypto.randomBytes(2).toString('hex');
const SLUG = `reliability-${STAMP}`;
const WORKER_PID = path.join(os.homedir(), '.local', 'share', 'healix-pg', 'worker.pid');
const WORKER_LOG = path.join(os.homedir(), '.local', 'share', 'healix-pg', 'worker.log');
const WORKER_LAUNCHD_PLIST = path.join(os.homedir(), 'Library', 'LaunchAgents', 'com.nelabs.healix.worker.plist');
const WORKER_LAUNCHD_LABEL = `gui/${typeof process.getuid === 'function' ? process.getuid() : 501}/com.nelabs.healix.worker`;
const stateDir = process.env.SWARM_STATE_DIR || path.join(os.homedir(), '.swarm');
const args = process.argv.slice(2);
const argNum = (name, def) => { const i = args.indexOf(name); return i >= 0 ? Number(args[i + 1]) : def; };
const SOAK_COUNT = argNum('--soak-count', Number(process.env.RELIABILITY_SOAK_COUNT || 24));
const SOAK_MS = argNum('--soak-ms', Number(process.env.RELIABILITY_SOAK_MS || 5000));

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const results = [];
const ok = (id, name, cond, detail = '') => {
  const row = { id, name, pass: Boolean(cond), detail };
  results.push(row);
  if (cond) { pass++; console.log(`PASS  ${id} · ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`FAIL  ${id} · ${name}${detail ? ' — ' + detail : ''}`); }
};
const run = (cmd, argv, opts = {}) => spawnSync(cmd, argv, { cwd: ROOT, encoding: 'utf8', timeout: 180000, ...opts });
const countDeployments = async () => Number((await q('select count(*)::int n from deployments')).rows[0].n);
const countPRs = async () => {
  const t = (await q("select to_regclass('public.pull_requests') t")).rows[0].t;
  if (!t) return 0;
  return Number((await q('select count(*)::int n from pull_requests')).rows[0].n);
};

function localGuard() {
  for (const v of ['ENV', 'NODE_ENV', 'SWARM_ENV']) {
    if (String(process.env[v] || '').toLowerCase() === 'production') throw new Error(`refusing reliability suite with ${v}=production`);
  }
  const u = new URL(API);
  if (!['127.0.0.1', 'localhost', '::1'].includes(u.hostname)) throw new Error(`refusing non-local API ${API}`);
  if (!/^postgres(ql)?:\/\/[^@]*@?(127\.0\.0\.1|localhost|\[::1\])/i.test(process.env.DATABASE_URL || '')) {
    throw new Error('refusing non-local or unset DATABASE_URL');
  }
}

async function apiOk(pathname) {
  try { const r = await fetch(`${API}${pathname}`, { signal: AbortSignal.timeout(4000) }); return { status: r.status, ok: r.ok, body: await r.text() }; }
  catch (e) { return { status: 0, ok: false, body: String(e?.message || e) }; }
}

async function waitTemporalHttp(ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const r = await fetch('http://127.0.0.1:7243/api/v1/namespaces', { signal: AbortSignal.timeout(1000) }).catch(() => null);
    if (r && r.ok) return true;
    await sleep(250);
  }
  return false;
}

function workerPids() {
  const out = run('pgrep', ['-f', 'src/temporal-worker.mjs']);
  return String(out.stdout || '').split(/\s+/).map(x => Number(x)).filter(n => n > 0 && n !== process.pid);
}

function launchdWorkerManaged() {
  if (!fs.existsSync(WORKER_LAUNCHD_PLIST)) return false;
  const r = run('launchctl', ['print', WORKER_LAUNCHD_LABEL], { timeout: 5000 });
  return r.status === 0;
}

async function stopWorkers({ signal = 'SIGKILL' } = {}) {
  const pids = workerPids();
  if (fs.existsSync(WORKER_LAUNCHD_PLIST)) {
    // Mac-hosted production profile: bootout stops the launchd worker and
    // keeps it down until explicitly bootstrapped again (no KeepAlive race).
    run('launchctl', ['bootout', WORKER_LAUNCHD_LABEL], { timeout: 10000 });
    const end = Date.now() + 5000;
    while (Date.now() < end && workerPids().length) await sleep(100);
    if (workerPids().length) { for (const pid of workerPids()) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } } await sleep(300); }
    try { fs.rmSync(WORKER_PID, { force: true }); } catch { /* ignore */ }
    return pids;
  }
  for (const pid of pids) { try { process.kill(pid, signal); } catch { /* gone */ } }
  const end = Date.now() + 5000;
  while (Date.now() < end && workerPids().length) await sleep(100);
  if (workerPids().length) {
    for (const pid of workerPids()) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
    await sleep(300);
  }
  try { fs.rmSync(WORKER_PID, { force: true }); } catch { /* ignore */ }
  return pids;
}

async function startWorker() {
  if (fs.existsSync(WORKER_LAUNCHD_PLIST)) {
    const uid = typeof process.getuid === 'function' ? process.getuid() : 501;
    run('launchctl', ['bootstrap', `gui/${uid}`, WORKER_LAUNCHD_PLIST], { timeout: 10000 });
    await waitWorkerAlive(10000);
    return workerPids()[0] || null;
  }
  fs.mkdirSync(path.dirname(WORKER_PID), { recursive: true });
  const fd = fs.openSync(WORKER_LOG, 'a');
  const env = {
    ...process.env,
    DATABASE_URL: process.env.DATABASE_URL,
    SWARM_PROCESS_ROLE: 'worker',
    SWARM_DB_POOL_MAX: process.env.SWARM_DB_POOL_MAX_WORKER || '5',
    SWARM_OTEL: process.env.SWARM_OTEL || '1',
    OTEL_EXPORTER_OTLP_ENDPOINT: process.env.OTEL_EXPORTER_OTLP_ENDPOINT || 'http://127.0.0.1:4318',
    TEMPORAL_ADDRESS: process.env.TEMPORAL_ADDRESS || '127.0.0.1:7233',
    TEMPORAL_NAMESPACE: process.env.TEMPORAL_NAMESPACE || 'default',
    SWARM_TASK_QUEUE: process.env.SWARM_TASK_QUEUE || 'swarm-default',
  };
  const child = spawn(process.execPath, ['--import', './src/otel-bootstrap.mjs', 'src/temporal-worker.mjs'], {
    cwd: ROOT, env, detached: true, stdio: ['ignore', fd, fd],
  });
  child.unref();
  fs.writeFileSync(WORKER_PID, String(child.pid));
  try { fs.closeSync(fd); } catch { /* ignore */ }
  return child.pid;
}

async function waitWorkerAlive(ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (workerPids().length) return true;
    await sleep(150);
  }
  return false;
}

async function ensureWorker() {
  if (!workerPids().length) await startWorker();
  const alive = await waitWorkerAlive();
  if (!alive) throw new Error('local Temporal worker did not stay alive');
  return workerPids()[0];
}

async function waitWorkflow(id, timeoutMs = 20000) {
  const client = await getClient();
  const handle = client.workflow.getHandle(`incident-${id}`);
  const end = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < end) {
    try {
      const d = await handle.describe();
      last = d.status?.name || String(d.status || '');
      if (/COMPLETED/i.test(last)) {
        let result = null;
        try { result = await Promise.race([handle.result(), sleep(2000).then(() => null)]); } catch (e) { result = { error: String(e?.message || e) }; }
        return { done: true, status: last, result };
      }
      if (/FAILED|TERMINATED|CANCELED|TIMED_OUT/i.test(last)) return { done: false, status: last };
    } catch { /* workflow may not be visible yet */ }
    await sleep(120);
  }
  return { done: false, status: last || 'unknown' };
}

async function insertIncident({ detail, title = 'Reliability probe', kind = 'health' }) {
  const subject = (await q('select id from subjects where slug=$1', [SLUG])).rows[0];
  if (!subject) throw new Error(`temporary subject ${SLUG} missing`);
  return (await q(`insert into incidents(subject_id,kind,severity,title,detail,fingerprint,tier)
      values ($1,$2,'medium',$3,$4,$5,'T2') returning *`,
    [subject.id, kind, title, detail, `reliability-${STAMP}-${crypto.randomBytes(5).toString('hex')}`])).rows[0];
}

async function waitIncidentTerminal(id, timeoutMs = 15000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const row = (await q('select status, needs_human, patch from incidents where id=$1', [id])).rows[0];
    if (row && ['needs_human', 'resolved', 'wontfix', 'failed'].includes(row.status)) return row;
    await sleep(100);
  }
  return (await q('select status, needs_human, patch from incidents where id=$1', [id])).rows[0] || null;
}

async function main() {
  localGuard();
  if (!temporalEnabled()) throw new Error('Temporal mode is not enabled');
  const health = await apiOk('/api/health');
  const ready = await apiOk('/ready');
  if (!health.ok || !ready.ok) throw new Error(`local API not healthy: health=${health.status} ready=${ready.status}`);
  if (!fs.existsSync(FIXTURE)) throw new Error(`fixture missing: ${FIXTURE}`);

  const org = (await q('select id from orgs order by created_at limit 1')).rows[0];
  if (!org) throw new Error('no org row in local DB');
  const sid = (await q(`insert into subjects(org_id,slug,name,health_url,expect_status,tier,repo_path,confidence_floor,require_tests,test_cmds)
      values ($1,$2,'Reliability probe fixture','http://127.0.0.1:3300/api/health',200,'T2',$3,0.55,false,'[]'::jsonb) returning id`,
    [org.id, SLUG, FIXTURE])).rows[0].id;
  const subject = (await q('select * from subjects where id=$1', [sid])).rows[0];
  const index = await reindex(subject);
  const createdIncidents = [];
  const hooks = [];
  const outboxKeys = [];
  let writesBefore = true;
  const dep0 = await countDeployments();
  const pr0 = await countPRs();
  let stopWorkerBefore = false;

  try {
    // ── A · sustained soak ────────────────────────────────────
    console.log('--- A · sustained soak ---');
    const soakIds = [];
    const batch = Math.max(1, Math.min(6, Math.ceil(SOAK_COUNT / Math.max(1, Math.floor(SOAK_MS / 250)))));
    const startedAt = Date.now();
    for (let i = 0; i < SOAK_COUNT; i++) {
      const inc = await insertIncident({ detail: `Routine soak probe ${i + 1}: nothing actionable here`, title: `Soak probe ${i + 1}` });
      createdIncidents.push(inc.id);
      await startIncidentWorkflow(inc.id);
      soakIds.push({ id: inc.id, at: Date.now() });
      if ((i + 1) % batch === 0 && SOAK_MS > 0) await sleep(Math.floor(SOAK_MS / Math.ceil(SOAK_COUNT / batch)));
    }
    const soakDone = [];
    for (const s of soakIds) {
      const res = await waitWorkflow(s.id, 25000);
      const row = await waitIncidentTerminal(s.id, 5000);
      soakDone.push({ id: s.id, done: res.done, status: row?.status, ms: Date.now() - s.at, wf: res.status,
        steps: Number((await q(`select count(*)::int n from incident_steps where incident_id=$1 and action='transition' and payload->>'to'='needs_human'`, [s.id])).rows[0].n) });
    }
    const terminated = soakDone.filter(x => x.done && x.status === 'needs_human').length;
    const maxLatency = Math.max(...soakDone.map(x => x.ms));
    const avgLatency = Math.round(soakDone.reduce((a, x) => a + x.ms, 0) / Math.max(1, soakDone.length));
    const planCountsOk = soakDone.every(x => x.steps === 1);
    ok('A1', `${SOAK_COUNT} synthetic incidents complete over the soak window`,
      terminated === SOAK_COUNT && soakDone.every(x => x.steps === 1),
      `${terminated}/${SOAK_COUNT} needs_human · avg ${avgLatency} ms · max ${maxLatency} ms · elapsed ${Date.now() - startedAt} ms`);
    ok('A2', 'soak did not create deployments or pull requests', (await countDeployments()) === dep0 && (await countPRs()) === pr0,
      `deployments ${dep0} → ${await countDeployments()} · prs ${pr0} → ${await countPRs()}`);
    const soakReady = await apiOk('/ready');
    ok('A3', 'API remains ready after soak', soakReady.ok, `HTTP ${soakReady.status}`);
    ok('A4', 'fixture indexed for deterministic diagnosis', index.files > 0 && index.symbols > 0,
      `${index.files} files · ${index.symbols} symbols`);

    // ── B · duplicate webhook delivery ────────────────────────
    console.log('--- B · duplicate webhook delivery ---');
    let calls = 0;
    const hookSrv = http.createServer((req, res) => {
      let b = ''; req.on('data', c => { b += c; }); req.on('end', () => { calls++; res.writeHead(204); res.end(); });
    });
    await new Promise(r => hookSrv.listen(0, '127.0.0.1', r));
    try {
      const port = hookSrv.address().port;
      const hook = await createHook({ orgId: org.id, url: `http://127.0.0.1:${port}/hook`, events: ['incident.opened'] });
      hooks.push(hook.id);
      const key = `reliability-webhook:${STAMP}`; outboxKeys.push(key);
      const first = await emit('incident.opened', { probe: STAMP }, org.id, { dedupeKey: key });
      const dup = await emit('incident.opened', { probe: STAMP }, org.id, { dedupeKey: key });
      // If the first attempt was left pending for any reason, dispatch it once; duplicate must still be zero.
      if (first.length === 0) await dispatchOutboxBatch({ limit: 5 });
      const rows = Number((await q('select count(*)::int n from outbox where dedupe_key=$1', [key])).rows[0].n);
      ok('B1', 'duplicate webhook event is delivered exactly once',
        calls === 1 && rows === 1 && dup.length === 0 && first.length === 1 && first[0].ok === true,
        `receiver calls ${calls} · outbox rows ${rows} · first ${first.length} · duplicate ${dup.length}`);
    } finally { await new Promise(r => hookSrv.close(r)); }

    // ── C · kill switch mid-incident ──────────────────────────
    console.log('--- C · kill switch refusal ---');
    writesBefore = await writesOn();
    let ksInc = null;
    try {
      await setWrites(false);
      ksInc = await insertIncident({
        kind: 'health',
        title: 'Kill-switch reliability probe',
        detail: "Traceback (most recent call last):\n  File \"/app/app/ics.py\", line 3, in window_events\n    return [e for e in events if floor <= e.start <= ceiling]\nAttributeError: 'NoneType' object has no attribute 'start'",
      });
      createdIncidents.push(ksInc.id);
      await startIncidentWorkflow(ksInc.id);
      const wf = await waitWorkflow(ksInc.id, 20000);
      const row = await waitIncidentTerminal(ksInc.id, 5000);
      const ref = Number((await q(`select count(*)::int n from incident_steps where incident_id=$1 and action='refused'`, [ksInc.id])).rows[0].n);
      ok('C1', 'kill switch refuses the actionable workflow with no side effect',
        wf.done && row?.status === 'needs_human' && ref >= 1 && !row?.patch && (await countDeployments()) === dep0 && (await countPRs()) === pr0,
        `workflow ${wf.status} · incident ${row?.status} · refused steps ${ref} · patch ${row?.patch ? 'set' : 'none'}`);
    } finally {
      await setWrites(writesBefore).catch(() => {});
    }

    // ── D · worker outage (kill, queue, replacement resumes) ──
    console.log('--- D · worker outage ---');
    const beforeD = await countDeployments();
    const killedPids = await stopWorkers();
    stopWorkerBefore = true;
    const wInc = await insertIncident({ detail: 'Worker outage probe: nothing actionable here', title: 'Worker outage probe' });
    createdIncidents.push(wInc.id);
    const started = await startIncidentWorkflow(wInc.id);
    await sleep(700);
    const running = await getIncidentWorkflowState(wInc.id);
    const runningStatus = String(running?.state || running?.status || '');
    const queuedWhileDown = Boolean(started.started) && workerPids().length === 0;
    const newPid = await startWorker();
    stopWorkerBefore = false;
    const wfD = await waitWorkflow(wInc.id, 25000);
    const rowD = await waitIncidentTerminal(wInc.id, 5000);
    ok('D1', 'workflow queued during worker outage is not lost',
      queuedWhileDown && wfD.done && rowD?.status === 'needs_human' && (await countDeployments()) === beforeD,
      `killed [${killedPids.join(',')}] · replacement pid ${newPid} · workflow ${wfD.status} · incident ${rowD?.status}`);
    ok('D2', 'replacement worker is alive and ready after recovery', Boolean(await waitWorkerAlive()) && (await apiOk('/ready')).ok,
      `worker pids [${workerPids().join(',')}]`);

    // ── E · Temporal restart preserves queued workflow ────────
    console.log('--- E · Temporal restart ---');
    const beforeE = await countDeployments();
    await stopWorkers();
    stopWorkerBefore = true;
    const tInc = await insertIncident({ detail: 'Temporal restart probe: nothing actionable here', title: 'Temporal restart probe' });
    createdIncidents.push(tInc.id);
    const tStart = await startIncidentWorkflow(tInc.id);
    await sleep(500);
    const stopT = run('bash', ['scripts/start-temporal.sh', 'stop']);
    const stopWorkerPid = workerPids().join(',');
    const restarted = run('bash', ['scripts/start-temporal.sh', 'start']);
    const temporalHttp = await waitTemporalHttp(20000);
    let survived = false;
    try {
      const st = await getIncidentWorkflowState(tInc.id);
      survived = Boolean(st);
    } catch { survived = false; }
    stopWorkerBefore = false;
    const recoveredPid = await startWorker();
    const wfE = await waitWorkflow(tInc.id, 30000);
    const rowE = await waitIncidentTerminal(tInc.id, 5000);
    ok('E1', 'Temporal restart succeeds and workflow history survives',
      stopT.status === 0 && restarted.status === 0 && temporalHttp && survived && Boolean(tStart.started),
      `stop ${stopT.status} · start ${restarted.status} · http ${temporalHttp} · workflow survived ${survived} · worker stopped [${stopWorkerPid}]`);
    ok('E2', 'queued workflow completes once on the recovered worker',
      wfE.done && rowE?.status === 'needs_human' && (await countDeployments()) === beforeE,
      `workflow ${wfE.status} · incident ${rowE?.status} · worker pid ${recoveredPid}`);
    ok('E3', 'stack endpoints are healthy after Temporal restart',
      (await apiOk('/api/health')).ok && (await apiOk('/ready')).ok && temporalHttp,
      'health + ready + temporal HTTP');

    const duplicates = Number((await q(`select count(*)::int n from (
        select incident_id, count(*) c from incident_steps where incident_id = any($1::uuid[]) and action='transition' and payload->>'to'='needs_human' group by incident_id having count(*) > 1
      ) x`, [createdIncidents])).rows[0].n);
    ok('F1', 'no duplicate workflow transitions across all synthetic incidents', duplicates === 0, `duplicate terminal-transition groups ${duplicates}`);
  } finally {
    await setWrites(writesBefore).catch(() => {});
    for (const id of createdIncidents) {
      await q('delete from incident_steps where incident_id=$1', [id]).catch(() => {});
      await q('delete from runs where incident_id=$1', [id]).catch(() => {});
      await q('delete from incidents where id=$1', [id]).catch(() => {});
    }
    for (const key of outboxKeys) await q('delete from outbox where dedupe_key=$1', [key]).catch(() => {});
    for (const hid of hooks) {
      await q('delete from webhook_deliveries where webhook_id=$1', [hid]).catch(() => {});
      await q('delete from webhooks where id=$1', [hid]).catch(() => {});
    }
    await q('delete from symbols where subject_id=$1', [sid]).catch(() => {});
    await q('delete from repo_files where subject_id=$1', [sid]).catch(() => {});
    await q('delete from index_runs where subject_id=$1', [sid]).catch(() => {});
    await q('delete from subjects where id=$1', [sid]).catch(() => {});
    if (!stopWorkerBefore) await ensureWorker().catch(() => {});
    else await ensureWorker().catch(() => {});
  }

  const out = path.join(os.homedir(), '.local', 'share', 'healix-reliability', 'last-run.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ run: STAMP, started: new Date().toISOString(), soak_count: SOAK_COUNT, soak_ms: SOAK_MS, pass, fail, results }, null, 2) + '\n');
  console.log(`\n${pass} passed, ${fail} failed · report ${out}`);
  return fail === 0 ? 0 : 1;
}

main().then(async (code) => { await pool.end().catch(() => {}); process.exit(code); })
  .catch(async (e) => { console.error('reliability acceptance error:', e?.stack || e); await pool.end().catch(() => {}); process.exit(2); });
