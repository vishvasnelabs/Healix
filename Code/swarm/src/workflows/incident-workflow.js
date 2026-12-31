// IncidentWorkflow · the durable repair path for one incident.
// The workflow is thin: every decision with a side effect is an activity that
// calls the existing HEALIX domain modules, and every step is recorded in the
// ledger. Workflow state lives in Temporal; workers can die between steps.

import {
  condition, defineQuery, defineSignal, proxyActivities, setHandler,
} from '@temporalio/workflow';

export const approvalDecisionSignal = defineSignal('approvalDecision');
export const cancelIncidentSignal = defineSignal('cancelIncident');
export const stateQuery = defineQuery('state');
export const pendingApprovalQuery = defineQuery('pendingApproval');
export const retryNowSignal = defineSignal('retryNow');
export const killSwitchChangedSignal = defineSignal('killSwitchChanged');

const opts = (startToCloseTimeout, maximumAttempts, extra = {}) => ({
  startToCloseTimeout,
  retry: {
    maximumAttempts,
    initialInterval: '1s',
    backoffCoefficient: 2,
    maximumInterval: '30s',
    nonRetryableErrorTypes: ['NonRetryableError', 'WritesDisabledError'],
  },
  ...extra,
});

// Per-activity contracts: general ledger/read work is short; model proposal and
// verification allow for the slow calls; rehearsal/promotion wait for health.
const A = proxyActivities(opts('30s', 3));
const M = proxyActivities(opts('150s', 3, { heartbeatTimeout: '30s' }));   // 90 s model call inside
const V = proxyActivities(opts('210s', 2, { heartbeatTimeout: '30s' }));   // 180 s verification inside
const D = proxyActivities(opts('600s', 2, { heartbeatTimeout: '30s' }));   // deploy + health gate inside

