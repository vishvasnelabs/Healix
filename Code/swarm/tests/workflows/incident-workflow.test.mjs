// Stage 4.6 · workflow tests with @temporalio/testing time skipping.
// A stubbed activity set stands in for the model, GitHub, tests and deploys;
// the real IncidentWorkflow / TaskWorkflow code runs in the Temporal worker
// bundle. Timers (approval SLA, expiry) are skipped rather than waited out.

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const WORKFLOWS = path.join(ROOT, 'src', 'workflows', 'index.js');
const QUEUE = 'test-queue';

const hours = (h) => new Date(Date.now() + h * 3600000).toISOString();

function makeActivities(overrides = {}) {
  const calls = [];
  const base = {
    loadIncident: async () => ({ id: 'incident-1', status: 'open', kind: 'health', severity: 'high', level: 4, hypothesis: null }),
    checkBudget: async ({ add }) => ({ ok: true, spent: 0, max: 24, add }),
    markDeadLetter: async () => ({ ok: true }),
    recordCancel: async ({ reason }) => ({ status: 'cancelled', reason }),
    ensureSpecialistForIncident: async () => ({ name: null, created: false }),
    transitionStatus: async ({ to }) => ({ ok: true, to }),
    diagnoseIncident: async () => ({ verdict: 'actionable', confidence: 0.91, floor: 0.55 }),
    recordNeedsHuman: async () => ({ ok: true }),
    checkWrites: async () => ({ ok: true }),
    recordStep: async () => ({ ok: true }),
    proposePatch: async () => ({ ok: true, path: 'src/orders/sum.js', line: 4, before: 'a', after: 'b', explanation: 'fix the null' }),
    wardenCheck: async () => ({ pass: true, findings: [], changed: 2 }),
    verifyPatch: async () => ({ ran: true, ok: true, output: 'ok', commands: [{ cmd: 'npm test', code: 0 }] }),
    openPullRequest: async () => ({ ok: true, pr: { url: 'https://example.test/pr/1', number: 1 }, branch: 'swarm/incident-1', headSha: 'abc123' }),
    rehearse: async () => ({ staged: { status: 'deployed', deployment: 'dep-1', canary: [], health: { ms: 90 } } }),
    planApproval: async () => ({ needsApproval: false, autoPromote: true, deploymentId: 'dep-1', level: 4 }),
    approvalTimings: async () => ({ slaDueAt: hours(4), expiresAt: hours(24) }),
    recordSlaBreach: async () => ({ escalated: true }),
    recordApprovalExpired: async () => ({ expired: true }),
    recordApprovalDecision: async ({ decision }) => ({
      approved: decision?.decision === 'approved' || decision?.decision === 'approve',
      by: decision?.by || 'zoe', note: decision?.note || '', already: false,
    }),
    recordRejected: async () => ({ ok: true }),
    promoteDeployment: async () => ({ status: 'deployed', deployment: 'dep-1' }),
    finalizeIncident: async () => ({ skill: null }),
    rollbackDeployment: async () => ({ status: 'rolled_back' }),
    // task activities
    taskBegin: async ({ taskId }) => ({ status: 'doing', taskId, nextStep: 1 }),
    taskStep: async ({ n }) => ({ thought: `step ${n}`, done: n >= 2, delegatedTaskIds: [], action: null }),
    taskFinish: async () => ({ result: 'done' }),
  };
  const impl = {};
  for (const [name, fn] of Object.entries({ ...base, ...overrides })) {
    impl[name] = async (input) => {
      calls.push({ name, input });
      return fn(input, calls);
    };
  }
  return { impl, calls, count: (name) => calls.filter(c => c.name === name).length, inputs: (name) => calls.filter(c => c.name === name).map(c => c.input) };
}

async function withEnv(fn) {
  const env = await TestWorkflowEnvironment.createTimeSkipping();
  try { return await fn(env); } finally { await env.teardown(); }
}

