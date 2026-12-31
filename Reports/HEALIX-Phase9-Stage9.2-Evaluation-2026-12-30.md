# HEALIX Phase 9 — Stage 9.2 Agent Evaluation & Prompt-Regression Suite

**Date:** 30 December 2026  
**Scope:** Local-only; Stage 9.1 hypercare remains active (Day 1/14); no production deploy; M9 not signed.

## Completed

- **Scored evaluation library:** `tests/eval/golden-incidents.json` — **21 diagnosis cases** + **5 surgeon refusals** + **38 Warden gate mutations**; fixture path `tests/eval/fixture-repo`.
- **Pilot-derived seeds:** `tests/eval/real-incident-seeds.json` — **5/5** Nemeets fault-shape groups mapped to scored golden cases (ICS window events, jobs None-iterable, JS optional lists, route-only, unsupported/refusal).
- **Regression thresholds:** `tests/eval/regression-thresholds.json`; `npm run eval:gate` now enforces both baseline drop and thresholds; CI step `Golden evaluation gate` runs it.
- **Harness enhancements (`scripts/eval-golden.mjs`):**
  - per-run baseline deltas printed and stored (`BASELINE DELTAS`, `THRESHOLDS`)
  - append-only run history: `~/.local/share/healix-eval/eval-history.jsonl`
  - fixture **time-to-PR proxy** (`diagnosis_ms + proposal_ms`) avg/p95/max
  - operational metrics from local DB history with formulas recorded: MTTR, time-to-PR, escalation rate, LLM cost/incident, tokens/incident
  - pilot seed mapping rate gate
- **Docs:** `docs/EVALUATION.md` — definitions, formulas, regression workflow/revert rule, baseline and limitations.
- **Report:** `npm run eval:report` regenerated `Reports/HEALIX-Accuracy-Report-2026-12-30.md` with Stage 9.2 section.

## Go-live baseline scores (recorded 2026-12-30)

| Metric | Score |
|---|---:|
| Diagnosis top-1 | **21/21 = 1.0** |
| Verdict accuracy | **1.0** |
| Refusal accuracy | **8/8 = 1.0** |
| Surgeon refusals | **5/5 = 1.0** |
| Patch acceptance | **10/10 = 1.0** |
| Verifier rejection rate | **0** |
| Warden recall / precision / clean-allow | **1.0 / 1.0 / 1.0** |
| Warden gate cases | **38/38 = 1.0** |
| Fixture time-to-PR proxy | avg **4.67 ms** · p95 **9 ms** · max **12 ms** |
| Pilot seed mapping | **5/5 = 1.0** |
| Thresholds | **PASS** |
| Overall | **true** · elapsed ~0.6 s offline |

### Operational metrics snapshot (local DB history at run)

| Metric | Value |
|---|---:|
| Incidents total / resolved | 10 / 5 |
| MTTR | **18.33 h** |
| Time-to-PR (opened-pr step) | **0.063 h** |
| Escalation rate | **0.4** (4/10) |
| Repairs with PR | 5 |
| LLM calls | 5 |
| LLM cost recorded | **$0** (provider does not return cost; cost/incident formula recorded) |
| Tokens per incident | **6** (36 in + 14 out + 11 reasoning / 10 incidents) |

Formulas: MTTR `avg(resolved_at - first_seen)/3600`; time-to-PR `avg(opened-pr step created_at - first_seen)/3600`; escalation `distinct incidents with approval or needs_human / total`; LLM cost/incident `sum(cost_usd)/max(1,total)`; tokens/incident `sum(tokens_in+out+reasoning)/max(1,total)`.

## Regression gate behaviour

- `npm run eval:gate` **GATE PASS** with all deltas 0 (time-to-PR slightly faster: 4.67 → 4.52 ms in one later sample).
- Any prompt/model/contract/recipe change that drops a core metric below baseline/threshold **fails CI**; revert the change rather than lowering thresholds/baseline. Deliberate `--write-baseline` only after measured improvement and report update.
- Offline mode makes **no provider calls**; live evaluation remains a separate optional script (`scripts/eval-live-provider.mjs`).

## Honest limitations

- Fixture time-to-PR is a local diagnosis+proposal proxy, not GitHub/network or real staging deployment time; operational time-to-PR/MTTR come from local pilot/test history (10 incidents, including drills) and are informational, not drop-gated.
- Provider cost is null/0 from the current provider; token counts are exact; cost per incident will be meaningful only when provider returns cost or a negotiated tariff is recorded.
- Golden diagnosis set is 21 (target ≥20 met for diagnosis cases); real-history seed set is 5 shape groups mapped to fixtures, not live replays against the Nemeets repo.
- Stage 9.2 done; **Stage 9.1 hypercare remains active until 2027-01-13**; Stages 9.3–9.5 not started; M9 not signed.
