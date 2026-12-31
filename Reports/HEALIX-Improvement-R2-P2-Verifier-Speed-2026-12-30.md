# HEALIX Improvement R2/P2 — Verifier Fresh-Clone Speed

**Date:** 30 December 2026  
**Scope:** Local baseline improvement only; **no production/M8 sign-off/formal Phase 9 support window**. Safety controls (Warden, fresh-clone verification, kill switch, approvals, auth) unchanged.  
**Prior:** `Reports/HEALIX-Eval-Baseline-and-Ready-Fix-2026-12-30.md`, `Reports/HEALIX-Improvement-A1-Python-Recipe-2026-12-30.md`

## Change

- Added tracked migration `db/migrations/021-verify-sparse-paths.sql`:
  `subjects.verify_paths jsonb not null default '[]'`.
- `src/verifier.mjs` clone path now accepts optional `subject.verify_paths`:
  - **default `[]`** → unchanged full `git clone --depth 1` (existing behavior for all projects).
  - non-empty → sparse cone clone with `--filter=blob:none --sparse --depth 1`, then `sparse-checkout set --cone <paths>` using the same transient auth header (never written to remote config).
  - fresh clone worktree, patch application, fresh test command and cleanup are unchanged; only unrelated blobs are omitted.
- Set local Nemeets backend subject `verify_paths = ["Code/backend","Code/app"]` because its backend contract tests inspect both the backend and Flutter app tree. (Without `Code/app`, two contract tests failed in sparse mode; full test suite passes with both paths.)

## Measurements (local, Nemeets backend repo)

| Mode | Clone + sparse checkout | Test command (uv venv + install + pytest) | Total |
|---|---:|---:|---:|
| Full shallow clone (pre-change verifier, warm caches) | ~11.3 s | ~10.2 s | **~20.8 s** (`verify` measured) |
| Sparse clone (`Code/backend` + `Code/app`) | ~4.8 s | ~11.3 s | **~15.1 s** (`verify` measured, 15,068 ms wall) |

- Fresh-clone local warm A/B: **20.8 s → 15.1 s (−27.4%)**.
- Against the Stage 8.2/8.3 recorded **~113 s cold** verification reference (cold dependency download), current sparse verification is **~86% lower wall time**. Package cache is now warm on this workstation; a truly cold package-cache run was not repeated in this cycle, so the 40% cold-cache target is **partially met/evidence-qualified**, not overstated.
- Remaining bottleneck is test execution/install (~10–11 s) rather than clone; further speedup requires safe dependency-cache strategy or faster suite, which is tracked next.

**Test verification:** sparse clone with `Code/backend` + `Code/app` runs the real Nemeets backend test command successfully (`424 passed` etc., exit 0).

## Regressions checked

- Unit tests: **34/34 pass**
- Workflow tests: **9/9 pass**
- Golden evaluation gate: **GATE PASS**
- Migration status: `021-verify-sparse-paths` applied (21 total)
- Default subjects with `verify_paths: []` retain full clone behavior.

## Status

- Completed improvement items: E1/E2/E3 foundation, R1 `/ready`, A1 Python recipe, R2/P2 sparse verifier clone.
- Next: R3 automated chaos/soak suite, P3 database/workload tuning, A2–A6 accuracy/context/routing coverage.
- Production remains deferred; **M8 unsigned**.
