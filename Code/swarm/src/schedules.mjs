// Schedules (stage 4.4) · every periodic job lives in Temporal, not in a
// process interval. Overlap is SKIP so a slow pass never piles up; the
// autopilot schedule is paused while the kill switch is off.

import { ScheduleOverlapPolicy } from '@temporalio/client';
import { getClient, taskQueue, temporalEnabled } from './temporal.mjs';
import { writesOn } from './writes.mjs';

export const TICK_SCHEDULES = [
  { id: 'probe-subjects', kind: 'probe', every: '60 seconds', pauseWhenWritesOff: false },
  { id: 'log-scan', kind: 'log-scan', every: '10 minutes', pauseWhenWritesOff: false },
  { id: 'settle-drift', kind: 'settle', every: '5 minutes', pauseWhenWritesOff: false },
  { id: 'reindex', kind: 'reindex', every: '10 minutes', pauseWhenWritesOff: false },
  { id: 'autopilot', kind: 'autopilot', every: '15 minutes', pauseWhenWritesOff: true },
  { id: 'outbox-dispatch', kind: 'outbox', every: '5 seconds', pauseWhenWritesOff: false },
  { id: 'llm-retention', kind: 'llm-retention', every: '24 hours', pauseWhenWritesOff: false },
];

export async function ensureSchedules() {
  if (!temporalEnabled()) return { ok: false, reason: 'SWARM_TEMPORAL=0' };
  const client = await getClient();
  const writes = await writesOn();
  const schedules = [];
  for (const def of TICK_SCHEDULES) {
    const handle = client.schedule.getHandle(def.id);
    let desc = null;
    try { desc = await handle.describe(); } catch { /* not created yet */ }
    if (!desc) {
      await client.schedule.create({
        scheduleId: def.id,
        spec: { intervals: [{ every: def.every }] },
        action: {
          type: 'startWorkflow',
          workflowType: 'TickWorkflow',
          taskQueue: taskQueue(),
          args: [{ kind: def.kind }],
        },
        policies: { overlap: ScheduleOverlapPolicy.SKIP, catchupWindow: '1 minute', pauseOnFailure: false },
        memo: { kind: def.kind, every: def.every, managedBy: 'healix' },
      });
      desc = await handle.describe();
      schedules.push({ id: def.id, kind: def.kind, every: def.every, created: true });
    } else {
      schedules.push({ id: def.id, kind: def.kind, every: def.every, created: false });
    }
    if (def.pauseWhenWritesOff) {
      try {
        const paused = Boolean(desc?.info?.paused);
        if (!writes && !paused) await handle.pause('kill switch is off');
        else if (writes && paused) await handle.unpause('kill switch is on');
      } catch (e) {
        console.error('[schedules] pause check failed:', e?.message || e);
      }
    }
  }
  return { ok: true, schedules };
}

export async function setAutopilotSchedulePaused(paused) {
  try {
    const client = await getClient();
    const handle = client.schedule.getHandle('autopilot');
    if (paused) await handle.pause('kill switch is off');
    else await handle.unpause('kill switch is on');
    return true;
  } catch { return false; }
}

export async function scheduleStates() {
  const client = await getClient();
  const out = [];
  for (const def of TICK_SCHEDULES) {
    try {
      const desc = await client.schedule.getHandle(def.id).describe();
      const info = desc.info || {};
      out.push({
        id: def.id, kind: def.kind, every: def.every,
        paused: Boolean(desc.state?.paused),
        overlap: desc.policies?.overlap ?? null,
        nextActionTimes: (info.nextActionTimes || []).map(t => new Date(t).toISOString()),
        recentActions: (info.recentActions || []).length,
      });
    } catch {
      out.push({ id: def.id, kind: def.kind, every: def.every, missing: true });
    }
  }
  return out;
}
