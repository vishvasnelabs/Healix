#!/usr/bin/env node
// R4 side-effect / idempotency acceptance. Local-only; no GitHub deploy/PR calls.
//
// Verifies:
//  - idempotency once() replays without running the side effect twice
//  - legacy pipeline PR replay returns the stored PR without writing
//  - Temporal activity PR replay returns the stored PR without writing
//  - kill switch refuses branch/PR, rehearse, promote, rollback, task actions,
//    legacy worker claim/workTask, and raw Herald deploy/rollback
//  - duplicate webhook/outbox dedupe is covered by acceptance-reliability (B1)
//    and acceptance-durable (C4)

import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { q, pool } from '../src/db.mjs';
import { once, remember } from '../src/idempotency.mjs';
import { setWrites, writesOn } from '../src/writes.mjs';
import { patchIncident } from '../src/pipeline.mjs';
import {
  openPullRequest, rehearse, promoteDeployment, rollbackDeployment,
  taskBegin, taskStep, taskFinish,
} from '../src/activities/index.mjs';
import { deploy, rollback } from '../src/herald.mjs';
import { claim, workTask } from '../src/worker.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = path.join(ROOT, 'tests', 'eval', 'fixture-repo');
const STAMP = Date.now().toString(36) + '-' + crypto.randomBytes(2).toString('hex');
const SLUG = `sidefx-${STAMP}`;
let pass = 0, fail = 0;
const results = [];
const ok = (id, name, cond, detail = '') => {
  results.push({ id, name, pass: Boolean(cond), detail });
  if (cond) { pass++; console.log(`PASS  ${id} · ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`FAIL  ${id} · ${name}${detail ? ' — ' + detail : ''}`); }
};
const countDeployments = async () => Number((await q('select count(*)::int n from deployments')).rows[0].n);

async function main() {
  const writesBefore = await writesOn();
  const org = (await q('select id from orgs order by created_at limit 1')).rows[0];
  if (!org) throw new Error('no org row');
  const sid = (await q(`insert into subjects(org_id,slug,name,health_url,expect_status,tier,repo_path,confidence_floor,require_tests,test_cmds,deploy)
      values ($1,$2,'Side-effect probe fixture','http://127.0.0.1:3300/api/health',200,'T2',$3,0.55,false,'[]'::jsonb,$4) returning id`,
    [org.id, SLUG, FIXTURE, JSON.stringify({ target: 'local', target_dir: '/tmp/nonexistent-sidefx', start_cmd: 'true', port: 19999, health: 'http://127.0.0.1:19999/health' })])).rows[0].id;
  const subj = (await q('select * from subjects where id=$1', [sid])).rows[0];
  const detail = "Traceback (most recent call last):\n  File \"/app/app/ics.py\", line 3, in window_events\n    return [e for e in events if floor <= e.start <= ceiling]\nAttributeError: 'NoneType' object has no attribute 'start'";
  const hypothesis = {
    verdict: 'actionable', confidence: 0.8, floor: 0.55, cause: 'window_events() reads e.start on None',
    suspect: { file: 'app/ics.py', line: 3, symbol: 'window_events', kind: 'function' },
    evidence: [{ kind: 'frames', text: '1 stack frame(s) found' }],
  };
  const incs = [], taskIds = [], sideKeys = [];
  try {
    // 1. generic once replay
    const onceKey = `sidefx-once:${STAMP}`; sideKeys.push(onceKey);
    let runs = 0;
    const make = () => once(onceKey, 'test', { incidentId: null }, async () => { runs++; return { value: 42 }; });
    const a = await make(); const b = await make();
    ok('A1', 'once() executes the side effect once and replays the stored value',
      runs === 1 && a.replayed === false && b.replayed === true && b.value?.value === 42,
      `runs ${runs} · replay ${b.replayed}`);

    // 2. legacy pipeline PR replay
    const inc1 = (await q(`insert into incidents(subject_id,kind,severity,title,detail,fingerprint,tier,hypothesis)
        values ($1,'health','medium','Sidefx replay probe',$2,$3,'T2',$4) returning *`,
      [sid, detail, `sidefx-replay-${STAMP}`, JSON.stringify(hypothesis)])).rows[0];
    incs.push(inc1.id);
    const prKey = `pr:${inc1.id}`; sideKeys.push(prKey);
    await remember(prKey, 'pull_request', { ok: true, pr: { url: 'https://example.invalid/pr/1', number: 1 }, branch: 'swarm/incident-replay', staged: null, path: 'app/ics.py', explanation: 'stored replay' }, { incidentId: inc1.id });
    const depBefore = await countDeployments();
    const replay = await patchIncident(inc1.id);
    ok('B1', 'legacy pipeline PR replay returns stored PR without writing',
      replay.replayed === true && replay.pr?.number === 1 && (await countDeployments()) === depBefore,
      `status ${replay.status} · replayed ${replay.replayed} · pr #${replay.pr?.number}`);

    // 3. Temporal activity PR replay
    const replay2 = await openPullRequest({ incidentId: inc1.id, proposal: { path: 'app/ics.py', line: 3, before: 'x', after: 'y', explanation: 'x', strategy: 'recipe:python-none-list' }, warden: { changed: 2 }, verification: { commands: [] } });
    ok('B2', 'openPullRequest replay returns stored PR without GitHub write', replay2.replayed === true && replay2.pr?.number === 1,
      `replayed ${replay2.replayed} · pr #${replay2.pr?.number}`);

    // 4. kill switch refusal surface
    const taskRow = (await q(`insert into tasks(org_id,agent,title,detail,status) values ($1,'Orchestrator','Sidefx task','kill switch probe','open') returning *`, [org.id])).rows[0];
    taskIds.push(taskRow.id);
    const depId = crypto.randomUUID();
    const beforeRefusal = await countDeployments();
    await setWrites(false);
    try {
      const inc2 = (await q(`insert into incidents(subject_id,kind,severity,title,detail,fingerprint,tier,hypothesis)
          values ($1,'health','medium','Sidefx kill switch probe',$2,$3,'T2',$4) returning *`,
        [sid, detail, `sidefx-kill-${STAMP}`, JSON.stringify(hypothesis)])).rows[0];
      incs.push(inc2.id);
      const pipelineBlocked = await patchIncident(inc2.id);
      const openBlocked = await openPullRequest({ incidentId: inc2.id, proposal: { path: 'app/ics.py', line: 3, before: 'x', after: 'y', explanation: 'x', strategy: 'x' }, warden: { changed: 1 }, verification: { commands: [] } });
      const rehearseBlocked = await rehearse({ incidentId: inc2.id });
      const promoteBlocked = await promoteDeployment({ incidentId: inc2.id, deploymentId: depId });
      const rollbackBlocked = await rollbackDeployment({ incidentId: inc2.id, deploymentId: depId });
      const beginBlocked = await taskBegin({ taskId: taskRow.id });
      const stepBlocked = await taskStep({ taskId: taskRow.id, n: 1 });
      const finishBlocked = await taskFinish({ taskId: taskRow.id });
      let deployErr = null, rollbackErr = null;
      try { await deploy({ subject: subj, sha: 'deadbeef', branch: 'x' }); } catch (e) { deployErr = e; }
      try { await rollback(depId, 'probe'); } catch (e) { rollbackErr = e; }
      const legacyClaim = await claim();
      const legacyWork = await workTask(taskRow);
      const wroteTask = (await q('select status, result from tasks where id=$1', [taskRow.id])).rows[0];
      const taskSteps = Number((await q('select count(*)::int n from task_steps where task_id=$1', [taskRow.id])).rows[0].n);
      ok('C1', 'kill switch refuses pipeline, PR activity, rehearsal, promote and rollback',
        pipelineBlocked.status === 'refused' && openBlocked.ok === false && openBlocked.status === 'refused'
          && rehearseBlocked.staged?.status === 'refused' && promoteBlocked.status === 'refused' && rollbackBlocked.status === 'refused'
          && deployErr?.name === 'WritesDisabledError' && rollbackErr?.name === 'WritesDisabledError'
          && (await countDeployments()) === beforeRefusal,
        `pipeline ${pipelineBlocked.status} · PR ${openBlocked.status} · rehearse ${rehearseBlocked.staged?.status} · promote ${promoteBlocked.status} · rollback ${rollbackBlocked.status} · herald ${deployErr?.name}/${rollbackErr?.name}`);
      ok('C2', 'kill switch refuses Temporal and legacy task actions without side effects',
        beginBlocked.refused === true && stepBlocked.refused === true && finishBlocked.refused === true
          && legacyClaim === null && legacyWork.stopped === true && wroteTask.status === 'open' && !wroteTask.result && taskSteps === 0,
        `begin ${beginBlocked.refused} · step ${stepBlocked.refused} · finish ${finishBlocked.refused} · claim null ${legacyClaim === null} · work stopped ${legacyWork.stopped} · task ${wroteTask.status}`);
    } finally {
      await setWrites(writesBefore).catch(() => {});
    }
  } finally {
    await setWrites(writesBefore).catch(() => {});
    for (const id of taskIds) {
      await q('delete from task_steps where task_id=$1', [id]).catch(() => {});
      await q('delete from agent_messages where task_id=$1', [id]).catch(() => {});
      await q('delete from tasks where id=$1', [id]).catch(() => {});
    }
    for (const id of incs) {
      await q('delete from incident_steps where incident_id=$1', [id]).catch(() => {});
      await q('delete from runs where incident_id=$1', [id]).catch(() => {});
      await q('delete from incidents where id=$1', [id]).catch(() => {});
    }
    for (const key of sideKeys) await q('delete from side_effects where idempotency_key=$1', [key]).catch(() => {});
    await q('delete from side_effects where incident_id = any($1::uuid[])', [incs]).catch(() => {});
    await q('delete from side_effects where task_id = any($1::bigint[])', [taskIds]).catch(() => {});
    await q('delete from symbols where subject_id=$1', [sid]).catch(() => {});
    await q('delete from repo_files where subject_id=$1', [sid]).catch(() => {});
    await q('delete from index_runs where subject_id=$1', [sid]).catch(() => {});
    await q('delete from subjects where id=$1', [sid]).catch(() => {});
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  return fail === 0 ? 0 : 1;
}

main().then(async (code) => { await pool.end().catch(() => {}); process.exit(code); })
  .catch(async (e) => { console.error('side-effects acceptance error:', e?.stack || e); await pool.end().catch(() => {}); process.exit(2); });
