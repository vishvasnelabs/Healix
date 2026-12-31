#!/usr/bin/env node
// Stage 9.5 monthly review pack generator. Reads local evidence and writes
// Reports/HEALIX-Review-Pack-<YYYY-MM>.md (and prints a summary).
// Usage: node scripts/review-pack.mjs [--month 2026-12]
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { q, pool } from '../src/db.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROJECT = path.resolve(ROOT, '..', '..');
const HOME = os.homedir();
const argMonth = process.argv.indexOf('--month');
const now = new Date();
const month = argMonth >= 0 ? process.argv[argMonth + 1] : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
const evalBase = readJson(path.join(ROOT, 'tests/eval/baseline-scores.json'));
const evalLast = readJson(path.join(HOME, '.local/share/healix-eval/last-run.json'));
const perf = readJson(path.join(HOME, '.local/share/healix-bench/performance-last.json'));
const restore = readJson(path.join(HOME, '.local/share/healix-bench/restore-drill-last.json'));
const hyperRoot = path.join(HOME, '.local/share/healix-hypercare');
const window = readJson(path.join(hyperRoot, 'window.json'));
let hyper = null;
try {
  const dir = path.join(hyperRoot, 'daily');
  const files = fs.readdirSync(dir).filter(f => /^day-\d+-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort((a, b) => fs.statSync(path.join(dir, b)).mtimeMs - fs.statSync(path.join(dir, a)).mtimeMs);
  if (files[0]) hyper = JSON.parse(fs.readFileSync(path.join(dir, files[0]), 'utf8'));
} catch { /* none */ }
const drills = (() => { try { return fs.readFileSync(path.join(HOME, '.local/share/healix-drills/history.jsonl'), 'utf8').trim().split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l)).at(-1); } catch { return null; } })();
const inc = (await q(`select count(*)::int total, count(*) filter (where status='needs_human')::int needs_human,
  count(*) filter (where status in ('resolved','closed'))::int resolved, count(*) filter (where pr_url is not null)::int repairs,
  count(*) filter (where status='wontfix')::int wontfix from incidents`)).rows[0];
const appr = (await q(`select count(*)::int total, count(*) filter (where status='pending')::int pending,
  count(*) filter (where status='approved')::int approved, count(*) filter (where status='rejected')::int rejected,
  count(*) filter (where decided_at is not null and decided_at <= sla_due_at)::int within_sla,
  count(*) filter (where decided_at is not null)::int decided from approvals`)).rows[0];
const dep = (await q(`select count(*)::int total, count(*) filter (where rolled_back)::int rollbacks,
  count(*) filter (where status='failed')::int failed from deployments`)).rows[0];
const llm = (await q(`select count(*)::int calls, coalesce(sum(tokens_in),0)::int tin, coalesce(sum(tokens_out),0)::int tout,
  coalesce(sum(reasoning_tokens),0)::int rtok, coalesce(sum(cost_usd),0)::float8 cost, count(distinct incident_id)::int incidents from llm_calls`)).rows[0];
