# HEALIX Final Local Batch — E1, R2, Live Provider Evaluation, O2

**Date:** 30 December 2026  
**Scope:** Local-only completion of the remaining four items. **No production changes, no M8 sign-off, no formal Phase 9 support window.**

## E1 — Golden diagnosis set expanded to 21 cases

- Added **14 new diagnosis cases** (7 → **21**), covering:
  - JS optional-array recipes (`map`, `reduce`, `filter`; null/undefined variants)
  - Python None-list / None-iterable recipes in multiple files and absolute traceback paths
  - TS route-only diagnosis (`/api/settings`)
  - JS stack with unresolved first frame → indexed second frame
  - Python unresolved-file refusal; JS unindexed-frame refusal
  - Unsupported languages: Ruby, Go, Java
  - Vague Python exception with no stack frame
- Added fixture files under `tests/eval/fixture-repo/` (cart/totals/queue, calendar/reports/meetings Python, settings route, Ruby/Go/Java unsupported samples).
- Baseline refreshed (`tests/eval/baseline-scores.json`); `eval:report` regenerated.

**Results:** diagnosis top-1 **21/21 = 1.0**; deterministic patch acceptance **10/10 = 1.0**; surgeon refusals **5/5**; Warden gates **38/38** (32 unsafe blocked, 6 clean allowed); verifier rejection 0; overall **true**; `eval:gate` **GATE PASS**. Confidence sweep still perfect for 0.3–0.65; default **0.55** kept.

## R2 — Actionable-path phase profiling

Profiled a non-recipe actionable fixture incident through diagnosis, proposal (real configured strong model), Warden, patch test and fresh-clone verifier:

| Phase | Measured |
|---|---:|
| Diagnose | **9 ms** |
| Baseline tests (fixture) | **62 ms** |
| Proposal (`diagnosis.patch`, `glm-5.3`) | **3,032 ms** (provider ms 3,023) |
| Warden | **1 ms** |
| Patch test on patched fixture copy | **65 ms** |
| Fresh-clone Nemeets verifier (no patch) | **23,150 ms** |
| Total measured phases | **26,319 ms** |

- Live proposal: **1/1 accepted**, strategy `llm:glm-5.3`, 604 input tokens / 272 output tokens / 195 reasoning tokens, Warden pass, patched fixture test exit 0.
- Heartbeat/timeout margins: model activity 150 s start-to-close / 30 s heartbeat vs 3.0 s measured; verifier activity 210 s / 30 s heartbeat vs 23.15 s measured (headroom **6.9 s** vs heartbeat; `beatWhile` emits every 10 s so the 30 s heartbeat stays fed). Earlier R2/P2 warm verifier was 15.1 s; variance is network/GitHub.
- Report JSON: `~/.local/share/healix-eval/live-provider-last.json`.

## Real-provider accuracy/cost evaluation

- Ran one real provider call against the configured provider (host `opencode.ai`, model `glm-5.3`) using local secret env; no secret printed.
- Result: diagnosis actionable at line 2 `shippingFee`; live model patch passed Warden and test fail→pass; latency 3.0 s; tokens 604/272/195.
- Cost: provider response did not supply a cost field (recorded `null`/0 in local accounting); token counts recorded. No external model calls were made by the routing/provider-failure mock suites.
- Limits: single live case only; real-provider quality/cost over all 21 golden cases remains future work (would require provider spend).

## O2 — Advisory revisit and acceptance

- Re-attempted the 4 moderate `@opentelemetry/*` advisories by overriding `@opentelemetry/core|resources|sdk-trace-base` to 2.8.0.
- Audit reached **0 vulnerabilities**, but with the override the Temporal worker built its workflow bundle yet failed every workflow activation (workflow benchmark 0/24, stuck worker). Reverted to supported OTel 1.30.1; workflow processing recovered (24/24 benchmark pass).
- **Explicitly accepted the 4 moderate advisories** with rationale in `docs/SECURITY-ADVISORIES.md`; high/critical **0**, `npm audit --audit-level=high` passes, secret scan 221 files / 0 findings, permissions OK. Revisit when Temporal supports OTel ≥2.8.

## Validation

- Unit **49/49**, workflows **9/9**, golden eval **GATE PASS**
- `eval:report` regenerated `Reports/HEALIX-Accuracy-Report-2026-12-30.md` with 21 diagnosis cases
- Local stack healthy after worker restart; `start-healix.sh` drain wait fix remains in place.
- Production-deferred items remain unchanged: host/TLS/secrets/on-host runbooks/O5/O6/security review/training signatures/first live results/acceptance → **M8 unsigned; Phase 9 not started**.
