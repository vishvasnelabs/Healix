# HEALIX Improvement A6 — Deterministic Recipe Library Coverage

**Date:** 30 December 2026  
**Scope:** Local improvement only; **no production changes, no M8 sign-off, no formal Phase 9 support window**. All existing gates preserved: Surgeon validation, Warden, Verifier, kill switch, approvals, auth.

## Changes

### 1. JS optional-array recipe handles `null` as well as `undefined`
`recipeOptionalArray()` in `src/surgeon.mjs` now matches `Cannot read properties of undefined|null (reading '<array method>')` and still applies one-line `?? []` only when:
- a declaration line in the preceding window matches the optional source,
- the failing line calls a supported array method on it,
- the target line is unique and passes `validateProposal` (complete line, one-to-one change, within ±5 lines).

### 2. New Python recipe: None-iterable list comprehension
`recipePythonNoneIterable(before, suspectLine, faultText)`:
- requires `TypeError: 'NoneType' object is not iterable`,
- matches a single-line `return [expr for item in <identifier> if ...]` in the preceding 10-line window,
- rewrites the iterable to `(<identifier> or [])` while preserving the condition,
- refuses non-identifier iterables, already-guarded lines, and other faults.
- strategy label: `recipe:python-none-iterable`.

### 3. Golden fixtures and tests
- Added JS fixture `src/catalog.mjs` with `test/catalog.test.mjs` (`items: null` → `[]`).
- Added Python fixture `app/jobs.py` with `tests/test_jobs.py` (`rows=None` → `[]`).
- Added golden cases:
  - `js-recipe-null-optional-array` (expected `recipe:optional-array`, Node test fail→pass)
  - `python-none-iterable-jobs` (expected `recipe:python-none-iterable`, Python unittest fail→pass)
- Scoped the existing Python window-events golden test to `test_ics.py` so each golden Python case runs its own test file.
- Added unit tests for null JS and Python iterable positive/negative shapes.
- Nemeets backend scan found **8** `return [ ... for ... in ... ]` comprehension lines (e.g. `jobs.py:25`, `calendar.py:79`); the new Python recipe targets the simple-identifier-iterable subset of that repeatable shape.

## Measured results (golden baseline)

| Metric | Before A6 | After A6 |
|---|---:|---:|
| Diagnosis top-1 | 5/5 = 1.0 | **7/7 = 1.0** |
| Surgeon refusal accuracy | 5/5 = 1.0 | **5/5 = 1.0** |
| Patch acceptance | 2/2 = 1.0 | **4/4 = 1.0** |
| Deterministic recipe cases | 2 | **4** (JS optional-array ×2, Python none-list, Python none-iterable) |
| Verifier rejection rate | 0 | **0** |
| Warden mutation gate | 38/38 | **38/38** (32 unsafe blocked, 6 clean allowed) |
| Warden recall / precision / clean-allow | 1.0 / 1.0 / 1.0 | **1.0 / 1.0 / 1.0** |
| Overall | true | **true**; `eval:gate` **GATE PASS** |

All four deterministic patches pass Warden, apply as one complete line, and turn a real failing fixture test into a passing test.

## Verification
- Unit tests **49/49** (3 new recipe tests; 49 total)
- Workflow tests **9/9**
- Golden eval **GATE PASS**; baseline updated
- Local stack restarted: API `:3300` health/ready 200; staging `:8000` 200; prod-sim `:8001` 200

## Limits
- Golden set is seeded (7 diagnosis cases, 4 deterministic repair cases); recipe coverage is deliberately narrow.
- Python recipe covers only simple identifier iterables in one-line return comprehensions; complex iterable expressions remain LLM/review work.
- No live model-provider call in this cycle.
- No safety gate was bypassed; every recipe output still goes through `validateProposal` → Warden → Verifier.

## Status
Completed: E1/E2/E3, R1, A1, R2/P2, R3, P3, A2, A3, A4, A5, **A6**.  
Next: **P4 pool/RSS tuning**, **R4 idempotency/side-effect audit**, **R5 provider failure/retry storm**; production remains deferred; **M8 unsigned**.
