# HEALIX Phase 9 — Stage 9.3 Second-Provider Failover & Spend Alerts

**Date:** 30 December 2026  
**Scope:** Local Mac-hosted pilot; Stage 9.1 hypercare remains active (Day 1/14); Stage 9.2 complete; M9 not signed.

## Implemented

### Second OpenAI-compatible provider fallback
- `src/llm/index.mjs`: `getFallbackConfig()` reads **secret/env only**:
  - `SWARM_LLM_FALLBACK_URL`, `SWARM_LLM_FALLBACK_KEY` (or `_API_KEY`), `SWARM_LLM_FALLBACK_MODELS`,
  - `SWARM_LLM_FALLBACK_MODEL_STRONG/STANDARD/FAST/WORKER`, optional `SWARM_LLM_FALLBACK_PROVIDER` label.
- Same `ask()` gateway / adapter; fallback only on:
  - `PROVIDER_UNAVAILABLE`, `PROVIDER_TIMEOUT`, `PROVIDER_REFUSED`, `CIRCUIT_OPEN`, primary `NOT_CONFIGURED`;
  - `BUDGET_EXCEEDED` with scope `provider_window` only.
- **No budget bypass:** organisation/incident/task budget denials return immediately; fallback is not called.
- Fallback has its own circuit breaker/provider-window check; audit rows record provider (`fallback-mock` / secondary label) and `meta.fallback=true`, `meta.primary_error`.
- Error when both fail includes `primary_error` and `fallback_provider`.
- `llmOverview()` exposes fallback configured/provider/models/hasKey (never key).
- **Real secondary provider status:** `NEEDS CONFIG` — no secondary provider credentials were supplied; secret file has no `SWARM_LLM_FALLBACK_*` values. Recipes remain deterministic fallback for covered faults. Add the env values in `deploy/healix-secrets.env.example` / `docs/LLM-MODELS.md` to enable a real secondary.

### Spend / budget limits and alerts
- Added limits: `SWARM_LLM_ORG_MONTHLY_CALLS` (default **6,000**), `SWARM_LLM_ORG_MONTHLY_USD` (default **$300**), enforced in `src/llm/budgets.mjs`.
- New metrics:
  - `healix_llm_org_cost_month_usd{org}`
  - `healix_llm_org_month_budget_usd{org}`
  - `healix_llm_provider_window_limit_calls{window}`
  - `healix_llm_circuit_openings_total{provider}` (counter, API + worker registries)
- New Alertmanager rules in `deploy/observability/alert_rules.yml` (all owner `platform-on-call`, service `llm`):
  - `HealixModelSpendDailyHalfBudget` — daily org cost / daily budget > 0.5 for 5m
  - `HealixModelSpendAboveBudget` (existing) — > 0.8 daily
  - `HealixModelSpendMonthlyAboveBudget` — monthly cost / monthly budget > 0.8 for 5m
  - `HealixModelProviderWindowHigh` — provider window calls / cap > 0.8 for 5m
  - `HealixModelCircuitBreakerRepeated` — `sum by(provider)(increase(healix_llm_circuit_openings_total[15m])) >= 2` for 1m
- Alert rules loaded in Prometheus (**14** rules total); Alertmanager routes to owner receiver `oncall-webhook` → local sink `~/.local/share/healix-observability/oncall.log` (O6 external on-call still open).

### Final budget table (defaults, env-tunable; no numeric reduction justified by low pilot usage)

| Limit | Env | Default |
|---|---|---:|
| Incident patch model calls | `SWARM_LLM_INCIDENT_PATCH_MAX` | 3 |
| Task model steps | `SWARM_LLM_TASK_STEP_MAX` | 8 |
| Org daily calls / cost | `SWARM_LLM_ORG_DAILY_CALLS` / `_USD` | 300 / $15 |
| Org monthly calls / cost | `SWARM_LLM_ORG_MONTHLY_CALLS` / `_USD` | 6,000 / $300 (new) |
| Provider 5h / 7d / 30d calls | `SWARM_LLM_PROVIDER_*` | 200 / 1,000 / 3,000 |
| Retries / backoff | `SWARM_LLM_RETRIES` / `_BACKOFF_MS` | 2 / 500 ms |
| Circuit breaker | `SWARM_LLM_BREAKER_THRESHOLD` / `_MS` | 5 / 60,000 ms |

## Tests and measured results

| Suite | Result |
|---|---|
| `npm run acceptance:failover` | **6/6 PASS**: outage→fallback; open circuit skips primary; primary provider-window exhausted→fallback; org budget no-bypass; both down bounded error; recipe zero-provider completion |
| `npm run acceptance:alerts` | **4/4 PASS**: Prometheus has 5 required spend/circuit rules (14 total); Alertmanager delivers 4 injected test alerts to owner sink; resolves cleanly; API exposes all new metrics |
| `npm run acceptance:provider-failure` | **7/7 PASS** (bounded retries/breaker/timeout/budget/recipe/refusal; mock audit rows cleaned) |
| `npm run eval:routing` | **OVERALL PASS** (mock 7/7, no-default PASS, budgets PASS, confidence floor 0.55) |
| `npm run llm:gate` | **OK** (no provider calls/hard-coded models/gate imports outside `src/llm/`) |
| `npm run acceptance:llm` | **19/19 PASS** |
| Unit / workflows / eval gate | **49/49**, **9/9**, **GATE PASS** |
| Mac cutover check | **6/6 PASS** (HTTPS/auth/API key/kill switch) |

## Usage review (actual tokens/cost in local audit)

- After cleaning mock drill rows from `llm_calls`, local ledger has **1** provider call: `settings.test` ok · **36 input / 14 output tokens** · cost **$0** (provider returns no cost field).
- Live real-provider evaluation (Stage 9.2, separate artifact `~/.local/share/healix-eval/live-provider-last.json`) measured `glm-5.3`: **604 input / 272 output / 195 reasoning tokens**, 3.0 s, Warden pass + test fail→pass; cost field unavailable.
- Incident-level model spend is currently zero because covered pilot faults use deterministic recipes first; usage is far below caps, so incident/task/daily/provider defaults were kept and monthly caps were added.
- Recommendation: once a real secondary provider is configured, set org monthly cap to the provider contract and review cost per incident weekly (provider must return `usage.cost` or record a tariff).

## Files changed
- `src/llm/index.mjs`, `src/llm/policies.mjs`, `src/llm/budgets.mjs`, `src/metrics.mjs`
- `deploy/observability/alert_rules.yml`, `docs/runbooks/model-spend.md`, `docs/runbooks/model-provider-outage.md`
- `scripts/acceptance-failover.mjs`, `scripts/acceptance-spend-alerts.mjs`, `scripts/acceptance-provider-failure.mjs` cleanup
- `deploy/healix-secrets.env.example`, `docs/LLM-MODELS.md`, package scripts/CI failover step, `tests/unit/observability.test.mjs`

## Status
Stage 9.3 **COMPLETE** (real secondary provider **NEEDS CONFIG**; controlled mock failover passed). Stage 9.1 hypercare **ACTIVE**; Stages 9.4–9.5 not started; **M9 not signed**.
