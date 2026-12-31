#!/usr/bin/env node
// P4 resource benchmark: API RSS + DB pool under HTTP load, and worker RSS +
// DB pool + concurrency under a short workflow soak. Local-only; uses a temp
// fixture subject and cleans up. No provider calls, no external writes.
//
//   node scripts/bench-resources.mjs [--http-ms 10000] [--soak-count 24] [--soak-ms 5000]

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { q, pool } from '../src/db.mjs';
import { reindex } from '../src/indexer.mjs';
import { startIncidentWorkflow } from '../src/temporal.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API = (process.env.SWARM_API || 'http://127.0.0.1:3300').replace(/\/$/, '');
const FIXTURE = path.join(ROOT, 'tests', 'eval', 'fixture-repo');
const args = process.argv.slice(2);
const argNum = (name, def) => { const i = args.indexOf(name); return i >= 0 ? Number(args[i + 1]) : def; };
const HTTP_MS = argNum('--http-ms', Number(process.env.BENCH_HTTP_MS || 10000));
const SOAK_COUNT = argNum('--soak-count', Number(process.env.BENCH_SOAK_COUNT || 24));
const SOAK_MS = argNum('--soak-ms', Number(process.env.BENCH_SOAK_MS || 5000));
const SLUG = `bench-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function pidOf(file) {
  try { return Number(fs.readFileSync(path.join(os.homedir(), '.local', 'share', 'healix-pg', file), 'utf8').trim()) || null; }
  catch { return null; }
}
function rssKb(pid) {
  if (!pid) return 0;
  const r = spawnSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' });
  return Number(String(r.stdout || '').trim()) || 0;
}
async function dbConnections() {
  const rows = (await q(`select coalesce(state,'unknown') state, count(*)::int n
    from pg_stat_activity where datname=current_database() group by state`)).rows;
  const out = { active: 0, idle: 0, idle_in_transaction: 0, other: 0, total: 0 };
  for (const r of rows) {
    const n = Number(r.n);
    if (r.state === 'active') out.active += n;
    else if (r.state === 'idle') out.idle += n;
    else if (r.state === 'idle in transaction') out.idle_in_transaction += n;
    else out.other += n;
    out.total += n;
  }
  return out;
}
function summarize(list) {
  if (!list.length) return { min: 0, avg: 0, max: 0 };
  const nums = list.slice().sort((a, b) => a - b);
  return { min: nums[0], avg: Math.round(nums.reduce((a, b) => a + b, 0) / nums.length), max: nums[nums.length - 1], p95: nums[Math.min(nums.length - 1, Math.floor(nums.length * 0.95))] };
}
function httpGet(url, agent) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { agent }, (res) => {
      let n = 0;
      res.on('data', c => { n += c.length; });
      res.on('end', () => resolve({ status: res.statusCode, bytes: n }));
    });
    req.on('error', reject);
    req.setTimeout(10000, () => req.destroy(new Error('timeout')));
  });
}
async function sampleDuring(fn, { apiPid, workerPid, intervalMs = 250 }) {
  const state = { apiRss: [], workerRss: [], dbTotal: [], dbActive: [], dbIdle: [], samples: 0 };
  let stop = false;
  const loop = (async () => {
    while (!stop) {
      if (apiPid) state.apiRss.push(rssKb(apiPid));
      if (workerPid) state.workerRss.push(rssKb(workerPid));
      try {
        const c = await dbConnections();
        state.dbTotal.push(c.total); state.dbActive.push(c.active); state.dbIdle.push(c.idle); state.samples++;
      } catch { /* transient */ }
      await sleep(intervalMs);
    }
  })();
  const t0 = Date.now();
  const result = await fn();
  const ms = Date.now() - t0;
  stop = true;
  await loop;
  return {
    result, ms, samples: state.samples,
    api_rss_mb: { avg: Math.round(summarize(state.apiRss).avg / 1024), max: Math.round(summarize(state.apiRss).max / 1024), min: Math.round(summarize(state.apiRss).min / 1024) },
    worker_rss_mb: { avg: Math.round(summarize(state.workerRss).avg / 1024), max: Math.round(summarize(state.workerRss).max / 1024), min: Math.round(summarize(state.workerRss).min / 1024) },
    db_connections: { max_total: Math.max(...state.dbTotal, 0), max_active: Math.max(...state.dbActive, 0), max_idle: Math.max(...state.dbIdle, 0) },
  };
}

async function main() {
  const apiPid = pidOf('swarm.pid');
  const workerPid = pidOf('worker.pid');
  if (!apiPid || !workerPid) throw new Error('API/worker pid files missing; run start-healix');
  const health = await fetch(`${API}/api/health`).catch(e => ({ ok: false, status: 0, error: String(e) }));
  if (!health.ok) throw new Error(`API not healthy at ${API}`);
  const idleConnections = await dbConnections();
  const out = path.join(os.homedir(), '.local', 'share', 'healix-bench', 'resources-last.json');
  const report = {
    generated_at: new Date().toISOString(),
    pids: { api: apiPid, worker: workerPid },
    defaults: { api_db_pool_max: process.env.SWARM_DB_POOL_MAX || 10, worker_db_pool_max: process.env.SWARM_DB_POOL_MAX_WORKER || 5, activity_concurrency: process.env.SWARM_ACTIVITY_CONCURRENCY || 8, workflow_concurrency: process.env.SWARM_WORKFLOW_CONCURRENCY || 4 },
    idle: { connections: idleConnections, api_rss_mb: Math.round(rssKb(apiPid) / 1024), worker_rss_mb: Math.round(rssKb(workerPid) / 1024) },
    http: null, soak: null,
  };

  // A · HTTP load on the previously slow GET /api/subjects
  report.http = await sampleDuring(async () => {
    const agent = new http.Agent({ keepAlive: true, maxSockets: 20 });
    let reqs = 0, errors = 0, non2xx = 0; const lat = []; const end = Date.now() + HTTP_MS;
    const worker = async () => {
      while (Date.now() < end) {
        const t = process.hrtime.bigint();
        try {
          const r = await httpGet(`${API}/api/subjects`, agent);
          const ms = Number(process.hrtime.bigint() - t) / 1e6;
          reqs++; lat.push(ms);
          if (r.status < 200 || r.status >= 300) non2xx++;
        } catch { errors++; }
      }
    };
    await Promise.all(Array.from({ length: 20 }, worker));
    agent.destroy();
    lat.sort((a, b) => a - b);
    const pct = (p) => lat.length ? Math.round(lat[Math.min(lat.length - 1, Math.floor(lat.length * p))] * 100) / 100 : null;
    return { duration_ms: HTTP_MS, connections: 20, requests: reqs, errors, non2xx, rps: Math.round(reqs / (HTTP_MS / 1000) * 10) / 10, latency_ms: { avg: lat.length ? Math.round((lat.reduce((a, b) => a + b, 0) / lat.length) * 100) / 100 : null, p95: pct(0.95), p99: pct(0.99), max: lat.length ? Math.round(lat[lat.length - 1] * 100) / 100 : null } };
  }, { apiPid, workerPid });

  // B · workflow soak through worker (temp fixture subject; cleaned up)
  const org = (await q('select id from orgs order by created_at limit 1')).rows[0];
  const sid = (await q(`insert into subjects(org_id,slug,name,health_url,expect_status,tier,repo_path,confidence_floor,require_tests,test_cmds)
      values ($1,$2,'Resource bench fixture','http://127.0.0.1:3300/api/health',200,'T2',$3,0.55,false,'[]'::jsonb) returning id`,
    [org.id, SLUG, FIXTURE])).rows[0].id;
  const subject = (await q('select * from subjects where id=$1', [sid])).rows[0];
  await reindex(subject);
  const incIds = [];
  try {
    report.soak = await sampleDuring(async () => {
      const started = Date.now();
      const batch = Math.max(1, Math.min(6, Math.ceil(SOAK_COUNT / Math.max(1, Math.floor(SOAK_MS / 250)))));
      for (let i = 0; i < SOAK_COUNT; i++) {
        const inc = (await q(`insert into incidents(subject_id,kind,severity,title,detail,fingerprint,tier)
            values ($1,'health','medium',$2,$3,$4,'T2') returning id`,
          [sid, `Resource soak probe ${i + 1}`, `Routine resource bench probe ${i + 1}: nothing actionable`, `bench-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`])).rows[0];
        incIds.push(inc.id);
        await startIncidentWorkflow(inc.id);
        if ((i + 1) % batch === 0 && SOAK_MS > 0) await sleep(Math.floor(SOAK_MS / Math.ceil(SOAK_COUNT / batch)));
      }
      const end = Date.now() + 20000;
      let done = 0;
      while (Date.now() < end) {
        done = Number((await q(`select count(*)::int n from incidents where id = any($1::uuid[]) and status='needs_human'`, [incIds])).rows[0].n);
        if (done === SOAK_COUNT) break;
        await sleep(150);
      }
      return { incidents: SOAK_COUNT, completed_needs_human: done, pacing_ms: SOAK_MS, wall_ms: Date.now() - started, rate_per_s: Math.round((done / Math.max(1, (Date.now() - started))) * 10000) / 10 };
    }, { apiPid, workerPid });
  } finally {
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
  report.after = { connections: await dbConnections(), api_rss_mb: Math.round(rssKb(apiPid) / 1024), worker_rss_mb: Math.round(rssKb(workerPid) / 1024) };
  await fsp.mkdir(path.dirname(out), { recursive: true });
  await fsp.writeFile(out, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
  console.log(`report: ${out}`);
}

main().then(async () => { await pool.end().catch(() => {}); process.exit(0); })
  .catch(async (e) => { console.error('bench-resources error:', e?.stack || e); await pool.end().catch(() => {}); process.exit(1); });
