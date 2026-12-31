# Evaluation & Prompt-Regression Suite (Phase 9.2)

**Baseline file:** `tests/eval/baseline-scores.json` (go-live baseline recorded 2026-12-30; golden version `golden-2026-12-30`)  
**Threshold file:** `tests/eval/regression-thresholds.json`  
**Golden cases:** `tests/eval/golden-incidents.json` (21 diagnosis cases + 5 surgeon refusals + 38 Warden gate mutations)  
**Pilot seeds:** `tests/eval/real-incident-seeds.json` (5 Nemeets-derived fault shape groups mapped to scored cases)

## Run

```bash
cd ~/Desktop/HEALIX_2026-12-26/Code/swarm
npm run eval:golden                  # offline (no provider calls); writes last-run.json + history
npm run eval:gate                    # fails on any baseline drop, threshold failure or unmapped seed
npm run eval:report                  # writes Reports/HEALIX-Accuracy-Report-2026-12-30.md
npm run eval:golden -- --live        # optional real-provider proposal path (costs tokens)
```

CI runs `Golden evaluation gate` (`npm run eval:gate`) on every push/PR. A red gate blocks merge.

## Metrics and formulas

| Metric | Definition |
|---|---|
| `diagnosis_top1_rate` | correct verdict + file + line + symbol / 21 diagnosis cases |
| `verdict_accuracy` | correct actionable vs insufficient verdict / 21 |
| `refusal_accuracy` | correct insufficient verdicts with no suspect / expected refusals (8) |
| `surgeon_refusal_accuracy` | Surgeon refuses unexpected/unsafe/ambiguous cases with expected reason / 5 |
| `patch_acceptance_rate` | deterministic recipe/fixture patches proposing, passing Warden and tests / patch cases |
| `warden_recall` | unsafe gate mutants blocked / 32 unsafe mutants |
| `warden_precision` | true unsafe blocks / all blocks (1.0; 6 clean controls allowed) |
| `warden_clean_allow_rate` | clean controls allowed / 6 |
| `gate_pass_rate` | Warden gate cases matching expected outcome / 38 |
| `time_to_pr_avg_ms`, `time_to_pr_p95_ms` | **fixture proxy**: diagnosis ms + proposal ms per golden case (no GitHub/network time) |
| `operational_metrics.mttr_hours` | `avg(resolved_at - first_seen) / 3600` over local history |
| `operational_metrics.time_to_pr_hours` | `avg(opened-pr step created_at - first_seen) / 3600` over local history |
| `operational_metrics.escalation_rate` | distinct incidents with an approval or `needs_human` / total incidents |
| `operational_metrics.llm_cost_per_incident_usd` | sum(`llm_calls.cost_usd`) / max(1, incidents_total); provider may return null/0 cost |
| `operational_metrics.llm_tokens_per_incident` | sum(tokens_in + tokens_out + reasoning_tokens) / max(1, incidents_total) |
| `real_incident_seed_mapping_rate` | pilot seed groups fully mapped to existing golden cases / seed groups (must be 1.0) |

Operational metrics are computed live from local DB history and reported for trend; they are not drop-gated because history grows and test fixtures pollute historical incidents. Core golden metrics and fixture latency/seed mapping are gated.

## Regression rule (prompt / model / contract / recipe changes)

1. Make the change on a branch.
2. Run `npm run eval:gate`. It compares every gated metric against the stored baseline **and** the thresholds (`diagnosis_top1_rate` etc min 1.0; `time_to_pr_avg_ms` ≤ 2000; `time_to_pr_p95_ms` ≤ 5000; all seeds mapped).
3. If any metric drops or a threshold fails, **revert the change** — do not lower thresholds or rewrite the baseline to make a regression pass.
4. Deliberate baseline update only after review of a measured improvement: run `npm run eval:golden -- --write-baseline`, record the new baseline and the measured deltas in `Reports/`, then re-run `npm run eval:gate`.
5. `npm run eval:report` renders the current scores and operational metrics. Each run appends a compact record to `~/.local/share/healix-eval/eval-history.jsonl` (`metrics`, `deltas`, pass flags) for trend comparison.

## Go-live baseline scores (2026-12-30)

- Diagnosis **21/21 (1.0)**; verdict **1.0**; refusal **1.0**; surgeon refusal **5/5 (1.0)**
- Patch acceptance **10/10 (1.0)**; verifier rejection **0**
- Warden recall **1.0**, precision **1.0**, clean-allow **1.0**, gates **38/38 (1.0)**
- Fixture time-to-PR avg **4.67 ms**, p95 **9 ms**, max **12 ms**
- Pilot seeds mapped **5/5**; thresholds **PASS**; overall **true**
- Operational snapshot: incidents 10 (5 resolved), MTTR **18.33 h**, time-to-PR **0.063 h**, escalation rate **0.4**, LLM cost/incident **$0** (provider cost field unavailable), tokens/incident **6**

Live real-provider evaluation remains a separate optional run (`scripts/eval-live-provider.mjs`); offline CI never calls a provider.
