// Temporal client · the API process's handle on the durable engine.
// Everything is loopback by default; the client is lazy so the API still
// starts (and /api/health answers) while Temporal is down — /ready says so.

import { Client, Connection, WorkflowIdReusePolicy } from '@temporalio/client';
import { getOtelPlugin } from './telemetry.mjs';

export const temporalAddress = () => process.env.TEMPORAL_ADDRESS || '127.0.0.1:7233';
export const temporalNamespace = () => process.env.TEMPORAL_NAMESPACE || 'default';
export const taskQueue = () => process.env.SWARM_TASK_QUEUE || 'swarm-default';
export const temporalEnabled = () => process.env.SWARM_TEMPORAL !== '0';

let clientPromise = null;

const timeout = (ms, label) => new Promise((_, reject) =>
  setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms).unref?.());

export async function getClient() {
  if (!clientPromise) {
    clientPromise = (async () => {
      const connection = await Connection.connect({ address: temporalAddress() });
      const plugin = getOtelPlugin();
      return new Client({ connection, namespace: temporalNamespace(), ...(plugin ? { plugins: [plugin] } : {}) });
    })().catch((e) => { clientPromise = null; throw e; });
  }
  return clientPromise;
}

export async function closeTemporal() {
  if (!clientPromise) return;
  const p = clientPromise; clientPromise = null;
  try { const c = await p; await c.connection.close(); } catch { /* already closed */ }
}

let temporalReadyInFlight = null;
let temporalReadyCache = { at: 0, value: null };

/** {ok, error} — both the namespace lookup and the timeout are bounded.
 * Concurrent readiness probes share one in-flight check and a recent success
 * is cached briefly (default 1500 ms), so a readiness load test does not turn
 * into a Temporal RPC storm. */
export async function temporalReady(ms = Number(process.env.SWARM_TEMPORAL_READY_MS || 1500)) {
  const cacheMs = Number(process.env.SWARM_TEMPORAL_READY_CACHE_MS || 1500);
  const now = Date.now();
  if (temporalReadyCache.value && now - temporalReadyCache.at < cacheMs) return temporalReadyCache.value;
  if (!temporalReadyInFlight) {
    const p = (async () => {
      try {
        const c = await getClient();
        await c.connection.workflowService.describeNamespace({ namespace: temporalNamespace() });
        return { ok: true };
      } catch (e) {
        return { ok: false, error: String(e?.message || e).slice(0, 200) };
      }
    })();
    temporalReadyInFlight = p;
    p.finally(() => { if (temporalReadyInFlight === p) temporalReadyInFlight = null; });
  }
  try {
    const result = await Promise.race([temporalReadyInFlight, timeout(ms, 'temporal readiness')]);
    if (result.ok) temporalReadyCache = { at: Date.now(), value: result };
    return result;
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 200) };
  }
}

export async function startIncidentWorkflow(incidentId) {
  const client = await getClient();
  const workflowId = `incident-${incidentId}`;
  try {
    const handle = await client.workflow.start('IncidentWorkflow', {
      taskQueue: taskQueue(),
      workflowId,
      args: [{ incidentId, maxSteps: Number(process.env.SWARM_MAX_STEPS || 24) }],
      workflowIdReusePolicy: WorkflowIdReusePolicy.ALLOW_DUPLICATE_FAILED_ONLY,
    });
    return { started: true, workflowId: handle.workflowId, runId: handle.firstExecutionRunId };
  } catch (e) {
    if (e?.name === 'WorkflowExecutionAlreadyStartedError' || /already started/i.test(String(e?.message))) {
      const handle = client.workflow.getHandle(workflowId);
      return { started: false, existing: true, workflowId: handle.workflowId };
    }
    throw e;
  }
}

export async function startTaskWorkflow(taskId) {
  const client = await getClient();
  const workflowId = `task-${taskId}`;
  try {
    const handle = await client.workflow.start('TaskWorkflow', {
      taskQueue: taskQueue(),
      workflowId,
      args: [{ taskId: Number(taskId), maxSteps: Number(process.env.SWARM_TASK_STEPS || 8) }],
      workflowIdReusePolicy: WorkflowIdReusePolicy.ALLOW_DUPLICATE_FAILED_ONLY,
    });
    return { started: true, workflowId: handle.workflowId, runId: handle.firstExecutionRunId };
  } catch (e) {
    if (e?.name === 'WorkflowExecutionAlreadyStartedError' || /already started/i.test(String(e?.message))) {
      return { started: false, existing: true, workflowId };
    }
    throw e;
  }
}

/** Signal an approval decision to a running IncidentWorkflow; false when none runs. */
export async function signalApprovalDecision(incidentId, payload) {
  try {
    const client = await getClient();
    const handle = client.workflow.getHandle(`incident-${incidentId}`);
    await handle.signal('approvalDecision', payload);
    return true;
  } catch (e) {
    if (e?.name === 'NotFoundError' || e?.name === 'WorkflowNotFoundError' || /not found/i.test(String(e?.message))) return false;
    throw e;
  }
}

export async function startIncidentWorkflowCancel(incidentId, reason = 'cancelled') {
  try {
    const client = await getClient();
    const handle = client.workflow.getHandle(`incident-${incidentId}`);
    await handle.signal('cancelIncident', { reason });
    return true;
  } catch { return false; }
}

/** Query a running workflow's own state, or fall back to Temporal's description. */
export async function getIncidentWorkflowState(incidentId) {
  const client = await getClient();
  const handle = client.workflow.getHandle(`incident-${incidentId}`);
  try {
    const s = await handle.query('state');
    let pendingApproval = null;
    try { pendingApproval = await handle.query('pendingApproval'); } catch { /* workflow version without the query */ }
    return { workflowId: handle.workflowId, runId: handle.firstExecutionRunId, ...s, pendingApproval };
  } catch {
    try {
      const d = await handle.describe();
      return {
        workflowId: handle.workflowId,
        runId: handle.firstExecutionRunId,
        state: d.status?.name || String(d.status),
        step: null, waitingFor: null, since: d.startTime,
      };
    } catch {
      return null;
    }
  }
}
