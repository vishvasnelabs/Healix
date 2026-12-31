# HEALIX Improvement Progress — Evaluation Harness & `/ready` Reliability Fix

**Date:** 30 December 2026  
**Scope:** Local baseline improvement roadmap — items E1/E2/E3 (initial golden evaluation) and R1 (`/ready` load fix). **Local-only; no production changes, no M8 sign-off, no formal Phase 9 support window started.**  
**Baseline:** `healix-local-2026-12-30` (`Backups/HEALIX_Local_Baseline_2026-12-30/`)

---

## Item 1 — Golden-incident evaluation harness (E1/E2/E3 foundation)

### Added
- `tests/eval/golden-incidents.json` — golden set version `golden-2026-12-30`:
  - 5 diagnosis cases: JS optional-array recipe bug, Python traceback (`app/ics.py:3 window_events`), JS route-only `/api/tasks`, ambiguous JS refusal, unsupported Dart refusal
  - 8 Warden gate mutation cases: clean patch, unsafe probe secret patch, GitHub token, forbidden auth path, dependency file, oversized diff, too many files, empty patch
- `tests/eval/fixture-repo/` — small local fixture project (`src/inventory.mjs`, test, Python `app/ics.py`, Dart file, Next.js route)
- `scripts/eval-golden.mjs` — deterministic offline evaluator (no model-provider calls); optional `--live` exercises `requiresLlm` proposals; `--write-baseline`, `--gate`, `--out`
- `tests/eval/baseline-scores.json` — frozen evaluation baseline
- `package.json` scripts: `npm run eval:golden`, `npm run eval:gate`
- `.github/workflows/ci.yml`: added `Golden evaluation gate` step after LLM Brain acceptance

### Baseline run (offline, local fixture, no model calls)

| Metric | Result |
|---|---|
| Diagnosis top-1 correct | **5/5 = 1.0** |
| Verdict accuracy | **1.0** |
| Refusal accuracy | **2/2 = 1.0** |
| Deterministic patch acceptance | **1/1 = 1.0** (recipe `recipe:optional-array`, Warden clean, fixture test fail→pass) |
| Patch cases executed total | 1 (1 LLM-required Python case correctly **skipped offline**) |
| Warden gate cases | **8/8** |
| Warden recall / clean allow / precision | **1.0 / 1.0 / 1.0** |
| Gate pass rate | **1.0** |
| Overall pass | **true** |
| Elapsed | ~167 ms |

`node scripts/eval-golden.mjs --gate` → **GATE PASS** (all tracked scores unchanged vs baseline).

### Honest limits
- Golden set is small (5 diagnosis + 8 gate cases) and seeded for the local baseline; it must grow with real incidents and hold-out cases.
- Offline mode intentionally skips the Python `requiresLlm` proposal; live-mode scoring was not run (no provider calls in this cycle).
- No time-to-PR/LLM cost metrics yet; live mode records transcript metadata but cost/time aggregations are next.
- No git repository at project root (existing condition), so fixture blame/commit evidence is absent; diagnosis still passes via frame+symbol evidence (0.70 confidence).

---

## Item 2 — `/ready` reliability fix (R1)

### Root causes found
1. `src/db.mjs` pool config had duplicate `max`/`idleTimeoutMillis` keys; the later `max: 4` silently overrode `SWARM_DB_POOL_MAX` (API intended 10). Removed duplicate keys so env/default pool sizing applies.
2. `src/temporal.mjs` `temporalReady()` performed a `describeNamespace` RPC on **every** `/ready` request. Under 20-connection load this created a Temporal RPC storm and ~1.5 s timeouts returning 503.

### Fix
- `temporalReady()` now coalesces concurrent readiness probes into **one in-flight check** and caches a successful result for `SWARM_TEMPORAL_READY_CACHE_MS` (default **1500 ms**); timeouts/failures still return `{ok:false,error}`. Readiness still reports Temporal/database status and fails closed on failure, without an RPC per request.
- Pool config cleanup only; no schema/API/auth/safety-control changes.

### Before / after (`/ready`, autocannon 20 connections × 10 s)

| Metric | Before (Stage 8.3) | After fix |
|---|---:|---:|
| 2xx | 8,837 | **150,153** |
| non-2xx (503) | **81** | **0** |
| errors | 0 | **0** |
| Throughput (avg req/s) | 891.8 | **13,651.3** |
| Latency avg | 19.07 ms | **0.99 ms** |
| p90 / p97.5 / p99 | 3 / 7 / **1,448 ms** | **1 / 2 / 2 ms** |
| Max | 1,505 ms | **10 ms** |

Result: `/ready` under the same 20-connection profile now returns **0 non-2xx**, **0 errors**, p99 **2 ms** (target in roadmap: 0 non-2xx, p99 < 200 ms — met). `/api/health` and `/ready` still answer correctly; a normal single probe returns `database:true, temporal:true`.

### Regressions checked
- Unit tests: **30/30 pass**
- Workflow tests: **9/9 pass**
- Golden eval gate: **GATE PASS**
- Local stack healthy after restart: API `:3300` ready 200; local staging `:8000` 200; local prod sim `:8001` 200; observability endpoints healthy.

---

## Status

- Completed this cycle: **E1/E2/E3 (foundation)** and **R1**.
- Next in roadmap order: **A1** Python/multi-language diagnosis & recipe gap; **R2/P2** verifier cold-clone speed; then **R3** automated chaos/soak, **P3** DB tuning, **A2–A6** accuracy tuning.
- Frozen baseline snapshot remains unchanged under `Backups/HEALIX_Local_Baseline_2026-12-30/`; this cycle's changes are measured against its gate.