async function runIncident({ overrides = {}, signal = null } = {}) {
  const acts = makeActivities(overrides);
  return withEnv(async (env) => {
    const worker = await Worker.create({
      connection: env.nativeConnection, taskQueue: QUEUE, workflowsPath: WORKFLOWS, activities: acts.impl,
    });
    const result = await worker.runUntil(async () => {
      const handle = await env.client.workflow.start('IncidentWorkflow', {
        taskQueue: QUEUE, workflowId: `incident-test-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        args: [{ incidentId: 'incident-1', maxSteps: 24 }],
      });
      if (signal) await handle.signal(signal.name, signal.payload);
      return await handle.result();
    });
    return { result, acts };
  });
}

test('workflow happy path · L4 auto-promotes a staged and verified fix', { timeout: 120000 }, async () => {
  const { result, acts } = await runIncident();
  assert.equal(result.status, 'promoted');
  assert.equal(acts.count('diagnoseIncident'), 1);
  assert.equal(acts.count('proposePatch'), 1);
  assert.equal(acts.count('wardenCheck'), 1);
  assert.equal(acts.count('verifyPatch'), 1);
  assert.equal(acts.count('openPullRequest'), 1);
  assert.equal(acts.count('rehearse'), 1);
  assert.equal(acts.count('promoteDeployment'), 1);
  assert.equal(acts.count('finalizeIncident'), 1);
  const order = acts.calls.map(c => c.name);
  assert.ok(order.indexOf('wardenCheck') < order.indexOf('verifyPatch'));
  assert.ok(order.indexOf('verifyPatch') < order.indexOf('openPullRequest'));
  assert.ok(order.indexOf('openPullRequest') < order.indexOf('rehearse'));
});

test('workflow gate refusal · Warden block stops before verify, PR or deploy', { timeout: 120000 }, async () => {
  const { result, acts } = await runIncident({
    overrides: { wardenCheck: async () => ({ pass: false, changed: 3, findings: [{ gate: 'forbidden', message: 'src/auth/x.js forbidden' }], reason: 'forbidden path' }) },
  });
  assert.equal(result.status, 'blocked');
  assert.equal(acts.count('verifyPatch'), 0);
  assert.equal(acts.count('openPullRequest'), 0);
  assert.equal(acts.count('rehearse'), 0);
  assert.equal(acts.count('promoteDeployment'), 0);
  assert.equal(acts.count('recordNeedsHuman'), 1);
});

test('workflow test failure · Verifier failure closes before any outward write', { timeout: 120000 }, async () => {
  const { result, acts } = await runIncident({
    overrides: { verifyPatch: async () => ({ ran: true, ok: false, output: '1 failing', commands: [{ cmd: 'npm test', code: 1 }] }) },
  });
  assert.equal(result.status, 'tests_failed');
  assert.equal(acts.count('openPullRequest'), 0);
  assert.equal(acts.count('rehearse'), 0);
  assert.equal(acts.count('promoteDeployment'), 0);
  assert.equal(acts.count('recordNeedsHuman'), 1);
});

test('workflow approval wait · approve signal promotes the staged fix', { timeout: 120000 }, async () => {
  const { result, acts } = await runIncident({
    overrides: { planApproval: async () => ({ needsApproval: true, approvalId: 'approval-1', deploymentId: 'dep-1', level: 2, autoPromote: false }) },
    signal: { name: 'approvalDecision', payload: { approvalId: 'approval-1', decision: 'approved', by: 'zoe', note: 'ship it' } },
  });
  assert.equal(result.status, 'promoted');
  assert.equal(acts.count('recordApprovalDecision'), 1);
  assert.equal(acts.inputs('recordApprovalDecision')[0].decision.decision, 'approved');
  assert.equal(acts.inputs('recordApprovalDecision')[0].decision.by, 'zoe');
  assert.equal(acts.count('promoteDeployment'), 1);
  assert.equal(acts.count('recordRejected'), 0);
});

test('workflow approval wait · reject signal closes cleanly and never promotes', { timeout: 120000 }, async () => {
  const { result, acts } = await runIncident({
    overrides: { planApproval: async () => ({ needsApproval: true, approvalId: 'approval-1', deploymentId: 'dep-1', level: 2, autoPromote: false }) },
    signal: { name: 'approvalDecision', payload: { approvalId: 'approval-1', decision: 'rejected', by: 'zoe', note: 'not now' } },
  });
  assert.equal(result.status, 'rejected');
  assert.equal(acts.count('recordApprovalDecision'), 1);
  assert.equal(acts.count('recordRejected'), 1);
  assert.equal(acts.count('promoteDeployment'), 0);
});

test('workflow SLA breach · timer escalates, then expiry closes needs_human and never promotes', { timeout: 120000 }, async () => {
  const { result, acts } = await runIncident({
    overrides: {
      planApproval: async () => ({ needsApproval: true, approvalId: 'approval-1', deploymentId: 'dep-1', level: 2, autoPromote: false }),
      approvalTimings: async () => ({ slaDueAt: hours(1), expiresAt: hours(3) }),
    },
  });
  assert.equal(result.status, 'expired');
  assert.equal(acts.count('recordSlaBreach'), 1);
  assert.equal(acts.count('recordApprovalExpired'), 1);
  assert.equal(acts.count('recordApprovalDecision'), 0);
  assert.equal(acts.count('promoteDeployment'), 0);
  assert.equal(acts.count('finalizeIncident'), 0);
});

test('workflow rollback · a rolled-back rehearsal never reaches approval or promotion', { timeout: 120000 }, async () => {
  const { result, acts } = await runIncident({
    overrides: {
      rehearse: async () => ({ staged: { status: 'rolled_back', deployment: 'dep-1', canary: [], rollback: { ok: true } } }),
      planApproval: async () => ({ needsApproval: false, autoPromote: false }),
    },
  });
  assert.equal(result.status, 'rolled_back');
  assert.equal(acts.count('promoteDeployment'), 0);
  assert.equal(acts.count('recordApprovalDecision'), 0);
  assert.equal(acts.count('finalizeIncident'), 1);
});

test('workflow rollback · a promotion rolled back by its health gate is reported as rolled_back', { timeout: 120000 }, async () => {
  const { result, acts } = await runIncident({
    overrides: { promoteDeployment: async () => ({ status: 'rolled_back', deployment: 'dep-1', health: { ok: false } }) },
  });
  assert.equal(result.status, 'rolled_back');
  assert.equal(acts.count('promoteDeployment'), 1);
  assert.equal(acts.count('finalizeIncident'), 1);
});

test('TaskWorkflow · bounded activity steps finish and mark the task done', { timeout: 120000 }, async () => {
  const acts = makeActivities();
  const out = await withEnv(async (env) => {
    const worker = await Worker.create({ connection: env.nativeConnection, taskQueue: QUEUE, workflowsPath: WORKFLOWS, activities: acts.impl });
    return worker.runUntil(async () => {
      const handle = await env.client.workflow.start('TaskWorkflow', {
        taskQueue: QUEUE, workflowId: `task-test-${Date.now()}`, args: [{ taskId: 42, maxSteps: 3 }],
      });
      return await handle.result();
    });
  });
  assert.equal(out.status, 'done');
  assert.equal(acts.count('taskBegin'), 1);
  assert.equal(acts.count('taskStep'), 2);
  assert.equal(acts.count('taskFinish'), 1);
});
