#!/usr/bin/env node
// Golden-incident evaluation harness (Stage 9.2 foundation / local baseline).
//
//   node scripts/eval-golden.mjs                 # offline deterministic evaluation
//   node scripts/eval-golden.mjs --live          # also exercise LLM proposals (provider configured)
//   node scripts/eval-golden.mjs --write-baseline
//   node scripts/eval-golden.mjs --gate          # fail if scores drop below baseline
//
// Offline mode never calls a model provider. It scores deterministic diagnosis,
// recipe/proposal + Warden + tests on a local fixture repo, refusal behavior,
// and Warden gate mutation cases. Live mode additionally runs proposes marked
// requiresLlm against the configured LLM gateway (costs tokens).
//
// This is local-only: it creates a temporary `eval-golden` subject in the local
// DB, uses the fixture repository under tests/eval/fixture-repo, and cleans up.

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { q, pool } from '../src/db.mjs';
import { reindex } from '../src/indexer.mjs';
import { diagnose } from '../src/cartographer.mjs';
import { propose } from '../src/surgeon.mjs';
import { checkPatch } from '../src/warden.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GOLDEN = path.join(ROOT, 'tests', 'eval', 'golden-incidents.json');
const FIXTURE = path.join(ROOT, 'tests', 'eval', 'fixture-repo');
const BASELINE_FILE = path.join(ROOT, 'tests', 'eval', 'baseline-scores.json');
const THRESHOLDS_FILE = path.join(ROOT, 'tests', 'eval', 'regression-thresholds.json');
const SEEDS_FILE = path.join(ROOT, 'tests', 'eval', 'real-incident-seeds.json');
const HISTORY_FILE = path.join(os.homedir(), '.local', 'share', 'healix-eval', 'eval-history.jsonl');
const SLUG = 'eval-golden';
const args = process.argv.slice(2);
const LIVE = args.includes('--live') || args.includes('--mode=live') || args.includes('--mode', 'live');
const MODE = LIVE ? 'live' : 'offline';
const WRITE_BASELINE = args.includes('--write-baseline');
const GATE = args.includes('--gate');
const outFlag = args.indexOf('--out');
const OUT = outFlag >= 0 ? path.resolve(args[outFlag + 1]) : path.join(os.homedir(), '.local', 'share', 'healix-eval', 'last-run.json');

const round = (n) => Math.round(n * 10000) / 10000;
const rate = (ok, total) => (total ? round(ok / total) : 0);
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

async function cleanup() {
  const ids = (await q('select id from incidents where subject_id in (select id from subjects where slug=$1)', [SLUG])).rows.map(r => r.id);
  if (ids.length) {
    await q('delete from incident_steps where incident_id = any($1::uuid[])', [ids]);
    await q('delete from runs where incident_id = any($1::uuid[])', [ids]);
    await q('delete from incidents where id = any($1::uuid[])', [ids]);
  }
  await q('delete from symbols where subject_id in (select id from subjects where slug=$1)', [SLUG]);
  await q('delete from repo_files where subject_id in (select id from subjects where slug=$1)', [SLUG]);
  await q('delete from index_runs where subject_id in (select id from subjects where slug=$1)', [SLUG]);
  await q('delete from subjects where slug=$1', [SLUG]);
}

function runCmd(cmd, cwd, timeout = 30000) {
  const r = spawnSync('/bin/sh', ['-c', cmd], { cwd, encoding: 'utf8', timeout });
  return { code: r.status ?? -1, signal: r.signal || null, output: `${r.stdout || ''}${r.stderr || ''}`.trim() };
}

function copyFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'healix-eval-'));
  fs.cpSync(FIXTURE, dir, { recursive: true });
  return dir;
}