export async function IncidentWorkflow({ incidentId, maxSteps = 24 }) {
  const state = { state: 'starting', step: 'load', waitingFor: null, since: new Date().toISOString() };
  const set = (patch) => Object.assign(state, patch, { since: new Date().toISOString() });
  setHandler(stateQuery, () => ({ ...state }));

  let decision = null;
  let cancelled = false;
  let cancelReason = null;
  let retryRequested = false;
  let approvalWait = null;
  setHandler(approvalDecisionSignal, (d) => { decision = d || { decision: 'rejected' }; });
  setHandler(cancelIncidentSignal, (c) => { cancelled = true; cancelReason = c?.reason || 'cancelled'; });
  setHandler(retryNowSignal, () => { retryRequested = true; });
  setHandler(killSwitchChangedSignal, (p) => { state.killSwitch = p?.on ?? null; });
  setHandler(pendingApprovalQuery, () => approvalWait
    ? { waiting: true, ...approvalWait, waitingSinceMs: Math.max(0, Date.now() - new Date(approvalWait.since).getTime()) }
    : { waiting: false });

  const done = (result) => {
    set({ state: 'finished', step: result.status, waitingFor: null });
    return result;
  };

  // 0 · load the incident and enforce the step budget through state.mjs
  const inc = await A.loadIncident({ incidentId });
  if (!inc) return done({ status: 'error', reason: 'no such incident' });
  if (inc.status === 'resolved' || inc.status === 'wontfix') return done({ status: 'already_closed', reason: `incident is ${inc.status}` });

  set({ state: 'running', step: 'budget' });
  const b0 = await A.checkBudget({ incidentId, add: 1 });
  if (!b0.ok) { await A.markDeadLetter({ incidentId, spent: b0.spent, max: b0.max }); return done({ status: 'budget_exhausted', spent: b0.spent, max: b0.max }); }
  if (cancelled) return done(await A.recordCancel({ incidentId, reason: cancelReason }));

  // 1 · a fault class with no specialist gets one at T0; the activity enforces
  //     the spawn-depth ceiling through state.mjs before creating anything
  set({ step: 'specialist' });
  const spec = await A.ensureSpecialistForIncident({ incidentId });

  // 2 · diagnose
  await A.transitionStatus({ incidentId, to: 'diagnosing', agent: 'Orchestrator' });
  set({ step: 'diagnose' });
  const h = await A.diagnoseIncident({ incidentId });
  if (!h || h.verdict !== 'actionable') {
    const note = `diagnosis ${h?.verdict || 'missing'} at ${h?.confidence ?? 0}`;
    await A.recordNeedsHuman({ incidentId, note });
    return done({ status: 'needs_human', confidence: h?.confidence ?? 0, reason: h?.verdict || 'missing', specialist: spec?.name || null });
  }
  if (cancelled) return done(await A.recordCancel({ incidentId, reason: cancelReason }));

  const w = await A.checkWrites({});
  if (!w.ok) {
    await A.recordStep({ incidentId, agent: 'Orchestrator', action: 'refused', summary: 'kill switch is on; no branch was written' });
    await A.recordNeedsHuman({ incidentId, note: 'kill switch is on' });
    return done({ status: 'refused', reason: w.reason || 'kill switch is on' });
  }
  const b1 = await A.checkBudget({ incidentId, add: 6 });
  if (!b1.ok) { await A.markDeadLetter({ incidentId, spent: b1.spent, max: b1.max }); return done({ status: 'budget_exhausted', spent: b1.spent, max: b1.max }); }

  const tPatch = await A.transitionStatus({ incidentId, to: 'patching', agent: 'Orchestrator' });
  if (!tPatch?.ok) return done({ status: 'refused', reason: tPatch?.reason || 'cannot enter patching' });

  // 3 · propose the smallest change
  set({ step: 'propose', waitingFor: null });
  const prop = await M.proposePatch({ incidentId });
  if (!prop?.ok) {
    await A.recordStep({ incidentId, agent: 'Surgeon', action: 'refused', summary: String(prop?.reason || 'proposal refused') });
    await A.recordNeedsHuman({ incidentId, note: String(prop?.reason || 'proposal refused') });
    return done({ status: 'refused', reason: prop?.reason || 'proposal refused' });
  }

  // 4 · Warden gate — before any test, branch or pull request
  set({ step: 'warden' });
  const W = await A.wardenCheck({ incidentId, proposal: prop });
  if (!W.pass) {
    await A.recordNeedsHuman({ incidentId, note: String(W.reason || 'warden blocked') });
    return done({ status: 'blocked', findings: W.findings || [], reason: W.reason || 'warden blocked' });
  }
  const tVerify = await A.transitionStatus({ incidentId, to: 'verifying', agent: 'Orchestrator' });
  if (!tVerify?.ok) return done({ status: 'refused', reason: tVerify?.reason || 'cannot enter verifying' });

  // 5 · prove it
  set({ step: 'verify' });
  const ver = await V.verifyPatch({ incidentId, proposal: prop });
  if (!ver.ok) {
    await A.recordNeedsHuman({ incidentId, note: String(ver.reason || 'tests failed') });
    return done({ status: 'tests_failed', output: String(ver.output || '').slice(-1500) });
  }
  const b2 = await A.checkBudget({ incidentId, add: 5 });
  if (!b2.ok) { await A.markDeadLetter({ incidentId, spent: b2.spent, max: b2.max }); return done({ status: 'budget_exhausted', spent: b2.spent, max: b2.max }); }
  if (cancelled) return done(await A.recordCancel({ incidentId, reason: cancelReason }));

  // 6 · write the branch, file and pull request (idempotency key pr:<incident>)
  set({ step: 'pull-request' });
  const pr = await M.openPullRequest({ incidentId, proposal: prop, warden: W, verification: ver });
  if (!pr?.ok) {
    await A.recordNeedsHuman({ incidentId, note: String(pr?.reason || 'pull request refused') });
    return done({ status: pr?.status || 'refused', reason: pr?.reason || 'pull request refused' });
  }

  // 7 · rehearse the branch when the subject has a rehearsal target
  set({ step: 'rehearse' });
  const rehearsal = await D.rehearse({ incidentId, headSha: pr.headSha, branch: pr.branch });
  const staged = rehearsal?.staged || null;
  if (staged?.status === 'deployed') await A.transitionStatus({ incidentId, to: 'staged', agent: 'Orchestrator' });

  // 8 · approval wait or automatic promotion, decided by the activity using the
  //     subject's policy (L1/L2 always a person; L3/L4 only when prod.auto)
  set({ step: 'approval-plan' });
  const plan = await A.planApproval({ incidentId, deploymentId: staged?.deployment || null, staged });
  let promoted = null;

  if (plan?.needsApproval) {
    set({ step: 'waiting-approval', waitingFor: 'approval' });
    const timings = await A.approvalTimings({ incidentId, approvalId: plan.approvalId });
    const wait = {
      approvalId: plan.approvalId, deploymentId: plan.deploymentId || staged?.deployment || null,
      since: new Date().toISOString(), slaDueAt: timings.slaDueAt, expiresAt: timings.expiresAt, escalated: false,
    };
    approvalWait = wait;
    set({ waitingFor: 'approval', approvalId: wait.approvalId, slaDueAt: wait.slaDueAt, expiresAt: wait.expiresAt });

    // durable wait: signal wakes it immediately; timers wake it at the SLA
    // (4 working hours) and at the hard expiry (24 h). The workflow never
    // polls and never promotes without a decision.
    let slaDone = false;
    while (decision === null && !cancelled) {
      if (retryRequested) {
        retryRequested = false;
        await A.recordStep({ incidentId, agent: 'Operator', action: 'retry-now', summary: 'retry requested while waiting for approval' });
      }
      const target = slaDone ? wait.expiresAt : wait.slaDueAt;
      const waitMs = Math.max(0, new Date(target).getTime() - Date.now());
      await condition(() => decision !== null || cancelled || retryRequested, waitMs);
      if (decision !== null || cancelled) break;
      if (retryRequested) continue;
      if (!slaDone) {
        await A.recordSlaBreach({ incidentId, approvalId: wait.approvalId });
        slaDone = true; wait.escalated = true;
        set({ waitingFor: 'approval-escalated', step: 'waiting-approval' });
        continue;
      }
      await A.recordApprovalExpired({ incidentId, approvalId: wait.approvalId, deploymentId: wait.deploymentId });
      approvalWait = null;
      return done({ status: 'expired', reason: 'approval expired after 24 hours without a decision' });
    }
    approvalWait = null;
    if (cancelled) return done(await A.recordCancel({ incidentId, reason: cancelReason }));
    set({ step: 'approval-decision', waitingFor: null });
    const dec = await A.recordApprovalDecision({ incidentId, approvalId: plan.approvalId, decision });
    if (!dec.approved) {
      await A.recordRejected({ incidentId, approvalId: plan.approvalId, by: dec.by, note: dec.note });
      return done({ status: 'rejected', reason: 'promotion rejected by a person' });
    }
    set({ step: 'promote' });
    promoted = await D.promoteDeployment({ incidentId, deploymentId: plan.deploymentId || staged.deployment });
    if (promoted?.status === 'refused') {
      await A.recordNeedsHuman({ incidentId, note: promoted.reason || 'promotion refused' });
      return done({ status: 'refused', reason: promoted.reason });
    }
  } else if (plan?.autoPromote) {
    set({ step: 'promote' });
    promoted = await D.promoteDeployment({ incidentId, deploymentId: staged.deployment });
    if (promoted?.status === 'refused') {
      await A.recordNeedsHuman({ incidentId, note: promoted.reason || 'promotion refused' });
      return done({ status: 'refused', reason: promoted.reason });
    }
  }

  // 9 · record outcome, apply a matching active skill, finish
  set({ step: 'finalize' });
  const fin = await A.finalizeIncident({
    incidentId,
    specialist: spec?.name || null,
    promoted: promoted?.status === 'deployed',
    staged: staged?.status === 'deployed',
  });

  const status = promoted
    ? (promoted.status === 'deployed' ? 'promoted'
      : promoted.status === 'rolled_back' ? 'rolled_back' : 'promote_failed')
    : (staged?.status === 'deployed' ? 'staged'
      : staged?.status === 'rolled_back' ? 'rolled_back'
      : staged?.status === 'failed' ? 'staging_failed' : 'pr_opened');
  return done({ status, pr: pr.pr || null, staged: staged || null, promoted: promoted || null, skill: fin?.skill || null, specialist: spec?.name || null });
}
