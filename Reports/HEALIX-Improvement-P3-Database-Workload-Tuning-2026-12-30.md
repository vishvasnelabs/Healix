# HEALIX Improvement P3 — Database Workload Tuning

**Date:** 30 December 2026  
**Scope:** Local baseline improvement only; **no production changes, no M8 sign-off, no formal Phase 9 support window**.  
**Baseline environment:** PostgreSQL 19 on `127.0.0.1:5432`, HEALIX API `:3300`, local database `swarm_local`.

## Changes

### 1. Enabled `pg_stat_statements` locally
- Set `ALTER SYSTEM SET shared_preload_libraries='pg_stat_statements'` and `pg_stat_statements.track='all'`; restarted local PostgreSQL.
- Added tracked migration `db/migrations/022-pg-stat-statements.sql`: creates `pg_stat_statements` only if the library is preloaded; safe no-op when not preloaded (e.g. minimal CI).
- Applied migration; extension present (`pg_stat_statements` alongside `pgcrypto`, `plpgsql`).
- Documented host preload requirement in `docs/PRODUCTION.md`.

### 2. Fixed crash exposed by PostgreSQL restart
Restarting PostgreSQL while the API was running exposed an unhandled `pg-pool` idle-client error; `src/db.mjs` now registers `pool.on('error', ...)` and logs the error rather than terminating the process. Verified: after a second PostgreSQL restart, API PID `9378` and worker PID `9857` stayed alive; `/api/health` and `/ready` returned **200**; extension still present.

### 3. Workload measurement and slow-query fix
Workload: autocannon `20 connections × 10 s` against `GET /api/subjects`, with stats reset immediately beforehand.

- `pg_stat_statements`: the dominant statement was `GET /api/subjects`'s subject-list SQL — **7,728 calls, 92,174.6 ms total, 11.93 ms mean**, 30,912 rows.
- `EXPLAIN (ANALYZE, BUFFERS)` before rewrite: 6.85 ms execution; checks subquery did a `Bitmap Heap Scan` on 1,807 `slo_samples` rows and ran a correlated `up` lookup **1,807 times** (execution path cost 497.41), because `distinct on (label)` evaluated the correlated subplan per sample row.
- `src/server.mjs` `/api/subjects` checks query rewritten to select `distinct label` first, then fetch latest latency/up values per label. No schema/index removal or new index was needed: existing `slo_label_idx (subject_id, metric, label, at DESC)` is now used as an **Index Only Scan** (heap fetches 7) and only **4** lookup pairs per request.
- `EXPLAIN (ANALYZE, BUFFERS)` after rewrite: **1.54 ms** single-request execution (from 6.85 ms); `SubPlan expr_3` cost 85.19 (from 497.41).

### 4. Load test before/after (`GET /api/subjects`, same 20 conn × 10 s)

| Metric | Before | After |
|---|---:|---:|
| 2xx | 7,708 | **72,845** |
| non-2xx / errors | 0 / 0 | **0 / 0** |
| Throughput (avg req/s) | 770.8 | **6,622.4** (8.6×) |
| Latency avg | 25.42 ms | **2.56 ms** |
| p90 / p97.5 / p99 | 28 / 30 / 32 ms | **4 / 7 / 8 ms** |
| Max | 82 ms | **18 ms** |
| SQL mean (top statement) | 11.93 ms | **0.202 ms** |

No new indexes added or removed: the existing `slo_label_idx` and `slo_idx` covered the rewritten query; small tables (`subjects`, `incidents`, `log_signatures`) did not justify additional indexes.

## Verification
- Unit tests **34/34**; workflow tests **9/9**; golden eval gate **GATE PASS**.
- Reliability suite **12/12** after change (soak 24 incidents, duplicate webhook, kill-switch refusal, worker outage, Temporal restart, zero duplicate terminal transitions).
- Local services healthy after second PostgreSQL restart: API `:3300` health/ready 200; staging `:8000` 200; prod-sim `:8001` 200; worker alive.

## Status
- Completed: E1/E2/E3 eval foundation, R1 `/ready`, A1 Python recipe, R2/P2 sparse verifier clone, R3 reliability suite, **P3 database workload tuning + PostgreSQL restart resilience**.
- Next: A2–A6 accuracy/context/routing, P4 pool/RSS tuning, R4/R5.
- Production remains deferred; **M8 unsigned**.
