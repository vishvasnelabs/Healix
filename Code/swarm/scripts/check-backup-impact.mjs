#!/usr/bin/env node
// P6 retention/backup impact check. Runs one local backup into a temp dir while
// sampling /ready, verifies Temporal schedules include llm-retention, and cleans up.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { pool } from '../src/db.mjs';
import { scheduleStates } from '../src/schedules.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API = (process.env.SWARM_API || 'http://127.0.0.1:3300').replace(/\/$/, '');
const OUT = path.join(os.homedir(), '.local', 'share', 'healix-bench', 'backup-impact-last.json');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function probeReady() {
  const t0 = Date.now();
  try {
    const r = await fetch(`${API}/ready`, { signal: AbortSignal.timeout(3000) });
    return { status: r.status, ms: Date.now() - t0 };
  } catch { return { status: 0, ms: Date.now() - t0 }; }
}

async function main() {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'healix-p6-backup-'));
  const before = await probeReady();
  const lat = []; let errors = 0; let done = false;
  const sampler = (async () => {
    while (!done) { const r = await probeReady(); lat.push(r.ms); if (r.status !== 200) errors++; await sleep(50); }
  })();
  const started = Date.now();
  const child = spawn('bash', ['scripts/backup-db.sh'], { cwd: ROOT, env: { ...process.env, BACKUP_DIR: tmp, BACKUP_KEEP: '2' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
  const code = await new Promise(resolve => child.on('close', resolve));
  const backupMs = Date.now() - started;
  done = true;
  await sampler;
  const files = fs.readdirSync(tmp).filter(f => f.endsWith('.dump')).map(f => ({ file: f, bytes: fs.statSync(path.join(tmp, f)).size }));
  const after = await probeReady();
  let schedules = [];
  try { schedules = (await scheduleStates()).map(s => ({ id: s.id, every: s.every, missing: Boolean(s.missing) })); } catch { /* optional if Temporal unavailable */ }
  const retention = schedules.find(s => s.id === 'llm-retention');
  const p99 = lat.length ? lat.slice().sort((a, b) => a - b)[Math.floor(lat.length * 0.99) - 0] : null;
  const report = {
    generated_at: new Date().toISOString(), backup_exit: code, backup_ms: backupMs,
    dumps: files, backup_total_bytes: files.reduce((a, f) => a + f.bytes, 0),
    ready_before: before, ready_after: after, ready_samples: lat.length,
    ready_avg_ms: Math.round(lat.reduce((a, b) => a + b, 0) / Math.max(1, lat.length)),
    ready_max_ms: lat.length ? Math.max(...lat) : null, ready_errors: errors,
    llm_retention_schedule: retention || null, schedules_present: schedules.length,
    pass: code === 0 && errors === 0 && after.status === 200 && Boolean(retention) && !retention?.missing,
    output_tail: out.trim().split('\n').slice(-4),
  };
  await fsp.rm(tmp, { recursive: true, force: true });
  await fsp.mkdir(path.dirname(OUT), { recursive: true });
  await fsp.writeFile(OUT, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
  console.log(`report: ${OUT}`);
  return report.pass ? 0 : 1;
}
main().then(async code => { await pool.end().catch(() => {}); process.exit(code); }).catch(async e => { console.error('backup-impact error:', e?.stack || e); await pool.end().catch(() => {}); process.exit(1); });
