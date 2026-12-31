// Activities · thin wrappers around the HEALIX domain modules.
// Each one reads/writes the ledger, checks the kill switch where it can touch
// the outside world, carries an idempotency key for its side effect, and
// heartbeats while a slow call is in flight.

import fs from 'node:fs/promises';
import path from 'node:path';
import { Context } from '@temporalio/activity';
import { q, withTransaction } from '../db.mjs';
import { transition, budgetGate, spawnDepthAllowed, rejectIncident } from '../state.mjs';
import { diagnose } from '../cartographer.mjs';
import { propose } from '../surgeon.mjs';
import { checkPatch } from '../warden.mjs';
import { verify } from '../verifier.mjs';
import { readTestSource } from '../evidence.mjs';
import { createBranch, putFile, openPR, headSha, repo as ghRepo } from '../github.mjs';
import { deploy, promote, rollback } from '../herald.mjs';
import { recordOutcome, ensureSpecialist } from '../factory.mjs';
import { enqueueOutbox, enqueueNotification, deliverOutboxRow, dispatchOutboxBatch } from '../outbox.mjs';
import { approvalDeadlines } from '../working-hours.mjs';
import { purgeLlmRetention } from '../llm/index.mjs';
import { tick as autopilotTick } from '../autopilot.mjs';
import { skills, matchSkill, applySkill } from '../skills.mjs';
import { probeAll, scanLogs as scanLogsImpl, settleLogIncidents as settleImpl } from '../sentinel.mjs';
import { reindex } from '../indexer.mjs';
import { writesOn, isWritesRefusal } from '../writes.mjs';
import { githubToken } from '../secrets.mjs';
import { remembered, remember } from '../idempotency.mjs';
import { think, inbox, say } from '../worker.mjs';

const plain = (x) => (x === undefined ? null : JSON.parse(JSON.stringify(x)));
const beat = (detail) => { try { Context.current().heartbeat(detail); } catch { /* not inside an activity context */ } };
// Long verifier runs (fresh clone + dependency install + test suite) can take
// over the activity heartbeat timeout; keep heartbeating while the promise runs.
async function beatWhile(detail, fn) {
  const timer = setInterval(() => beat(detail), 10000);
  try { return await fn(); } finally { clearInterval(timer); }
}

const step = (incidentId, agent, action, summary, payload) =>
  q(`insert into incident_steps(incident_id,agent,action,summary,payload) values ($1,$2,$3,$4,$5)`,
    [incidentId, agent, action, summary, payload ? JSON.stringify(payload) : null]);

