// Logs · journal reader with a durable cursor.
// A restart must neither replay old lines nor skip new ones, so the cursor
// lives in Postgres, not in the process.

import { execFile } from 'node:child_process';
import { q } from './db.mjs';
import { classify } from './tracer.mjs';

const LEVELS = { '0': 'emerg', '1': 'alert', '2': 'crit', '3': 'error', '4': 'warning' };

export function levelOf(priority) {
  const p = String(priority ?? '');
  return LEVELS[p] || (Number(p) <= 3 ? 'error' : Number(p) === 4 ? 'warning' : 'info');
}

export async function getCursor(source) {
  const r = await q('select cursor from logs_cursor where source=$1', [source]);
  return r.rows[0]?.cursor || null;
}

export async function setCursor(source, cursor) {
  if (!cursor) return;
  await q(`insert into logs_cursor(source,cursor,updated_at) values ($1,$2,now())
           on conflict (source) do update set cursor=excluded.cursor, updated_at=now()`,
    [source, cursor]);
}

function run(args) {
  return new Promise((ok) => {
    execFile('journalctl', args, { maxBuffer: 16 * 1024 * 1024, timeout: 15000 },
      (err, stdout) => ok({ err, stdout: stdout || '' }));
  });
}

// Read new lines for a unit. Returns parsed entries plus the last cursor seen.
export async function readJournal(unit, cursor, { limit = 500, canRun = true } = {}) {
  if (!canRun) return { entries: [], cursor, unavailable: true };
  const args = ['-o', 'json', '--no-pager', '-n', String(limit)];
  if (cursor) args.push('--after-cursor', cursor);
  else args.push('--since', '-20min');
  if (unit) args.push('-u', unit);

  const { err, stdout } = await run(args);
  if (err) return { entries: [], cursor, unavailable: true, error: String(err.message || err) };

  const entries = [];
  let last = cursor;
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue;
    let j;
    try { j = JSON.parse(line); } catch { continue; }
    last = j.__CURSOR || last;
    entries.push({
      cursor: j.__CURSOR,
      level: classify(j.PRIORITY, j.MESSAGE),
      message: j.MESSAGE ?? '',
      unit: j._SYSTEMD_UNIT || j.SYSLOG_IDENTIFIER || unit || '',
      at: j.__REALTIME_TIMESTAMP ? Number(j.__REALTIME_TIMESTAMP) / 1000 : Date.now(),
    });
  }
  return { entries, cursor: last };
}