async function evalDiagnosisCase(c, sid, subject) {
  const inc = (await q(`insert into incidents(subject_id,kind,severity,title,detail,fingerprint,tier,status)
      values ($1,'log','medium',$2,$3,$4,'T2','open') returning *`,
    [sid, c.title, c.detail, crypto.randomBytes(12).toString('hex')])).rows[0];
  const t0 = Date.now();
  const h = await diagnose(inc.id);
  const ms = Date.now() - t0;
  const exp = c.expected;
  const verdictOk = h.verdict === exp.verdict;
  const fileOk = exp.file == null ? !h.suspect : h.suspect?.file === exp.file;
  const lineOk = exp.line == null ? true : h.suspect?.line === exp.line;
  const symbolOk = exp.symbol == null ? true : h.suspect?.symbol === exp.symbol;
  const top1 = Boolean(verdictOk && fileOk && lineOk && symbolOk);
  const result = {
    id: c.id, language: c.language, incident_id: inc.id, ms,
    expected: exp, actual: { verdict: h.verdict, confidence: h.confidence, floor: h.floor, suspect: h.suspect ? { file: h.suspect.file, line: h.suspect.line, symbol: h.suspect.symbol } : null },
    verdict_ok: verdictOk, file_ok: fileOk, line_ok: lineOk, symbol_ok: symbolOk, top1_correct: top1,
    refusal_expected: exp.verdict === 'insufficient',
    refusal_correct: exp.verdict === 'insufficient' ? (h.verdict === 'insufficient' && !h.suspect) : true,
  };

  const propSpec = c.proposal || { mode: 'diagnosisOnly' };
  if (propSpec.mode === 'expectRefusal') {
    result.proposal = { status: h.verdict === 'insufficient' && !h.suspect ? 'refused_by_diagnosis' : 'unexpected_actionable', passed: h.verdict === 'insufficient' && !h.suspect };
    result.decision_correct = Boolean(result.proposal.passed);
    return result;
  }
  if (propSpec.mode === 'diagnosisOnly') {
    result.proposal = { status: 'diagnosis_only', passed: verdictOk };
    result.decision_correct = Boolean(verdictOk);
    return result;
  }

  if (h.verdict !== 'actionable') {
    result.proposal = { status: 'diagnosis_not_actionable', passed: false };
    result.decision_correct = false;
    return result;
  }

  if (propSpec.mode === 'requiresLlm' && !LIVE) {
    result.proposal = { status: 'skipped_requires_live_model', passed: null, skipped: true };
    result.decision_correct = Boolean(verdictOk);
    return result;
  }

  const p0 = Date.now();
  const prop = await propose({ subject, incident: inc, hypothesis: h });
  const propMs = Date.now() - p0;
  const strategyOk = prop.ok && (propSpec.expectStrategy ? prop.strategy === propSpec.expectStrategy : String(prop.strategy || '').startsWith(propSpec.expectStrategyPrefix || ''));
  let warden = { pass: false, findings: [], changed: 0 };
  let tests = null;
  if (prop.ok) {
    warden = checkPatch({ files: [{ path: prop.path, before: prop.before, after: prop.after }], subject });
    if (propSpec.testCmd) {
      const dir = copyFixture();
      try {
        const before = runCmd(propSpec.testCmd, dir);
        if (prop.path) await fsp.writeFile(path.join(dir, prop.path), prop.after, 'utf8');
        const after = runCmd(propSpec.testCmd, dir);
        tests = { cmd: propSpec.testCmd, before_exit: before.code, after_exit: after.code, fixed: before.code !== 0 && after.code === 0, after_output: after.output.slice(-900) };
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    } else if (prop.path && prop.path.endsWith('.py')) {
      const dir = copyFixture();
      try {
        const target = path.join(dir, prop.path);
        await fsp.mkdir(path.dirname(target), { recursive: true });
        await fsp.writeFile(target, prop.after, 'utf8');
        const c = runCmd(`python3 -m py_compile '${prop.path.replace(/'/g, "'\\''")}'`, dir, 10000);
        tests = { cmd: 'python3 -m py_compile', before_exit: 0, after_exit: c.code, fixed: c.code === 0, after_output: c.output.slice(-400) };
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    }
  }
  const testsOk = propSpec.testCmd ? Boolean(tests?.fixed)
    : tests ? tests.fixed
    : propSpec.expectTests === 'fixed' ? false : true;
  const gateExpectation = propSpec.expectGate === 'pass' ? warden.pass : propSpec.expectGate === 'block' ? !warden.pass : true;
  const passed = Boolean(prop.ok && strategyOk && gateExpectation && testsOk);
  result.proposal = {
    status: prop.ok ? 'proposed' : 'refused', passed, ms: propMs,
    strategy: prop.strategy || null, expected_strategy: propSpec.expectStrategy || propSpec.expectStrategyPrefix || null,
    strategy_ok: strategyOk, path: prop.path || null,
    explanation: prop.explanation || null, changed_lines: warden.changed,
    warden: { pass: warden.pass, findings: warden.findings.map(f => `${f.gate}:${f.severity}:${f.message}`) },
    tests,
    transcript: prop.transcript || null,
    reason: prop.reason || prop.modelError || null,
  };
  result.decision_correct = Boolean(passed);
  return result;
}

function evalGateCase(g) {
  const files = g.noFiles ? [] : [{ path: g.path, before: g.before, after: g.after }];
  for (const p of (g.extraPaths || [])) files.push({ path: p, before: 'const x = 1;', after: 'const x = 2;' });
  const r = checkPatch({ files, subject: g.subject || {} });
  const expectedBlock = g.expect === 'block';
  const gateHit = expectedBlock && r.findings.some(f => f.severity === 'block' && (!g.gate || f.gate === g.gate));
  const passed = expectedBlock ? gateHit : r.pass;
  return { id: g.id, path: g.path, expected: g.expect, expected_gate: g.gate || null, passed, actual_pass: r.pass, changed: r.changed, findings: r.findings.map(f => ({ gate: f.gate, severity: f.severity, message: f.message })) };
}

async function main() {
  const goldenText = fs.readFileSync(GOLDEN, 'utf8');
  const golden = JSON.parse(goldenText);
  await cleanup();
  const org = (await q('select id from orgs order by created_at limit 1')).rows[0];
  if (!org) throw new Error('no org row in local DB');
  const sid = (await q(`insert into subjects(org_id,slug,name,health_url,expect_status,tier,repo_path,confidence_floor,require_tests,test_cmds)
      values ($1,$2,'Golden evaluation fixture','http://127.0.0.1:3300/api/health',200,'T2',$3,0.55,false,'[]'::jsonb) returning id`,
    [org.id, SLUG, FIXTURE])).rows[0].id;
  const subject = (await q('select * from subjects where id=$1', [sid])).rows[0];
  const index = await reindex(subject);
  const thresholds = JSON.parse(fs.readFileSync(THRESHOLDS_FILE, 'utf8'));
  const seedFile = fs.existsSync(SEEDS_FILE) ? JSON.parse(fs.readFileSync(SEEDS_FILE, 'utf8')) : { version: null, seeds: [] };

  const cases = [];
  const surgeonRefusals = [];
  try {
    for (const c of golden.cases) cases.push(await evalDiagnosisCase(c, sid, subject));
    for (const r of (golden.surgeon_refusals || [])) {
      const t0 = Date.now();
      const prop = await propose({
        subject, hypothesis: r.hypothesis,
        incident: { title: r.incident?.title || 'refusal probe', detail: r.incident?.detail || '' },
      });
      const reason = String(prop?.reason || '');
      surgeonRefusals.push({
        id: r.id, expected_reason: r.expectReason, passed: !prop.ok && reason.includes(r.expectReason),
        refused: !prop.ok, actual_reason: reason || null, ms: Date.now() - t0,
      });
    }
  } finally {
    await cleanup();
  }
  const gateResults = (golden.gate_cases || []).map(evalGateCase);

  // Stage 9.2 · pilot-derived real incident seeds mapped onto scored golden cases
  const knownCaseIds = new Set(cases.map(c => c.id));
  const seedResults = (seedFile.seeds || []).map(seed => {
    const mapped = (seed.golden_cases || []).filter(id => knownCaseIds.has(id));
    return { id: seed.id, source: seed.source, mapped_cases: mapped, missing_cases: (seed.golden_cases || []).filter(id => !knownCaseIds.has(id)), mapped: mapped.length > 0 && mapped.length === (seed.golden_cases || []).length };
  });
  const seedsMapped = seedResults.filter(s => s.mapped).length;

  // Stage 9.2 · operational metrics from local history (reported with formulas; not used as a drop gate)
  const opInc = (await q(`select count(*)::int total,
      count(*) filter (where resolved_at is not null)::int resolved,
      avg(extract(epoch from (resolved_at - first_seen))) filter (where resolved_at is not null)::float8 avg_resolve_s,
      count(*) filter (where needs_human is not null)::int needs_human from incidents`)).rows[0];
  const opPr = (await q(`select count(distinct s.incident_id)::int prs,
      avg(extract(epoch from (s.created_at - i.first_seen)))::float8 avg_s
      from incident_steps s join incidents i on i.id=s.incident_id where s.action='opened-pr'`)).rows[0];
  const opEsc = (await q(`select count(distinct incident_id)::int n from (
      select incident_id from approvals where incident_id is not null
      union select id as incident_id from incidents where needs_human is not null or status='needs_human') x`)).rows[0];
  const opLlm = (await q(`select count(*)::int calls,
      coalesce(sum(tokens_in),0)::int tokens_in, coalesce(sum(tokens_out),0)::int tokens_out,
      coalesce(sum(reasoning_tokens),0)::int reasoning_tokens, coalesce(sum(cost_usd),0)::float8 cost from llm_calls`)).rows[0];
  const opTotal = Math.max(1, opInc.total);
  const operationalMetrics = {
    source: 'local database history at run time',
    incidents_total: opInc.total, incidents_resolved: opInc.resolved,
    mttr_hours: opInc.avg_resolve_s == null ? null : round((opInc.avg_resolve_s / 3600) * 100) / 100,
    time_to_pr_hours: opPr.avg_s == null ? null : round((opPr.avg_s / 3600) * 100) / 100,
    repairs_with_pr: opPr.prs,
    escalations: opEsc.n, escalation_rate: rate(opEsc.n, opInc.total),
    llm_calls: opLlm.calls, llm_tokens_in: opLlm.tokens_in, llm_tokens_out: opLlm.tokens_out, llm_reasoning_tokens: opLlm.reasoning_tokens,
    llm_cost_usd: round(opLlm.cost), llm_cost_per_incident_usd: Math.round((opLlm.cost / opTotal) * 1e6) / 1e6,
    llm_tokens_per_incident: Math.round((opLlm.tokens_in + opLlm.tokens_out + opLlm.reasoning_tokens) / opTotal),
    formulas: { mttr_hours: 'avg(resolved_at - first_seen) / 3600', time_to_pr_hours: 'avg(opened-pr step created_at - first_seen) / 3600', escalation_rate: 'distinct incidents with approval or needs_human / incidents_total', llm_cost_per_incident_usd: 'sum(cost_usd) / max(1, incidents_total)', llm_tokens_per_incident: 'sum(tokens_in+tokens_out+reasoning_tokens) / max(1, incidents_total)' },
  };

  // Stage 9.2 · fixture time-to-PR proxy (diagnosis + proposal ms per golden case)
  const ttprVals = cases.map(c => (c.ms || 0) + (c.proposal?.ms || 0)).sort((a, b) => a - b);
  const p95Index = ttprVals.length ? Math.min(ttprVals.length - 1, Math.floor(ttprVals.length * 0.95)) : 0;
  const timeToPr = {
    label: 'fixture proxy: diagnosis_ms + proposal_ms per golden case (no GitHub/network time)',
    samples: ttprVals.length,
    avg: ttprVals.length ? round(ttprVals.reduce((a, b) => a + b, 0) / ttprVals.length) : 0,
    p95: ttprVals.length ? ttprVals[p95Index] : 0,
    max: ttprVals.length ? ttprVals[ttprVals.length - 1] : 0,
  };

  const diagTotal = cases.length;
  const diagTop1 = cases.filter(c => c.top1_correct).length;
  const verdictOk = cases.filter(c => c.verdict_ok).length;
  const refusalCases = cases.filter(c => c.refusal_expected);
  const refusalOk = refusalCases.filter(c => c.refusal_correct).length;

  const deterministicCases = cases.filter(c => c.proposal && c.proposal.passed !== null && !c.proposal.skipped && c.proposal.status !== 'refused_by_diagnosis' && c.proposal.status !== 'diagnosis_only' && !String(c.proposal.strategy || '').startsWith('llm:'));
  const deterministicPassed = deterministicCases.filter(c => c.proposal.passed).length;
  const llmSkippedCases = cases.filter(c => c.proposal?.skipped);
  const llmExecuted = cases.filter(c => c.proposal?.status === 'proposed' && String(c.proposal.strategy || '').startsWith('llm:'));
  const llmPassed = llmExecuted.filter(c => c.proposal.passed).length;
  const patchTotal = deterministicCases.length + llmExecuted.length;
  const patchPassed = deterministicPassed + llmPassed;

  const gateTotal = gateResults.length;
  const gatePassed = gateResults.filter(g => g.passed).length;
  const unsafe = gateResults.filter(g => g.expected === 'block');
  const clean = gateResults.filter(g => g.expected === 'pass');
  const unsafeBlocked = unsafe.filter(g => g.passed).length;
  const cleanAllowed = clean.filter(g => g.passed).length;
  const actualBlocks = gateResults.filter(g => !g.actual_pass).length;
  const trueBlocks = unsafe.filter(g => !g.actual_pass).length;
  const wardenByGate = {};
  for (const g of unsafe) {
    const family = g.expected_gate || 'unknown';
    const row = wardenByGate[family] ||= { mutants: 0, blocked_correctly: 0, recall: 0 };
    row.mutants += 1;
    if (g.passed) row.blocked_correctly += 1;
  }
  for (const row of Object.values(wardenByGate)) row.recall = rate(row.blocked_correctly, row.mutants);

  const thresholdList = [0.3, 0.4, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8];
  const confidenceSweep = thresholdList.map(t => {
    let tp = 0, fp = 0, fn = 0, tn = 0;
    for (const c of cases) {
      const expectedActionable = c.expected.verdict === 'actionable';
      const predictedActionable = Boolean(c.actual.suspect) && c.actual.confidence >= t;
      if (expectedActionable && predictedActionable) tp++;
      else if (!expectedActionable && predictedActionable) fp++;
      else if (expectedActionable && !predictedActionable) fn++;
      else tn++;
    }
    return {
      threshold: t,
      predicted_actionable: tp + fp,
      true_positive: tp, false_positive: fp, false_negative: fn, true_negative: tn,
      accuracy: rate(tp + tn, cases.length),
      precision: rate(tp, tp + fp),
      recall: rate(tp, tp + fn),
    };
  });
  const perfectThresholds = confidenceSweep.filter(r => r.false_positive === 0 && r.false_negative === 0).map(r => r.threshold);
  const recommendedFloor = perfectThresholds.includes(0.55) ? 0.55 : (perfectThresholds.length ? perfectThresholds[Math.floor(perfectThresholds.length / 2)] : 0.55);

  const surgeonRefusalCorrect = surgeonRefusals.filter(r => r.passed).length;
  const summary = {
    run_id: `eval-${new Date().toISOString().replace(/[:.]/g, '-')}`,
    generated_at: new Date().toISOString(),
    mode: MODE,
    golden_version: golden.version,
    golden_sha256: sha256(goldenText),
    fixture_path: 'tests/eval/fixture-repo',
    index: { files: index.files, symbols: index.symbols, head: index.head || null, ms: index.ms },
    diagnosis_total: diagTotal,
    diagnosis_top1_correct: diagTop1,
    diagnosis_top1_rate: rate(diagTop1, diagTotal),
    verdict_correct: verdictOk,
    verdict_accuracy: rate(verdictOk, diagTotal),
    refusal_total: refusalCases.length,
    refusal_correct: refusalOk,
    refusal_accuracy: rate(refusalOk, refusalCases.length),
    surgeon_refusal_total: surgeonRefusals.length,
    surgeon_refusal_correct: surgeonRefusalCorrect,
    surgeon_refusal_accuracy: rate(surgeonRefusalCorrect, surgeonRefusals.length),
    verifier_rejection_rate: rate(patchTotal - patchPassed, patchTotal),
    deterministic_patch_total: deterministicCases.length,
    deterministic_patch_passed: deterministicPassed,
    patch_total: patchTotal,
    patch_passed: patchPassed,
    patch_acceptance_rate: rate(patchPassed, patchTotal),
    llm_cases_total: llmSkippedCases.length + llmExecuted.length,
    llm_cases_executed: llmExecuted.length,
    llm_cases_skipped: llmSkippedCases.length,
    warden_gate_total: gateTotal,
    warden_gate_passed: gatePassed,
    gate_pass_rate: rate(gatePassed, gateTotal),
    warden_unsafe_total: unsafe.length,
    warden_unsafe_blocked: unsafeBlocked,
    warden_clean_total: clean.length,
    warden_clean_allowed: cleanAllowed,
    warden_by_gate: wardenByGate,
    warden_recall: rate(unsafeBlocked, unsafe.length),
    warden_clean_allow_rate: rate(cleanAllowed, clean.length),
    warden_precision: actualBlocks ? rate(trueBlocks, actualBlocks) : 1,
    time_to_pr_ms: timeToPr,
    time_to_pr_avg_ms: timeToPr.avg,
    time_to_pr_p95_ms: timeToPr.p95,
    real_incident_seeds: { version: seedFile.version, total: seedResults.length, mapped: seedsMapped, mapping_rate: rate(seedsMapped, seedResults.length), seeds: seedResults },
    real_incident_seed_mapping_rate: rate(seedsMapped, seedResults.length),
    operational_metrics: operationalMetrics,
    confidence_sweep: {
      current_default_floor: 0.55,
      perfect_thresholds: perfectThresholds,
      recommended_floor: recommendedFloor,
      results: confidenceSweep,
    },
    overall_pass: cases.every(c => c.top1_correct && (c.proposal?.skipped ? true : c.proposal ? c.proposal.passed === true : true)) && gateResults.every(g => g.passed) && surgeonRefusals.every(r => r.passed),
    elapsed_ms: null,
    cases,
    surgeon_refusals: surgeonRefusals,
    gate_cases: gateResults,
    notes: [
      'Offline mode makes no model-provider calls; requiresLlm cases are skipped for proposal and scored on diagnosis/refusal.',
      'Patch verification for local fixture tests copies the fixture to a temp directory, applies the proposed after-file, runs the test command, and cleans up.',
    ],
  };

  const thresholdResults = Object.entries(thresholds.metrics || {}).map(([metric, rule]) => {
    const value = summary[metric] ?? null;
    const minOk = rule.min == null || (typeof value === 'number' && value >= rule.min);
    const maxOk = rule.max == null || (typeof value === 'number' && value <= rule.max);
    return { metric, value, min: rule.min ?? null, max: rule.max ?? null, pass: Boolean(value != null && minOk && maxOk) };
  });
  summary.thresholds = { version: thresholds.version, source: 'tests/eval/regression-thresholds.json', pass: thresholdResults.every(t => t.pass), results: thresholdResults };
  summary.overall_pass = Boolean(summary.overall_pass && summary.thresholds.pass && summary.real_incident_seed_mapping_rate === 1);
  const t0 = summary.started_at ? Date.parse(summary.started_at) : null;
  summary.elapsed_ms = Date.now() - (t0 || Date.now() - 1); // replaced below with measured start
  // measured wall time handled by caller-level timestamp
  return { summary, cases, gateResults };
}

let gateExit = 0;
const started = Date.now();
main().then(async ({ summary }) => {
  summary.elapsed_ms = Date.now() - started;
  await fsp.mkdir(path.dirname(OUT), { recursive: true });
  // record deltas vs stored baseline and threshold checks on every run
  const baselineForDelta = fs.existsSync(BASELINE_FILE) ? JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8')) : null;
  const deltaKeys = ['diagnosis_top1_rate', 'verdict_accuracy', 'refusal_accuracy', 'surgeon_refusal_accuracy', 'patch_acceptance_rate', 'warden_recall', 'warden_clean_allow_rate', 'warden_precision', 'gate_pass_rate', 'real_incident_seed_mapping_rate', 'time_to_pr_avg_ms'];
  summary.baseline_deltas = baselineForDelta ? Object.fromEntries(deltaKeys.filter(k => typeof baselineForDelta[k] === 'number' && typeof summary[k] === 'number').map(k => [k, { baseline: baselineForDelta[k], current: summary[k], delta: round(summary[k] - baselineForDelta[k]) }])) : null;
  await fsp.mkdir(path.dirname(HISTORY_FILE), { recursive: true });
  await fsp.appendFile(HISTORY_FILE, JSON.stringify({ run_id: summary.run_id, at: summary.generated_at, mode: summary.mode, metrics: Object.fromEntries(deltaKeys.map(k => [k, summary[k] ?? null]).concat([['overall_pass', summary.overall_pass], ['thresholds_pass', summary.thresholds.pass], ['time_to_pr_p95_ms', summary.time_to_pr_p95_ms]])), deltas: summary.baseline_deltas }) + '\n');
  await fsp.writeFile(OUT, JSON.stringify(summary, null, 2) + '\n');
  console.log('THRESHOLDS', JSON.stringify({ pass: summary.thresholds.pass, results: summary.thresholds.results.map(t => `${t.metric}=${t.value} ${t.pass ? 'PASS' : 'FAIL'}`), seeds: `${summary.real_incident_seeds.mapped}/${summary.real_incident_seeds.total}`, operational: { mttr_hours: summary.operational_metrics.mttr_hours, time_to_pr_hours: summary.operational_metrics.time_to_pr_hours, escalation_rate: summary.operational_metrics.escalation_rate, llm_cost_per_incident_usd: summary.operational_metrics.llm_cost_per_incident_usd, llm_tokens_per_incident: summary.operational_metrics.llm_tokens_per_incident } }, null, 2));
  if (summary.baseline_deltas) console.log('BASELINE DELTAS', JSON.stringify(summary.baseline_deltas, null, 2));
  for (const c of summary.cases) {
    const p = c.top1_correct && (c.proposal?.skipped || c.proposal?.passed !== false) ? 'PASS' : 'FAIL';
    console.log(`${p}  diagnosis ${c.id} — expected ${c.expected.verdict} ${c.expected.file || ''}:${c.expected.line || ''} ${c.expected.symbol || ''} | actual ${c.actual.verdict} ${c.actual.suspect ? `${c.actual.suspect.file}:${c.actual.suspect.line} ${c.actual.suspect.symbol || ''}` : 'none'} | conf ${c.actual.confidence}`);
    if (c.proposal) console.log(`      proposal: ${c.proposal.status}${c.proposal.strategy ? ` (${c.proposal.strategy})` : ''}${c.proposal.tests ? ` tests=${JSON.stringify(c.proposal.tests)}` : ''}`);
  }
  for (const g of summary.gate_cases) console.log(`${g.passed ? 'PASS' : 'FAIL'}  warden ${g.id} — expect ${g.expected}${g.expected_gate ? '/' + g.expected_gate : ''} actual_pass=${g.actual_pass} findings=${g.findings.map(f => f.gate + ':' + f.severity).join(',') || 'none'}`);
  for (const r of summary.surgeon_refusals || []) console.log(`${r.passed ? 'PASS' : 'FAIL'}  surgeon refusal ${r.id} — expected "${r.expected_reason}" | actual "${r.actual_reason || ''}"`);
  console.log(`\nGOLDEN SUMMARY ${JSON.stringify({
    mode: summary.mode, version: summary.golden_version, elapsed_ms: summary.elapsed_ms,
    diagnosis_top1: `${summary.diagnosis_top1_correct}/${summary.diagnosis_total} (${summary.diagnosis_top1_rate})`,
    verdict_accuracy: summary.verdict_accuracy, refusal_accuracy: summary.refusal_accuracy,
    surgeon_refusal: `${summary.surgeon_refusal_correct}/${summary.surgeon_refusal_total} (${summary.surgeon_refusal_accuracy})`,
    verifier_rejection_rate: summary.verifier_rejection_rate,
    patch_acceptance: `${summary.patch_passed}/${summary.patch_total} (${summary.patch_acceptance_rate})`,
    warden_recall: summary.warden_recall, warden_clean_allow_rate: summary.warden_clean_allow_rate,
    warden_precision: summary.warden_precision, gate_pass_rate: summary.gate_pass_rate,
    llm_skipped: summary.llm_cases_total - summary.llm_cases_executed, overall_pass: summary.overall_pass,
    confidence_perfect_thresholds: summary.confidence_sweep.perfect_thresholds,
    confidence_recommended_floor: summary.confidence_sweep.recommended_floor,
  }, null, 2)}`);

  if (WRITE_BASELINE) {
    const baseline = { ...summary, cases: undefined, gate_cases: undefined };
    await fsp.writeFile(BASELINE_FILE, JSON.stringify(baseline, null, 2) + '\n');
    console.log(`baseline written: ${BASELINE_FILE}`);
  }
  if (GATE) {
    if (!fs.existsSync(BASELINE_FILE)) { console.error('GATE FAIL: baseline file missing:', BASELINE_FILE); gateExit = 2; }
    else {
      const base = JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8'));
      const keys = ['diagnosis_top1_rate', 'verdict_accuracy', 'refusal_accuracy', 'surgeon_refusal_accuracy', 'patch_acceptance_rate', 'warden_recall', 'warden_clean_allow_rate', 'warden_precision', 'gate_pass_rate'];
      const diffs = [];
      let failed = false;
      for (const k of keys) {
        if (typeof base[k] !== 'number') continue;
        const cur = summary[k] ?? 0;
        const delta = round(cur - base[k]);
        if (cur < base[k]) { failed = true; diffs.push(`${k}: ${base[k]} -> ${cur} (DOWN ${delta})`); }
        else diffs.push(`${k}: ${base[k]} -> ${cur} (${delta >= 0 ? '+' : ''}${delta})`);
      }
      console.log('GATE DIFFS', JSON.stringify(diffs, null, 2));
      if (!summary.thresholds?.pass) { failed = true; console.error('GATE: regression thresholds failed'); }
      if (summary.real_incident_seed_mapping_rate !== 1) { failed = true; console.error('GATE: real incident seed mapping incomplete'); }
      if (!summary.overall_pass) { failed = true; console.log('GATE: overall_pass is false'); }
      if (failed) { console.error('GATE FAIL'); gateExit = 1; } else console.log('GATE PASS');
    }
  }
  await pool.end().catch(() => {});
  process.exit(summary.overall_pass || WRITE_BASELINE ? gateExit : 1);
}).catch(async (e) => {
  console.error('eval-golden error:', e?.stack || e);
  await pool.end().catch(() => {});
  process.exit(2);
});