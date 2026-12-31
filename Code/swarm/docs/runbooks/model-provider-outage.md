# Runbook · model provider outage

**Use when:** model calls time out, return 429/5xx, budgets are exhausted, or `llm_calls` shows
`circuit_open`/errors; incident diagnosis degrades or fallback messages appear.

## Confirm

1. Settings page `/settings` → LLM provider **Test**; never put a key in the settings table/chat.
2. Check API/worker logs and `llm_calls`:
   ```bash
   sudo journalctl -u healix-api.service -u healix-worker.service -n 80 --no-pager | grep -i '\[llm\]'
   psql "$DATABASE_URL" -Atc "select at,provider,model,outcome,error from llm_calls order by at desc limit 10;"
   ```
3. Check usage/budget (`/api/llm/metrics`, `model-spend.md`) and provider status page.

## Contain

- No provider credential change in DB; provider URL/model/tier mapping and keys live in secret file
  (`SWARM_LLM_URL`, `SWARM_LLM_KEY`, model config) or console settings without keys.
- If a bad model/prompt is causing cost/error storm: trip the kill switch (`kill-switch.md`), then
  rotate/pause the provider/model mapping to a known-good model or unset to deterministic fallback.
- **No default provider/model:** with no configured provider HEALIX returns `NOT_CONFIGURED` and
  uses deterministic fallback paths; diagnosis still records what it could not verify.

## Recover

1. Restore provider URL/key/model in the secret file/console; restart API/worker only if env changed.
2. Run Settings → Test; confirm `ok` and `llm_calls` success for `settings.test` / next incident.
3. Re-enable writes if tripped; watch budget and error rate for one incident cycle.
4. Record outage window, provider/model, impact and fallback used in DECISIONS/pilot log.


## Alerts and failover (Stage 9.3)

- **Alert:** `HealixModelCircuitBreakerRepeated` — repeated circuit-breaker openings (2+ in 15m) route to `platform-on-call` and the local on-call sink.
- **Secondary provider:** configure `SWARM_LLM_FALLBACK_URL`, `SWARM_LLM_FALLBACK_KEY`, `SWARM_LLM_FALLBACK_MODELS` and tier model vars in the secret file; fallback is used only for primary outage/refusal/timeout, circuit-open, not-configured, or primary provider-window exhaustion. Organisation/incident/task budget denials never fail over.
- **Deterministic fallback:** if both providers are unavailable, matching recipes still complete with zero provider calls; non-recipe proposals refuse cleanly and record `primary_error`/`fallback_provider`.
- **Test failover:** `npm run acceptance:failover` (local mock providers; 6/6) and `npm run acceptance:provider-failure` (7/7).
- **Owner:** `platform-on-call`; local pilot receiver writes to `~/.local/share/healix-observability/oncall.log` (O6 external on-call remains an open item).