const runRow = (agent, incidentId, action, ms, ok, extra = {}) =>
  q(`insert into runs(agent,incident_id,action,ms,ok,tokens_in,tokens_out,model,reasoning_tokens)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [agent, incidentId, action, ms, ok, extra.tokensIn || 0, extra.tokensOut || 0, extra.model || null, extra.reasoning || 0]);

const workflowIdOf = () => { try { return Context.current().info.workflowExecution.workflowId || null; } catch { return null; } };

const subjectOf = async (incidentId) => {
  const r = await q(`select s.*, i.hypothesis, i.patch, i.level, i.status as incident_status
                       from incidents i join subjects s on s.id=i.subject_id where i.id=$1`, [incidentId]);
  return r.rows[0] || null;
};

/* ── IncidentWorkflow activities ─────────────────────────────────────────── */

export async function loadIncident({ incidentId }) {
  const r = await q(`select i.*, s.slug, s.name as subject_name, s.repo, s.repo_path, s.deploy,
                            s.test_cmds, s.require_tests, s.confidence_floor, s.max_diff_lines,
                            s.max_files, s.forbidden_paths, s.tier as subject_tier, s.org_id as subject_org_id
                       from incidents i join subjects s on s.id=i.subject_id where i.id=$1`, [incidentId]);
  return plain(r.rows[0] || null);
}

export async function checkBudget({ incidentId, add = 0 }) {
  return budgetGate(incidentId, add);
}

export async function markDeadLetter({ incidentId, spent, max }) {
  await q(`update incidents set needs_human=$2, status='needs_human' where id=$1`,
    [incidentId, `step ceiling reached (${spent}/${max})`]);
  await step(incidentId, 'Orchestrator', 'dead-letter', 'step ceiling reached', { spent, max });
  return { ok: true, spent, max };
}

export async function recordCancel({ incidentId, reason }) {
  await step(incidentId, 'Orchestrator', 'cancelled', String(reason || 'cancelled').slice(0, 200));
  return { status: 'cancelled', reason: reason || 'cancelled' };
}

export async function ensureSpecialistForIncident({ incidentId }) {
  const inc = (await q('select * from incidents where id=$1', [incidentId])).rows[0];
  if (!inc || inc.kind !== 'log') return { name: null, created: false };
  const sig = String(inc.detail || '').match(/Signature ([0-9a-f]{8})/)?.[1] || 'unclassified';
  if (!spawnDepthAllowed(0)) {
    await step(incidentId, 'Orchestrator', 'refused', 'spawn depth ceiling reached for a new specialist');
    return { name: null, created: false, refused: true };
  }
  const mk = await ensureSpecialist({
    faultClass: `log-${sig}`,
    incidentId,
    description: 'reads a log signature and proposes the smallest guard',
  });
  if (mk.created) await step(incidentId, 'Orchestrator', 'created-agent', `${mk.agent.name} at T0 on probation`);
  return plain({ name: mk.agent?.name || null, created: mk.created });
}

export async function transitionStatus({ incidentId, to, agent = 'Orchestrator', note = null }) {
  const r = await transition(incidentId, to, { agent, note });
  return plain(r);
}

export async function diagnoseIncident({ incidentId }) {
  beat({ stage: 'diagnose' });
  const h = await diagnose(incidentId);
  return plain(h || null);
}

export async function recordNeedsHuman({ incidentId, note }) {
  const r = await transition(incidentId, 'needs_human', { agent: 'Orchestrator', note: String(note || '').slice(0, 200) });
  if (!r.ok) {
    // the incident was already past the point where this transition is legal
    await q(`update incidents set needs_human=coalesce(needs_human,$2) where id=$1`, [incidentId, String(note || '').slice(0, 200)]);
  }
  return plain(r);
}

export async function recordStep({ incidentId, agent = 'Orchestrator', action, summary, payload = null }) {
  await step(incidentId, agent, action, String(summary || '').slice(0, 500), payload);
  return { ok: true };
}

export async function checkWrites(_ = {}) {
  const on = await writesOn();
  return { ok: on, reason: on ? null : 'kill switch is on' };
}

export async function proposePatch({ incidentId }) {
  const inc = (await q(`select i.*, s.* from incidents i join subjects s on s.id=i.subject_id where i.id=$1`, [incidentId])).rows[0];
  if (!inc) return { ok: false, reason: 'no such incident' };
  const h = inc.hypothesis;
  if (!h || h.verdict !== 'actionable') return { ok: false, reason: `diagnosis is ${h?.verdict || 'missing'} (${h?.confidence ?? 0}), not actionable` };

  const subj = (await q('select * from subjects where id=$1', [inc.subject_id])).rows[0];
  const target = subj.repo || ghRepo();

  // capture the failing suite first so the patch author sees the real assertions
  const cmdsEarly = Array.isArray(subj.test_cmds) ? subj.test_cmds : [];
  let baselineOutput = null, testSource = null;
  if (subj.require_tests && cmdsEarly.length) {
    const base = await beatWhile({ stage: 'baseline-tests' }, () => verify({ subject: subj, files: [], repoSlug: target, token: githubToken(), cmds: cmdsEarly }));
    baselineOutput = base.output || null;
    const evidence = await readTestSource(baselineOutput, subj.repo_path).catch(() => null);
    testSource = evidence?.source || null;
  }

  const t0 = Date.now();
  beat({ stage: 'propose' });
  const prop = await propose({ subject: subj, incident: inc, hypothesis: h, testOutput: baselineOutput, testSource });
  // audit row is written by the LLM Brain gateway; tx carries usage only
  const tx = prop.transcript || null;
  await runRow('Surgeon', incidentId, 'propose', prop.ms ?? (Date.now() - t0), Boolean(prop.ok), {
    tokensIn: tx?.tokensIn || 0, tokensOut: tx?.tokensOut || 0, model: tx?.model || null, reasoning: tx?.reasoning || 0,
  });
  if (!prop.ok) {
    const why = prop.modelError ? `${prop.reason} (model: ${prop.modelError})` : prop.reason;
    await step(incidentId, 'Surgeon', 'refused', why);
    return { ok: false, reason: why };
  }
  await step(incidentId, 'Surgeon', 'proposed', `${prop.strategy}: ${prop.explanation}`, { path: prop.path, line: prop.line });
  return plain({
    ok: true, strategy: prop.strategy, path: prop.path, line: prop.line,
    before: prop.before, after: prop.after, explanation: prop.explanation, find: prop.find, replace: prop.replace,
  });
}

export async function wardenCheck({ incidentId, proposal }) {
  const subj = await subjectOf(incidentId);
  if (!subj) return { pass: false, findings: [], changed: 0, reason: 'no subject' };
  const W = checkPatch({ files: [{ path: proposal.path, before: proposal.before, after: proposal.after }], subject: subj });
  await runRow('Warden', incidentId, 'gate', 0, W.pass);
  if (!W.pass) {
    const worst = W.findings.filter(f => f.severity === 'block').map(f => f.message);
    await step(incidentId, 'Warden', 'blocked', worst.join('; '), { findings: W.findings });
    return plain({ pass: false, findings: W.findings, changed: W.changed, reason: worst[0] || 'warden blocked' });
  }
  await step(incidentId, 'Warden', 'cleared', `${W.changed} changed lines, no secret, no forbidden path, no dependency change`);
  await q(`update incidents set patch = coalesce(patch,'{}'::jsonb) || $2::jsonb where id=$1`,
    [incidentId, JSON.stringify({ warden: W })]);
  return plain({ pass: true, findings: W.findings, changed: W.changed });
}

export async function verifyPatch({ incidentId, proposal }) {
  const inc = (await q(`select i.*, s.slug, s.name, s.repo, s.deploy, s.test_cmds, s.require_tests, s.org_id
                          from incidents i join subjects s on s.id=i.subject_id where i.id=$1`, [incidentId])).rows[0];
  if (!inc) return { ran: false, ok: false, output: 'no such incident', ms: 0 };
  const subj = await subjectOf(incidentId);
  const target = subj.repo || ghRepo();
  const cmds = Array.isArray(subj.test_cmds) ? subj.test_cmds : [];
  let V;
  if (!subj.require_tests) {
    V = { ran: false, ok: true, output: 'tests not required for this subject', ms: 0, commands: [] };
  } else {
    V = await beatWhile({ stage: 'verify' }, () => verify({ subject: subj, files: [{ path: proposal.path, content: proposal.after }], repoSlug: target, token: githubToken(), cmds }));
    await runRow('Verifier', incidentId, 'verify', V.ms ?? 0, V.ok);
  }
  await q(`update incidents set patch = coalesce(patch,'{}'::jsonb) || $2::jsonb where id=$1`,
    [incidentId, JSON.stringify({ verifier: V })]);
  if (!V.ok) {
    await step(incidentId, 'Verifier', 'failed',
      (V.commands || []).map(c => `${c.cmd} → ${c.code}`).join(', ') || 'no command ran',
      { output: String(V.output || '').slice(-1500) });
    return plain(V);
  }
  await step(incidentId, 'Verifier', 'verified',
    (V.commands || []).map(c => `${c.cmd} → 0`).join(', ') || 'tests not required');
  return plain(V);
}

export async function openPullRequest({ incidentId, proposal, warden, verification }) {
  const inc = (await q(`select i.*, s.slug, s.name, s.repo, s.repo_path, s.deploy, s.test_cmds, s.require_tests, s.org_id
                          from incidents i join subjects s on s.id=i.subject_id where i.id=$1`, [incidentId])).rows[0];
  if (!inc) return { ok: false, status: 'error', reason: 'no such incident' };
  const subject = await subjectOf(incidentId);
  const target = subject.repo || ghRepo();
  const existing = await remembered(`pr:${incidentId}`);
  if (existing?.ref?.ok) return { ...existing.ref, replayed: true };

  const h = inc.hypothesis || {};
  // recovery: a previous attempt may have opened the PR before its ledger row
  if (inc.pr_url && inc.branch) {
    const sha = await headSha(inc.branch, { repo: target }).catch(() => null);
    const recovered = plain({ ok: true, pr: { url: inc.pr_url, number: inc.pr_number }, branch: inc.branch, headSha: sha, path: proposal.path, explanation: proposal.explanation });
    await remember(`pr:${incidentId}`, 'pull_request', recovered, { incidentId });
    return recovered;
  }
  if (!(await writesOn())) return { ok: false, status: 'refused', reason: 'kill switch is off' };

  const branch = `swarm/incident-${String(incidentId).slice(0, 8)}`;
  await createBranch(branch, undefined, { repo: target });
  const written = await putFile({
    repo: target, path: proposal.path, content: proposal.after, branch,
    message: `fix: ${inc.title}\n\nIncident ${String(incidentId).slice(0, 8)} · ${proposal.explanation}`,
  });
  const head = written?.commit || await headSha(branch, { repo: target });

  const body = [
    `## ${inc.title}`, '',
    `**Incident** ${incidentId}`,
    `**Subject** ${inc.slug}`,
    `**Diagnosis** confidence ${Math.round((h.confidence || 0) * 100)}% (floor ${Math.round((h.floor || 0) * 100)}%)`, '',
    '### Cause', h.cause || '—', '',
    '### Change', `\`${proposal.path}\` line ${proposal.line}`, '',
    '```diff',
    `- ${proposal.before.split('\n')[Math.max(0, (proposal.line || 1) - 1)]}`,
    `+ ${proposal.after.split('\n')[Math.max(0, (proposal.line || 1) - 1)]}`,
    '```', '',
    `Why: ${proposal.explanation || 'smallest change addressing the cause'}.`, '',
    '### Gates',
    `- Warden: clear (${warden.changed} lines changed, no secrets, no forbidden path, no dependency change)`,
    subject.require_tests
      ? `- Verifier: ${(verification.commands || []).map(c => c.cmd + ' → 0').join(', ') || 'verified'}`
      : '- Verifier: not required for this subject', '',
    '### Evidence', ...((h.evidence || []).map(e => `- ${e.kind}: ${e.text}`)), '',
    '---', '_Opened by Swarm. It cannot merge this pull request; a person decides._',
  ].join('\n');

  beat({ stage: 'put-file' });
  const pr = await openPR({ repo: target, title: `fix: ${inc.title}`, body, head: branch });
  await q(`update incidents set pr_url=$2, pr_number=$3, branch=$4, patch=$5 where id=$1`,
    [incidentId, pr.url, pr.number, branch, JSON.stringify({
      strategy: proposal.strategy, path: proposal.path, line: proposal.line,
      explanation: proposal.explanation, find: proposal.find, replace: proposal.replace,
      strategy_used: proposal.strategy, warden, verifier: verification,
    })]);
  await step(incidentId, 'Surgeon', 'opened-pr', `#${pr.number} on ${target}`, { url: pr.url, branch });
  await emitOnce(`webhook:patch.opened:${incidentId}`, 'patch.opened',
    { incident: incidentId, subject: inc.slug, pr: pr.url, number: pr.number, path: proposal.path }, inc.org_id, incidentId);
  await recordOutcome('Cartographer', { correct: true, incidentId, note: 'hypothesis produced a merged-ready change' }).catch(() => {});
  await recordOutcome('Surgeon', { correct: true, incidentId, note: 'patch passed every gate' }).catch(() => {});
  await runRow('Surgeon', incidentId, 'open-pr', 0, true);

  const result = plain({ ok: true, pr: { url: pr.url, number: pr.number }, branch, headSha: head, path: proposal.path, explanation: proposal.explanation });
  await remember(`pr:${incidentId}`, 'pull_request', result, { incidentId });
  return result;
}