const metrics = evalLast || evalBase || {};
const perfHttp = perf?.http || {};
const wf = perf?.workflow || {};
const lines = [];
lines.push(`# HEALIX Monthly Review Pack — ${month}`, '', `Generated: ${new Date().toISOString()}`, `Profile: Mac-hosted pilot · Maintenance owner: pilot owner (Mac user) · Window: ${window?.started_at || 'n/a'} → ${window?.ends_at || 'n/a'}`, '');
lines.push('## 1. Uptime and stability', '', `- Latest hypercare verdict: **${hyper?.verdict || 'no daily report'}**${hyper?.warnings?.length ? ' — ' + hyper.warnings.join('; ') : ''}`, `- Services OK: **${hyper ? Object.values(hyper.services || {}).filter(s => s?.ok).length + '/' + Object.keys(hyper.services || {}).length : 'n/a'}** · active alerts: **${hyper?.alerts?.active ?? 'n/a'}** · Prometheus targets: **${hyper?.prometheus?.targets_up ?? 'n/a'}/${hyper?.prometheus?.targets_total ?? 'n/a'}**`, `- Backup age: **${hyper?.backups?.age_hours ?? 'n/a'} h** · restore current: **${hyper?.backups?.restoration_ok ? 'yes' : 'n/a'}**`, '');
lines.push('## 2. Incidents and repairs', '', `- Incidents: **${inc.total}** total · needs-human **${inc.needs_human}** · resolved/closed **${inc.resolved}** · repairs with PR **${inc.repairs}** · wontfix **${inc.wontfix}**`, `- Approvals: **${appr.total}** total · approved **${appr.approved}** · rejected **${appr.rejected}** · pending **${appr.pending}** · within SLA **${appr.within_sla}/${appr.decided}**`, `- Deployments: **${dep.total}** total · failed **${dep.failed}** · rolled back **${dep.rollbacks}**`, '');
lines.push('## 3. Accuracy and quality', '', `- Golden diagnosis: **${metrics.diagnosis_top1_correct ?? '—'}/${metrics.diagnosis_total ?? '—'} (${metrics.diagnosis_top1_rate ?? '—'})** · patch acceptance: **${metrics.patch_passed ?? '—'}/${metrics.patch_total ?? '—'} (${metrics.patch_acceptance_rate ?? '—'})**`, `- Surgeon refusals: **${metrics.surgeon_refusal_correct ?? '—'}/${metrics.surgeon_refusal_total ?? '—'}** · Warden recall/precision/clean-allow: **${metrics.warden_recall ?? '—'} / ${metrics.warden_precision ?? '—'} / ${metrics.warden_clean_allow_rate ?? '—'}**`, `- Pilot seeds mapped: **${metrics.real_incident_seeds?.mapped ?? '—'}/${metrics.real_incident_seeds?.total ?? '—'}** · thresholds: **${metrics.thresholds?.pass ? 'PASS' : 'FAIL'}** · confidence floor: **${metrics.confidence_sweep?.current_default_floor ?? 0.55}**`, `- Fixture time-to-PR proxy: avg **${metrics.time_to_pr_ms?.avg ?? '—'} ms** · p95 **${metrics.time_to_pr_ms?.p95 ?? '—'} ms**`, '');
lines.push('## 4. Model spend', '', `- LLM calls: **${llm.calls}** · tokens in/out/reasoning: **${llm.tin}/${llm.tout}/${llm.rtok}** · recorded cost: **$${llm.cost}** · cost per incident: **$${(llm.cost / Math.max(1, inc.total)).toFixed(6)}**`, `- Budgets (defaults): incident patch 3 · task steps 8 · org daily 300 calls/$15 · monthly 6,000 calls/$300 · provider 5h/7d/30d 200/1,000/3,000`, `- Provider cost field: ${llm.cost ? 'recorded' : '$0 / not returned by current provider; tokens are recorded'}`, '');
lines.push('## 5. Performance and RTO/RPO', '', `- \`/ready\`: **${perfHttp.ready?.rps ?? '—'} req/s**, p99 **${perfHttp.ready?.latency_ms?.p99 ?? '—'} ms**, 0 non-2xx **${perfHttp.ready?.non2xx === 0}**`, `- \`/api/subjects\`: **${perfHttp.subjects?.rps ?? '—'} req/s**, p99 **${perfHttp.subjects?.latency_ms?.p99 ?? '—'} ms**, non-2xx **${perfHttp.subjects?.non2xx ?? '—'}**`, `- Workflow (2 workers): **${wf.throughput_per_s ?? '—'} inc/s**, p95 **${wf.latency_ms?.p95 ?? '—'} ms**, **${wf.completed_needs_human ?? '—'}/${wf.incidents ?? '—'}**`, `- Restore drill: **${restore?.pass ? 'PASS' : 'FAIL'}** · RTO **${restore?.restore?.rto_ms ?? '—'} ms** · RPO **${restore?.rpo_seconds ?? '—'} s** · checksum ${restore?.checksum_ok ? 'OK' : 'NO'} · counts match ${restore?.restore?.counts_match ? 'YES' : 'NO'}`, `- Recurring drills: ${drills ? (drills.fail === 0 ? 'PASS' : 'FAIL') + ' at ' + drills.at : 'no scheduled run recorded yet'}`, '');
lines.push('## 6. Open risks and actions', '', '- [ ] External off-host backup (O5) not configured — local backups only on Mac pilot', '- [ ] External on-call channel (O6) not configured — local sink/owner contact', '- [ ] Secondary model provider credentials `NEEDS CONFIG` (fallback adapter tested with mock)', '- [ ] 4 moderate OTel advisories accepted — revisit when Temporal supports OTel ≥2.8', '- [ ] Mac pilot deviations: no public TLS/domain, workstation availability; Linux production cutover still deferred', '- [ ] Hypercare window closing action: review two-week evidence and sponsor confirmation for M9', '', '## 7. Decision / notes', '', 'Owner sign-off: ____________________   Date: __________', '');
const out = path.join(PROJECT, 'Reports', `HEALIX-Review-Pack-${month}.md`);
await fsp.mkdir(path.dirname(out), { recursive: true });
await fsp.writeFile(out, lines.join('\n') + '\n');
console.log(`review pack: ${out}`);
await pool.end().catch(() => {});
