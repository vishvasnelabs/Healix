# HEALIX — Stable Local Baseline Report

**Date:** 30 December 2026  
**Scope:** Local development/staging environment only — **no production deployment, no formal Phase 9 support window, no M8 sign-off.**  
**Baseline ID:** `healix-local-2026-12-30`  
**Artifact directory:** `Backups/HEALIX_Local_Baseline_2026-12-30/` (code snapshot + DB dumps + manifest + checksums + README)

## Verified state at freeze

| Area | Baseline value |
|---|---|
| Source tree | 220 source files, SHA-256 tree `1728c4aa306cfc7f…`; snapshot archive 531 KB |
| Runtime versions | Node `v24.22.1`, npm `11.19.1`, PostgreSQL `19.0`, Temporal `1.33.0`, Prometheus `3.17.0` |
| Local services | API `:3300` health/ready **200**; local staging `:8000` **200**; local promotion simulation `:8001` **200**; Prometheus `:9095`, Alertmanager `:9093`, Tempo `:3200`, Grafana `:3301`, Temporal UI `:8233` **200** |
| Database | 32 tables, **20** migrations applied, 4 subjects, 10 incidents, 2 approvals, 71 API keys; fresh dumps `swarm_local-20261230-101804.dump` + Temporal/visibility dumps |
| Kill switch | writes **enabled** (`{"writes":true}`) |
| Regressions | unit **30/30**, workflows **9/9**, `llm:gate` **OK**, `acceptance:durable` **15/15**, `acceptance:phase8-1` **15/15**, `acceptance:llm` **19/19** |

Baseline artifacts include source snapshot (`code/`), database dumps (`db/`, mode 600), per-file source checksums, regression log, `manifest.json`, `README.md`, and `SHA256SUMS`. All checksums verified (`shasum -a 256 -c SHA256SUMS` OK). **No secrets are included.**

## Performance/quality baselines carried forward

| Metric | Measured baseline | Source |
|---|---|---|
| HTTP `/api/health` | 20,018 req/s, p95 ≤1 ms, 0 errors (20 conn × 10 s) | Stage 8.3 |
| HTTP `/api/subjects` | 674 req/s, p95 ≤33 ms, 0 errors | Stage 8.3 |
| `/ready` under load | 81 × 503 / 8,918 (0.91%), p99 1,448 ms | Stage 8.3 |
| Workflow throughput (synthetic, 2 workers) | 63.16 incidents/s, p95 147 ms | Stage 8.3 |
| Actionable incident path | ~5–6 min (fresh clone+install+tests + model + deploy) | Stage 8.2 |
| Restore | RTO ~1.5 s (restore+health), RPO 0 rows vs snapshot | Stage 8.3 |
| Pilot accuracy | suspect `Code/backend/app/ics.py:235 window_events` confidence **0.8**; Verifier 424 tests pass; Warden cleared 2-line patch; draft PR #4 unmerged | Stage 8.2 |
| Chaos | worker kill+Temporal restart resumed; duplicate webhook delivered once; mid-incident kill switch refused with 0 PR/0 deploy | Stage 8.3 |
| Security local checks | secret scan 0 findings; permissions OK; `acceptance:phase8-1` 15/15; **4 moderate npm advisories** | Stage 8.4 local |

## Governance status at baseline

- M1–M7 approved/signed; **M8 not signed**; HEALIX is **not marked production-ready**.
- Stage 8.2 closed with recorded recipe-path gap; Stage 8.3 closed; Stage 8.4 local validation complete and production deployment deferred; Stage 8.5 local training/handover complete and production acceptance pending.
- Production host/TLS/on-host runbook rehearsals, off-host backup O5, on-call/approver O6, security/data review, human training sign-off and formal acceptance remain pending.
- Formal Phase 9 support window has **not** started.

## Baseline usage

See `Backups/HEALIX_Local_Baseline_2026-12-30/README.md` for verification and safe scratch restore commands. Do not overwrite the local working tree or live local database without a fresh backup.

**Next step:** `Reports/HEALIX-Next-Improvement-Roadmap-2026-12-30.md` sets out the evaluation-led improvement roadmap from this frozen baseline.
