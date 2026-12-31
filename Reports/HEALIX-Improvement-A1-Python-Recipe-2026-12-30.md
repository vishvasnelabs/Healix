# HEALIX Improvement A1 — Python/Recipe Support and Diagnosis Hardening

**Date:** 30 December 2026  
**Scope:** Local baseline improvement only. **No production changes, no M8 sign-off, no formal Phase 9 support window started.**  
**Baseline / prior cycle:** `healix-local-2026-12-30`; `Reports/HEALIX-Eval-Baseline-and-Ready-Fix-2026-12-30.md`

## Changes

### 1. Added deterministic Python recipe
`src/surgeon.mjs` now exports `recipePythonNoneList(before, suspectLine, faultText)`:
- Narrow shape: a one-line Python list comprehension `return [<item> for <item> in <iterable> if <condition>]` where the fault is `AttributeError: 'NoneType' object has no attribute '<attr>'` and `<condition>` reads `<item>.<attr>`.
- Action: inserts `<item> is not None and ` at the start of the comprehension condition; leaves already-guarded lines alone; returns `null` for unrelated faults/shapes.
- `propose()` tries this recipe after the existing JS optional-array recipe and before invoking the LLM; strategy label is `recipe:python-none-list`.
- No Warden, verifier, auth, kill-switch, approval or gateway controls were weakened or bypassed.

### 2. Golden fixture and evaluation coverage
- Added `tests/eval/fixture-repo/tests/test_ics.py`: fails on baseline with `None` in events, passes after the Python recipe guard.
- Updated `tests/eval/golden-incidents.json`: `python-traceback-window-events` now expects deterministic strategy `recipe:python-none-list`, with real Python unittest fail→pass verification.
- Added `tests/unit/recipes.test.mjs`: 4 unit tests covering JS optional-array positive/negative and Python `NoneType` positive/negative cases.
- Updated `tests/eval/baseline-scores.json` to the new baseline (pass 2 deterministic patch cases).

### 3. Nemeets clone spot-check
Checked the recipe directly against the real Nemeets backend clone file (`Staging/Nemeets_Backend_Staging_2026-12-29/Code/backend/app/ics.py`, line 235):

```text
find:    return [e for e in events if floor <= e.start <= ceiling]
replace: return [e for e in events if e is not None and floor <= e.start <= ceiling]
```

This closes the original Stage 8.2 recipe-path gap for this measured Python shape. Other Python fault shapes remain LLM-only unless added as narrow recipes later.

## Verification results

| Check | Result |
|---|---|
| `node scripts/eval-golden.mjs` (offline) | diagnosis **5/5 = 1.0**, verdict **1.0**, refusal **2/2 = 1.0**, deterministic patch acceptance **2/2 = 1.0** (JS + Python), Warden **8/8**, overall pass **true** |
| `node scripts/eval-golden.mjs --write-baseline` / `--gate` | baseline updated; **GATE PASS** (no metric regressions) |
| JS recipe test | fixture test fail→pass: baseline exit 1 → after exit 0 |
| Python recipe test | `python3 -m unittest discover -s tests`: baseline exit 1 → after exit 0 (1 test OK) |
| Unit tests | **34/34 pass** (new recipes tests included) |
| Workflow tests | **9/9 pass** |

## Status

- Completed improvement items: **E1/E2/E3 foundation**, **R1 `/ready` fix**, **A1 Python recipe shape + tests**.
- Next roadmap items: **R2/P2 verifier cold-clone speed**, **R3 automated chaos/soak**, **P3 DB tuning**, **A2–A6 accuracy/context/routing coverage**.
- Frozen local baseline remains under `Backups/HEALIX_Local_Baseline_2026-12-30/`; production deployment remains deferred; **M8 unsigned**.
