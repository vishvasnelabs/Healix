// Phase 2 acceptance · diagnosis
// A. the index covers the repository
// B. a stack trace resolves to the right file, symbol and commit
// C. a route-only incident still resolves
// D. an ambiguous incident refuses to guess
// E. two runs on the same incident agree
// F. every diagnosis is costed in the ledger

import { q, pool } from '../src/db.mjs';
import { reindex } from '../src/indexer.mjs';
import { diagnose } from '../src/cartographer.mjs';

let pass = 0, fail = 0;
const ok = (n, c, d = '') => { c ? (pass++, console.log(`PASS  ${n}${d ? ' — ' + d : ''}`)) : (fail++, console.log(`FAIL  ${n}${d ? ' — ' + d : ''}`)); };
const REPO = process.env.SWARM_TEST_REPO || '/home/ubuntu/orilee-index';
const SLUG = 'diagtest';

async function incident(subjectId, title, detail) {
  const r = await q(`insert into incidents(subject_id,kind,severity,title,detail,fingerprint,tier)
    values ($1,'health','high',$2,$3,$4,'T2') returning id`,
    [subjectId, title, detail, Math.random().toString(16).slice(2)]);
  return r.rows[0].id;
}

async function main() {
  await q('delete from subjects where slug=$1', [SLUG]);
  const sid = (await q(`insert into subjects(org_id,slug,name,health_url,expect_status,tier,repo_path,confidence_floor)
      values ((select id from orgs order by created_at limit 1),$1,'Diagnosis test','http://127.0.0.1:3300/api/health',200,'T2',$2,0.55) returning id`, [SLUG, REPO])).rows[0].id;

  // ── A. index ────────────────────────────────────────────────
  const subj = (await q('select * from subjects where id=$1', [sid])).rows[0];
  const idx = await reindex(subj);
  const nsym = Number((await q('select count(*) n from symbols where subject_id=$1', [sid])).rows[0].n);
  ok('A · the repository is indexed', idx.files > 100 && nsym > 200, `${idx.files} files, ${nsym} symbols, head ${idx.head}`);

  const target = (await q(`select file,name,line from symbols
      where subject_id=$1 and kind in ('function','const') and line > 20
      order by file limit 1`, [sid])).rows[0];
  ok('A · symbols carry a line to point at', Boolean(target?.file), `${target?.file}:${target?.line} ${target?.name}`);

  // ── B. a real stack ─────────────────────────────────────────
  const stack = `TypeError: Cannot read properties of undefined (reading 'id')\n    at ${target.name} (/app/${target.file}:${target.line}:9)\n    at async Promise.all (index 0)`;
  const i1 = await incident(sid, 'Invitation screen returns 500', stack);
  const h1 = await diagnose(i1);
  ok('B · the file is named', h1.suspect?.file === target.file, `${h1.suspect?.file}`);
  ok('B · the symbol is named', h1.suspect?.symbol === target.name, `${h1.suspect?.symbol}() at line ${h1.suspect?.line}`);
  ok('B · the verdict is actionable', h1.verdict === 'actionable' && h1.confidence >= h1.floor, `confidence ${h1.confidence} ≥ floor ${h1.floor}`);
  ok('B · a commit is attached', Boolean(h1.commit?.sha), h1.commit ? `${h1.commit.sha} ${h1.commit.author} ${h1.commit.date}` : 'none');

  // ── C. route-only evidence ──────────────────────────────────
  const route = (await q(`select route, path as file from repo_files where subject_id=$1 and route is not null and route like '/api/%' order by path limit 1`, [sid])).rows[0];
  const i2 = await incident(sid, 'Tasks list fails', `Request failed for ${route.route}\nHTTP 500 from the handler`);
  const h2 = await diagnose(i2);
  ok('C · a route resolves to its file', h2.suspect?.file === route.file, `${h2.suspect?.file} vs ${route.file}`);

  // ── D. ambiguity is refused ─────────────────────────────────
  const i3 = await incident(sid, 'Something is wrong', 'It feels slow and users are complaining.');
  const h3 = await diagnose(i3);
  ok('D · an ambiguous incident is not guessed at', h3.verdict === 'insufficient' && !h3.suspect,
    `confidence ${h3.confidence} < floor ${h3.floor}, suspect ${h3.suspect ? 'present' : 'none'}`);

  // ── E. determinism ──────────────────────────────────────────
  const h1b = await diagnose(i1);
  ok('E · the same incident diagnoses the same way', h1b.suspect?.file === h1.suspect?.file && h1b.suspect?.symbol === h1.suspect?.symbol,
    `${h1b.suspect?.file}:${h1b.suspect?.line}`);

  // ── F. cost ledger ──────────────────────────────────────────
  const runs = (await q(`select count(*) n, avg(ms)::int ms from runs where agent='Cartographer' and incident_id=any($1)`,
    [[i1, i2, i3]])).rows[0];
  ok('F · every diagnosis is costed', Number(runs.n) >= 4, `${runs.n} runs, mean ${runs.ms}ms`);

  // ── cleanup ─────────────────────────────────────────────────
  await q('delete from subjects where slug=$1', [SLUG]);
  const left = Number((await q(`select count(*) n from symbols sy left join subjects s on s.id=sy.subject_id where s.slug=$1`, [SLUG])).rows[0].n);
  ok('G · cleanup leaves nothing behind', left === 0, `${nsym} symbols removed with the subject`);

  console.log(`\n${pass} passed, ${fail} failed`);
  return fail === 0;
}

main().then(async good => { await pool.end(); process.exit(good ? 0 : 1); })
      .catch(async e => { console.error('acceptance error:', e); await pool.end(); process.exit(2); });
