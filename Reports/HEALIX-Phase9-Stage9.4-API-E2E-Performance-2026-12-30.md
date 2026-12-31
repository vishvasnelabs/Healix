# HEALIX Phase 9 — Stage 9.4 API Contract, Console E2E Smoke & Performance Tuning

**Date:** 30 December 2026  
**Scope:** Local Mac-hosted pilot; Stage 9.1 hypercare active; Stage 9.2/9.3 done; M9 not signed.

## 1. OpenAPI 3 contract and usage notes

- **Contract:** `docs/openapi.json` — OpenAPI **3.0.3**, **72 paths / 81 operations**, `servers` for pilot HTTPS (`https://healix.localhost:8443`) and loopback (`http://127.0.0.1:3300`).
- **Coverage:** health/ready/metrics/openapi, auth/session/logout, subjects, incidents (list/detail/thread/diagnose/patch/timeline/workflow/orchestrate/plan), tasks, approvals (approve/reject), deployments/deploy/promote/rollback, LLM settings/test/models/overview/metrics, API keys, webhooks/deliveries, reports, swarm kill switch, console audit/error.
- **Auth/scopes documented:** `cookieAuth` (`healix_session`, CSRF `x-csrf-token` on non-GET), `bearerAuth` API key (`read`/`write`/`admin`), `basicAuth` operator fallback; anonymous endpoints listed.
- **Error envelope:** `Error { error, code?, scope?, details? }`; gateway typed codes (`BUDGET_EXCEEDED`, `MODEL_NOT_ALLOWED`, `CIRCUIT_OPEN`, `PROVIDER_UNAVAILABLE`) documented.
- **Webhook signature contract:** outbound headers `x-swarm-event`, `x-swarm-signature: sha256=<HMAC-SHA256(raw body, hook secret)>`, `x-swarm-outbox-id`, `x-swarm-attempt`; body `WebhookEnvelope {event, at, data}`; verify + dedupe notes in `docs/API.md` and spec description.
- **Published routes:** `GET /openapi.json` and `GET /api/openapi.json` (anonymous, 200 local and HTTPS); `npm run acceptance:openapi` **4/4 PASS**; unit `openapi.test.mjs` PASS.
- **Usage notes:** `docs/API.md` (auth, CSRF, idempotency, error envelope, webhook verification, readiness vs liveness). Limitation: spec is curated/static and not auto-generated from Express routes; guarded by unit + acceptance checks of key paths.

## 2. Playwright console E2E smoke

- Added dev dependency `playwright@1.66.1`, `scripts/console-e2e.mjs`, npm `console:e2e`, CI step `Console Playwright smoke` (`npx playwright install --with-deps chromium` + run).
- Smoke spawns a strict-auth server on `:3399`, signs in through the real login page, visits **all 15 console pages** (`/`, `/projects`, `/project`, `/incidents`, `/incident`, `/agents`, `/runs`, `/rehearsal`, `/settings`, `/keys`, `/chat`, `/tasks`, `/task`, `/connect`, `/approvals`), failing on HTTP error, page error, HTTP 5xx, redirect to login, or blank page.
- **Result: 16/16 PASS** (login + 15 pages). Local uses installed Chrome; CI installs Chromium.
- **Real bug found and fixed:** `public/incidents.html` included `app.js` twice (one with an ignored inline body), causing browser `SyntaxError: Identifier '__csrfToken' has already been declared`; removed duplicate/body. Added regression test `tests/unit/console-assets.test.mjs` (every page loads `app.js` at most once and no script has inline body with `src`).
- Limitation: E2E validates page load/render/auth, not every interactive console workflow; functional flows remain covered by phase6 acceptance (27/27).

## 3. Performance tuning and measured plans

### Slow-query review (`pg_stat_statements`, local workload)

- Top query: subject list with `slo_samples` latest-value subqueries — **574,067 calls**, **114.4 s total**, **0.20 ms mean**; `EXPLAIN (ANALYZE, BUFFERS)` on `/api/subjects` uses existing **`slo_idx (subject_id, metric, at DESC)`**, 4 rows subjects seq scan, execution **0.041 ms**, 10 buffers.
- Next totals: `select * from orgs order by created_at limit 1` (574k calls, 0.00 ms mean; 1 org), metrics/status lookups (0.26–2.9 ms, low volume), outbox insert (4.06 ms mean, 8 calls).
- **Decision:** no new index added and no index removed; the measured plans already use existing indexes (`slo_idx`, `slo_label_idx`, `incidents_status_idx`, etc.). Adding an index on the 1-row `orgs` table or low-volume writes would add write cost without measurable benefit. Re-review after production-like volume increases.

### HTTP + workflow benchmark (committed thresholds)

- Updated `scripts/bench-performance.mjs` to authenticate `/api/subjects` when strict auth returns 401/302/403 (reads local console credentials without printing them; ready stays anonymous). Earlier run failed only because strict-auth returned 401s; after fix:
  - `GET /ready`: **14,543.6 req/s**, p99 **3 ms**, 0 non-2xx/errors (threshold ≥8,000 req/s, p99 ≤50 ms)
  - `GET /api/subjects` authenticated: **5,027.8 req/s**, p99 **10 ms**, 0 non-2xx/errors (threshold ≥4,000 req/s, p99 ≤50 ms)
  - Workflow 2 workers: **66.85 incidents/s**, p95 **359 ms**, **24/24** completed (threshold ≥15/s, p95 ≤2 s)
- `npm run bench:performance` **OVERALL PASS**; `Reports/HEALIX-Performance-Trend-2026-12-30.md` regenerated.

### Retention and restore schedule

- `llm-retention` Temporal schedule: **present, unpaused, 24 h interval**; manual `purgeLlmRetention()` ran with **0 rows purged** (30-day window, nothing older); schedule_runs table has no retention row yet because the first scheduled 24 h run is pending.
- Fresh restore drill: latest Mac backup checksum **OK**, counts match (34/22/4/10), **RTO 253 ms**, **RPO 3 s**, scratch dropped; launchd backup agent daily **03:15** and ledger export **03:30** loaded.
- Mac-hosted cutover check **6/6 PASS**; API/HTTPS health 200.

## Validation summary

| Check | Result |
|---|---|
| OpenAPI acceptance | **4/4** · unit `openapi` PASS |
| Playwright E2E | **16/16** (login + 15 pages) · unit console assets PASS |
| Performance thresholds | **OVERALL PASS** (14.5k ready/s, 5.0k subjects/s, 66.9 inc/s) |
| Restore drill | PASS · RTO 253 ms · RPO 3 s |
| Retention | schedule present/unpaused · manual purge 0 rows |
| Unit / workflows / eval gate | **51/51**, **9/9**, **GATE PASS** |
| Mac cutover | **6/6** |
| Audit high/critical | **0** (`npm audit --audit-level=high` exit 0; 4 moderate accepted per `docs/SECURITY-ADVISORIES.md`) |

## Files changed
- `docs/openapi.json`, `docs/API.md`, `src/server.mjs` (`GET /openapi.json`, `/api/openapi.json`), `scripts/acceptance-openapi.mjs`, `tests/unit/openapi.test.mjs`
- `scripts/console-e2e.mjs`, `tests/unit/console-assets.test.mjs`, `public/incidents.html` fix, `package.json` (`playwright`, scripts), `.github/workflows/ci.yml` (E2E + OpenAPI steps)
- `scripts/bench-performance.mjs` auth-aware subjects benchmark; regenerated performance report

## Status
Stage 9.4 **COMPLETE**. Stage 9.1 hypercare **ACTIVE**; Stage 9.5 not started; **M9 not signed**.
