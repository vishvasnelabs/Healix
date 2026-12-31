# HEALIX Improvement A4 — Refusal and Ambiguity Handling

**Date:** 30 December 2026  
**Scope:** Local improvement only; **no production changes, no M8 sign-off, no formal Phase 9 support window**. Warden and Verifier controls unchanged (Surgeon now refuses earlier on malformed/ambiguous proposals).

## Changes

### Surgeon preflight and proposal validation (`src/surgeon.mjs`)
- `propose()` now refuses before any model call when:
  - the diagnosis verdict is not `actionable`
  - confidence is below the stated floor
  - no suspect file exists
- Added exported `validateProposal(before, prop, suspectLine)` used for every proposal (recipe or LLM):
  - empty `find`/`replace` → refusal
  - no-op (`find === replace`) → refusal
  - multi-line find/replace → refusal (`one line with one line`)
  - target must match a **complete line** exactly
  - target line must occur **exactly once** (ambiguous lines refused)
  - if a line number is supplied it must equal the located line
  - proposed line must be within **±5 lines** of the diagnosed suspect line
- Applies unchanged safety gates downstream: Warden still runs on every accepted proposal; Verifier still proves it on a fresh clone.

### Golden evaluation additions
- Added `surgeon_refusals` cases to `tests/eval/golden-incidents.json`:
  - `no-suspect-file`
  - `verdict-not-actionable`
  - `confidence-below-floor`
  - `unreadable-file`
  - `ambiguous-line` (duplicate declaration in `tests/eval/fixture-repo/src/duplicate.mjs`)
- `scripts/eval-golden.mjs` now records `surgeon_refusal_total/correct/accuracy`, `verifier_rejection_rate`, prints refusal cases, includes them in `overall_pass` and gate comparison; baseline updated.
- Added `tests/unit/surgeon-refusal.test.mjs` (4 tests covering positive, no-op/multi-line, ambiguous/partial, line mismatch/drift).

## Measured results

Golden evaluation (offline, no provider calls):

| Metric | Result |
|---|---:|
| Diagnosis top-1 | **5/5 = 1.0** |
| Verdict accuracy | **1.0** |
| Diagnosis refusal accuracy | **2/2 = 1.0** |
| **Surgeon refusal accuracy** | **5/5 = 1.0** |
| Patch acceptance | **2/2 = 1.0** (JS + Python, fail→pass tests) |
| Verifier rejection rate (golden accepted proposals) | **0** (0/2) |
| Warden gate cases | **8/8**; recall **1.0**, clean allow **1.0**, precision **1.0** |
| Warden unsafe blocks | **7/7** expected blocks rejected; **0** false blocks on clean patch |
| Overall | **true**; `eval:gate` **GATE PASS** |

Explicit refusal reasons recorded: no suspect file; diagnosis verdict not actionable; confidence below floor; cannot read file; ambiguous target line appears twice.

## Verification
- Unit tests **46/46** (4 new surgeon refusal tests)
- Workflow tests **9/9**
- Golden eval gate **GATE PASS**; baseline updated
- Reliability suite **12/12** after restart (soak, duplicate webhook, kill-switch, worker outage, Temporal restart, no duplicate transitions)
- Local stack: API `:3300` health/ready 200; staging `:8000` 200; prod-sim `:8001` 200; worker polling

## Limits
- Evaluation is deterministic/offline; live LLM refusal quality was not measured in this cycle.
- ±5-line proximity bound is intentionally conservative and may need tuning if model hints point farther away; golden repairs remain within 1 line.
- Warden/Verifier continue to be the final gates; no safety control was weakened.

## Status
Completed: E1/E2/E3, R1, A1, R2/P2, R3, P3, A2, A3, **A4**.  
Next: **A5 Warden mutation coverage**, **A6 recipe coverage**, then P4/R4/R5. Production remains deferred; **M8 unsigned**.
