#!/usr/bin/env node
// E4 accuracy reporting: generates a markdown accuracy report from the golden
// baseline and latest eval run, and appends a compact history entry.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROJECT = path.resolve(ROOT, '..', '..');
const baseline = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'eval', 'baseline-scores.json'), 'utf8'));
let last = null;
try { last = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.local', 'share', 'healix-eval', 'last-run.json'), 'utf8')); } catch { /* baseline only */ }
let routing = null;
try { routing = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.local', 'share', 'healix-eval', 'routing-last.json'), 'utf8')); } catch { /* optional */ }
const out = path.join(PROJECT, 'Reports', 'HEALIX-Accuracy-Report-2026-12-30.md');
const lines = [];
lines.push('# HEALIX Accuracy Report — Golden Evaluation', '', `Generated: ${new Date().toISOString()}`, '', 'Baseline: `tests/eval/baseline-scores.json` · golden version `' + baseline.golden_version + '`', '');
lines.push('| Metric | Baseline | Latest run |', '|---|---:|---:|');
const keys = [
  ['Diagnosis top-1', 'diagnosis_top1_rate'], ['Verdict accuracy', 'verdict_accuracy'],
  ['Diagnosis refusal accuracy', 'refusal_accuracy'], ['Surgeon refusal accuracy', 'surgeon_refusal_accuracy'],
  ['Patch acceptance', 'patch_acceptance_rate'], ['Verifier rejection rate', 'verifier_rejection_rate'],
  ['Warden recall', 'warden_recall'], ['Warden precision', 'warden_precision'],
  ['Warden clean-allow', 'warden_clean_allow_rate'], ['Gate pass rate', 'gate_pass_rate'],
];
for (const [label, key] of keys) lines.push(`| ${label} | ${baseline[key] ?? '—'} | ${last?.[key] ?? baseline[key] ?? '—'} |`);
lines.push('', `Confidence: floor ${baseline.confidence_sweep?.recommended_floor ?? 0.55} · perfect thresholds ${JSON.stringify(baseline.confidence_sweep?.perfect_thresholds ?? [])}`, '');
lines.push('## Warden mutation families', '', '| Family | Mutants | Blocked correctly | Recall |', '|---|---:|---:|---:|');
for (const [fam, r] of Object.entries(baseline.warden_by_gate || {})) lines.push(`| ${fam} | ${r.mutants} | ${r.blocked_correctly} | ${r.recall} |`);
lines.push('', '## Golden diagnosis / patch cases', '', '| Case | Expected | Verdict | Proposal | Pass |', '|---|---|---|---|---|');
for (const c of (last?.cases || [])) lines.push(`| ${c.id} | ${c.expected.verdict} ${c.expected.file || ''}:${c.expected.line || ''} | ${c.actual.verdict} ${c.actual.suspect ? c.actual.suspect.file + ':' + c.actual.suspect.line : ''} | ${c.proposal?.status || '—'}${c.proposal?.strategy ? ' · ' + c.proposal.strategy : ''} | ${c.top1_correct && (c.proposal?.passed !== false) ? 'PASS' : 'FAIL'} |`);
lines.push('', '## Surgeon refusals', '', '| Case | Expected reason | Pass |', '|---|---|---|');
for (const r of (last?.surgeon_refusals || baseline.surgeon_refusals || [])) lines.push(`| ${r.id || '—'} | ${r.expected_reason || r.expectReason || '—'} | ${r.passed ? 'PASS' : 'FAIL'} |`);
if (routing) lines.push('', '## Routing', '', `Configured provider: ${routing.configured?.provider_configured ? routing.configured.provider_host : '(none)'} · mock dispatch ${routing.mock_routing?.passed}/${routing.mock_routing?.total} · no-default-provider ${routing.no_default_provider?.ok ? 'PASS' : 'FAIL'} · budgets ${routing.budget_limits_present ? 'PASS' : 'FAIL'}`);
lines.push('', '## Stage 9.2 scoring and operational metrics', '')
const op = (last || baseline).operational_metrics || {};
const tt = (last || baseline).time_to_pr_ms || {};
lines.push(`- Fixture time-to-PR proxy (diagnosis + proposal): avg **${tt.avg ?? '—'} ms** · p95 **${tt.p95 ?? '—'} ms** · max **${tt.max ?? '—'} ms** (samples ${tt.samples ?? '—'})`);
lines.push(`- Operational MTTR: **${op.mttr_hours ?? '—'} h** · time-to-PR: **${op.time_to_pr_hours ?? '—'} h** · escalation rate: **${op.escalation_rate ?? '—'}** (${op.escalations ?? '—'}/${op.incidents_total ?? '—'})`);
lines.push(`- LLM cost per incident: **$${op.llm_cost_per_incident_usd ?? '—'}** · tokens per incident: **${op.llm_tokens_per_incident ?? '—'}** · cost recorded: $${op.llm_cost_usd ?? 0}`);
lines.push(`- Pilot seeds mapped: **${(last || baseline).real_incident_seeds?.mapped ?? '—'}/${(last || baseline).real_incident_seeds?.total ?? '—'}** · thresholds: **${(last || baseline).thresholds?.pass ? 'PASS' : 'FAIL'}**`);
lines.push('', 'Note: offline golden runs make no provider calls; operational metrics are computed from local DB history with formulas recorded in `tests/eval/baseline-scores.json` (`operational_metrics.formulas`). See A3 report for routing/mock evaluation and scope limits.');
await fsp.mkdir(path.dirname(out), { recursive: true });
await fsp.writeFile(out, lines.join('\n') + '\n');
await fsp.mkdir(path.join(os.homedir(), '.local', 'share', 'healix-eval'), { recursive: true });
await fsp.appendFile(path.join(os.homedir(), '.local', 'share', 'healix-eval', 'history.jsonl'), JSON.stringify({ at: new Date().toISOString(), diagnosis_top1: baseline.diagnosis_top1_rate, patch_acceptance: baseline.patch_acceptance_rate, warden_recall: baseline.warden_recall, surgeon_refusal: baseline.surgeon_refusal_accuracy }) + '\n');
console.log(`accuracy report: ${out}`);