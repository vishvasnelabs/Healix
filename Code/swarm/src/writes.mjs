// Writes · one gate for every side effect.
// The kill switch is a single persisted setting; every action that can change
// the outside world (branch, pull request, deploy, promote, rollback, task
// action) must pass through assertWrites first. Reads never call it.

import { q } from './db.mjs';

export class WritesDisabledError extends Error {
  constructor(action) {
    super(`kill switch is off: ${action || 'write'} refused`);
    this.name = 'WritesDisabledError';
    this.code = 'WRITES_DISABLED';
    this.action = action || 'write';
  }
}

/** Current kill-switch state: env can force off; the database setting wins otherwise. */
export async function writesOn() {
  if (process.env.SWARM_WRITES === '0' || process.env.SWARM_WRITES === 'false') return false;
  try {
    const r = await q(`select value from settings where key='writes'`);
    if (r.rows[0]) return r.rows[0].value?.on === true;
  } catch { /* settings table may not exist yet */ }
  return process.env.SWARM_WRITES === '1' || process.env.SWARM_WRITES === 'true';
}

export async function assertWrites(action = 'write') {
  if (!(await writesOn())) throw new WritesDisabledError(action);
  return true;
}

/** Persist the switch and mirror it in the process environment. */
export async function setWrites(on) {
  const flag = on === true;
  process.env.SWARM_WRITES = flag ? '1' : '0';
  await q(`insert into settings(key,value,updated_at) values ('writes',$1::jsonb,now())
           on conflict (key) do update set value=excluded.value, updated_at=now()`,
    [JSON.stringify({ on: flag })]);
  return flag;
}

/** Load the persisted switch once at startup. */
export async function loadWritesSetting() {
  try {
    const r = await q(`select value from settings where key='writes'`);
    if (r.rows[0]) process.env.SWARM_WRITES = r.rows[0].value?.on ? '1' : '0';
  } catch { /* table may not exist yet */ }
}

export const isWritesRefusal = (e) => Boolean(e && (e.code === 'WRITES_DISABLED' || e.name === 'WritesDisabledError'));
