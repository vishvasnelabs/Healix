#!/usr/bin/env node
// R6 local restore drill: fresh backup (optional --latest), checksum verification,
// scratch restore with count comparison, RTO/RPO measurement, cleanup.
// Local-only; never modifies the live database.

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { q, pool } from '../src/db.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const FRESH = !args.includes('--latest');
const OUT = path.join(os.homedir(), '.local', 'share', 'healix-bench', 'restore-drill-last.json');
const BACKUP_DIR = process.env.BACKUP_DIR || path.join(os.homedir(), '.local', 'share', 'healix-backups');
const PG_BIN = process.env.PG_BIN || (fs.existsSync(path.join(os.homedir(), 'Applications/Postgres.app/Contents/Versions/19/bin/psql'))
  ? path.join(os.homedir(), 'Applications/Postgres.app/Contents/Versions/19/bin') : '');
const psqlBin = PG_BIN ? path.join(PG_BIN, 'psql') : 'psql';
const baseDb = String(process.env.DATABASE_URL || '').replace(/^.*\//, '').split('?')[0] || 'swarm_local';
const adminUrl = String(process.env.DATABASE_URL || '').replace(/\/[^/]+$/, '/postgres');
const prefix = String(process.env.DATABASE_URL || '').replace(/\/[^/]+$/, '');
const scratch = `swarm_restore_drill_${Date.now().toString(36)}`;
const scratchUrl = `${prefix}/${scratch}`;
const sha256File = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const psql = (url, sql) => {
  const r = spawnSync(psqlBin, [url, '-Atc', sql], { encoding: 'utf8', timeout: 30000 });
  return { code: r.status, out: String(r.stdout || '').trim(), err: String(r.stderr || '').trim() };
};

async function counts(url) {
  const tables = Number(psql(url, "select count(*) from information_schema.tables where table_schema='public'").out || 0);
  const migrations = Number(psql(url, 'select count(*) from schema_migrations').out || 0);
  const subjects = Number(psql(url, 'select count(*) from subjects').out || 0);
  const incidents = Number(psql(url, 'select count(*) from incidents').out || 0);
  return { tables, migrations, subjects, incidents };
}

function latestBaseDump() {
  if (!fs.existsSync(BACKUP_DIR)) return null;
  const files = fs.readdirSync(BACKUP_DIR).filter(f => f.startsWith(`${baseDb}-`) && f.endsWith('.dump'))
    .map(f => ({ f, mtime: fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  return files.length ? path.join(BACKUP_DIR, files[0].f) : null;
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  const started = new Date().toISOString();
  let backupMs = 0;
  if (FRESH) {
    const t0 = Date.now();
    const b = spawnSync('bash', ['scripts/backup-db.sh'], { cwd: ROOT, encoding: 'utf8', timeout: 120000, env: { ...process.env, BACKUP_DIR } });
    backupMs = Date.now() - t0;
    if (b.status !== 0) throw new Error(`backup failed: ${(b.stderr || b.stdout || '').slice(-400)}`);
  }
  const dump = latestBaseDump();
  if (!dump) throw new Error(`no ${baseDb} dump found in ${BACKUP_DIR}`);
  const dumpStat = fs.statSync(dump);
  const shaPath = dump + '.sha256';
  let checksumOk = false, expectedSha = null, actualSha = sha256File(dump);
  if (fs.existsSync(shaPath)) {
    const txt = fs.readFileSync(shaPath, 'utf8').trim();
    expectedSha = txt.split(/\s+/)[0];
    checksumOk = expectedSha === actualSha;
  }
  const stampMatch = path.basename(dump).match(/(\d{8}-\d{6})/);
  let backupAt = dumpStat.mtime.toISOString();
  if (stampMatch) {
    const s = stampMatch[1];
    backupAt = new Date(`${s.slice(0,4)}-${s.slice(4,6)}-${s.slice(6,8)}T${s.slice(9,11)}:${s.slice(11,13)}:${s.slice(13,15)}`).toISOString();
  }
  const source = await counts(process.env.DATABASE_URL);
  let restore = null;
  try {
    const t0 = Date.now();
    const r = spawnSync('bash', ['scripts/restore-db.sh', dump, scratch], {
      cwd: ROOT, encoding: 'utf8', timeout: 120000,
      env: { ...process.env, KEEP_SCRATCH: '1', PG_BIN },
    });
    const rtoMs = Date.now() - t0;
    if (r.status !== 0) throw new Error(`restore failed: ${(r.stderr || r.stdout || '').slice(-600)}`);
    const restored = await counts(scratchUrl);
    restore = {
      rto_ms: rtoMs,
      output: (r.stdout || '').trim().split('\n').slice(-4),
      restored,
      counts_match: JSON.stringify(restored) === JSON.stringify(source),
    };
  } finally {
    psql(adminUrl, `drop database if exists "${scratch}" with (force)`);
  }
  const rpoSeconds = Math.max(0, Math.round((Date.now() - new Date(backupAt).getTime()) / 1000));
  const report = {
    generated_at: new Date().toISOString(), started_at: started, fresh_backup: FRESH,
    dump: path.basename(dump), dump_bytes: dumpStat.size, backup_ms: backupMs,
    checksum_file: fs.existsSync(shaPath), checksum_ok: checksumOk, actual_sha256: actualSha,
    backup_at: backupAt, rpo_seconds: rpoSeconds, source_counts: source,
    restore, scratch_dropped: psql(adminUrl, `select count(*) from pg_database where datname='${scratch}'`).out === '0',
    pass: Boolean(checksumOk && restore?.counts_match && restore?.restored?.tables >= 20 && restore?.restored?.subjects === source.subjects),
  };
  await fsp.mkdir(path.dirname(OUT), { recursive: true });
  await fsp.writeFile(OUT, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
  console.log(`report: ${OUT}`);
  return report.pass ? 0 : 1;
}

main().then(async (code) => { await pool.end().catch(() => {}); process.exit(code); })
  .catch(async (e) => { console.error('restore-drill error:', e?.stack || e); await pool.end().catch(() => {}); process.exit(1); });
