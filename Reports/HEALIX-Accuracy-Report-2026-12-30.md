# HEALIX Accuracy Report — Golden Evaluation

Generated: 2026-12-30T09:09:25.339Z

Baseline: `tests/eval/baseline-scores.json` · golden version `golden-2026-12-30`

| Metric | Baseline | Latest run |
|---|---:|---:|
| Diagnosis top-1 | 1 | 1 |
| Verdict accuracy | 1 | 1 |
| Diagnosis refusal accuracy | 1 | 1 |
| Surgeon refusal accuracy | 1 | 1 |
| Patch acceptance | 1 | 1 |
| Verifier rejection rate | 0 | 0 |
| Warden recall | 1 | 1 |
| Warden precision | 1 | 1 |
| Warden clean-allow | 1 | 1 |
| Gate pass rate | 1 | 1 |

Confidence: floor 0.55 · perfect thresholds [0.3,0.4,0.5,0.55,0.6,0.65]

## Warden mutation families

| Family | Mutants | Blocked correctly | Recall |
|---|---:|---:|---:|
| forbidden | 12 | 12 | 1 |
| secret | 11 | 11 | 1 |
| dependency | 5 | 5 | 1 |
| size | 3 | 3 | 1 |
| shape | 1 | 1 | 1 |

## Golden diagnosis / patch cases

| Case | Expected | Verdict | Proposal | Pass |
|---|---|---|---|---|
| js-recipe-optional-array | actionable src/inventory.mjs:3 | actionable src/inventory.mjs:3 | proposed · recipe:optional-array | PASS |
| python-traceback-window-events | actionable app/ics.py:3 | actionable app/ics.py:3 | proposed · recipe:python-none-list | PASS |
| js-route-only-tasks | actionable apps/web/src/app/api/tasks/route.ts:1 | actionable apps/web/src/app/api/tasks/route.ts:1 | diagnosis_only | PASS |
| js-vague-insufficient | insufficient : | insufficient  | refused_by_diagnosis | PASS |
| dart-unsupported-refusal | insufficient : | insufficient  | refused_by_diagnosis | PASS |
| js-recipe-null-optional-array | actionable src/catalog.mjs:3 | actionable src/catalog.mjs:3 | proposed · recipe:optional-array | PASS |
| python-none-iterable-jobs | actionable app/jobs.py:2 | actionable app/jobs.py:2 | proposed · recipe:python-none-iterable | PASS |
| js-recipe-map-undefined | actionable src/cart.mjs:3 | actionable src/cart.mjs:3 | proposed · recipe:optional-array | PASS |
| js-recipe-reduce-null | actionable src/totals.mjs:3 | actionable src/totals.mjs:3 | proposed · recipe:optional-array | PASS |
| js-recipe-filter-null | actionable src/queue.mjs:3 | actionable src/queue.mjs:3 | proposed · recipe:optional-array | PASS |
| ts-route-only-settings | actionable apps/web/src/app/api/settings/route.ts:1 | actionable apps/web/src/app/api/settings/route.ts:1 | diagnosis_only | PASS |
| python-none-list-absolute-path | actionable app/calendar.py:3 | actionable app/calendar.py:3 | proposed · recipe:python-none-list | PASS |
| python-none-list-meetings | actionable app/meetings.py:3 | actionable app/meetings.py:3 | proposed · recipe:python-none-list | PASS |
| python-none-iterable-reports | actionable app/reports.py:3 | actionable app/reports.py:3 | proposed · recipe:python-none-iterable | PASS |
| js-second-frame-resolves | actionable src/catalog.mjs:3 | actionable src/catalog.mjs:3 | diagnosis_only | PASS |
| python-unresolved-file-refusal | insufficient : | insufficient  | refused_by_diagnosis | PASS |
| js-unindexed-frame-refusal | insufficient : | insufficient  | refused_by_diagnosis | PASS |
| ruby-unsupported-refusal | insufficient : | insufficient  | refused_by_diagnosis | PASS |
| go-unsupported-refusal | insufficient : | insufficient  | refused_by_diagnosis | PASS |
| java-unsupported-refusal | insufficient : | insufficient  | refused_by_diagnosis | PASS |
| python-vague-insufficient | insufficient : | insufficient  | refused_by_diagnosis | PASS |

## Surgeon refusals

| Case | Expected reason | Pass |
|---|---|---|
| no-suspect-file | no suspect file | PASS |
| verdict-not-actionable | not actionable | PASS |
| confidence-below-floor | below floor | PASS |
| unreadable-file | cannot read | PASS |
| ambiguous-line | ambiguous | PASS |

## Routing

Configured provider: opencode.ai · mock dispatch 7/7 · no-default-provider PASS · budgets PASS

## Stage 9.2 scoring and operational metrics

- Fixture time-to-PR proxy (diagnosis + proposal): avg **4.5714 ms** · p95 **8 ms** · max **11 ms** (samples 21)
- Operational MTTR: **18.331918 h** · time-to-PR: **0.063306 h** · escalation rate: **0.4** (4/10)
- LLM cost per incident: **$0** · tokens per incident: **6** · cost recorded: $0
- Pilot seeds mapped: **5/5** · thresholds: **PASS**

Note: offline golden runs make no provider calls; operational metrics are computed from local DB history with formulas recorded in `tests/eval/baseline-scores.json` (`operational_metrics.formulas`). See A3 report for routing/mock evaluation and scope limits.
