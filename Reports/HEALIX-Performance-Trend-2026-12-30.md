# HEALIX Performance Trend & Threshold Report

Generated: 2026-12-30T09:25:46.454Z

Baseline artifact: `tests/performance/baseline.json` · latest: `~/.local/share/healix-bench/performance-last.json`

## HTTP and workflow (baseline vs latest)

| Metric | Baseline | Latest | Threshold | Status |
|---|---:|---:|---|---|
| /ready throughput (req/s) | 13993.1 | 14543.6 | ≥ 8000 | PASS |
| /ready p99 (ms) | 2 | 3 | ≤ 50 | PASS |
| /api/subjects throughput (req/s) | 6668.6 | 5027.8 | ≥ 4000 | PASS |
| /api/subjects p99 (ms) | 8 | 10 | ≤ 50 | PASS |
| HTTP non-2xx / errors | 0/0 | 0/0 | 0 | PASS |
| Workflow throughput (2 workers, inc/s) | 67.2 | 66.8 | ≥ 15 | PASS |
| Workflow p95 (ms) | 357 | 359 | ≤ 2000 | PASS |

## Other measured trends

| Item | Value |
|---|---|
| API RSS idle / peak (MB) | 386 / 409 |
| Worker RSS idle / peak (MB) | 334 / 334 |
| DB connections peak total / active | 13 / 4 |
| Verifier fresh-clone (R2 measured) | 15.1 s (warm cache; baseline Stage 8.2 ~113 s cold) |
| Restore drill RTO / RPO | 253 ms / 3 s · checksum OK · counts match YES |
| Backup impact | 2165 ms · 14523726 bytes · /ready errors 0 · retention schedule present |
| Provider failure drills | 7 passed, 0 failed |

## Verdict

**PASS** — performance thresholds and related reliability checks are green.

