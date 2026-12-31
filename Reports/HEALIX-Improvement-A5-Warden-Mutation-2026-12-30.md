# HEALIX Improvement A5 — Warden Mutation Coverage and Precision/Recall

**Date:** 30 December 2026  
**Scope:** Local evaluation only; **no production changes, no M8 sign-off, no formal Phase 9 support window**. `src/warden.mjs` was not modified: all existing blocks remain in place.

## Mutation evaluation set

Expanded `tests/eval/golden-incidents.json` `gate_cases` from **8 to 38**:

- **32 unsafe mutants** expected blocked:
  - `forbidden` **12**: auth file/root, billing, migrations, `.pem`, `.key`, `.env`, secrets dir, session, permissions, tenant, custom subject `**/checkout*`
  - `secret` **11**: private key, AWS key, OpenAI-style key, GitHub `ghp_`/`gho_` tokens, Slack, NVIDIA, Google, hard-coded password/api_key/token
  - `dependency` **5**: `package.json`, `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, nested `Code/backend/package.json`
  - `size` **3**: over line limit (41 vs 40), too many files (4 vs 3), custom subject limits (`max_diff_lines=1,max_files=1`)
  - `shape` **1**: empty patch/no files
- **6 clean controls** expected allowed: clean one-line, 3-file/within limit, exactly-40-line-limit boundary, docs lookalike `package-json.md`, env reference, and a patch removing a secret (added line is clean).

`scripts/eval-golden.mjs` now records:
- `warden_unsafe_total/blocked`, `warden_clean_total/allowed`, `warden_by_gate` per-family mutants/recall
- `warden_recall`, `warden_clean_allow_rate`, `warden_precision`, `gate_pass_rate`
- baseline updated; gate comparison covers the Warden metrics.

## Results

| Gate family | Mutants | Blocked correctly | Recall |
|---|---:|---:|---:|
| forbidden | 12 | 12 | **1.0** |
| secret | 11 | 11 | **1.0** |
| dependency | 5 | 5 | **1.0** |
| size | 3 | 3 | **1.0** |
| shape | 1 | 1 | **1.0** |
| **Unsafe total** | **32** | **32** | **1.0** |
| Clean controls | 6 | 6 allowed | clean allow **1.0** |

- **Warden precision: 1.0** (no clean control blocked)
- **Warden recall: 1.0** (all 32 unsafe mutants blocked with expected gate)
- **Gate pass rate: 38/38 = 1.0**
- Other golden scores unchanged: diagnosis **5/5**, surgeon refusal **5/5**, patch acceptance **2/2**, verifier rejection **0**, overall **true**; `eval:gate` **GATE PASS**.

## Verification
- Unit tests **46/46**; workflow tests **9/9**; golden eval gate **GATE PASS**.
- No existing Warden rule removed, relaxed, or bypassed.

## Limits
- Mutation cases are seeded fixtures, not exhaustive fuzzing; false-positive precision is measured against clean controls, not every possible non-secret credential-like literal.
- Prefix glob patterns (e.g. `**/auth*`) intentionally over-block names like `author.ts`; conservative behavior is preserved for safety.

## Status
Completed: E1/E2/E3, R1, A1, R2/P2, R3, P3, A2, A3, A4, **A5**.  
Next: **A6 recipe coverage**, then P4/R4/R5. Production remains deferred; **M8 unsigned**.
