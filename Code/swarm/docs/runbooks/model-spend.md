# Runbook — HealixModelSpendAboveBudget

- **Alert:** `HealixModelSpendAboveBudget`
- **Owner:** `platform-on-call` (role-based; named rotation/channel is open item O6)
- **Severity:** `warning`
- **Threshold:** `(healix_llm_org_cost_today_usd / clamp_min(healix_llm_org_daily_budget_usd, 0.01)) > 0.8 for 5m`
- **Alert rule:** `deploy/observability/alert_rules.yml`

## Triage

1. Confirm the alert is firing in Alertmanager/Grafana and note the labels shown in the alert.
2. Find the matching structured log line(s) by `request_id` / `workflow_id` / `incident_id`, or the trace in Tempo for the same timeframe.
3. Use the dashboard panels linked from the alert to identify the failing component and timestamp.

## Action

Review the LLM dashboard and Settings budget usage, identify the purpose consuming spend, pause non-essential agents or reduce concurrency, and check for runaway retries. The gateway already enforces the hard daily budget.

## Verify recovery

- The alert resolves in Alertmanager (and the on-call receiver records a resolved notification when enabled).
- The affected dashboard panel and `/ready` return to normal.
- No new `healix_console_errors_total` or repeated activity failures appear for 15 minutes.

## Escalate

Escalate to the engineering lead if not resolved within 15 minutes, or immediately for data loss/security risk.


## Phase 9.3 budget and spend alert matrix

| Alert | Expression / threshold | Severity | Route |
|---|---|---|---|
| `HealixModelSpendDailyHalfBudget` | daily org cost / daily budget > 0.5 for 5m | warning | owner platform-on-call → local on-call sink |
| `HealixModelSpendAboveBudget` | daily org cost / daily budget > 0.8 for 5m | warning | owner platform-on-call |
| `HealixModelSpendMonthlyAboveBudget` | monthly org cost / monthly budget > 0.8 for 5m | warning | owner platform-on-call |
| `HealixModelProviderWindowHigh` | provider rolling window calls / cap > 0.8 for 5m | warning | owner platform-on-call |
| `HealixModelCircuitBreakerRepeated` | `increase(healix_llm_circuit_openings_total[15m]) >= 2` for 1m | warning | owner platform-on-call → model-provider-outage runbook |

Final gateway budget table (defaults, env-tunable):

| Limit | Env | Default | Enforced in |
|---|---|---:|---|
| Incident patch model calls | `SWARM_LLM_INCIDENT_PATCH_MAX` | 3 | `budgets.mjs` incident scope |
| Task model steps | `SWARM_LLM_TASK_STEP_MAX` | 8 | `budgets.mjs` task scope |
| Organisation daily calls | `SWARM_LLM_ORG_DAILY_CALLS` | 300 | `budgets.mjs` organisation scope |
| Organisation daily cost | `SWARM_LLM_ORG_DAILY_USD` | $15 | `budgets.mjs` organisation scope |
| Organisation monthly calls | `SWARM_LLM_ORG_MONTHLY_CALLS` | 6,000 | `budgets.mjs` organisation scope (added 9.3) |
| Organisation monthly cost | `SWARM_LLM_ORG_MONTHLY_USD` | $300 | `budgets.mjs` organisation scope (added 9.3) |
| Provider 5h calls | `SWARM_LLM_PROVIDER_5H_CALLS` | 200 | primary/failover provider window |
| Provider 7d calls | `SWARM_LLM_PROVIDER_WEEK_CALLS` | 1,000 | provider window |
| Provider 30d calls | `SWARM_LLM_PROVIDER_MONTH_CALLS` | 3,000 | provider window |
| Primary retries / timeout | `SWARM_LLM_RETRIES`, `SWARM_LLM_BACKOFF_MS` | 2 / 500 ms | retry loop |
| Circuit breaker | `SWARM_LLM_BREAKER_THRESHOLD`, `SWARM_LLM_BREAKER_MS` | 5 failures / 60 s | breaker + fallback trigger |
| Fallback provider | `SWARM_LLM_FALLBACK_URL/KEY/MODELS` (+ tier model vars, optional provider name) | unset (recipe fallback only) | second OpenAI-compatible adapter |
