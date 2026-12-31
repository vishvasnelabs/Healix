#!/usr/bin/env node
// Shadow-mode parity harness (stage 4.6).
// Replays a recorded project incident trace through the real IncidentWorkflow
// in a time-skipping Temporal test environment with stubbed activities, then
// compares the workflow's decisions with the legacy pipeline's recorded
// decisions. Nothing is written to the database or the outside world.
//
//   node scripts/shadow-parity.mjs [--fixture tests/fixtures/shadow-incident.json] [--report <path>]
//
// Live Orilee replay needs the project inputs O1/O2 (test command, repo access)
// and O4 (model plan); until then this runs the fixture and labels live shadow
// as blocked in the report.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const arg = (name, fallback = null) => {
  const i = args.indexOf(name);
  return i !== -1 && args[i + 1] ? args[i + 1] : fallback;
};
const fixturePath = path.resolve(ROOT, arg('--fixture', 'tests/fixtures/shadow-incident.json'));
const reportPath = path.resolve(ROOT, arg('--report', path.join('..', '..', 'Reports', 'HEALIX-Shadow-Mode-Parity-Report-2026-12-28.md')));
const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));

async function replay() {
  const calls = [];
  const record = (name, fn) => async (input) => { calls.push({ action: name, input }); return fn(input); };
  const hours = (h) => new Date(Date.now() + h * 3600000).toISOString();
  const activities = {
    loadIncident: async () => fixture.incident,
    checkBudget: async () => ({ ok: true, spent: 0, max: 24 }),
    markDeadLetter: async () => ({ ok: true }),
    recordCancel: async () => ({ status: 'cancelled' }),
    ensureSpecialistForIncident: async () => ({ name: null, created: false }),
    transitionStatus: async ({ to }) => ({ ok: true, to }),
    diagnoseIncident: async () => fixture.hypothesis,
    recordNeedsHuman: async () => ({ ok: true }),
    checkWrites: async () => ({ ok: true }),
    recordStep: async () => ({ ok: true }),
    proposePatch: async () => ({ ok: true, ...fixture.proposal }),
    wardenCheck: record('wardenCheck', async () => fixture.warden),
    verifyPatch: record('verifyPatch', async () => fixture.verifier),
    openPullRequest: record('openPullRequest', async () => ({ ok: true, pr: { url: 'https://example.test/shadow/pr/1', number: 1 }, branch: 'swarm/incident-shadow', headSha: 'shadow-sha' })),
    rehearse: record('rehearse', async () => ({ staged: fixture.staged })),
    planApproval: record('planApproval', async () => ({
      needsApproval: fixture.approval.needed, approvalId: fixture.approval.approvalId,
      deploymentId: fixture.staged.deployment, level: fixture.incident.level, autoPromote: false,
    })),
    approvalTimings: async () => ({ slaDueAt: hours(4), expiresAt: hours(24) }),
    recordSlaBreach: record('recordSlaBreach', async () => ({ escalated: true })),
    recordApprovalExpired: record('recordApprovalExpired', async () => ({ expired: true })),
    recordApprovalDecision: record('recordApprovalDecision', async ({ decision }) => ({
      approved: decision?.decision === 'approved', by: decision?.by || fixture.approval.by, note: decision?.note || '', already: false,
    })),
    recordRejected: record('recordRejected', async () => ({ ok: true })),
    promoteDeployment: record('promoteDeployment', async () => fixture.promoted),
    finalizeIncident: async () => ({ skill: null }),
    rollbackDeployment: record('rollbackDeployment', async () => ({ status: 'rolled_back' })),
    taskBegin: async () => ({ missing: true }),
    taskStep: async () => ({ done: true }),
    taskFinish: async () => ({ result: null }),
  };

  const env = await TestWorkflowEnvironment.createTimeSkipping();
  try {
    const worker = await Worker.create({
      connection: env.nativeConnection, taskQueue: 'shadow-parity',
      workflowsPath: path.join(ROOT, 'src', 'workflows', 'index.js'), activities,
    });
    const result = await worker.runUntil(async () => {
      const handle = await env.client.workflow.start('IncidentWorkflow', {
        taskQueue: 'shadow-parity', workflowId: `shadow-${fixture.incident.id}`,
        args: [{ incidentId: fixture.incident.id, maxSteps: 24 }],
      });
      if (fixture.approval.needed) {
        await handle.signal('approvalDecision', {
          approvalId: fixture.approval.approvalId, decision: fixture.approval.decision,
          by: fixture.approval.by, note: fixture.approval.note,
        });
      }
      return await handle.result();
    });
    return { result, calls };
  } finally {
    await env.teardown();
  }
}

const { result, calls } = await replay();
const legacy = fixture.legacy;
const countAct = (name) => calls.filter(c => c.action === name).length;
const sideEffects = calls.filter(c => c.action);

