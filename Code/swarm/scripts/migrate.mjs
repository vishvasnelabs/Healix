#!/usr/bin/env node
// Tracked SQL migration runner (HX-06).
//
//   node scripts/migrate.mjs                    apply every unapplied migration
//   node scripts/migrate.mjs --status           list applied / pending
//   node scripts/migrate.mjs --baseline-through 013
//                                               mark files up to 013 as applied
//                                               (for a database built before
//                                               the runner existed), then apply
//                                               anything newer
//
// Each migration runs in its own transaction together with its row in
// schema_migrations; a changed checksum is an error, never a silent re-run.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { databaseUrl } from '../src/secrets.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS = path.resolve(__dirname, '..', 'db', 'migrations');
const args = process.argv.slice(2);

const conn = process.env.DATABASE_URL || databaseUrl();
if (!conn) {
  console.error('migrate: DATABASE_URL is not set (environment or secret file)');
  process.exit(2);
}

let baselineThrough = null;
const bi = args.indexOf('--baseline-through');
if (bi !== -1) baselineThrough = args[bi + 1] || args[bi].split('=')[1] || null;
const statusOnly = args.includes('--status');

const client = new pg.Client({ connectionString: conn });
await client.connect();

try {
  await client.query(`create table if not exists schema_migrations (
    version    text primary key,
    checksum   text not null,
    applied_at timestamptz not null default now()
  )`);

  const files = fs.readdirSync(MIGRATIONS).filter(f => f.endsWith('.sql')).sort();
  const appliedRows = (await client.query('select version, checksum, applied_at from schema_migrations order by version')).rows;
  const applied = new Map(appliedRows.map(r => [r.version, r]));

  if (statusOnly) {
    for (const file of files) {
      const version = file.replace(/\.sql$/, '');
      const row = applied.get(version);
      console.log(`${row ? 'applied ' : 'pending '} ${version}${row ? `  (${new Date(row.applied_at).toISOString()})` : ''}`);
    }
    process.exit(0);
  }

  let ran = 0, skipped = 0, baselined = 0;
  for (const file of files) {
    const version = file.replace(/\.sql$/, '');
    const sql = fs.readFileSync(path.join(MIGRATIONS, file), 'utf8');
    const checksum = crypto.createHash('sha256').update(sql).digest('hex');
    const existing = applied.get(version);
    if (existing) {
      if (existing.checksum !== checksum) {
        console.error(`migrate: ${version} changed after it was applied (checksum mismatch) — refusing to continue`);
        process.exitCode = 1;
        break;
      }
      skipped++;
      continue;
    }
    if (baselineThrough && version.slice(0, 3) <= String(baselineThrough).slice(0, 3)) {
      await client.query('insert into schema_migrations(version, checksum) values ($1,$2)', [version, checksum]);
      baselined++;
      console.log(`baseline ${version}`);
      continue;
    }
    try {
      await client.query('begin');
      await client.query(sql);
      await client.query('insert into schema_migrations(version, checksum) values ($1,$2)', [version, checksum]);
      await client.query('commit');
      ran++;
      console.log(`applied  ${version}`);
    } catch (e) {
      await client.query('rollback').catch(() => {});
      console.error(`migrate: ${version} failed: ${e.message}`);
      process.exitCode = 1;
      break;
    }
  }
  if (!process.exitCode) {
    console.log(`migrations: ${ran} applied, ${skipped} already present${baselined ? `, ${baselined} baselined` : ''}`);
  }
} finally {
  await client.end().catch(() => {});
}
