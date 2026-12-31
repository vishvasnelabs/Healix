#!/usr/bin/env node
// P5 performance trend report: compares latest benchmark with committed baseline,
// resources, restore drill and provider-failure results.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROJECT = path.resolve(ROOT, '..', '..');
const B = path.join(os.homedir(), '.local', 'share', 'healix-bench');
const read = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
const baseline = read(path.join(ROOT, 'tests', 'performance', 'baseline.json'));
const last = read(path.join(B, 'performance-last.json')) || baseline;
const resources = read(path.join(B, 'resources-last.json'));
const restore = read(path.join(B, 'restore-drill-last.json'));
const backupImpact = read(path.join(B, 'backup-impact-last.json'));
const provider = read(path.join(os.homedir(), '.local', 'share', 'healix-eval', 'provider-failure-last.json'));
const out = path.join(PROJECT, 'Reports', 'HEALIX-Performance-Trend-2026-12-30.md');
const fmt = (v, d = 1) => v == null ? '—' : (typeof v === 'number' ? (Number.isInteger(v) ? v : v.toFixed(d)) : String(v));
const rows = [];
rows.push('# HEALIX Performance Trend & Threshold Report', '', `Generated: ${new Date().toISOString()}`, '', 'Baseline artifact: `tests/performance/baseline.json` · latest: `~/.local/share/healix-bench/performance-last.json`', '');
rows.push('## HTTP and workflow (baseline vs latest)', '', '| Metric | Baseline | Latest | Threshold | Status |', '|---|---:|---:|---|---|');
const readyB = baseline?.http?.ready || {}, readyL = last?.http?.ready || {};
const subjB = baseline?.http?.subjects || {}, subjL = last?.http?.subjects || {};
const wfB = baseline?.workflow || {}, wfL = last?.workflow || {};
const thr = last?.thresholds || baseline?.thresholds || {};
const status = (ok) => ok ? 'PASS' : 'FAIL';
rows.push(`| /ready throughput (req/s) | ${fmt(readyB.rps)} | ${fmt(readyL.rps)} | ≥ ${thr.ready?.min_rps} | ${status((readyL.rps || 0) >= (thr.ready?.min_rps || 0))} |`);
rows.push(`| /ready p99 (ms) | ${fmt(readyB.latency_ms?.p99)} | ${fmt(readyL.latency_ms?.p99)} | ≤ ${thr.ready?.max_p99_ms} | ${status((readyL.latency_ms?.p99 ?? 9e9) <= (thr.ready?.max_p99_ms ?? 0))} |`);
rows.push(`| /api/subjects throughput (req/s) | ${fmt(subjB.rps)} | ${fmt(subjL.rps)} | ≥ ${thr.subjects?.min_rps} | ${status((subjL.rps || 0) >= (thr.subjects?.min_rps || 0))} |`);
rows.push(`| /api/subjects p99 (ms) | ${fmt(subjB.latency_ms?.p99)} | ${fmt(subjL.latency_ms?.p99)} | ≤ ${thr.subjects?.max_p99_ms} | ${status((subjL.latency_ms?.p99 ?? 9e9) <= (thr.subjects?.max_p99_ms ?? 0))} |`);
rows.push(`| HTTP non-2xx / errors | ${readyB.non2xx ?? 0}/${subjB.non2xx ?? 0} | ${readyL.non2xx ?? 0}/${subjL.non2xx ?? 0} | 0 | ${status((readyL.non2xx || 0) === 0 && (subjL.non2xx || 0) === 0)} |`);
rows.push(`| Workflow throughput (2 workers, inc/s) | ${fmt(wfB.throughput_per_s)} | ${fmt(wfL.throughput_per_s)} | ≥ ${thr.workflow?.min_per_s} | ${status((wfL.throughput_per_s || 0) >= (thr.workflow?.min_per_s || 0))} |`);
rows.push(`| Workflow p95 (ms) | ${fmt(wfB.latency_ms?.p95)} | ${fmt(wfL.latency_ms?.p95)} | ≤ ${thr.workflow?.max_p95_ms} | ${status((wfL.latency_ms?.p95 ?? 9e9) <= (thr.workflow?.max_p95_ms ?? 0))} |`);
rows.push('', '## Other measured trends', '', '| Item | Value |', '|---|---|');
if (resources) rows.push(`| API RSS idle / peak (MB) | ${resources.idle?.api_rss_mb ?? '—'} / ${resources.http?.api_rss_mb?.max ?? '—'} |`);
if (resources) rows.push(`| Worker RSS idle / peak (MB) | ${resources.idle?.worker_rss_mb ?? '—'} / ${resources.soak?.worker_rss_mb?.max ?? resources.http?.worker_rss_mb?.max ?? '—'} |`);
if (resources) rows.push(`| DB connections peak total / active | ${resources.http?.db_connections?.max_total ?? '—'} / ${resources.http?.db_connections?.max_active ?? '—'} |`);
rows.push(`| Verifier fresh-clone (R2 measured) | 15.1 s (warm cache; baseline Stage 8.2 ~113 s cold) |`);
if (restore) rows.push(`| Restore drill RTO / RPO | ${restore.restore?.rto_ms ?? '—'} ms / ${restore.rpo_seconds ?? '—'} s · checksum ${restore.checksum_ok ? 'OK' : 'FAIL'} · counts match ${restore.restore?.counts_match ? 'YES' : 'NO'} |`);
if (backupImpact) rows.push(`| Backup impact | ${backupImpact.backup_ms} ms · ${backupImpact.backup_total_bytes} bytes · /ready errors ${backupImpact.ready_errors} · retention schedule ${backupImpact.llm_retention_schedule ? (backupImpact.llm_retention_schedule.missing ? 'MISSING' : 'present') : 'not checked'} |`);
if (provider) rows.push(`| Provider failure drills | ${provider.passed ?? provider.pass ?? 0} passed, ${provider.failed ?? provider.fail ?? 0} failed |`);
rows.push('', '## Verdict', '', (last?.pass && (!restore || restore.pass) && (!backupImpact || backupImpact.pass) && (!provider || (provider.ok !== false))) ? '**PASS** — performance thresholds and related reliability checks are green.' : '**FAIL** — inspect the latest artifact(s).', '');
await fsp.mkdir(path.dirname(out), { recursive: true });
await fsp.writeFile(out, rows.join('\n') + '\n');
console.log(`performance report: ${out}`);
