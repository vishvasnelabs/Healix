// Factory · agents are data. A new specialist starts at T0 on probation and
// earns the right to write; it can never grant itself a tool a person has not
// approved, and it can never spawn a third generation.

import { q } from './db.mjs';

export const PROBATION_RUNS = 10;
export const PROMOTE_ACCURACY = 0.70;
export const RETIRE_AFTER = 20;
export const MAX_DEPTH = 2;

export async function createAgent({ name, persona, purpose, tools = [], faultClass = null, parent = null, spec = null }) {
  const depth = parent ? Number(parent.spawn_depth || 0) + 1 : 0;
  if (depth > MAX_DEPTH) throw new Error(`spawn depth ${depth} exceeds the ceiling of ${MAX_DEPTH}`);
  const exists = (await q('select * from agents where name=$1', [name])).rows[0];
  if (exists) return { agent: exists, created: false };

  const r = await q(`insert into agents(name,persona,purpose,tools,tier,probation,status,created_by,spawn_depth,spec,fault_class)
      values ($1,$2,$3,$4,'T0',$5,'probation',$6,$7,$8,$9) returning *`,
    [name, persona, purpose, JSON.stringify(tools), PROBATION_RUNS,
     parent ? parent.name : 'factory', depth, spec ? JSON.stringify(spec) : null, faultClass]);
  return { agent: r.rows[0], created: true };
}

// Pure tier decision so the promotion/retirement thresholds are unit-testable.
export function nextTierState({ tier, status, runs, good }) {
  const accuracy = Number((good / runs).toFixed(3));
  let nextTier = tier, nextStatus = status, promoted = false, retired = false;
  if (nextStatus !== 'retired') {
    if (runs >= RETIRE_AFTER && accuracy < PROMOTE_ACCURACY) {
      nextTier = 'T0'; nextStatus = 'retired'; retired = true;
    } else if (nextTier === 'T0' && good >= PROBATION_RUNS && accuracy >= PROMOTE_ACCURACY) {
      nextTier = 'T1'; nextStatus = 'active'; promoted = true;
    }
  }
  return { tier: nextTier, status: nextStatus, accuracy, promoted, retired };
}

export async function recordOutcome(agentName, { correct, incidentId = null, note = null }) {
  const a = (await q('select * from agents where name=$1', [agentName])).rows[0];
  if (!a) throw new Error(`no agent ${agentName}`);

  const runs = Number(a.runs_count) + 1;
  const good = Number(a.correct_count) + (correct ? 1 : 0);
  const next = nextTierState({ tier: a.tier, status: a.status, runs, good });
  const accuracy = next.accuracy;
  let tier = next.tier, status = next.status;
  const promotedAt = next.promoted ? new Date() : a.promoted_at;
  const retiredAt = next.retired ? new Date() : a.retired_at;

  await q(`update agents set runs_count=$2, correct_count=$3, accuracy=$4, tier=$5, status=$6,
             promoted_at=$7, retired_at=$8 where name=$1`,
    [agentName, runs, good, accuracy, tier, status, promotedAt, retiredAt]);

  if (incidentId)
    await q(`insert into incident_steps(incident_id,agent,action,summary,payload)
             values ($1,$2,'outcome',$3,$4)`,
      [incidentId, agentName, `${correct ? 'correct' : 'wrong'} · ${good}/${runs} (${Math.round(accuracy * 100)}%)`,
       JSON.stringify({ correct, accuracy, tier, status, note })]);

  return { name: agentName, runs, correct: good, accuracy, tier, status,
           promoted: tier !== a.tier, retired: status !== a.status && status === 'retired' };
}

// a fault class with no specialist gets one, at T0, named after the class
export async function ensureSpecialist({ faultClass, incidentId, description }) {
  if (!faultClass) return { agent: null, created: false };
  const found = (await q('select * from agents where fault_class=$1 limit 1', [faultClass])).rows[0];
  if (found) return { agent: found, created: false };

  const name = `specialist-${faultClass}`.slice(0, 40);
  const mk = await createAgent({
    name,
    persona: 'a narrow specialist, raised for one fault class',
    purpose: description || `handle ${faultClass} faults`,
    tools: ['read-logs', 'read-repository', 'propose-patch'],
    faultClass,
    parent: null,
    spec: { raised_for: faultClass, incident: incidentId },
  });
  if (incidentId && mk.created)
    await q('update incidents set specialist_id=$2 where id=$1', [incidentId, mk.agent.id]);
  return mk;
}

export async function roster() {
  return (await q(`select name, persona, purpose, tools, tier, status, probation,
                          runs_count, correct_count, accuracy, fault_class, spawn_depth, promoted_at, retired_at
                     from agents order by (status='retired'), tier desc, name`)).rows;
}
