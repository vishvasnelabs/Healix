// Pipeline · one incident, from diagnosis to pull request.
// The order is deliberate: propose, gate, prove, then write anything outward.
// A failure at any step stops the chain and is recorded where a person will see it.

import { q } from './db.mjs';
import { diagnose } from './cartographer.mjs';
import { propose } from './surgeon.mjs';
import { checkPatch } from './warden.mjs';
import { verify } from './verifier.mjs';
import { readTestSource } from './evidence.mjs';
import { createBranch, putFile, openPR, headSha, repo as ghRepo } from './github.mjs';
import { deploy, promote } from './herald.mjs';
import { recordOutcome } from './factory.mjs';
import { emit } from './webhooks.mjs';
import { assertWrites } from './writes.mjs';
import { githubToken } from './secrets.mjs';
import { remembered, remember } from './idempotency.mjs';

const step = (id, agent, action, summary, payload) =>
  q(`insert into incident_steps(incident_id,agent,action,summary,payload) values ($1,$2,$3,$4,$5)`,
    [id, agent, action, summary, payload ? JSON.stringify(payload) : null]);

const run = (agent, id, action, ms, ok) =>
  q(`insert into runs(agent,incident_id,action,ms,ok) values ($1,$2,$3,$4,$5)`, [agent, id, action, ms, ok]);

