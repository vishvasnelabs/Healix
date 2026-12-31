// State · the incident lifecycle, with guards.
// A transition that is not in this table does not happen; a transition whose
// guard fails is refused and recorded. The point is that "how did we get here"
// is always answerable from the ledger.

import { q } from './db.mjs';

export const TRANSITIONS = {
  // from: { to: guard-name }
  open:        { diagnosing: 'has_budget', needs_human: 'always', resolved: 'always' },
  diagnosing:  { patching: 'actionable', needs_human: 'always', resolved: 'always' },
  patching:    { verifying: 'gate_cleared', needs_human: 'always' },
  verifying:   { staged: 'tests_green', needs_human: 'always', rolled_back: 'always' },
  staged:      { released: 'human_only', rolled_back: 'always', resolved: 'always', wontfix: 'always' },
  rolled_back: { diagnosing: 'always', needs_human: 'always', resolved: 'always' },
  needs_human: { diagnosing: 'always', resolved: 'always' },
  resolved:    { open: 'always' },
};

const ALWAYS = [
  'open', 'diagnosing', 'patching', 'verifying', 'staged',
  'rolled_back', 'needs_human', 'resolved', 'wontfix',
];

export function canTransition(from, to) {
  return Boolean(TRANSITIONS[from] && TRANSITIONS[from][to]);
}

async function guard(name, inc, ctx) {
  switch (name) {
    case 'always': return { ok: true };
    case 'human_only': return { ok: false, reason: 'release is a human action' };
    case 'has_budget': {
      const spent = Number((await q('select count(*) n from incident_steps where incident_id=$1', [inc.id])).rows[0].n);
      const cap = Number(ctx?.maxSteps ?? process.env.SWARM_MAX_STEPS ?? 24);
      return spent < cap ? { ok: true } : { ok: false, reason: `step ceiling reached (${spent}/${cap})` };
    }
    case 'actionable': {
      const h = inc.hypothesis;
      if (!h) return { ok: false, reason: 'no hypothesis' };
      if (h.verdict !== 'actionable') return { ok: false, reason: `diagnosis is ${h.verdict} (${h.confidence})` };
      return { ok: true };
    }
    case 'gate_cleared': return inc.patch?.warden?.pass === true
      ? { ok: true } : { ok: false, reason: 'warden has not cleared a patch' };
    case 'tests_green': return inc.patch?.verifier?.ok === true
      ? { ok: true } : { ok: false, reason: 'tests have not passed' };
    default: return { ok: false, reason: `unknown guard ${name}` };
  }
}

export async function transition(incidentId, to, { agent = 'Orchestrator', note = null, ctx = {} } = {}) {
  if (!ALWAYS.includes(to)) throw new Error(`unknown state ${to}`);
  const inc = (await q('select * from incidents where id=$1', [incidentId])).rows[0];
  if (!inc) throw new Error('no such incident');
  const from = inc.status;
  if (from === to) return { ok: true, from, to, note: 'already there' };

  if (!canTransition(from, to)) {
    await q(`insert into incident_steps(incident_id,agent,action,summary,payload)
             values ($1,$2,'refused',$3,$4)`,
      [incidentId, agent, `illegal transition ${from} → ${to}`, JSON.stringify({ from, to })]);
    return { ok: false, from, to, reason: `${from} → ${to} is not a legal transition` };
  }

  const g = await guard(TRANSITIONS[from][to], inc, ctx);
  if (!g.ok) {
    await q(`insert into incident_steps(incident_id,agent,action,summary,payload)
             values ($1,$2,'refused',$3,$4)`,
      [incidentId, agent, `${from} → ${to} refused: ${g.reason}`, JSON.stringify({ from, to, reason: g.reason })]);
    return { ok: false, from, to, reason: g.reason };
  }

  const resolved = to === 'resolved';
  await q(`update incidents set status=$2,
             resolved_at = case when $2 = 'resolved' then now() else resolved_at end,
             needs_human = case when $2 = 'needs_human' then coalesce($3, needs_human) else null end
           where id=$1`, [incidentId, to, note]);
  await q(`insert into incident_steps(incident_id,agent,action,summary,payload)
           values ($1,$2,'transition',$3,$4)`,
    [incidentId, agent, `${from} → ${to}${note ? ' · ' + note : ''}`, JSON.stringify({ from, to, note })]);
  return { ok: true, from, to };
}

/* Workflow-facing ceilings. Temporal workflow code cannot read the database, so
   it asks an activity that calls these; the rules still live in state/here. */
export async function budgetGate(incidentId, add = 0) {
  const max = Number(process.env.SWARM_MAX_STEPS || 24);
  const spent = Number((await q('select count(*)::int n from incident_steps where incident_id=$1', [incidentId])).rows[0].n);
  return { ok: spent + Number(add || 0) <= max, spent, max };
}

export function spawnDepthAllowed(depth, max = Number(process.env.SWARM_MAX_DEPTH || 2)) {
  return Number(depth || 0) < max;
}

/** Mark an incident closed as wontfix (used when a person rejects a promotion). */
export async function rejectIncident(incidentId, note = 'rejected by a person', agent = 'Operator') {
  const inc = (await q('select status from incidents where id=$1', [incidentId])).rows[0];
  if (!inc) return { ok: false, reason: 'no such incident' };
  if (inc.status === 'wontfix' || inc.status === 'resolved') return { ok: true, from: inc.status, to: inc.status, note: 'already closed' };
  await q(`update incidents set status='wontfix', needs_human=null,
             resolved_at = coalesce(resolved_at, now()) where id=$1`, [incidentId]);
  await q(`insert into incident_steps(incident_id,agent,action,summary) values ($1,$2,'rejected',$3)`,
    [incidentId, agent, String(note).slice(0, 300)]);
  return { ok: true, from: inc.status, to: 'wontfix' };
}