export async function rehearse({ incidentId, headSha: head = null, branch = null }) {
  const inc = (await q(`select i.*, s.slug, s.name, s.repo, s.repo_path, s.deploy, s.test_cmds, s.require_tests, s.org_id
                          from incidents i join subjects s on s.id=i.subject_id where i.id=$1`, [incidentId])).rows[0];
  if (!inc) return { staged: null, skipped: true, reason: 'no such incident' };
  if (!inc.deploy || process.env.SWARM_AUTO_STAGE === '0') return { staged: null, skipped: true };
  if (!(await writesOn())) return { staged: { status: 'refused', reason: 'kill switch is off' }, skipped: false };

  const subject = await subjectOf(incidentId);
  const target = subject.repo || ghRepo();
  const sha = head || (branch ? await headSha(branch, { repo: target }).catch(() => null) : null);
  const key = `deploy:staging:${incidentId}:${sha || branch || 'head'}`;
  const prior = await remembered(key);
  if (prior?.ref) return { staged: prior.ref, replayed: true };

  beat({ stage: 'rehearsal-deploy' });
  let staged;
  try {
    staged = await beatWhile({ stage: 'rehearse-deploy' }, () => deploy({ subject, sha: sha || branch, branch, incidentId }));
  } catch (e) {
    if (isWritesRefusal(e)) return { staged: { status: 'refused', reason: String(e.message || e) }, skipped: false };
    await step(incidentId, 'Herald', 'staging-failed', String(e?.message || e).slice(0, 160));
    return { staged: { status: 'failed', error: String(e?.message || e) }, skipped: false };
  }
  await q(`update incidents set patch = coalesce(patch,'{}'::jsonb) || $2::jsonb where id=$1`,
    [incidentId, JSON.stringify({ deployment: { id: staged.deployment, status: staged.status } })]);
  if (staged.status === 'deployed') {
    await step(incidentId, 'Herald', 'staged', `rehearsal clean · ${(staged.canary || []).length} path(s)`);
  } else {
    await step(incidentId, 'Herald', staged.status === 'rolled_back' ? 'rolled_back' : 'staging-failed', staged.status);
  }
  const result = plain({ status: staged.status, deployment: staged.deployment || null, health: staged.health || null,
    canary: staged.canary || [], rolled_back: staged.status === 'rolled_back' || staged.status === 'failed' });
  if (result.status === 'deployed') await remember(key, 'deploy_staging', result, { incidentId });
  return { staged: result };
}

