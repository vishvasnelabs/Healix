// Phase 5 acceptance · orchestration, the factory and skills
// A. illegal transitions are refused and recorded
// B. a guard that fails stops the transition
// C. a plan that cannot fit the budget does not start
// D. a specialist is created at T0 and earns T1 on measured accuracy
// E. an agent that keeps being wrong is retired
// F. spawn depth is capped
// G. a skill cannot activate without a rollback, then can once it has one
// H. the kill switch stops writes before a branch exists
// I. one incident runs end to end through the orchestrator

import { q, pool } from '../src/db.mjs';
import { transition } from '../src/state.mjs';
import { createAgent, recordOutcome } from '../src/factory.mjs';
import { draftSkill, testSkill, activateSkill, skills as listSkills } from '../src/skills.mjs';
import { run as runIncident, plan } from '../src/orchestrator.mjs';
import { closePR, deleteBranch } from '../src/github.mjs';

let pass = 0, fail = 0;
const ok = (n, c, d = '') => { c ? (pass++, console.log(`PASS  ${n}${d ? ' — ' + d : ''}`)) : (fail++, console.log(`FAIL  ${n}${d ? ' — ' + d : ''}`)); };
const SLUG = 'orders-fixture';
const GH = process.env.SWARM_FIXTURE_REPO || 'teamhintonn/swarm-fixture';
const STACK = `TypeError: Cannot read properties of undefined (reading 'filter')
    at lowStock (file:///app/src/inventory.mjs:6:15)
    at restockCount (file:///app/src/inventory.mjs:10:9)`;

async function incident(subjectId, title, detail, kind = 'health') {
  return (await q(`insert into incidents(subject_id,kind,severity,title,detail,fingerprint,tier)
    values ($1,$2,'high',$3,$4,md5(random()::text),'T2') returning id`, [subjectId, kind, title, detail])).rows[0].id;
}