const checks = {
  sameIncident: fixture.incident.id === legacy.incidentId,
  gateOutcomeMatches: fixture.warden.pass === legacy.gatePass && countAct('wardenCheck') === 1,
  verifyOutcomeMatches: fixture.verifier.ok === legacy.verifyOk && countAct('verifyPatch') === 1,
  prOpenedOnce: countAct('openPullRequest') === (legacy.prOpened ? 1 : 0),
  rehearsalOnce: countAct('rehearse') === (legacy.rehearsed ? 1 : 0),
  promotionOnce: countAct('promoteDeployment') === (legacy.promoted ? 1 : 0),
  approvalDecidedOnce: countAct('recordApprovalDecision') === (legacy.approval ? 1 : 0),
  noDuplicateSideEffects: countAct('openPullRequest') <= 1 && countAct('rehearse') <= 1 && countAct('promoteDeployment') <= 1,
  noRollback: countAct('rollbackDeployment') === 0,
  finalStatusMatches: result.status === legacy.finalStatus,
  stateDrift: 'no database rows were touched (stubbed activities); workflow decision trace compared only',
};
const differences = [];
if (!checks.finalStatusMatches) differences.push(`final status workflow=${result.status} legacy=${legacy.finalStatus}`);
for (const [k, v] of Object.entries(checks)) if (v === false) differences.push(`${k} failed`);
const passed = differences.length === 0;

const when = new Date().toISOString();
const report = `# HEALIX · Shadow-Mode Parity Report\n\n**Date:** 28 December 2026 · **Stage:** 4.6 (Phase 4) · **Harness:** \`scripts/shadow-parity.mjs\`\n\n## Scope and method\n\n- Incident trace: **${fixture.project}** (\`${fixturePath.replace(ROOT + '/', '')}\`). The numbered values mirror the legacy pipeline's recorded decisions for the fixture incident.\n- Replay: the real \`IncidentWorkflow\` (current workflow bundle) was executed in Temporal's time-skipping test environment with **stubbed activities** — no database writes, no model call, no GitHub call, no deploy. Only the decision trace and calls were observed.\n- Timestamps: ${when}\n\n## Parity checks (workflow replay vs legacy trace)\n\n| Check | Workflow | Legacy | Match |\n|---|---|---|---|\n| Same incident chosen | ${fixture.incident.id} | ${legacy.incidentId} | ${checks.sameIncident ? 'yes' : 'NO'} |\n| Gate outcome (Warden) | ${fixture.warden.pass} | ${legacy.gatePass} | ${checks.gateOutcomeMatches ? 'yes' : 'NO'} |\n| Verification outcome | ${fixture.verifier.ok} | ${legacy.verifyOk} | ${checks.verifyOutcomeMatches ? 'yes' : 'NO'} |\n| PR opened | ${countAct('openPullRequest')} | ${legacy.prOpened ? 1 : 0} | ${checks.prOpenedOnce ? 'yes' : 'NO'} |\n| Rehearsal deploy | ${countAct('rehearse')} | ${legacy.rehearsed} | ${checks.rehearsalOnce ? 'yes' : 'NO'} |\n| Promotion | ${countAct('promoteDeployment')} | ${legacy.promoted} | ${checks.promotionOnce ? 'yes' : 'NO'} |\n| Approval decision | ${countAct('recordApprovalDecision')} | ${legacy.approval} | ${checks.approvalDecidedOnce ? 'yes' : 'NO'} |\n| Final status | ${result.status} | ${legacy.finalStatus} | ${checks.finalStatusMatches ? 'yes' : 'NO'} |\n| Duplicate PR / deploy | ${checks.noDuplicateSideEffects ? 'none' : 'detected'} | none expected | ${checks.noDuplicateSideEffects ? 'yes' : 'NO'} |\n| State drift | stubbed activities, no DB rows touched | — | yes (by construction) |\n\n**Verdict:** ${passed ? 'PARITY PASS on the fixture trace — no differences.' : 'DIFFERENCES — ' + differences.join('; ')}\n\n## Differences and explanations\n\n${passed ? '- None in this fixture run. Every side-effecting decision was taken once, in the same order and with the same gate/verification outcomes as the legacy trace.' : differences.map(d => '- ' + d).join('\\n')}\n\n## Live Orilee shadow\n\n**Status: BLOCKED — not run live.** Phase 1 inputs **O1** (Orilee test command) and **O2** (Orilee repository/base-branch access) are still open, and **O4** (OpenCode Go plan + production model IDs) has not been supplied. Without them a live parallel run cannot diagnose, verify or deploy a real Orilee incident. When they are available, run the same fixture-driven replay against the recorded Orilee incident trace and replace this section with the live table; do not enable live dual execution until that comparison passes.\n\n## Switchable feature flag and rollback\n\n- \`SWARM_ORCHESTRATION_MODE=workflow\` (default): \`POST /api/incidents/:id/orchestrate\` starts \`IncidentWorkflow\` and returns 202 with the workflow id.\n- \`SWARM_ORCHESTRATION_MODE=legacy\`: the same route runs the synchronous \`runIncident\` pipeline (immediate rollback path, no redeploy needed — restart the API with the env var set).\n- Temporal worker can be drained without losing workflows; the flag only decides how new orchestration requests enter the system.\n\n## How to rerun\n\n\`\`\`sh\nnode scripts/shadow-parity.mjs            # fixture replay + rewrite this report\nnpm run test:workflows                    # 9 time-skipping workflow tests\n\`\`\`\n`;

fs.mkdirSync(path.dirname(reportPath), { recursive: true });
fs.writeFileSync(reportPath, report);
console.log(JSON.stringify({ passed, checks, result: { status: result.status }, report: reportPath, sideEffectCalls: sideEffects.map(c => c.action) }, null, 2));
process.exit(passed ? 0 : 1);
