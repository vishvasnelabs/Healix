# Runbook · retry storm

**Use when:** activity/outbox retries, HTTP retries, or model retries are growing faster than work
is completing.

## Contain first

1. Trip the kill switch to stop new side effects:
   `curl -fsS -X POST http://127.0.0.1:3300/api/swarm/writes -H 'content-type: application/json' -d '{"on":false,"confirm":true}'`
2. Pause noisy automation/autopilot via the console/kill switch (it also pauses the autopilot
   schedule). Do not delete ledgers or Temporal history.
3. Check dashboards: `healix_activity_executions_total`, `healix_activity_duration_seconds`,
   `healix_llm_calls_total`, `healix_http_requests_total`, outbox pending/attempt counts, and
   `task-backlog` / `schedule-missed` alerts.

## Diagnose

- Outbox: check `outbox` rows pending/attempt count and `webhook_deliveries`; duplicate keys must not
  cause duplicate deliveries (`npm run acceptance:durable` is the regression check).
- Temporal: check worker logs for repeatedly failing activity + error; fix the root cause
  (provider/token/DB/network) before restarting retries.
- Model: check `llm_calls` outcomes/circuits and `model-spend.md`; provider outage falls back
  deterministically; reduce budget/risk if needed.
- Deployment/PR: if a job retries against GitHub, ensure idempotency keys prevent duplicate branches,
  PRs or deployments; never force a second deploy manually while a rehearsal is in flight.

## Recover

1. Fix cause; verify with `GET /api/swarm/writes` and `/ready`.
2. Re-enable the kill switch:
   `POST /api/swarm/writes {"on":true,"confirm":true}`.
3. Watch the queue drain; verify no duplicate PR/deploy and no lost workflow.
4. Record incident, cause, owner and follow-up in DECISIONS/pilot log.