export async function rollbackDeployment({ incidentId, deploymentId, reason = 'workflow rollback' }) {
  if (!deploymentId) return { status: 'skipped', reason: 'no deployment to roll back' };
  if (!(await writesOn())) return { status: 'refused', reason: 'kill switch is off' };
  const key = `rollback:${deploymentId}`;
  const prior = await remembered(key);
  if (prior?.ref) return { ...prior.ref, replayed: true };
  beat({ stage: 'rollback' });
  try {
    const out = await rollback(deploymentId, String(reason || 'workflow rollback').slice(0, 160));
    const result = plain({ status: out.ok ? 'rolled_back' : 'failed', deployment: deploymentId, health: out.health || null, reason: out.reason || null });
    await step(incidentId, 'Herald', out.ok ? 'rolled_back' : 'rollback-failed', `rollback ${result.status}: ${result.reason || 'restored previous build'}`).catch(() => {});
    await remember(key, 'rollback', result, { incidentId });
    return result;
  } catch (e) {
    if (isWritesRefusal(e)) return { status: 'refused', reason: String(e.message || e) };
    return { status: 'failed', deployment: deploymentId, error: String(e?.message || e).slice(0, 300) };
  }
}

export async function planApproval({ incidentId, deploymentId = null, staged = null }) {
  const inc = (await q(`select i.*, s.slug, s.name, s.org_id, s.deploy from incidents i join subjects s on s.id=i.subject_id where i.id=$1`, [incidentId])).rows[0];
  if (!inc) return { needsApproval: false, autoPromote: false };
  if (!staged || staged.status !== 'deployed' || !staged.deployment || !deploymentId) return { needsApproval: false, autoPromote: false };
  if (!inc.deploy?.prod?.auto) return { needsApproval: false, autoPromote: false };
  const lv = Number(inc.level || 4);
  if (lv > 2) return { needsApproval: false, autoPromote: true, deploymentId, level: lv };

  // L1/L2 always wait for a person — the workflow waits on a signal, not a poll
  const pending = (await q(`select id from approvals where incident_id=$1 and status='pending' order by created_at desc limit 1`, [incidentId])).rows[0];
  let approvalId = pending?.id || null;
  if (approvalId) {
    const dl = approvalDeadlines(new Date());
    await q(`update approvals set sla_due_at=coalesce(sla_due_at,$2::timestamptz), expires_at=coalesce(expires_at,$3::timestamptz),
                    workflow_id=coalesce(workflow_id,$4) where id=$1`, [approvalId, dl.slaDueAt, dl.expiresAt, workflowIdOf()]);
  }
  if (!approvalId) {
    const key = `approval:${incidentId}:${deploymentId}`;
    const prior = await remembered(key);
    if (prior?.ref?.approvalId) {
      approvalId = prior.ref.approvalId;
    } else {
      const deadlines = approvalDeadlines(new Date());
      const created = await q(`insert into approvals(org_id, subject_id, incident_id, kind, title, detail, impact, level, status, payload,
                                                     requested_by, sla_due_at, expires_at, workflow_id)
        values ($1,$2,$3,'promote',$4,$5,$6,$7,'pending',$8,$9,$10,$11,$12) returning id`,
        [inc.org_id, inc.subject_id, incidentId,
         `Promote fix to production · L${lv} ${lv === 1 ? 'Critical' : 'High'}`,
         `Rehearsal passed (${(staged.canary || []).length} paths). Waiting for approval before production.`,
         lv === 1 ? 'Critical — service unavailable: production health checks are failing.' : 'High — user-facing errors or degraded behaviour.',
         lv, JSON.stringify({ deployment: deploymentId, subject: inc.slug, incident: incidentId,
           staging: { deployment: deploymentId, status: staged.status, canary_paths: (staged.canary || []).length, health_ms: staged.health?.ms || null } }),
         'Orchestrator', deadlines.slaDueAt, deadlines.expiresAt, workflowIdOf()]);
      approvalId = created.rows?.[0]?.id || null;
      if (approvalId) {
        await remember(key, 'approval', { approvalId, deploymentId }, { incidentId });
        await step(incidentId, 'Herald', 'awaiting-approval', `L${lv} fix needs approval before production`, { approvalId, deploymentId });
      }
    }
  }
  return { needsApproval: Boolean(approvalId), approvalId, deploymentId, level: lv, autoPromote: false };
}

