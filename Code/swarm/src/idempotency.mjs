// Idempotency · remember what already happened so a retry does not repeat it.
// Each side effect gets a stable key (PR, deploy, promote, rollback, webhook,
// model step, approval); the first execution stores its result in the ledger
// and every replay returns the stored reference without touching the outside.

import { q } from './db.mjs';

export async function remembered(key) {
  const r = await q('select kind, ref, incident_id, task_id, created_at from side_effects where idempotency_key=$1', [key]);
  return r.rows[0] || null;
}

export async function remember(key, kind, ref, { incidentId = null, taskId = null } = {}) {
  await q(`insert into side_effects(idempotency_key, kind, incident_id, task_id, ref)
           values ($1,$2,$3,$4,$5)
           on conflict (idempotency_key) do update
             set kind = excluded.kind,
                 incident_id = coalesce(excluded.incident_id, side_effects.incident_id),
                 task_id = coalesce(excluded.task_id, side_effects.task_id),
                 ref = coalesce(excluded.ref, side_effects.ref)`,
    [key, kind, incidentId, taskId, ref === undefined ? null : JSON.stringify(ref)]);
  const row = await remembered(key);
  return row ? row.ref : null;
}

/** Run `fn` at most once for `key`; replays return the stored value. */
export async function once(key, kind, meta, fn) {
  const prior = await remembered(key);
  if (prior) return { replayed: true, value: prior.ref };
  const value = await fn();
  const stored = await remember(key, kind, value, meta);
  return { replayed: false, value: stored };
}
