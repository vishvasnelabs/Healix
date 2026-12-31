#!/usr/bin/env node
// CI-safe HTTP performance threshold check: /ready + /api/subjects with autocannon.
// Workflow throughput threshold is verified by scripts/bench-performance.mjs on the
// staging host (needs Temporal + two workers, not available in GitHub CI).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API = (process.env.SWARM_API || 'http://127.0.0.1:3300').replace(/\/$/, '');
const SECONDS = Number(process.env.BENCH_CI_SECONDS || 5);
const THRESH = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/performance/thresholds.json'), 'utf8'));
const OUT = path.join(os.homedir(), '.local/share/healix-bench/performance-ci-last.json');
function autocannon(url, headers = []) {
  const r = spawnSync('npx', ['--yes', 'autocannon@8.0.0', '-c', '20', '-d', String(SECONDS), '-j', ...headers, url], { cwd: ROOT, encoding: 'utf8', timeout: 90000 });
  if (r.status !== 0) throw new Error(`autocannon failed: ${(r.stderr || r.stdout || '').slice(-300)}`);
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
    const m = (r.headers.get('set-cookie') || '').match(/healix_session=([^;]+)/);
    return m ? `healix_session=${m[1]}` : null;
  } catch { return null; }
}
async function metric(url, headerArgs = []) {
  const j = autocannon(url, headerArgs);
  return { rps: Math.round((j.requests?.average || 0) * 10) / 10, non2xx: j.non2xx ?? 0, errors: j.errors ?? 0, p99: j.latency?.p99 ?? null };
}
const ready = await metric(`${API}/ready`);
let subjHeaders = [];
const probe = await fetch(`${API}/api/subjects`, { signal: AbortSignal.timeout(5000) }).catch(() => ({ status: 0 }));
if (probe.status === 401 || probe.status === 302 || probe.status === 403) { const c = await loginCookie(); if (c) subjHeaders = ['-H', `Cookie=${c}`]; }
const subjects = await metric(`${API}/api/subjects`, subjHeaders);
const checks = [
  ['ready', ready.rps >= THRESH.ready.min_rps && (ready.p99 ?? 9e9) <= THRESH.ready.max_p99_ms && ready.non2xx === 0 && ready.errors === 0],
  ['subjects', subjects.rps >= THRESH.subjects.min_rps && (subjects.p99 ?? 9e9) <= THRESH.subjects.max_p99_ms && subjects.non2xx === 0 && subjects.errors === 0],
];
const report = { generated_at: new Date().toISOString(), seconds: SECONDS, thresholds: { ready: THRESH.ready, subjects: THRESH.subjects }, ready, subjects, pass: checks.every(c => c[1]), note: 'Workflow throughput threshold is verified by scripts/bench-performance.mjs on staging (Temporal 2 workers).' };
await fsp.mkdir(path.dirname(OUT), { recursive: true });
await fsp.writeFile(OUT, JSON.stringify(report, null, 2) + '\n');
for (const [name, pass] of checks) console.log(`${pass ? 'PASS' : 'FAIL'} ${name} · ${JSON.stringify(name === 'ready' ? ready : subjects)}`);
console.log(`performance-ci ${report.pass ? 'PASS' : 'FAIL'} · report ${OUT}`);
process.exit(report.pass ? 0 : 1);
