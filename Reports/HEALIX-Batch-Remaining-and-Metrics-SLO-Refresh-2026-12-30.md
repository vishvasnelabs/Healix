# HEALIX Improvement Batch — Remaining Roadmap Items + Metrics/SLO Refresh

**Date:** 30 December 2026  
**Scope:** Local-only completion batch for remaining roadmap items R5, R6, P1, P5, P6, O1, O2, O3, E4. **No production changes, no M8 sign-off, no formal Phase 9 support window.** Architecture and safety controls preserved.

## Results at a glance

| Item | Result |
|---|---|
| **R5 provider failure / retry storm** | `acceptance:provider-failure` **7/7 PASS** (mock provider only): outage stops after 3 bounded attempts; breaker opens and next call makes 0 requests; 2×429 recovers on 3rd attempt; timeouts bounded; org budget denies before call; deterministic recipe works with provider down (0 calls); non-recipe refuses cleanly (1 call) |
| **R6 restore maintenance** | `drill:restore` fresh backup + checksum + scratch restore **PASS**: checksum OK, **RTO 996 ms**, **RPO 4 s**, restored counts match source (34 tables, 22 migrations, 4 subjects, 10 incidents), scratch dropped |
| **P1 performance benchmark suite** | Committed `tests/performance/thresholds.json` + `baseline.json`; `bench:performance` **OVERALL PASS**: `/ready` **14,176.4 req/s**, p99 **2 ms**, 0 errors; `/api/subjects` **6,735.8 req/s**, p99 **8 ms**, 0 errors; 2-worker workflow **46.6 inc/s**, p95 **515 ms**, 24/24 |
| **P5 performance trend report** | `scripts/perf-report.mjs` writes `Reports/HEALIX-Performance-Trend-2026-12-30.md` comparing baseline vs latest vs thresholds; verdict **PASS** |
| **P6 retention/backup impact** | Backup while sampling `/ready`: **2,165 ms**, 14,523,726 bytes (3 dumps), `/ready` avg **1 ms**, max **3 ms**, **0 errors**; `llm-retention` schedule present (24 h), 7 schedules present; temp backup cleaned |
| **O1 staging/runbook automation + smoke** | `scripts/local-staging.sh status/start/stop/restart` deterministic; staging restart verified (`:8000` 200); `scripts/local-smoke.mjs` **9/9 PASS**; `acceptance:phase6` **27/27 PASS** (enforced sign-in/CSRF/API-key/kill-switch/CSP); fixed `start-healix.sh` worker drain wait (EADDRINUSE:9464 race) |
| **O2 security hygiene** | Attempted `@opentelemetry/core|resources|sdk-trace-base` 2.8.0 override for the 4 moderate advisories: audit reached 0, but Temporal worker failed workflow activations; **reverted** to supported OTel 1.30.1. **Explicitly accepted 4 moderate advisories** (transitive under `@temporalio/interceptors-opentelemetry@1.28.0`; W3C Baggage unbounded allocation mitigation: internally controlled provider traffic, no untrusted baggage; revisit when Temporal supports OTel ≥2.8). High/critical **0**; `npm audit --audit-level=high` passes; secret scan 221 files / 0 findings; secret perms OK |
| **O3 baseline/runbook refresh** | This document is the refreshed local metrics/SLO baseline; links below; production-deferred list preserved |
| **E4 accuracy reporting** | `scripts/eval-report.mjs` (`npm run eval:report`) generates `Reports/HEALIX-Accuracy-Report-2026-12-30.md` from baseline + latest run (per-case results, Warden families, confidence, routing/mock summary) and appends history |

## Refreshed local metrics / SLO baseline