async function main() {
  await q(`delete from skill_runs where skill_id in (select id from skills where name like 'test-%')`);
  await q(`delete from skills where name like 'test-%'`);
  await q(`delete from agents where name like 'test-%'`);

  const subj = (await q('select * from subjects where slug=$1', [SLUG])).rows[0];
  if (!subj) { console.error('subject missing'); process.exit(2); }

  // ── A. illegal transition ───────────────────────────────────
  const i1 = await incident(subj.id, 'Nothing yet', 'waiting', 'health');
  const bad = await transition(i1, 'staged');
  ok('A · an illegal transition is refused', !bad.ok && /not a legal transition/.test(bad.reason), bad.reason);

  // ── B. a guard that fails ───────────────────────────────────
  const g1 = await transition(i1, 'diagnosing');
  const g2 = await transition(i1, 'patching');
  ok('B · patching without an actionable diagnosis is refused', g1.ok && !g2.ok && /no hypothesis/.test(g2.reason), g2.reason);

  // ── C. budget ───────────────────────────────────────────────
  const i2 = await incident(subj.id, 'Budget test', 'filler', 'health');
  for (let i = 0; i < 25; i++)
    await q(`insert into incident_steps(incident_id,agent,action,summary) values ($1,'Tester','filler',$2)`, [i2, `step ${i}`]);
  const b = await runIncident(i2);
  const st = (await q('select status, needs_human from incidents where id=$1', [i2])).rows[0];
  ok('C · a plan that cannot fit the budget does not start',
    b.status === 'budget_exhausted' && st.status === 'needs_human', `${b.spent}/${b.maxSteps} steps · ${st.needs_human}`);

  // ── D. the factory, and promotion on accuracy ───────────────
  const mk = await createAgent({ name: 'test-specialist-promote', persona: 'test', purpose: 'test', tools: ['read-logs'], faultClass: 'test-class' });
  ok('D · a new specialist starts at T0 on probation',
    mk.created && mk.agent.tier === 'T0' && mk.agent.status === 'probation' && mk.agent.probation === 10,
    `${mk.agent.tier} · ${mk.agent.status} · probation ${mk.agent.probation}`);

  let promoted = null;
  for (let i = 0; i < 10; i++) promoted = await recordOutcome('test-specialist-promote', { correct: true });
  ok('D · ten correct outcomes promote it to T1', promoted.tier === 'T1' && promoted.status === 'active',
    `${promoted.correct}/${promoted.runs} · accuracy ${promoted.accuracy} · ${promoted.tier}`);

  // ── E. retirement ───────────────────────────────────────────
  await createAgent({ name: 'test-specialist-retire', persona: 'test', purpose: 'test', tools: [], faultClass: 'test-class-2' });
  let retired = null;
  for (let i = 0; i < 20; i++) retired = await recordOutcome('test-specialist-retire', { correct: i < 8 });
  ok('E · an agent below 70% over twenty runs is retired',
    retired.status === 'retired', `${retired.correct}/${retired.runs} · accuracy ${retired.accuracy} · ${retired.status}`);

  // ── F. spawn depth ──────────────────────────────────────────
  const p1 = (await createAgent({ name: 'test-depth-1', persona: 't', purpose: 't' })).agent;
  const p2 = (await createAgent({ name: 'test-depth-2', persona: 't', purpose: 't', parent: p1 })).agent;
  const p3 = (await createAgent({ name: 'test-depth-3', persona: 't', purpose: 't', parent: p2 })).agent;
  let depthErr = '';
  try { await createAgent({ name: 'test-depth-4', persona: 't', purpose: 't', parent: p3 }); }
  catch (e) { depthErr = e.message; }
  ok('F · spawn depth is capped at two', /exceeds the ceiling/.test(depthErr), depthErr || 'no error');

  // ── G. skills ───────────────────────────────────────────────
  const sk = await draftSkill({
    name: 'test-optional-array', trigger: { kind: 'health', contains: 'no items' },
    steps: [{ tool: 'read-repository', expect: 'suspect file read' }, { tool: 'propose-patch', expect: 'one-line guard' }],
    assertions: ['tests pass'], rollback: [], incidentId: i1,
  });
  const t1 = await testSkill(sk.id);
  const act1 = t1.ok ? await activateSkill(sk.id) : { ok: false, reason: 'test failed' };
  ok('G · a skill without a rollback cannot activate',
    !t1.ok && t1.problems.some(p => /rollback/.test(p)) && !act1.ok, t1.problems.join('; '));

  const sk2 = await draftSkill({
    name: 'test-optional-array-rollback', trigger: { kind: 'health', contains: 'no items' },
    steps: [{ tool: 'read-repository', expect: 'suspect file read' }, { tool: 'propose-patch', expect: 'one-line guard' }],
    assertions: ['tests pass'], rollback: ['restore the original line'], incidentId: i1,
  });
  const t2 = await testSkill(sk2.id);
  const act2 = await activateSkill(sk2.id);
  ok('G · with a rollback and a test it becomes active', t2.ok && act2.ok, `${t2.status} → ${act2.status}`);

  const deployStep = await draftSkill({
    name: 'test-forbidden-step', steps: [{ tool: 'deploy', expect: 'ship it' }],
    assertions: ['x'], rollback: ['y'],
  });
  const t3 = await testSkill(deployStep.id);
  ok('G · a skill cannot author a deploy step', !t3.ok && t3.problems.some(p => /forbidden tool/.test(p)), t3.problems.join('; '));

  // ── H. the kill switch ──────────────────────────────────────
  const i3 = await incident(subj.id, 'Kill switch test', STACK);
  const before = Number((await q(`select count(*) n from deployments`)).rows[0].n);
  process.env.SWARM_WRITES = '0';
  const k = await runIncident(i3);
  process.env.SWARM_WRITES = '1';
  const after = Number((await q(`select count(*) n from deployments`)).rows[0].n);
  ok('H · the kill switch stops writes before a branch exists',
    k.status === 'refused' && before === after, `${k.status} · deployments ${before} → ${after}`);

  // ── I. one incident, end to end ─────────────────────────────
  const i4 = await incident(subj.id, 'A low-stock report throws on an empty stock', STACK);
  const p = await plan(i4);
  const out = await runIncident(i4);
  const row = (await q('select status, pr_number, branch, plan from incidents where id=$1', [i4])).rows[0];
  ok('I · the orchestrator plans and runs the chain', p.steps.length >= 2 && ['staged', 'pr_opened'].includes(out.status),
    `${p.steps.map(s => s.agent).join(' → ')} · ${out.status}`);
  ok('I · the incident advances through the state machine', row.status === 'staged' || row.status === 'verifying',
    `status ${row.status} · PR #${row.pr_number}`);

  // cleanup
  if (row?.pr_number) await closePR(row.pr_number, { repo: GH }).catch(() => {});
  if (row?.branch) await deleteBranch(row.branch, { repo: GH }).catch(() => {});
  await q(`delete from skill_runs where skill_id in (select id from skills where name like 'test-%')`);
  await q(`delete from skills where name like 'test-%'`);
  await q(`delete from agents where name like 'test-%'`);
  await q(`delete from incidents where id = any($1::uuid[])`, [[i1, i2, i3, i4]]);

  const left = Number((await q(`select count(*) n from agents where name like 'test-%'`)).rows[0].n);
  ok('J · cleanup leaves no test agents', left === 0, 'test-* removed');

  console.log(`\n${pass} passed, ${fail} failed`);
  return fail === 0;
}

main().then(async g => { await pool.end(); process.exit(g ? 0 : 1); })
      .catch(async e => { console.error('acceptance error:', e); await pool.end(); process.exit(2); });
