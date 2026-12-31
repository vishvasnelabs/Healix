// TickWorkflow · one scheduled tick, one activity. Schedules own the clocks:
// probe every 60s, log scan 10m, settle 5m, reindex 10m, autopilot 15m,
// outbox dispatch 5s. Overlap is prevented by the schedule's SKIP policy.

import { proxyActivities } from '@temporalio/workflow';

const A = proxyActivities({
  startToCloseTimeout: '180s',
  retry: { maximumAttempts: 2, initialInterval: '5s', backoffCoefficient: 2, maximumInterval: '60s' },
});

async function runTick(kind) {
  switch (kind) {
    case 'probe': return await A.probeSubjects({ triggeredBy: 'schedule' });
    case 'log-scan': return await A.scanLogsActivity();
    case 'settle': return await A.settleLogsActivity();
    case 'reindex': return await A.reindexDueSubjects({});
    case 'autopilot': return await A.autopilotTickActivity({});
    case 'outbox': return await A.dispatchOutboxActivity({});
    case 'llm-retention': return await A.purgeLlmRetentionActivity({});
    default: return { skipped: true, reason: `unknown tick kind: ${kind}` };
  }
}

export async function TickWorkflow({ kind }) {
  let result;
  let failure = null;
  try {
    result = await runTick(kind);
  } catch (e) {
    failure = e;
  }
  // Heartbeat for schedule-missed / schedule-failure alerts; never masks the tick error.
  try {
    await A.recordScheduleRun({ kind, status: failure ? 'error' : 'ok', error: failure ? String(failure?.message || failure).slice(0, 200) : null });
  } catch { /* heartbeat is best effort */ }
  if (failure) throw failure;
  return result;
}