export async function approvalTimings({ incidentId, approvalId }) {
  const row = (await q('select sla_due_at, expires_at from approvals where id=$1 and incident_id=$2', [approvalId, incidentId])).rows[0];
  if (row && row.sla_due_at && row.expires_at) {
    return { slaDueAt: new Date(row.sla_due_at).toISOString(), expiresAt: new Date(row.expires_at).toISOString() };
  }
  const dl = approvalDeadlines(new Date());
  await q(`update approvals set sla_due_at=coalesce(sla_due_at,$2::timestamptz), expires_at=coalesce(expires_at,$3::timestamptz)
            where id=$1 and incident_id=$4`, [approvalId, dl.slaDueAt, dl.expiresAt, incidentId]);
  return dl;
}

export async function recordSlaBreach({ incidentId, approvalId }) {
  const outboxRow = await withTransaction(async (client) => {
    const upd = await client.query(`update approvals set escalated_at=coalesce(escalated_at, now())
      where id=$1 and incident_id=$2 and status='pending' returning id, org_id, title, level, sla_due_at, expires_at`, [approvalId, incidentId]);
    if (!upd.rowCount) return null;
    const dup = await client.query(`select 1 from incident_steps
      where incident_id=$1 and action='sla-breach' and payload->>'approval'=$2 limit 1`, [incidentId, approvalId]);
    if (!dup.rowCount) {
      await client.query(`insert into incident_steps(incident_id,agent,action,summary,payload)
        values ($1,'Orchestrator','sla-breach',$2,$3)`,
        [incidentId, 'approval SLA breached — escalation sent to the configured channel',
         JSON.stringify({ approval: approvalId, sla_due_at: upd.rows[0].sla_due_at, expires_at: upd.rows[0].expires_at })]);
    }
    return enqueueNotification({
      orgId: upd.rows[0].org_id, event: 'approval.escalated',
      payload: {
        approval_id: approvalId, incident_id: incidentId, title: upd.rows[0].title, level: upd.rows[0].level,
        sla_due_at: upd.rows[0].sla_due_at, expires_at: upd.rows[0].expires_at,
        message: 'Approval SLA breached — a person must decide; the workflow is still waiting.',
      },
      dedupeKey: `approval.sla:${approvalId}`,
    }, client);
  });
  if (outboxRow) await deliverOutboxRow(outboxRow).catch(() => {});
  return { escalated: Boolean(outboxRow), outboxId: outboxRow?.id || null };
}

export async function recordApprovalExpired({ incidentId, approvalId, deploymentId = null }) {
  const outboxRow = await withTransaction(async (client) => {
    const upd = await client.query(`update approvals set status='expired',
        decided_by=coalesce(decided_by,'system:expired'), decided_at=coalesce(decided_at, now())
      where id=$1 and incident_id=$2 and status='pending' returning id, org_id, title, level`, [approvalId, incidentId]);
    if (!upd.rowCount) return null;
    await client.query(`update incidents set status='needs_human', needs_human=$2 where id=$1`,
      [incidentId, 'approval expired after 24 hours without a decision']);
    const dup = await client.query(`select 1 from incident_steps
      where incident_id=$1 and action='approval-expired' and payload->>'approval'=$2 limit 1`, [incidentId, approvalId]);
    if (!dup.rowCount) {
      await client.query(`insert into incident_steps(incident_id,agent,action,summary,payload)
        values ($1,'Orchestrator','approval-expired',$2,$3)`,
        [incidentId, 'approval expired after 24 hours without a decision',
         JSON.stringify({ approval: approvalId, deployment: deploymentId })]);
    }
    return enqueueNotification({
      orgId: upd.rows[0].org_id, event: 'approval.expired',
      payload: {
        approval_id: approvalId, incident_id: incidentId, title: upd.rows[0].title, level: upd.rows[0].level,
        message: 'Approval expired after 24 hours — nothing was promoted; incident needs a person.',
      },
      dedupeKey: `approval.expired:${approvalId}`,
    }, client);
  });
  if (outboxRow) await deliverOutboxRow(outboxRow).catch(() => {});
  return { expired: Boolean(outboxRow), outboxId: outboxRow?.id || null };
}