| Area | Current measured value |
|---|---|
| `/ready` HTTP | 14,176.4 req/s · p99 2 ms · 0 non-2xx/errors |
| `/api/subjects` HTTP | 6,735.8 req/s · p99 8 ms · 0 non-2xx/errors |
| Workflow throughput (2 workers, synthetic non-actionable) | 46.6 incidents/s · p95 515 ms · 24/24 completed |
| Fresh-clone verifier | 15.1 s warm cache (vs Stage 8.2 ~113 s cold reference; R2/P2) |
| Restore drill | RTO 996 ms · RPO 4 s · checksum OK · counts match |
| Backup impact | 2.165 s · 14.5 MB · `/ready` avg 1 ms / max 3 ms · 0 errors · retention schedule present |
| API/worker RSS | API ~154 MB idle / ~390–410 MB after sustained load; worker ~308–350 MB |
| Golden evaluation | Diagnosis **7/7**, patch acceptance **4/4**, surgeon refusals **5/5**, Warden gates **38/38** (32 unsafe blocked / 6 clean allowed), verifier rejection 0, overall **true** |
| Routing/no-default/budgets | Mock dispatch **7/7**, no-default-provider PASS, budgets PASS, confidence floor 0.55 kept |
| Reliability/chaos | `acceptance:reliability` **12/12**; side-effect audit **5/5**; provider failure **7/7**; phase6 **27/27** |
| Unit / workflow tests | **49/49** and **9/9**; secret scan 0; npm high/critical 0 (4 moderate accepted) |

## Runbook / operation links

- [docs/PRODUCTION.md](/Users/vishvaspatel/Desktop/HEALIX_2026-12-26/Code/swarm/docs/PRODUCTION.md) — production prerequisites and measured resource envelope
- [docs/runbooks/README.md](/Users/vishvaspatel/Desktop/HEALIX_2026-12-26/Code/swarm/docs/runbooks/README.md) — runbook index
- [database-restore.md](/Users/vishvaspatel/Desktop/HEALIX_2026-12-26/Code/swarm/docs/runbooks/database-restore.md), [postgres-down.md](/Users/vishvaspatel/Desktop/HEALIX_2026-12-26/Code/swarm/docs/runbooks/postgres-down.md)
- [kill-switch.md](/Users/vishvaspatel/Desktop/HEALIX_2026-12-26/Code/swarm/docs/runbooks/kill-switch.md), [model-provider-outage.md](/Users/vishvaspatel/Desktop/HEALIX_2026-12-26/Code/swarm/docs/runbooks/model-provider-outage.md), [retry-storm.md](/Users/vishvaspatel/Desktop/HEALIX_2026-12-26/Code/swarm/docs/runbooks/retry-storm.md), [stuck-workflow.md](/Users/vishvaspatel/Desktop/HEALIX_2026-12-26/Code/swarm/docs/runbooks/stuck-workflow.md)

### Monthly/periodic local cadence
- `npm run eval:gate` and `npm run eval:report`
- `npm run acceptance:reliability`, `npm run acceptance:side-effects`, `npm run acceptance:provider-failure`
- `npm run bench:performance && npm run perf:report`
- `npm run drill:restore` and `npm run check:backup-impact`
- `npm run smoke:local` and `npm run acceptance:phase6`

## Production-deferred items (unchanged)
Still pending production only: Linux host provisioning/install, domain + TLS cutover, `/etc/healix/secrets.env`, on-host runbook rehearsal, off-host backup O5, approver/on-call O6, production security/data review (including the accepted moderate advisories), human training attendance/sign-off, first live production results, formal acceptance signatures → M8. **M8 unsigned; HEALIX not marked production-ready; formal Phase 9 support not started.**

## Remaining limitations (honest)
- E1 diagnostic golden incidents remain 7 diagnosis cases (plus 5 refusal cases and 38 gate cases = 50 total checks); the ≥20 diagnosis-incident target is still a backlog item. Current failures/criteria are seeded, not real-history exhaustive.
- R2 actionable-path latency phases were not re-profiled in this batch (verifier speed was measured); record as remaining profiling work.
- No live external provider quality/cost comparison was run; provider failure and routing were exercised with local mocks.
- O1 smoke runs against local-open console; enforced sign-in/API-key/CSRF/kill-switch behavior is covered by phase6 acceptance.
- O2 moderate advisories remain accepted as documented above.

## Code/artifacts added in this batch
- Scripts: `acceptance-provider-failure.mjs`, `restore-drill.mjs`, `bench-performance.mjs`, `check-backup-impact.mjs`, `local-smoke.mjs`, `local-staging.sh`, `eval-report.mjs`, `perf-report.mjs`
- Data: `tests/performance/thresholds.json`, `tests/performance/baseline.json`; generated `Reports/HEALIX-Accuracy-Report-2026-12-30.md`, `Reports/HEALIX-Performance-Trend-2026-12-30.md`
- Hardening: `start-healix.sh` waits for worker drain/release of metrics port before replacement; package scripts wired; CI steps for provider-failure added.
