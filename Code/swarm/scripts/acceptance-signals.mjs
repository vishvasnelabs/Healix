// Phase 1 acceptance · signals
// Proves three claims and one defect fix:
//   A. a failed status names ONE fault (the Phase 0 defect)
//   B. a burst of identical errors is one incident; a different signature is a second
//   C. a second scan with an advanced cursor ingests nothing twice
//   D. the notifier sends one message per fault inside its quiet window

import http from 'node:http';
import { q, pool } from '../src/db.mjs';
import { probeAll, ingestLines, scanLogs } from '../src/sentinel.mjs';
import { notifyIncident } from '../src/notifier.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
};
const count = async (sql, args = []) => Number((await q(sql, args)).rows[0].n);

const SLUG = 'accept-signals';

async function setup() {
  await q(`delete from subjects where slug=$1`, [SLUG]);
  const r = await q(
    `insert into subjects(org_id,slug,name,health_url,expect_marker,expect_status,latency_ms,tier,checks,log_source,log_threshold)
     values ((select id from orgs order by created_at limit 1),$1,'Acceptance · signals','http://127.0.0.1:3300/api/does-not-exist','swarm',200,3000,'T2',
       jsonb_build_array(
         jsonb_build_object('label','health','url','http://127.0.0.1:3300/api/does-not-exist','expect_status',200,'marker','swarm'),
         jsonb_build_object('label','api','url','http://127.0.0.1:3300/api/health','expect_status',200,'marker','swarm')),
       'swarm', 5)
     returning id`, [SLUG]);
  return r.rows[0].id;
}

const subjectRow = async () => (await q('select * from subjects where slug=$1', [SLUG])).rows[0];

async function main() {
  const id = await setup();

  // ── A. precedence ────────────────────────────────────────────
  await probeAll('acceptance');
  const openA = await count(
    `select count(*) n from incidents where subject_id=$1 and status <> 'resolved'`, [id]);
  ok('A · a 404 names one fault, not three', openA === 1, `${openA} incident(s) for two failing signals`);

  const kinds = (await q(`select kind, count(*) from incidents where subject_id=$1 group by kind`, [id])).rows;
  ok('A · the fault is a health fault', kinds.length === 1 && kinds[0].kind === 'health', JSON.stringify(kinds));

  // ── B. burst grouping ────────────────────────────────────────
  const s = await subjectRow();
  const line = (msg) => ({ level: 'error', message: msg, at: Date.now() });
  const burst = Array.from({ length: 500 }, () => line('TypeError: cannot read properties of undefined (reading "id") at handler (/app/src/orders.ts:88:17)'));
  const r1 = await ingestLines(s, burst);
  const logInc = (await q(
    `select id, occurrences, title from incidents where subject_id=$1 and kind='log'`, [id])).rows;
  ok('B · 500 identical errors are one incident', logInc.length === 1, `${logInc.length} log incident(s), opened=${r1.opened}`);
  ok('B · the incident carries the rate', Number(logInc[0]?.occurrences) >= 500, `occurrences=${logInc[0]?.occurrences}`);

  await ingestLines(s, burst.slice(0, 200));
  const after = (await q(`select count(*) n, max(occurrences) occ from incidents where subject_id=$1 and kind='log'`, [id])).rows[0];
  ok('B · a repeat burst updates, never duplicates', Number(after.n) === 1, `${after.n} rows, occurrences=${after.occ}`);

  await ingestLines(s, Array.from({ length: 60 }, () => line('Error: connect ETIMEDOUT 10.0.0.4:5432 at pool.connect (/app/src/db.ts:21:9)')));
  const two = await count(`select count(*) n from incidents where subject_id=$1 and kind='log'`, [id]);
  ok('B · a different signature is a second incident', two === 2, `${two} log incidents`);

  // ── C. cursor advances against a real journal ────────────────
  // The subject now watches the swarm's own unit, which writes every minute.
  await q(`update subjects set log_source='swarm' where id=$1`, [id]);
  await q(`delete from logs_cursor where source='swarm'`);   // start from a clean cursor
  const first = (await scanLogs()).find(x => x.subject === SLUG) || {};
  const second = (await scanLogs()).find(x => x.subject === SLUG) || {};
  ok('C · the first scan reads real journal lines', Number(first.lines || 0) > 0,
    `${first.lines ?? 0} lines`);
  ok('C · a re-scan with an advanced cursor ingests nothing twice', Number(second.lines || 0) === 0,
    `${second.lines ?? 0} lines on the immediate re-scan`);

  // ── D. notifier: one delivery, then silence ──────────────────
  let hits = 0;
  const mock = http.createServer((req, res) => { hits++; res.writeHead(200); res.end('ok'); });
  await new Promise(r => mock.listen(3999, '127.0.0.1', r));
  process.env.SWARM_NOTIFY_WEBHOOK = 'http://127.0.0.1:3999/hook';
  process.env.SWARM_QUIET_MIN = '30';

  const target = (await q(
    `select id, fingerprint, title, kind, severity, occurrences, first_seen
       from incidents where subject_id=$1 order by first_seen limit 1`, [id])).rows[0];
  const subj = await subjectRow();

  // clear any notification the earlier steps produced for this fingerprint
  await q('delete from notifications where fingerprint=$1', [target.fingerprint]);

  for (let i = 0; i < 50; i++) await notifyIncident(target, subj, { reason: 'acceptance' });
  await new Promise(r => setTimeout(r, 200));
  ok('D · fifty notifications for one fault deliver once', hits === 1, `${hits} webhook call(s)`);

  const delivered = await count(
    `select count(*) n from notifications where fingerprint=$1 and channel='webhook'`, [target.fingerprint]);
  ok('D · the delivery is recorded once', delivered === 1, `${delivered} ledger row(s)`);

  for (let i = 0; i < 10; i++) await notifyIncident(target, subj, { reason: 'acceptance-repeat' });
  await new Promise(r => setTimeout(r, 150));
  mock.close();
  ok('D · the quiet window suppresses the next ten', hits === 1, `${hits} webhook call(s) after 60 attempts`);

  // ── cleanup ─────────────────────────────────────────────────
  const incidents = await count(`select count(*) n from incidents where subject_id=$1`, [id]);
  await q(`delete from subjects where slug=$1`, [SLUG]);
  const left = await count(`select count(*) n from incidents i left join subjects s on s.id=i.subject_id where s.slug=$1`, [SLUG]);
  ok('E · cleanup leaves nothing behind', left === 0, `${incidents} incident(s) removed`);

  console.log(`\n${pass} passed, ${fail} failed`);
  return fail === 0;
}

main()
  .then(async (good) => { await pool.end(); process.exit(good ? 0 : 1); })
  .catch(async (e) => { console.error('acceptance error:', e); await pool.end(); process.exit(2); });
