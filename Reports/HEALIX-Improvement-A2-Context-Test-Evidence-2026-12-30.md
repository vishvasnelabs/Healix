# HEALIX Improvement A2 — Context Selection and Test Evidence

**Date:** 30 December 2026  
**Scope:** Local improvement only; **no production changes, no M8 sign-off, no formal Phase 9 support window**.  
**Safety:** Warden, verifier, auth, kill switch and approval controls unchanged. Test-source lookup is confined to `repo_path`.

## Changes

### New module `src/evidence.mjs`
- `condenseTestOutput(output, limit)` — keeps actionable failure lines for:
  - Node/TAP (`not ok`, `expected:`, `actual:`, `+/-`, assertion text) — existing behavior
  - Python pytest (`FAILED ...`, `E   ...`, exception lines, `assert`/`>` context)
  - Python unittest (`FAIL:`/`ERROR:`, exception lines, `FAILED (failures/errors=...)`)
  - drops stack/session noise and caps output length
- `renderContext(text, focusLine, maxChars)` — bounded numbered window centered on the suspect line with explicit `... lines omitted` markers. For small files returns the whole file.
- `testPathCandidates(output)` and `readTestSource(output, repoRoot)` — resolve JS (`*.test.*`, `*.spec.*`) and Python (`pytest FAILED path::case`, unittest traceback `File "...py"`) test files by safe suffix matching; rejects `..` and paths outside `repoRoot`.

### Wiring
- `src/surgeon.mjs`: `condense()` now delegates to the cross-language condenser; `llmPropose` receives suspect `line` and renders prompt file context with `renderContext(before, line, 10000)` instead of `before...slice(0, 12000)`. Previously, in a large file the suspect line beyond 12 KB could be cut off entirely.
- `src/pipeline.mjs` and `src/activities/index.mjs`: replaced JS-only regex test-source lookup with `readTestSource(...)`; Python test files are now retrieved for the Surgeon prompt and JS behavior is preserved.
- Added `tests/unit/evidence.test.mjs` (6 tests) covering JS/TAP condense, pytest condense, unittest condense, small/large context window, path candidates and repo-root confinement.

## Measured evidence

Fixture `tests/eval/fixture-repo` Python unittest failure (`python3 -m unittest discover -s tests`, exit 1):

| Metric | Before (old JS-only behavior) | After (A2) |
|---|---|---|
| Test-source regex match | old JS regex `false` (no Python source retrieved) | `tests/test_ics.py` retrieved (523 chars, Python unittest convention) |
| Condensed test output | fallback tail (up to 1,000 chars) | **3 lines / 137 chars** from 18 lines / 972 chars (−86% chars) retaining `ERROR:`, `AttributeError`, `FAILED` |
| Large-file context | `before.slice(0, 12000)` could omit suspect line at line 900 of ~190 KB file | `renderContext` includes line 900 within 5,000-char budget with omission markers |

Golden evaluation (unchanged, no regression):
- Diagnosis top-1 **5/5 = 1.0**; verdict accuracy **1.0**; refusal accuracy **2/2 = 1.0**
- Deterministic patch acceptance **2/2 = 1.0** (JS + Python); Warden gate **8/8**; **GATE PASS**

## Verification
- Unit tests **40/40** (6 new evidence tests)
- Workflow tests **9/9**
- Golden evaluation **GATE PASS**
- Local stack restarted with new code: API `:3300` health/ready 200; staging `:8000` 200; prod-sim `:8001` 200; worker polling.

### Scope limits
- Live LLM patch acceptance was not re-run (no provider call in this cycle); deterministic golden metrics unchanged and context/evidence unit coverage added.
- Other non-JS conventions (e.g. Go/JUnit) are not yet covered; JS and Python are covered.

## Status
Completed: E1/E2/E3 eval foundation, R1 `/ready`, A1 Python recipe, R2/P2 sparse verifier clone, R3 reliability suite, P3 DB tuning, **A2 context/test evidence**.  
Next: A3 routing/confidence calibration, A4 refusal/ambiguity, A5 Warden mutation coverage, A6 recipe library, then P4/R4/R5. Production remains deferred; **M8 unsigned**.
