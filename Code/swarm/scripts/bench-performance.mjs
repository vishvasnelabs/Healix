#!/usr/bin/env node
// P1 performance benchmark suite: HTTP (autocannon) + workflow throughput with
// two Temporal workers. Compares against committed thresholds in
// tests/performance/thresholds.json and appends history for P5 trend reporting.
//
//   node scripts/bench-performance.mjs [--write-baseline]
//   npm run bench:performance

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { q, pool } from '../src/db.mjs';
import { reindex } from '../src/indexer.mjs';
import { startIncidentWorkflow } from '../src/temporal.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API = (process.env.SWARM_API || 'http://127.0.0.1:3300').replace(/\/$/, '');
const FIXTURE = path.join(ROOT, 'tests', 'eval', 'fixture-repo');
const THRESH = path.join(ROOT, 'tests', 'performance', 'thresholds.json');
const BASELINE = path.join(ROOT, 'tests', 'performance', 'baseline.json');
const OUT_DIR = path.join(os.homedir(), '.local', 'share', 'healix-bench');
const OUT = path.join(OUT_DIR, 'performance-last.json');
const HISTORY = path.join(OUT_DIR, 'history.jsonl');
const WRITE_BASELINE = process.argv.includes('--write-baseline');
const HTTP_SECONDS = Number(process.env.BENCH_HTTP_SECONDS || 10);
const WORKFLOW_COUNT = Number(process.env.BENCH_WORKFLOW_COUNT || 24);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const SLUG = `perf-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;

function autocannon(url, headerArgs = []) {
  const r = spawnSync('npx', ['--yes', 'autocannon@8.0.0', '-c', '20', '-d', String(HTTP_SECONDS), '-j', ...headerArgs, url], { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
  if (r.status !== 0) throw new Error(`autocannon failed: ${(r.stderr || r.stdout || '').slice(-400)}`);
  return JSON.parse(r.stdout);
}
async function loginCookie() {
  let username = process.env.SWARM_UI_USER || '', password = process.env.SWARM_UI_PASS || '';
  if (!username || !password) {
    const f = path.join(os.homedir(), '.config/healix/console-dev-login.txt');
    if (fs.existsSync(f)) {
      const kv = Object.fromEntries(fs.readFileSync(f, 'utf8').split(/\r?\n/).filter(Boolean).map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1)]; }));
      username = kv.email || kv.username || ''; password = kv.password || '';
    }
  }
  if (!username || !password) return null;
  try {
    const r = await fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: username, password }), signal: AbortSignal.timeout(5000) });
    if (!r.ok) return null;
    const sc = r.headers.get('set-cookie') || '';
    const m = sc.match(/healix_session=([^;]+)/);
    return m ? `healix_session=${m[1]}` : null;
  } catch { return null; }
}
function httpMetric(url, headerArgs = []) {
  const j = autocannon(url, headerArgs);
  return {
    url, duration_s: HTTP_SECONDS, connections: 20,
    requests: j.requests?.total ?? 0, rps: Math.round((j.requests?.average || 0) * 10) / 10,
    non2xx: j.non2xx ?? 0, errors: j.errors ?? 0,
    latency_ms: { avg: Math.round((j.latency?.average || 0) * 100) / 100, p95: j.latency?.p95 ?? null, p97_5: j.latency?.p97_5 ?? null, p99: j.latency?.p99 ?? null, max: j.latency?.max ?? null },
  };
}

async function main() {
  if (!fs.existsSync(THRESH)) throw new Error(`thresholds missing: ${THRESH}`);
  const thresholds = JSON.parse(fs.readFileSync(THRESH, 'utf8'));
  const health = await fetch(`${API}/api/health`).catch(() => ({ ok: false }));
  if (!health.ok) throw new Error(`API not healthy at ${API}`);
  const report = {
    generated_at: new Date().toISOString(),
    thresholds,
    http: {},
    workflow: {},
    checks: [],
    pass: true,
  };
  report.http.ready = httpMetric(`${API}/ready`);
  let subjectsHeaders = [];
  const probe = await fetch(`${API}/api/subjects`, { signal: AbortSignal.timeout(5000) }).catch(() => ({ status: 0 }));
  if (probe.status === 401 || probe.status === 302 || probe.status === 403) {
    const cookie = await loginCookie();
    if (cookie) subjectsHeaders = ['-H', `Cookie=${cookie}`];
  }
  report.http.subjects = httpMetric(`${API}/api/subjects`, subjectsHeaders);

  // workflow throughput with a temporary second worker
  const worker2Log = path.join(os.homedir(), '.local', 'share', 'healix-pg', 'worker2-bench.log');
  const fd = fs.openSync(worker2Log, 'a');
  const env = {
    ...process.env,
    SWARM_PROCESS_ROLE: 'worker', SWARM_OTEL: '1', OTEL_EXPORTER_OTLP_ENDPOINT: process.env.OTEL_EXPORTER_OTLP_ENDPOINT || 'http://127.0.0.1:4318',
    SWARM_DB_POOL_MAX: process.env.SWARM_DB_POOL_MAX_WORKER || '5',
    SWARM_ACTIVITY_CONCURRENCY: process.env.SWARM_ACTIVITY_CONCURRENCY || '8',
    SWARM_WORKFLOW_CONCURRENCY: process.env.SWARM_WORKFLOW_CONCURRENCY || '4',
    SWARM_WORKER_METRICS_PORT: '9465',
    DATABASE_URL: process.env.DATABASE_URL,
    TEMPORAL_ADDRESS: process.env.TEMPORAL_ADDRESS || '127.0.0.1:7233',
    TEMPORAL_NAMESPACE: process.env.TEMPORAL_NAMESPACE || 'default',
    SWARM_TASK_QUEUE: process.env.SWARM_TASK_QUEUE || 'swarm-default',
  };
  const worker2 = spawn(process.execPath, ['--import', './src/otel-bootstrap.mjs', 'src/temporal-worker.mjs'], { cwd: ROOT, env, detached: true, stdio: ['ignore', fd, fd] });
  worker2.unref();
  try { fs.closeSync(fd); } catch { /* ignore */ }
  const org = (await q('select id from orgs order by created_at limit 1')).rows[0];
  const sid = (await q(`insert into subjects(org_id,slug,name,health_url,expect_status,tier,repo_path,confidence_floor,require_tests,test_cmds)
      values ($1,$2,'Performance bench fixture','http://127.0.0.1:3300/api/health',200,'T2',$3,0.55,false,'[]'::jsonb) returning id`,
    [org.id, SLUG, FIXTURE])).rows[0].id;
  const subject = (await q('select * from subjects where id=$1', [sid])).rows[0];
  const incIds = [];
  try {
    await sleep(1200);
    await reindex(subject);
    const inserted = [];
    for (let i = 0; i < WORKFLOW_COUNT; i++) {
      const inc = (await q(`insert into incidents(subject_id,kind,severity,title,detail,fingerprint,tier)
          values ($1,'health','medium',$2,$3,$4,'T2') returning id`,
        [sid, `Perf probe ${i + 1}`, `Routine perf probe ${i + 1}: nothing actionable`, `perf-${Date.now()}-${i}-${crypto.randomBytes(2).toString('hex')}`])).rows[0];
      incIds.push(inc.id);
      inserted.push(inc.id);
    }
    const t0 = Date.now();
    await Promise.all(inserted.map(id => startIncidentWorkflow(id)));
    const start = Date.now();
    let done = 0;
    const seenAt = new Map();
    const end = start + 30000;
    while (Date.now() < end) {
      const rows = (await q(`select id, status, first_seen from incidents where id = any($1::uuid[])`, [incIds])).rows;
      for (const row of rows) {
        if (row.status === 'needs_human' && !seenAt.has(row.id)) seenAt.set(row.id, Date.now());
      }
      done = seenAt.size;
      if (done === WORKFLOW_COUNT) break;
      await sleep(50);
    }
    const elapsedMs = Date.now() - start;
    const lats = [...seenAt.values()].map(t => t - start).sort((a, b) => a - b);
    const p95 = lats.length ? lats[Math.min(lats.length - 1, Math.floor(lats.length * 0.95))] : null;
    report.workflow = {
      incidents: WORKFLOW_COUNT, completed_needs_human: done, elapsed_ms: elapsedMs,
      throughput_per_s: elapsedMs ? Math.round((done / (elapsedMs / 1000)) * 100) / 100 : 0,
      latency_ms: { avg: lats.length ? Math.round((lats.reduce((a, b) => a + b, 0) / lats.length) * 10) / 10 : null, p95, max: lats.length ? lats[lats.length - 1] : null },
      workers: 2, injection_ms: start - t0,
    };
  } finally {
    try { process.kill(worker2.pid, 'SIGTERM'); } catch { /* gone */ }
    for (const id of incIds) {
      await q('delete from incident_steps where incident_id=$1', [id]).catch(() => {});
      await q('delete from runs where incident_id=$1', [id]).catch(() => {});
      await q('delete from incidents where id=$1', [id]).catch(() => {});
    }
    await q('delete from symbols where subject_id=$1', [sid]).catch(() => {});
    await q('delete from repo_files where subject_id=$1', [sid]).catch(() => {});
    await q('delete from index_runs where subject_id=$1', [sid]).catch(() => {});
    await q('delete from subjects where id=$1', [sid]).catch(() => {});
  }

  const chk = (id, desc, cond, detail) => {
    report.checks.push({ id, desc, pass: Boolean(cond), detail });
    if (!cond) report.pass = false;
  };
  chk('P1-A', 'GET /ready throughput/p99/errors meet thresholds',
    report.http.ready.rps >= thresholds.ready.min_rps && (report.http.ready.latency_ms.p99 ?? 9e9) <= thresholds.ready.max_p99_ms && report.http.ready.non2xx === 0 && report.http.ready.errors === 0,
    `${report.http.ready.rps} req/s · p99 ${report.http.ready.latency_ms.p99} ms · non2xx ${report.http.ready.non2xx}`);
  chk('P1-B', 'GET /api/subjects throughput/p99/errors meet thresholds',
    report.http.subjects.rps >= thresholds.subjects.min_rps && (report.http.subjects.latency_ms.p99 ?? 9e9) <= thresholds.subjects.max_p99_ms && report.http.subjects.non2xx === 0 && report.http.subjects.errors === 0,
    `${report.http.subjects.rps} req/s · p99 ${report.http.subjects.latency_ms.p99} ms · non2xx ${report.http.subjects.non2xx}`);
  chk('P1-C', 'workflow throughput/p95 with two workers meets thresholds',
    report.workflow.completed_needs_human === WORKFLOW_COUNT && report.workflow.throughput_per_s >= thresholds.workflow.min_per_s && (report.workflow.latency_ms.p95 ?? 9e9) <= thresholds.workflow.max_p95_ms,
    `${report.workflow.throughput_per_s} inc/s · p95 ${report.workflow.latency_ms.p95} ms · ${report.workflow.completed_needs_human}/${WORKFLOW_COUNT}`);

  await fsp.mkdir(OUT_DIR, { recursive: true });
  await fsp.writeFile(OUT, JSON.stringify(report, null, 2) + '\n');
  await fsp.appendFile(HISTORY, JSON.stringify({ at: report.generated_at, ready_rps: report.http.ready.rps, ready_p99: report.http.ready.latency_ms.p99, subjects_rps: report.http.subjects.rps, subjects_p99: report.http.subjects.latency_ms.p99, workflow_per_s: report.workflow.throughput_per_s, workflow_p95: report.workflow.latency_ms.p95, pass: report.pass }) + '\n');
  if (WRITE_BASELINE) {
    await fsp.mkdir(path.dirname(BASELINE), { recursive: true });
    await fsp.writeFile(BASELINE, JSON.stringify(report, null, 2) + '\n');
    console.log(`baseline written: ${BASELINE}`);
  }
  for (const c of report.checks) console.log(`${c.pass ? 'PASS' : 'FAIL'} ${c.id} · ${c.desc} — ${c.detail}`);
  console.log(`OVERALL ${report.pass ? 'PASS' : 'FAIL'} · report ${OUT}`);
  return report.pass ? 0 : 1;
}

main().then(async (code) => { await pool.end().catch(() => {}); process.exit(code); })
  .catch(async (e) => { console.error('bench-performance error:', e?.stack || e); await pool.end().catch(() => {}); process.exit(2); });