export async function recordApprovalDecision({ incidentId, approvalId, decision }) {
  const d = decision || {};
  const want = d.decision === 'approved' || d.decision === 'approve' ? 'approved' : 'rejected';
  const result = await withTransaction(async (client) => {
    const cur = (await client.query('select * from approvals where id=$1 and incident_id=$2 for update', [approvalId, incidentId])).rows[0];
    if (!cur) return { final: null };
    if (cur.status !== 'pending') return { final: cur, fresh: false };
    const who = String(d.by || 'operator').slice(0, 60);
    const note = String(d.note || d.comment || '').slice(0, 300);
    const upd = await client.query(`update approvals set status=$2, decided_by=$3, decided_at=now(), note=$4 where id=$1 returning *`,
      [approvalId, want, who, note]);
    const action = want === 'approved' ? 'approval-approved' : 'approval-rejected';
    const exists = await client.query(`select 1 from incident_steps
      where incident_id=$1 and action=$2 and payload->>'approval'=$3 limit 1`, [incidentId, action, approvalId]);
    if (!exists.rowCount) {
      await client.query(`insert into incident_steps(incident_id,agent,action,summary,payload)
        values ($1,'Operator',$2,$3,$4)`,
        [incidentId, action, (want === 'approved' ? 'approved by ' : 'approval rejected by ') + who + (note ? ': ' + note : ''),
         JSON.stringify({ approval: approvalId, by: who, comment: note, via: 'temporal-signal' })]);
    }
    const outboxRow = await enqueueNotification({
      orgId: cur.org_id, event: want === 'approved' ? 'approval.approved' : 'approval.rejected',
      payload: {
        approval_id: approvalId, incident_id: incidentId, decision: want, by: who, comment: note,
        title: cur.title, level: cur.level,
      },
      dedupeKey: `approval.decided:${approvalId}`,
    }, client);
    return { final: upd.rows[0], fresh: true, outboxRow };
  });
  if (!result.final) return { approved: false, by: 'unknown', note: 'approval row missing', already: false };
  if (result.outboxRow) await deliverOutboxRow(result.outboxRow).catch(() => {});
  return {
    approved: result.final.status === 'approved', status: result.final.status,
    by: result.final.decided_by || d.by || 'operator', note: result.final.note || '',
    already: !result.fresh,
  };
}

export async function recordRejected({ incidentId, approvalId, by, note }) {
  const r = await rejectIncident(incidentId, `promotion rejected by ${by || 'operator'}${note ? ': ' + note : ''}`);
  return plain({ ok: true, approvalId, ...r });
}

export async function promoteDeployment({ incidentId, deploymentId }) {
  if (!deploymentId) return { status: 'skipped', reason: 'no deployment to promote' };
  if (!(await writesOn())) return { status: 'refused', reason: 'kill switch is off' };
  const key = `promote:${deploymentId}`;
  const prior = await remembered(key);
  if (prior?.ref) return { ...prior.ref, replayed: true };

  beat({ stage: 'promote' });
  let out;
  try {
    out = await promote(deploymentId);
  } catch (e) {
    if (isWritesRefusal(e)) return { status: 'refused', reason: String(e.message || e) };
    const failed = plain({ status: 'failed', deployment: deploymentId, error: String(e?.message || e).slice(0, 300) });
    await step(incidentId, 'Herald', 'promote-failed', failed.error);
    await remember(key, 'promote', failed, { incidentId });
    return failed;
  }
  const result = plain({ status: out.status, deployment: out.deployment || deploymentId, health: out.health || null, canary: out.canary || [], ms: out.ms || 0 });
  if (out.status === 'deployed') {
    await step(incidentId, 'Herald', 'promoted', 'production healthy after promotion', { deployment: result.deployment, health_ms: out.health?.ms });
  } else {
    await step(incidentId, 'Herald', 'promote-failed', `promotion ${out.status}`);
  }
  await remember(key, 'promote', result, { incidentId });
  return result;
}

export async function finalizeIncident({ incidentId, specialist = null, promoted = false, staged = false }) {
  const inc = (await q('select * from incidents where id=$1', [incidentId])).rows[0];
  if (!inc) return { skill: null };

  if (specialist) {
    await step(incidentId, 'Orchestrator', 'specialist-outcome',
      `${specialist} produced ${promoted ? 'a promoted fix' : staged ? 'a staged fix' : 'a pull request'}`, { specialist });
  }
  if (staged || promoted) {
    const key = `outcome:herald:${incidentId}`;
    if (!(await remembered(key))) {
      await recordOutcome('Herald', { correct: promoted, incidentId, note: promoted ? 'promotion completed cleanly' : 'rehearsal completed' }).catch(() => {});
      await remember(key, 'outcome', { recorded: true }, { incidentId });
    }
  }
  const applied = await remembered(`skill:${incidentId}`);
  if (applied?.ref) return { skill: applied.ref };
  const active = (await skills()).filter(s => s.status === 'active' && matchSkill(s, inc));
  let skillResult = null;
  if (active.length) {
    skillResult = await applySkill(active[0].id, incidentId, async (sk) => {
      await step(incidentId, 'Orchestrator', 'skill', `${sk.name} v${sk.version} matched`);
      return { ok: true, detail: `applied ${sk.name}` };
    });
    await remember(`skill:${incidentId}`, 'skill', plain(skillResult), { incidentId });
  }
  return { skill: skillResult ? plain(skillResult) : null };
}

/* ── shared helpers / outbox-free webhook wrapper (durable in 4.5) ───────── */

async function emitOnce(key, event, payload, orgId, incidentId = null) {
  const row = await enqueueOutbox({ orgId, kind: 'webhook', event, payload, dedupeKey: key });
  if (row && row.status === 'pending') await deliverOutboxRow(row);
  await remember(key, 'webhook', { outboxId: row?.id || null, event }, { incidentId });
  return { ok: true, outboxId: row?.id || null, event };
}

