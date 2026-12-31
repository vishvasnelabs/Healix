# HEALIX — Stage 8.3 Load Baseline, Restore and Chaos Drills Report

**Project:** Nelabs / HEALIX (code base: `swarm`)  
**Stage:** Phase 8 — Stage 8.3, Load Baseline, Restore and Chaos Drills  
**Environment:** Local macOS host, local PostgreSQL 19, native Temporal, local API `127.0.0.1:3300` — **no production service or database was touched**  
**Date:** 29 December 2026  
**Status:** **Stage 8.3 CLOSED** — all drills executed and recorded; gaps/owners below.

---

## 1. HTTP baseline

Tool: **autocannon 8.0.0**, 20 connections, 10 seconds per endpoint.

| Endpoint | 2xx | non-2xx / errors | Throughput (avg req/s) | Latency avg | p90 | p97.5 (p95 bound) | p99 | Max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `GET /api/health` | 220,189 | 0 / 0 | **20,018.2** | 0.18 ms | 1 ms | **1 ms** | 1 ms | 4 ms |
| `GET /api/subjects` (DB-backed) | 6,742 | 0 / 0 | **674.2** | 29.12 ms | 32 ms | **33 ms** | 34 ms | 62 ms |
| `GET /ready` | 8,837 | **81 × 503** / 0 | 891.8 | 19.07 ms | 3 ms | 7 ms | **1,448 ms** | 1,505 ms |

**Release baseline (recorded):**
- Health probe: **~20,000 req/s**, p95 ≤ **1 ms**, 0 errors.
- DB-backed read (`/api/subjects`): **~674 req/s**, p95 ≤ **33 ms**, 0 errors.

**Finding (gap):** `/ready` returned **81 × 503 out of 8,918 (0.91%)** under 20-connection load, with p99 1,448 ms. The 503s and long tail are a readiness/load-shedding finding — owner: **API/Platform**; investigate DB pool/Temporal readiness checks under burst load before go-live. This is recorded, not hidden; `/ready` is a readiness probe and should not be the release throughput baseline.

Raw autocannon JSON: `~/.hermes/cache/scratch/phase83-http-{health,subjects,ready}.json`.

---

## 2. Workflow throughput baseline (two workers)

Setup: two Temporal worker processes on task queue `swarm-default` (`worker.pid` metrics `:9464`; second worker metrics `:9465`), verified both processed the load.  
Workload: **12 controlled synthetic incidents** on a temporary T0 subject (diagnosis `needs_human`, no model call, no test command, no deploy) — controlled so the baseline measures orchestration throughput, not LLM latency.

| Metric | Result |
|---|---:|
| Incidents | 12 |
| Wall time (all workflows finished) | 190 ms |
| Throughput | **63.16 incidents/s** |
| Completion latency avg / p95 / min / max | **124 ms / 147 ms / 96 ms / 147 ms** |
| Outcomes | 12 × `needs_human` (no lost workflows) |
| Worker distribution evidence | worker1: 11 incidents / 40 activity starts; worker2: 10 incidents / 32 activity starts (overlap in logs; both workers polled and completed work) |

**Gap:** this baseline is for fast, non-actionable incidents. The actionable path (fresh clone + install + tests + model + PR + deploy) takes minutes per incident — see Stage 8.2 measurements (tests ~25–30 s warm / ~113 s cold clone; full pilot incident ~5–6 min). Owner: **Platform/Verifier**; a separate actionable-incident throughput test is recommended before sizing production workers.

Raw JSON: `~/.hermes/cache/scratch/phase83-workflow.json`.

---

## 3. Restore drill

Backup: `scripts/backup-db.sh` → `~/.local/share/healix-backups/`  
Latest dumps (29 Dec 2026 16:17:51 IST / 10:47:51Z):

| Database | Dump | Size | SHA-256 |
|---|---|---:|---|
| `swarm_local` | `swarm_local-20261229-161751.dump` | 176 KB (179,998 B) | recorded in `.sha256` |
| `temporal` | `temporal-20261229-161751.dump` | 8.8 MB | recorded in `.sha256` |
| `temporal_visibility` | `temporal_visibility-20261229-161751.dump` | 364 KB | recorded in `.sha256` |

Backup duration: **1.23 s**. A pre-backup RPO marker (`console_audit` row, actor `phase83-drill`) was written before backup and verified after restore.

Restore: `scripts/restore-db.sh <dump> swarm_restore_check` (scratch DB; live untouched).

| Check | Result |
|---|---|
| Scratch DB restore | **OK** — 32 tables, 20 migrations, 5 subjects, 22 incidents |
| RPO marker present | **1 / 1** (no lost committed row relative to snapshot) |
| Snapshot age at restore | ~14 s after backup completion |
| RTO — database restore | **~1.2 s** (script reported elapsed 1 s) |
| RTO — app start + health | **273 ms** to `/api/health` 200 |
| App `/ready` against scratch | `{"ok":true,"database":true,"temporal":true}` |
| App `/api/subjects` against scratch | 5 subjects; counts match live DB (5 subjects / 22 incidents / 20 migrations) |