export async function patchIncident(id) {
  const t0 = Date.now();
  let inc = (await q(`select i.*, s.* from incidents i join subjects s on s.id=i.subject_id where i.id=$1`, [id])).rows[0];
  if (!inc) return { status: 'error', reason: 'no such incident' };

  if (!inc.hypothesis) {
    await diagnose(id);
    inc = (await q(`select i.*, s.* from incidents i join subjects s on s.id=i.subject_id where i.id=$1`, [id])).rows[0];
  }
  const h = inc.hypothesis;
  if (!h || h.verdict !== 'actionable')
    return { status: 'refused', reason: `diagnosis is ${h?.verdict || 'missing'} (${h?.confidence ?? 0}), not actionable` };

  const subj = (await q('select * from subjects where id=$1', [inc.subject_id])).rows[0];
  const target = subj.repo || ghRepo();

  // 1. capture the failing suite first: a patch author that cannot see the
  //    assertions is guessing, and guessing is what the gates exist to catch
  const cmdsEarly = Array.isArray(subj.test_cmds) ? subj.test_cmds : [];
  let baselineOutput = null, testSource = null;
  if (subj.require_tests && cmdsEarly.length) {
    const base = await verify({ subject: subj, files: [], repoSlug: target, token: githubToken(), cmds: cmdsEarly });
    baselineOutput = base.output || null;

    // the expected values live in the test file, not in the stack: read it
    const evidence = await readTestSource(baselineOutput, subj.repo_path).catch(() => null);
    testSource = evidence?.source || null;
  }

  // 2. propose
  const prop = await propose({ subject: subj, incident: inc, hypothesis: h, testOutput: baselineOutput, testSource });
  // llm_calls rows are written once, by the LLM Brain gateway; prop.transcript
  // only carries usage metadata for the runs row
  const tx = prop.transcript || null;
  await q(`insert into runs(agent,incident_id,action,ms,ok,tokens_in,tokens_out,model,reasoning_tokens)
           values ('Surgeon',$1,'propose',$2,$3,$4,$5,$6,$7)`,
    [id, prop.ms ?? 0, prop.ok, tx?.tokensIn || 0, tx?.tokensOut || 0, tx?.model || null, tx?.reasoning || 0]);
  if (!prop.ok) {
    // a refusal has to say why, or the next person debugs the wrong agent
    const why = prop.modelError ? `${prop.reason} (model: ${prop.modelError})` : prop.reason;
    await step(id, 'Surgeon', 'refused', why);
    return { status: 'refused', reason: why };
  }
  await step(id, 'Surgeon', 'proposed',
    `${prop.strategy}: ${prop.explanation}`, { path: prop.path, line: prop.line });

  // 3. gate
  const W = checkPatch({ files: [{ path: prop.path, before: prop.before, after: prop.after }], subject: subj });
  await run('Warden', id, 'gate', 0, W.pass);
  if (!W.pass) {
    const worst = W.findings.filter(f => f.severity === 'block').map(f => f.message);
    await step(id, 'Warden', 'blocked', worst.join('; '), { findings: W.findings });
    return { status: 'blocked', findings: W.findings, reason: worst[0] };
  }
  await step(id, 'Warden', 'cleared', `${W.changed} changed lines, no secret, no forbidden path, no dependency change`);

  // 4. prove
  const cmds = Array.isArray(subj.test_cmds) ? subj.test_cmds : [];
  const token = githubToken();
  let V = { ran: false, ok: false, output: 'tests not required for this subject', ms: 0 };
  if (subj.require_tests) {
    V = await verify({ subject: subj, files: [{ path: prop.path, content: prop.after }], repoSlug: target, token, cmds });
    await run('Verifier', id, 'verify', V.ms ?? 0, V.ok);
    if (!V.ok) {
      await step(id, 'Verifier', 'failed', (V.commands || []).map(c => `${c.cmd} → ${c.code}`).join(', ') || 'no command ran',
        { output: (V.output || '').slice(-1500) });
      return { status: 'tests_failed', output: V.output };
    }
    await step(id, 'Verifier', 'verified', (V.commands || []).map(c => `${c.cmd} → 0`).join(', '));
  }

  // 5. write: branch, file and pull request — nothing outside is touched while the kill switch is off
  const prKey = `pr:${id}`;
  const priorPr = await remembered(prKey);
  if (priorPr?.ref?.ok) {
    const ref = priorPr.ref;
    return { status: ref.staged?.status === 'deployed' ? 'staged' : 'pr_opened', pr: ref.pr, branch: ref.branch,
             staged: ref.staged || null, path: ref.path, explanation: ref.explanation, replayed: true };
  }
  // recovery: a previous attempt may have opened the PR before its ledger row
  if (inc.pr_url && inc.branch) {
    const recovered = { ok: true, pr: { url: inc.pr_url, number: inc.pr_number }, branch: inc.branch,
      headSha: null, path: prop.path, explanation: prop.explanation };
    await remember(prKey, 'pull_request', recovered, { incidentId: id });
    return { status: 'pr_opened', pr: recovered.pr, branch: inc.branch, staged: null,
             path: prop.path, explanation: prop.explanation, recovered: true };
  }
  try { await assertWrites('open-pull-request'); }
  catch (e) { await step(id, 'Orchestrator', 'refused', e.message); return { status: 'refused', reason: e.message }; }
  const branch = `swarm/incident-${String(id).slice(0, 8)}`;
  await createBranch(branch, undefined, { repo: target });
  const written = await putFile({
    repo: target,
    path: prop.path,
    content: prop.after,
    branch,
    message: `fix: ${inc.title}\n\nIncident ${id.slice(0, 8)} · ${prop.explanation}`,
  });
  const headCommit = written?.commit;

  const body = [
    `## ${inc.title}`, '',
    `**Incident** ${id}`,
    `**Subject** ${inc.slug}`,
    `**Diagnosis** confidence ${Math.round(h.confidence * 100)}% (floor ${Math.round(h.floor * 100)}%)`, '',
    '### Cause', h.cause || '—', '',
    '### Change', `\`${prop.path}\` line ${prop.line}`, '',
    '```diff', `- ${prop.explanation ? '' : ''}${prop.before.split('\n')[Math.max(0, (prop.line || 1) - 1)]}`,
    `+ ${prop.after.split('\n')[Math.max(0, (prop.line || 1) - 1)]}`, '```', '',
    `Why: ${prop.explanation || 'smallest change addressing the cause'}.`, '',
    '### Gates', `- Warden: clear (${W.changed} lines changed, no secrets, no forbidden path, no dependency change)`,
    subj.require_tests ? `- Verifier: ${(V.commands || []).map(c => c.cmd + ' → 0').join(', ')}` : '- Verifier: not required for this subject', '',
    '### Evidence', ...(h.evidence || []).map(e => `- ${e.kind}: ${e.text}`), '',
    '---', '_Opened by Swarm. It cannot merge this pull request; a person decides._',
  ].join('\n');

  const pr = await openPR({ repo: target, title: `fix: ${inc.title}`, body, head: branch });
  await q(`update incidents set pr_url=$2, pr_number=$3, branch=$4, patch=$5 where id=$1`,
    [id, pr.url, pr.number, branch, JSON.stringify({
      strategy: prop.strategy, path: prop.path, line: prop.line,
      explanation: prop.explanation,
      find: prop.find, replace: prop.replace,
      strategy_used: prop.strategy,
      warden: W, verifier: V,
      tokens: tx ? { in: tx.tokensIn, out: tx.tokensOut, reasoning: tx.reasoning, model: tx.model } : null,
    })]);
  await step(id, 'Surgeon', 'opened-pr', `#${pr.number} on ${target}`, { url: pr.url, branch });
  const prRecord = { ok: true, pr: { url: pr.url, number: pr.number }, branch, headSha: headCommit,
    path: prop.path, explanation: prop.explanation };
  await remember(prKey, 'pull_request', prRecord, { incidentId: id });
  await emit('patch.opened', { incident: id, subject: inc.slug, pr: pr.url, number: pr.number, path: prop.path }, subj.org_id,
    { dedupeKey: `webhook:patch.opened:${id}` }).catch(() => {});
  await recordOutcome('Cartographer', { correct: true, incidentId: id, note: 'hypothesis produced a merged-ready change' });
  await recordOutcome('Surgeon', { correct: true, incidentId: id, note: 'patch passed every gate' });
  await run('Surgeon', id, 'open-pr', Date.now() - t0, true);

  // T2: rehearse the branch without waiting to be asked, when a machine exists
  let staged = null;
  if (subj.deploy && process.env.SWARM_AUTO_STAGE !== '0') {
    try {
      const shaForStage = headCommit || (await headSha(branch, { repo: target }));
      const stageKey = `deploy:staging:${id}:${shaForStage || branch}`;
      const priorStage = await remembered(stageKey);
      if (priorStage?.ref) {
        staged = priorStage.ref;
      } else {
        staged = await deploy({ subject: subj, sha: shaForStage, branch, incidentId: id });
        if (staged.status === 'deployed') {
          await remember(stageKey, 'deploy_staging', {
            status: staged.status, deployment: staged.deployment || null, health: staged.health || null,
            canary: staged.canary || [], rolled_back: false,
          }, { incidentId: id });
        }
      }
      await q(`update incidents set patch = coalesce(patch,'{}'::jsonb) || $2 where id=$1`,
        [id, JSON.stringify({ deployment: { id: staged.deployment, status: staged.status } })]);
      if (staged.status === 'deployed') {
        await step(id, 'Herald', 'staged', `rehearsal clean · ${(staged.canary || []).length} path(s)`);
        /* a project that opted in gets the same revision promoted: the health
           gate on production decides, and a failure rolls back by itself */
        if (subj.deploy && subj.deploy.prod && subj.deploy.prod.auto === true) {
          const lv = (await q('select level from incidents where id=$1', [id])).rows[0]?.level || 4;
          if (lv <= 2) {
            /* critical and high bugs are heavy: a person approves before production */
            const ex = (await q(`select id from approvals where incident_id=$1 and status='pending'`, [id])).rows[0];
            if (!ex) {
              const approvalKey = `approval:${id}:${staged.deployment}`;
              const priorApproval = await remembered(approvalKey);
              if (!priorApproval?.ref?.approvalId) {
                const created = (await q(`insert into approvals(org_id, subject_id, incident_id, kind, title, detail, impact, level, status, payload)
                         values ($1,$2,$3,'promote',$4,$5,$6,$7,'pending',$8) returning id`,
                  [subj.org_id, subj.id, id,
                   `Promote fix to production · L${lv} ${lv === 1 ? 'Critical' : 'High'}`,
                   `Rehearsal passed (${(staged.canary || []).length} paths). Waiting for approval before production.`,
                   lv === 1 ? 'Critical — service unavailable: production health checks are failing.' : 'High — user-facing errors or degraded behaviour.',
                   lv, JSON.stringify({ deployment: staged.deployment, subject: subj.slug })])).rows[0];
                if (created?.id) await remember(approvalKey, 'approval', { approvalId: created.id, deploymentId: staged.deployment }, { incidentId: id });
                await step(id, 'Herald', 'awaiting-approval', `L${lv} fix needs approval before production`);
              }
            }
          } else {
            try {
              const promoKey = `promote:${staged.deployment}`;
              const priorPromo = await remembered(promoKey);
              const prOut = priorPromo?.ref || await promote(staged.deployment);
              if (!priorPromo?.ref) await remember(promoKey, 'promote', prOut, { incidentId: id });
              await step(id, 'Herald', prOut.status === 'deployed' ? 'promoted' : 'promote-failed',
                prOut.status === 'deployed' ? 'production healthy after promotion' : `promotion ${prOut.status}`);
            } catch (e) {
              await step(id, 'Herald', 'promote-failed', String((e && e.message) || e).slice(0, 160));
            }
          }
        }
      } else
        await step(id, 'Herald', 'staging-failed', staged.status);
    } catch (e) {
      await step(id, 'Herald', 'staging-failed', String(e?.message || e).slice(0, 160));
    }
  }
  // Keep the stored PR result current with the rehearsal outcome for replay.
  await remember(prKey, 'pull_request', { ...prRecord, staged }, { incidentId: id });

  return { status: staged?.status === 'deployed' ? 'staged' : 'pr_opened', pr, branch, staged,
           path: prop.path, explanation: prop.explanation };
}
