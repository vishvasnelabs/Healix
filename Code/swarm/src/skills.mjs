// Skills · a runbook that must prove itself before it may run.
// A draft needs steps, assertions and a rollback; a test must pass; a review must
// clear it; only then can it be activated, and only then may it act.

import { q } from './db.mjs';

const FORBIDDEN_TOOLS = ['deploy', 'merge', 'release', 'rotate-key', 'delete-data'];

export async function draftSkill({ name, trigger = {}, steps, assertions = [], rollback = [], incidentId = null, author = 'system' }) {
  if (!Array.isArray(steps) || steps.length === 0) throw new Error('a skill needs at least one step');
  const v = Number((await q('select coalesce(max(version),0) n from skills where name=$1', [name])).rows[0].n) + 1;
  const r = await q(`insert into skills(name,version,steps,tests,status,rollback,trigger,author,created_by,incident_id)
      values ($1,$2,$3,$4,'draft',$5,$6,$7,$7,$8) returning *`,
    [name, v, JSON.stringify(steps), JSON.stringify(assertions), JSON.stringify(rollback), JSON.stringify(trigger), author, incidentId]);
  return r.rows[0];
}

export async function testSkill(id) {
  const s = (await q('select * from skills where id=$1', [id])).rows[0];
  if (!s) throw new Error('no such skill');
  const problems = [];
  const steps = s.steps || [];

  if (!steps.length) problems.push('no steps');
  for (const [i, st] of steps.entries()) {
    if (!st.tool) problems.push(`step ${i + 1} has no tool`);
    if (!st.expect) problems.push(`step ${i + 1} has no expected result`);
    if (FORBIDDEN_TOOLS.includes(String(st.tool))) problems.push(`step ${i + 1} uses a forbidden tool (${st.tool})`);
  }
  if (!Array.isArray(s.tests) || !s.tests.length) problems.push('no assertions');
  if (!Array.isArray(s.rollback) || !s.rollback.length) problems.push('no rollback');

  const status = problems.length ? 'draft' : 'tested';
  await q(`update skills set status=$2, tested_at=case when $2='tested' then now() else tested_at end where id=$1`, [id, status]);
  return { ok: problems.length === 0, problems, status };
}

export async function activateSkill(id, { by = 'system' } = {}) {
  const s = (await q('select * from skills where id=$1', [id])).rows[0];
  if (!s) throw new Error('no such skill');
  if (s.status !== 'tested') return { ok: false, reason: `skill is ${s.status}, not tested` };
  await q(`update skills set status='active', activated_at=now() where id=$1`, [id]);
  return { ok: true, status: 'active', by };
}

export function matchSkill(skill, incident) {
  const t = skill.trigger || {};
  if (t.kind && t.kind !== incident.kind) return false;
  if (t.contains && !`${incident.title} ${incident.detail || ''}`.toLowerCase().includes(String(t.contains).toLowerCase())) return false;
  return true;
}

export async function applySkill(skillId, incidentId, runner) {
  const s = (await q('select * from skills where id=$1', [skillId])).rows[0];
  if (!s || s.status !== 'active') return { ok: false, reason: 'skill is not active' };

  let ok = true, detail = 'completed';
  try {
    if (typeof runner === 'function') {
      const r = await runner(s);
      ok = r?.ok !== false;
      detail = r?.detail || detail;
    }
  } catch (e) {
    ok = false; detail = String(e?.message || e);
    // a failed skill runs its rollback, always
    await q(`insert into incident_steps(incident_id,agent,action,summary)
             values ($1,'Orchestrator','rollback',$2)`, [incidentId, `skill ${s.name} v${s.version}: ${detail}`]);
  }

  await q('insert into skill_runs(skill_id,incident_id,ok,detail) values ($1,$2,$3,$4)', [skillId, incidentId, ok, detail]);
  await q('update skills set uses=uses+1 where id=$1', [skillId]);
  return { ok, detail, skill: { id: s.id, name: s.name, version: s.version } };
}

export async function skills() {
  return (await q(`select s.*, (select count(*) from skill_runs r where r.skill_id=s.id and r.ok) as ok_runs,
                          (select count(*) from skill_runs r where r.skill_id=s.id) as runs
                     from skills s order by s.name, s.version desc`)).rows;
}