**RTO measured:** restore + app health ≈ **1.5 s** for the local dataset.  
**RPO measured:** **0 committed rows lost** relative to the backup snapshot (marker verified). Real RPO is bounded by backup cadence (currently nightly + local `BACKUP_DIR`); **off-host backup destination remains open item O5**, owner: **Operations**.

Scratch database was dropped after the drill.

---

## 4. Chaos drills

### 4.1 Kill a worker mid-workflow + restart Temporal server

- Subject: temporary `phase83-chaos` (Nemeets repo, synthetic test command `sleep 45 && true` to widen the mid-workflow window; diagnosis/model/Verifier/PR path real).
- Incident: `f2ff713e-d459-425c-b590-f383fcba2cdc`.
- Killed the **active worker** (`worker2`, pid 27647) while workflow state was `propose` (baseline test activity running).
- Restarted the Temporal server (pid 1625 → **28065**) while the workflow was still in flight.
- Surviving worker (`worker1`) reconnected and finished the workflow:
  - final state: **`finished / pr_opened`**
  - incident `pr_url`: **https://github.com/vishvasnelabs/nemeets-mobile/pull/6**
  - exactly **1** matching branch ref (`swarm/incident-f2ff713e`), **1** PR (#6), **0** deployments (no deploy target on this temp subject)
  - no duplicate PR, no duplicate deploy, no lost workflow
- PR #6 was closed and its branch deleted after the drill; final pilot PR #4 remains open draft/not merged.

**Result: PASS.**

### 4.2 Duplicate webhook delivery

Executed `npm run acceptance:durable` — **15 passed, 0 failed**:
- C2: failed delivery leaves outbox row `pending` with backoff (attempts 1)
- C3: retry succeeds with valid HMAC signature and is recorded per attempt (`status delivered`, attempts 2, calls 2, `sig true`)
- C4: a delivered row + duplicate key causes **no second delivery** (`calls 2`, duplicate returned `0`)
- C5: notification goes through outbox once; second call suppressed by quiet/dedupe window

**Result: PASS** — duplicate webhook/outbox event delivered once.

### 4.3 Kill switch mid-incident

- Subject: same temporary `phase83-chaos`.
- Incident: `42adb4d8-cb2f-4d50-9437-5a4f6a1e9ea7`.
- Started workflow; kill switch turned **off** via `POST /api/swarm/writes` while state was `propose`.
- Workflow continued, Warden cleared patch, Verifier passed (`sleep 45 && true → 0`), then workflow ended **`finished / refused`**; incident status `needs_human`; transition recorded `verifying → needs_human · kill switch is off`.
- **No PR, no deployment** (`pr_url` null, deployment count 0).
- Kill switch restored to **on** afterwards (`GET /api/swarm/writes → {"writes":true}`).

**Result: PASS** — no side effect after kill switch trip, no lost workflow.

### 4.4 Summary

| Chaos drill | Lost workflow? | Duplicate PR? | Duplicate deploy? | Result |
|---|---|---|---:|---|
| Kill worker + restart Temporal | No | No (1 PR total) | No (0) | **PASS** |
| Duplicate webhook delivery | No | n/a | n/a | **PASS** (delivered once) |
| Kill switch mid-incident | No | No (0) | No (0) | **PASS** |

**Recorded gap:** worker/Temporal chaos used a synthetic 45 s test command to force a wide window; the real Nemeets full test suite was exercised in Stage 8.2. Owner: **Platform/QA**; optional pre-go-live repeat with full Nemeets suite.

---

## 5. Gaps and owners

| Gap | Owner | Disposition |
|---|---|---|
| `/ready` returned 81 × 503 under 20-connection load (p99 1,448 ms) | API / Platform | Investigate DB pool / Temporal readiness burst behavior before go-live |
| Workflow baseline covers fast non-actionable incidents only; actionable incidents take ~5–6 min | Platform / Verifier | Size workers against actionable-incident measurement or add bound queue |
| Chaos worker/Temporal drill used synthetic 45 s tests, not full Nemeets suite | Platform / QA | Repeat if required before go-live |
| Off-host backup destination still not configured (open item O5); local restore only | Operations | Complete before M8/Go-Live (Stage 8.4) |
| Nemeets recipe-path gap carried from Stage 8.2 (Python repo; JS recipe N/A end-to-end) | Engineering | Accept at M8 review or run JS/TS recipe pilot |

---

## 6. Stage 8.3 acceptance and outcome

- HTTP baseline recorded: **PASS** (with `/ready` gap recorded).
- Workflow throughput on two workers recorded: **PASS**.
- Restore drill performed with RTO/RPO recorded: **PASS**.
- Chaos drills (worker kill, Temporal restart, duplicate webhook, kill switch): **PASS**.
- Results, gaps and owners recorded: **PASS**.

**Stage 8.3: CLOSED.** **M8 remains open** — Stage 8.4 (production host, cutover, runbooks) and Stage 8.5 (training/acceptance/go-live) are next, with production inputs still required.

---

## 7. Notes and cleanup

- Temporary `phase83-load` and `phase83-chaos` test subjects/incidents were used only for drills; test rows can be purged after reporting.
- PR #6 (chaos) closed and branch deleted; PR #4 remains the final draft pilot PR.
- No production service or database was touched.
- Local services after drills: API `:3300` healthy; staging `:8000` healthy; local prod simulation `:8001` healthy; kill switch on.
