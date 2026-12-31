// Orchestrator · it decides who works on an incident, in what order, inside a
// budget, and it is the only place that decides. It never calls a tool itself:
// every action is a named step handed to a specialist, and every step is written
// down before it happens.

import { q } from './db.mjs';
import { transition } from './state.mjs';
import { diagnose } from './cartographer.mjs';
import { patchIncident } from './pipeline.mjs';
import { writesOn } from './writes.mjs';
import { ensureSpecialist, roster } from './factory.mjs';
import { skills, matchSkill, applySkill } from './skills.mjs';

export const writesAllowed = () => process.env.SWARM_WRITES !== '0';
const step = (id, agent, action, summary, payload) =>
  q(`insert into incident_steps(incident_id,agent,action,summary,payload) values ($1,$2,$3,$4,$5)`,
    [id, agent, action, summary, payload ? JSON.stringify(payload) : null]);

const load = async (id) => (await q(
  `select i.*, s.slug, s.name as subject_name, s.repo, s.deploy, s.tier as subject_tier
     from incidents i join subjects s on s.id=i.subject_id where i.id=$1`, [id])).rows[0];

export async function plan(incidentId) {
  const inc = await load(incidentId);
  if (!inc) throw new Error('no such incident');
  const maxSteps = Number(process.env.SWARM_MAX_STEPS || 24);
  const spent = Number((await q('select count(*) n from incident_steps where incident_id=$1', [incidentId])).rows[0].n);

  const steps = [];
  if (!inc.hypothesis) steps.push({ agent: 'Cartographer', action: 'diagnose', why: 'no hypothesis yet' });
  else if (inc.hypothesis.verdict === 'actionable') steps.push({ agent: 'Surgeon', action: 'patch', why: 'cause is actionable' });
  else steps.push({ agent: 'Orchestrator', action: 'needs_human', why: `diagnosis is ${inc.hypothesis.verdict}` });

  if (inc.deploy) steps.push({ agent: 'Herald', action: 'stage', why: 'a rehearsal machine is configured' });

  const plan = {
    created_at: new Date().toISOString(),
    steps,
    budget: { max_steps: maxSteps, spent, remaining: Math.max(0, maxSteps - spent), writes: writesAllowed() },
  };
  await q('update incidents set plan=$2, budget=$3 where id=$1',
    [incidentId, JSON.stringify(plan), JSON.stringify(plan.budget)]);
  await step(incidentId, 'Orchestrator', 'plan', steps.map(s => s.agent).join(' → '), plan);
  return plan;
}

export async function run(incidentId) {
  const inc0 = await load(incidentId);
  if (!inc0) throw new Error('no such incident');

  // budget first: a plan that cannot fit does not start
  const maxSteps = Number(process.env.SWARM_MAX_STEPS || 24);
  const spent = Number((await q('select count(*) n from incident_steps where incident_id=$1', [incidentId])).rows[0].n);
  if (spent >= maxSteps) {
    await q(`update incidents set needs_human=$2, status='needs_human' where id=$1`,
      [incidentId, `step ceiling reached (${spent}/${maxSteps})`]);
    await step(incidentId, 'Orchestrator', 'dead-letter', 'step ceiling reached', { spent, maxSteps });
    return { status: 'budget_exhausted', spent, maxSteps };
  }

  const planObj = await plan(incidentId);

  // a fault class with no specialist gets one, at T0
  let specialist = null;
  if (inc0.kind === 'log') {
    const sig = (inc0.detail || '').match(/Signature ([0-9a-f]{8})/)?.[1] || 'unclassified';
    const mk = await ensureSpecialist({ faultClass: `log-${sig}`, incidentId, description: 'reads a log signature and proposes the smallest guard' });
    specialist = mk.agent;
    if (mk.created) await step(incidentId, 'Orchestrator', 'created-agent', `${mk.agent.name} at T0 on probation`);
  }

  // a matching active skill runs before the Surgeon improvises
  const active = (await skills()).filter(s => s.status === 'active' && matchSkill(s, inc0));
  let skillResult = null;
  if (active.length) {
    skillResult = await applySkill(active[0].id, incidentId, async (sk) => {
      await step(incidentId, 'Orchestrator', 'skill', `${sk.name} v${sk.version} matched`);
      return { ok: true, detail: `applied ${sk.name}` };
    });
  }

  // diagnose
  const t1 = await transition(incidentId, 'diagnosing', { agent: 'Orchestrator' });
  if (!t1.ok) return { status: 'refused', reason: t1.reason };
  const h = await diagnose(incidentId);

  if (h.verdict !== 'actionable') {
    await transition(incidentId, 'needs_human', { agent: 'Orchestrator', note: `diagnosis ${h.verdict} at ${h.confidence}` });
    return { status: 'needs_human', confidence: h.confidence, reason: h.verdict,
             specialist: specialist?.name || null, plan: planObj };
  }

  if (!(await writesOn())) {
    await q(`update incidents set needs_human=$2 where id=$1`, [incidentId, 'kill switch is on']);
    await step(incidentId, 'Orchestrator', 'refused', 'kill switch is on; no branch was written');
    return { status: 'refused', reason: 'kill switch is on' };
  }

  const t2 = await transition(incidentId, 'patching', { agent: 'Orchestrator' });
  if (!t2.ok) return { status: 'refused', reason: t2.reason };

  const out = await patchIncident(incidentId);

  if (out.status === 'staged' || out.status === 'pr_opened') {
    await transition(incidentId, 'verifying', { agent: 'Orchestrator' });
    if (out.status === 'staged') await transition(incidentId, 'staged', { agent: 'Orchestrator' });
    if (specialist) await step(incidentId, 'Orchestrator', 'specialist-outcome',
      `${specialist.name} produced ${out.status === 'staged' ? 'a staged fix' : 'a pull request'}`, { specialist: specialist.name });
  } else {
    await transition(incidentId, 'needs_human', { agent: 'Orchestrator', note: out.reason || out.status });
  }

  return { status: out.status, plan: planObj, skill: skillResult, specialist: specialist?.name || null,
           pr: out.pr || null, staged: out.staged || null };
}

export async function swarmView() {
  const agents = await roster();
  const counts = (await q(`select status, count(*) n from incidents group by status`)).rows;
  return { agents, incidents: Object.fromEntries(counts.map(r => [r.status, Number(r.n)])),
           writes: writesAllowed() };
}