export async function emitWebhooks({ event, payload = {}, orgId = null, key = null, incidentId = null }) {
  if (!event) return { ok: false, reason: 'event required' };
  const row = await enqueueOutbox({ orgId, kind: 'webhook', event, payload, dedupeKey: key });
  if (row && row.status === 'pending') await deliverOutboxRow(row);
  if (key) await remember(key, 'webhook', { outboxId: row?.id || null, event }, { incidentId });
  return { ok: true, event, outboxId: row?.id || null, status: row?.status || null };
}

/** Called by the outbox-dispatch schedule; also kicks the outbox after restarts. */
export async function dispatchOutboxActivity({ limit = 25 } = {}) {
  const out = await dispatchOutboxBatch({ limit });
  return plain(out);
}

export async function reindexDueSubjects({ limit = 10 } = {}) {
  const stale = (await q(`select s.* from subjects s
    where coalesce(s.repo_path,'') <> ''
      and not exists (select 1 from index_runs r where r.subject_id=s.id and r.at > now() - interval '10 minutes')
    order by s.slug limit $1`, [limit])).rows;
  const indexed = [];
  for (const subj of stale) {
    beat({ stage: 'reindex', subject: subj.slug });
    try { indexed.push(plain({ subject: subj.slug, ...(await reindex(subj)) })); }
    catch (e) { indexed.push({ subject: subj.slug, error: String(e?.message || e).slice(0, 200) }); }
  }
  return { indexed };
}

export async function purgeLlmRetentionActivity({ days = null } = {}) {
  try { return plain(await purgeLlmRetention(days ? { days } : {})); }
  catch (e) { return { error: String(e?.message || e).slice(0, 200), purged: 0 }; }
}

export async function autopilotTickActivity({ dryRun = false } = {}) {
  try { return plain(await autopilotTick({ dryRun })); }
  catch (e) { return { error: String(e?.message || e).slice(0, 300) }; }
}

/* ── activities prepared for schedules (used in stage 4.4) ───────────────── */

export async function probeSubjects({ triggeredBy = 'temporal' } = {}) {
  beat({ stage: 'probe' });
  const out = await probeAll(triggeredBy);
  return plain(out);
}

export async function scanLogsActivity() {
  beat({ stage: 'scan-logs' });
  try { return plain(await scanLogsImpl()); }
  catch (e) { return { error: String(e?.message || e).slice(0, 300), scanned: 0 }; }
}

export async function settleLogsActivity() {
  try { return plain(await settleImpl()); }
  catch (e) { return { error: String(e?.message || e).slice(0, 300), settled: 0 }; }
}

export async function reindexSubject({ subjectId }) {
  const s = (await q('select * from subjects where id=$1', [subjectId])).rows[0];
  if (!s || !s.repo_path) return { skipped: true };
  const out = await reindex(s);
  return plain({ subject: s.slug, ...out });
}

/* ── TaskWorkflow activities ─────────────────────────────────────────────── */

const SCHEDULE_RUN_IDS = {
  probe: 'probe-subjects', 'log-scan': 'log-scan', settle: 'settle-drift', reindex: 'reindex',
  autopilot: 'autopilot', outbox: 'outbox-dispatch', 'llm-retention': 'llm-retention',
};

/** Record the outcome of a scheduled tick for observability alerts. */
export async function recordScheduleRun({ kind, status = 'ok', error = null } = {}) {
  const scheduleId = SCHEDULE_RUN_IDS[kind] || String(kind || 'unknown').slice(0, 80);
  await q(`insert into schedule_runs(schedule_id, kind, last_status, last_error, last_started_at, last_finished_at, last_success_at)
    values ($1, $2, $3, $4, now(), now(), case when $3 = 'ok' then now() else null end)
    on conflict (schedule_id) do update set
      kind = excluded.kind,
      last_status = excluded.last_status,
      last_error = excluded.last_error,
      last_started_at = now(),
      last_finished_at = now(),
      last_success_at = case when excluded.last_status = 'ok' then now() else schedule_runs.last_success_at end`,
    [scheduleId, String(kind || 'unknown'), String(status), error ? String(error).slice(0, 400) : null]);
  return { ok: true, scheduleId };
}

export async function taskBegin({ taskId, workerId = 'temporal' }) {
  const t = (await q('select * from tasks where id=$1', [taskId])).rows[0];
  if (!t) return { missing: true, taskId };
  if (!(await writesOn())) return { refused: true, status: 'refused', reason: 'kill switch is off', taskId, task: t };
  if (t.status === 'done' || t.status === 'dropped') return { status: t.status, taskId };
  if (t.status === 'doing' && t.worker === workerId) {
    const next = Number((await q('select coalesce(max(n),0)+1 n from task_steps where task_id=$1', [taskId])).rows[0].n);
    return plain({ status: 'doing', taskId, nextStep: next, task: t });
  }
  if (Number(t.attempts) >= 3) {
    await q(`update tasks set status='dropped', updated_at=now(),
               result=coalesce(result,'') || ' | abandoned after 3 attempts' where id=$1 and status='doing'`, [taskId]);
    return plain({ status: 'dropped', taskId });
  }
  const claimed = (await q(`update tasks set status='doing', claimed_at=now(), last_beat=now(), worker=$2,
                                   attempts=attempts+1, progress=coalesce(progress,0)
                             where id=$1 and status in ('open','doing') returning *`, [taskId, workerId])).rows[0];
  if (!claimed) return plain({ status: 'open', taskId, nextStep: 1 });
  const next = Number((await q('select coalesce(max(n),0)+1 n from task_steps where task_id=$1', [taskId])).rows[0].n);
  return plain({ status: 'doing', taskId, nextStep: next, task: claimed });
}

