# HEALIX Improvement P4 — API/Worker Memory, Pool and Concurrency Tuning

**Date:** 30 December 2026  
**Scope:** Local measurement and default documentation only; **no production changes, no M8 sign-off, no formal Phase 9 support window**. No safety/functional code changed.

## Benchmark added
`scripts/bench-resources.mjs` (`npm run bench:resources`) samples every 250 ms:
- API/worker RSS from their PIDs
- live PostgreSQL connections in `current_database()` (total/active/idle)
- HTTP concurrency load against `GET /api/subjects` (`20 connections`, configurable duration)
- a paced workflow soak on a temporary fixture subject (cleaned up afterward)
- writes `~/.local/share/healix-bench/resources-last.json`

## Defaults evaluated (kept)
- API DB pool: **10** (`SWARM_DB_POOL_MAX`)
- Worker DB pool: **5** (`SWARM_DB_POOL_MAX` for worker)
- Worker activity concurrency: **8** (`SWARM_ACTIVITY_CONCURRENCY`)
- Worker workflow concurrency: **4** (`SWARM_WORKFLOW_CONCURRENCY`)

Documented explicitly in `deploy/systemd/healix-worker.service` and `start-healix.sh` (same values as code defaults; no behavior change). PostgreSQL `max_connections=100`; local Temporal holds ~49 connections on separate temporal DBs.

## Measurements

### Idle baseline
- API RSS **154 MB**; worker RSS **308 MB**; `swarm_local` connections **3** (2 idle, 1 active checks).

### HTTP load — `GET /api/subjects`, 20 client connections, 10 s
| Metric | Result |
|---|---:|
| Requests completed | **64,920** |
| Throughput | **6,492 req/s** |
| Errors / non-2xx | **0 / 0** |
| Average latency | **3.08 ms** |
| p95 / p99 / max | **6.61 / 8.53 / 18.19 ms** |
| API RSS avg / peak | **367 / 389 MB** |
| Worker RSS avg / peak | **308 / 308 MB** (unchanged) |
| DB connections peak total / active / idle | **12 / 5 / 11** |
| API pool saturation | **not reached** (max active 5 of 10; no queue failure) |

Repeat 10 s load: 65,694 requests, 6,569 req/s, 0 errors, p99 8.60 ms; API RSS 408 MB after the run (Node V8 heap retained; worker unchanged at 334 MB). No unbounded growth observed across two runs but API memory does not return immediately to idle (Node GC behavior); production host 8 GB should monitor RSS.

### Workflow soak — 24 synthetic incidents over 5 s
| Metric | Result |
|---|---:|
| Completed `needs_human` | **24/24** |
| Wall time / rate | **5.23 s / 4.6 incidents/s** (paced injection, not max throughput) |
| Worker RSS avg / peak | **321 / 334 MB** |
| API RSS avg / peak | **386 / 386 MB** |
| DB connections peak total / active / idle | **14 / 1 / 13** |
| Worker concurrency slots | activity **8**, workflow **4** (metric verified) |
| Pool saturation | **not reached** |

## Tuning decision
- **No numeric default changed**: measured active DB usage peaked at 5 (API) and 1 (worker) with no errors; lowering pools would not improve measured throughput and would reduce production headroom; increasing pools would add DB connections against `max_connections=100` without measured benefit.
- Explicitly documented the existing worker concurrency defaults (`8` activity / `4` workflow) in local and systemd launch config so deployment matches the measured baseline.
- Resource envelope for the documented 4 vCPU/8 GB host: API ~0.15 GB idle / ~0.4 GB under sustained HTTP load, worker ~0.31–0.35 GB, app DB pools ≤15 connections. Monitor API RSS in production; consider heap cap only if sustained growth is observed.

## Verification
- Cleanup after benchmark: temporary `bench-*` subjects **0**, total subjects **4**, incidents **10**, deployments **10**.
- Unit **49/49**, workflows **9/9**, golden eval gate **GATE PASS**.
- Local API/worker remain healthy; no provider calls.

## Status
Completed: E1/E2/E3, R1, A1, R2/P2, R3, P3, A2, A3, A4, A5, A6, **P4**.  
Next: **R4 idempotency/side-effect audit**, **R5 provider failure/retry storm**. Production remains deferred; **M8 unsigned**.
