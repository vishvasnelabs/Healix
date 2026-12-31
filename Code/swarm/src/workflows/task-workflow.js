// TaskWorkflow · one queued task, worked in bounded model steps.
// Steps are activities so a worker restart resumes at the next step; delegated
// work starts a child TaskWorkflow (ABANDON policy) instead of spawning inside
// the model call.

import {
  ParentClosePolicy, defineQuery, proxyActivities, setHandler, startChild, workflowInfo,
} from '@temporalio/workflow';

export const stateQuery = defineQuery('state');

const opts = (startToCloseTimeout, maximumAttempts, extra = {}) => ({
  startToCloseTimeout,
  retry: {
    maximumAttempts,
    initialInterval: '1s',
    backoffCoefficient: 2,
    maximumInterval: '30s',
    nonRetryableErrorTypes: ['NonRetryableError'],
  },
  ...extra,
});

const A = proxyActivities(opts('30s', 3));
const T = proxyActivities(opts('150s', 2, { heartbeatTimeout: '30s' }));   // 90 s model call inside

export async function TaskWorkflow({ taskId, maxSteps = 8 }) {
  const state = { state: 'starting', step: 'begin', waitingFor: null, since: new Date().toISOString() };
  const set = (step, st = 'running') => Object.assign(state, { step, state: st, since: new Date().toISOString() });
  setHandler(stateQuery, () => ({ ...state }));

  const wf = workflowInfo();
  const begun = await A.taskBegin({ taskId, workerId: wf.workflowId });
  if (!begun || begun.missing) return { status: 'missing' };
  if (begun.refused) return { status: 'refused', reason: begun.reason || 'kill switch is off', taskId };
  if (begun.status === 'done' || begun.status === 'dropped') return { status: begun.status, taskId };

  const startAt = Math.max(1, Number(begun.nextStep || 1));
  for (let n = startAt; n <= maxSteps; n++) {
    set(`step-${n}`);
    const r = await T.taskStep({ taskId, n, maxSteps, workerId: wf.workflowId });
    if (r.refused) { set('refused', 'finished'); return { status: 'refused', reason: r.reason || 'kill switch is off', taskId }; }
    if (r.cancelled) { set('cancelled', 'finished'); return { status: r.taskStatus || 'done', taskId }; }

    for (const childId of r.delegatedTaskIds || []) {
      try {
        await startChild('TaskWorkflow', {
          workflowId: `task-${childId}`,
          args: [{ taskId: Number(childId), maxSteps }],
          parentClosePolicy: ParentClosePolicy.ABANDON,
        });
      } catch { /* the child workflow already exists — the delegation row is the source of truth */ }
    }

    if (r.done) break;
  }

  set('finish');
  const fin = await A.taskFinish({ taskId });
  if (fin?.refused) { set('refused', 'finished'); return { status: 'refused', reason: fin.reason || 'kill switch is off', taskId }; }
  set('done', 'finished');
  return { status: 'done', taskId, result: fin?.result || null };
}