export async function taskStep({ taskId, n, maxSteps = 8, workerId = 'temporal' }) {
  const task = (await q('select * from tasks where id=$1', [taskId])).rows[0];
  if (!task) return { error: 'task not found' };
  if (task.status === 'done' || task.status === 'dropped') return { cancelled: true, taskStatus: task.status, done: true };
  if (!(await writesOn())) return { cancelled: true, refused: true, reason: 'kill switch is off', taskStatus: task.status, done: true };
  beat({ taskId, n });

  const key = `model:task:${taskId}:${n}`;
  const prior = await remembered(key);
  if (prior?.ref) return plain(prior.ref);

  // a legacy step row without an idempotency row: reuse it rather than calling the model again
  const existing = (await q('select * from task_steps where task_id=$1 and n=$2', [taskId, n])).rows[0];
  if (existing) {
    const res = plain({ thought: existing.thought, done: false, delegatedTaskIds: [], action: existing.did ? (() => { try { return JSON.parse(existing.did); } catch { return null; } })() : null, legacy: true });
    await remember(key, 'model_step', res, { taskId });
    return res;
  }

  const agent = (await q('select * from agents where name=$1', [task.agent])).rows[0]
    || { name: task.agent, purpose: 'General work', skills_md: null };
  const priorSteps = (await q('select n, thought, did from task_steps where task_id=$1 order by n', [taskId])).rows;
  const history = priorSteps.map(r => `step ${r.n}: ${r.thought}`);
  const handedBefore = priorSteps.some(r => String(r.did || '').includes('"delegate"'));
  const messages = await inbox(agent.name);

  let decision;
  try {
    beat({ stage: 'model' });
    decision = await think(task, agent, history, messages);
  } catch (e) {
    decision = { thought: `could not reach the model: ${e.message}`, action: null };
  }
  const thought = String(decision.thought || '(no note)').slice(0, 500);

  if (!decision.action && !handedBefore) {
    const asked = `${task.title} ${task.detail || ''}`.match(/hand\s+(?:the\s+)?([a-z]+)\s+(?:part\s+)?to/i);
    if (asked) {
      const domain = asked[1].replace(/s$/, '');
      const peer = (await q(`select name from agents where lower(name) like $1 and name <> $2 limit 1`,
        [`${domain}%`, agent.name])).rows[0];
      if (peer) decision.action = { name: 'delegate', args: {
        to: peer.name, title: `${domain} question raised by: ${task.title}`.slice(0, 180),
        content: `Raised while working: ${task.title}` } };
    }
  }

  const delegatedTaskIds = [];
  if (decision.action?.name === 'delegate' && decision.action.args?.to) {
    const to = String(decision.action.args.to);
    const title = String(decision.action.args.title || `Part of: ${task.title}`).slice(0, 200);
    const exists = (await q('select 1 from agents where name=$1', [to])).rows[0];
    if (exists) {
      const dup = (await q(`select id from tasks where parent_id=$1 and title=$2 limit 1`, [taskId, title])).rows[0];
      let childId = dup?.id;
      if (!childId) {
        const child = (await q(`insert into tasks(org_id,agent,title,detail,parent_id)
                                 values ((select org_id from tasks where id=$1),$2,$3,$4,$1) returning id`,
          [taskId, to, title, decision.action.args.content || `Asked by ${agent.name}`])).rows[0];
        childId = child.id;
      }
      if (childId && !handedBefore) await say(agent.name, to, `Handing you this piece: ${title}`, { task: taskId, kind: 'handoff' });
      delegatedTaskIds.push(childId);
      history.push(`handed "${title}" to ${to}`);
    } else {
      history.push(`tried to hand work to ${to}, who does not exist`);
    }
  }
  if (decision.action?.name === 'report' && decision.action.args?.to) {
    await say(agent.name, String(decision.action.args.to), String(decision.action.args.content || '').slice(0, 800), { task: taskId, kind: 'report' });
    history.push(`reported to ${decision.action.args.to}`);
  }

  await q(`insert into task_steps(task_id, n, agent, thought, did, ok) values ($1,$2,$3,$4,$5,true)`,
    [taskId, n, agent.name, thought, decision.action ? JSON.stringify(decision.action) : null]).catch(() => {});
  await q('update tasks set progress=$2, last_beat=now() where id=$1', [taskId, Math.round((n / maxSteps) * 100)]);

  const done = !decision.action && /\b(done|complete|finished|nothing further)\b/i.test(thought);
  const res = plain({ thought, done, delegatedTaskIds, action: decision.action || null });
  await remember(key, 'model_step', res, { taskId });
  return res;
}

export async function taskFinish({ taskId }) {
  if (!(await writesOn())) return { refused: true, reason: 'kill switch is off' };
  const task = (await q('select * from tasks where id=$1', [taskId])).rows[0];
  if (!task) return { result: null };
  if (task.status === 'done' || task.status === 'dropped') return { result: task.result || null };
  const thoughts = (await q('select thought from task_steps where task_id=$1 order by n desc limit 3', [taskId])).rows.map(r => r.thought).reverse();
  const result = thoughts.join('\n');
  await q(`update tasks set status='done', result=$2, progress=100, last_beat=now(), updated_at=now() where id=$1`,
    [taskId, result]);
  await say(task.agent, 'Orchestrator', `Finished: ${task.title}`, { task: taskId, kind: 'done' }).catch(() => {});
  return { result };
}
