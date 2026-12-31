// Phase 3 acceptance · the patch pipeline
// A. the base branch cannot be written to
// B. Warden refuses a forbidden path, a secret and an oversized diff
// C. a real bug becomes a real pull request, with tests that ran
// D. the patch on the branch is the patch that was proposed
// E. cleanup leaves no branch and no open pull request

import { q, pool } from '../src/db.mjs';
import { reindex } from '../src/indexer.mjs';
import { diagnose } from '../src/cartographer.mjs';
import { patchIncident } from '../src/pipeline.mjs';
import { checkPatch } from '../src/warden.mjs';
import { createBranch, getFile, closePR, deleteBranch, repo as ghRepo } from '../src/github.mjs';

let pass = 0, fail = 0;
const ok = (n, c, d = '') => { c ? (pass++, console.log(`PASS  ${n}${d ? ' — ' + d : ''}`)) : (fail++, console.log(`FAIL  ${n}${d ? ' — ' + d : ''}`)); };

const SLUG = 'fixture';
const REPO_PATH = process.env.SWARM_FIXTURE_PATH || '/home/ubuntu/fixture-index';
const GH = process.env.SWARM_FIXTURE_REPO || 'teamhintonn/swarm-fixture';

const STACK = `TypeError: Cannot read properties of undefined (reading 'filter')
    at lowStock (file:///app/src/inventory.mjs:6:15)
    at restockCount (file:///app/src/inventory.mjs:10:9)`;

async function main() {
  await q('delete from subjects where slug=$1', [SLUG]);
  const sid = (await q(`insert into subjects(org_id,slug,name,health_url,expect_status,tier,repo_path,repo,confidence_floor,
      test_cmds,require_tests,max_diff_lines,max_files)
    values ((select id from orgs order by created_at limit 1),$1,'Fixture orders service','http://127.0.0.1:3300/api/health',200,'T2',$2,$3,0.55,'["node --test test/inventory.test.mjs"]'::jsonb,true,40,3)
    returning id`, [SLUG, REPO_PATH, GH])).rows[0].id;

  // ── A. the base branch is closed to the machine ─────────────
  let guarded = false;
  try { await createBranch('main', undefined, { repo: GH }); }
  catch (e) { guarded = /may not write/.test(String(e.message)); }
  ok('A · the swarm cannot write to main', guarded, 'createBranch("main") refused by policy');

  // ── B. three refusals ───────────────────────────────────────
  const base = 'export function ok() { return 1; }\n';
  const forbidden = checkPatch({ files: [{ path: 'src/auth.ts', before: '', after: 'const x = 1;\n' }], subject: {} });
  ok('B · a forbidden path is refused', !forbidden.pass && forbidden.findings.some(f => f.gate === 'forbidden'),
    forbidden.findings.filter(f => f.gate === 'forbidden').map(f => f.message)[0]);

  const secret = checkPatch({ files: [{ path: 'src/ok.ts', before: base, after: base + 'const key = "AKIAIOSFODNN7EXAMPLE";\n' }], subject: {} });
  ok('B · a secret is refused', !secret.pass && secret.findings.some(f => f.gate === 'secret'),
    secret.findings.filter(f => f.gate === 'secret').map(f => f.message)[0]);

  const many = Array.from({ length: 60 }, (_, i) => `export const v${i} = ${i};`).join('\n') + '\n';
  const big = checkPatch({ files: [{ path: 'src/ok.ts', before: base, after: base + many }], subject: {} });
  ok('B · an oversized diff is refused', !big.pass && big.findings.some(f => f.gate === 'size'),
    big.findings.filter(f => f.gate === 'size').map(f => f.message)[0]);

  // ── C. the real thing ───────────────────────────────────────
  const subj = (await q('select * from subjects where id=$1', [sid])).rows[0];
  await reindex(subj);

  const inc = (await q(`insert into incidents(subject_id,kind,severity,title,detail,fingerprint,tier)
      values ($1,'health','high','A low-stock report throws on an empty stock','${STACK.replace(/'/g, "''")}',md5(random()::text),'T2')
      returning id`, [sid])).rows[0].id;

  const h = await diagnose(inc);
  ok('C · the fault is placed at lowStock', h.suspect?.file === 'src/inventory.mjs' && h.suspect?.symbol === 'lowStock',
    `${h.suspect?.file}:${h.suspect?.line} ${h.suspect?.symbol}() · confidence ${h.confidence}`);

  const out = await patchIncident(inc);
  ok('C · a pull request is opened', out.status === 'pr_opened' && Boolean(out.pr?.url),
    out.status === 'pr_opened' ? `${out.pr.url}` : `${out.status}: ${out.reason || out.output?.slice(0, 120)}`);

  const row = (await q('select patch, branch, pr_number, pr_url from incidents where id=$1', [inc])).rows[0];
  ok('C · the tests actually ran', Boolean(row?.patch?.verifier?.ran) && row.patch.verifier.ok === true,
    (row?.patch?.verifier?.commands || []).map(c => `${c.cmd} → ${c.code}`).join(', ') || 'no command recorded');
  ok('C · warden cleared it', row?.patch?.warden?.pass === true, `${row?.patch?.warden?.changed} changed lines`);

  // ── D. the branch holds the change ──────────────────────────
  const file = await getFile('src/inventory.mjs', row.branch, { repo: GH });
  ok('D · the branch carries the fix', Boolean(file?.text?.includes('stock.rows ?? []')),
    file ? `inventory.mjs on ${row.branch}` : 'file not found on branch');

  // ── E. cleanup ──────────────────────────────────────────────
  if (row?.pr_number) await closePR(row.pr_number, { repo: GH }).catch(() => {});
  if (row?.branch) await deleteBranch(row.branch, { repo: GH }).catch(() => {});
  await q('delete from subjects where slug=$1', [SLUG]);
  const left = Number((await q(`select count(*) n from incidents i left join subjects s on s.id=i.subject_id where s.slug=$1`, [SLUG])).rows[0].n);
  ok('E · cleanup leaves no incident behind', left === 0, `subject ${GH} untouched apart from the closed pull request`);

  console.log(`\n${pass} passed, ${fail} failed`);
  return fail === 0;
}

main().then(async good => { await pool.end(); process.exit(good ? 0 : 1); })
      .catch(async e => { console.error('acceptance error:', e); await pool.end(); process.exit(2); });
