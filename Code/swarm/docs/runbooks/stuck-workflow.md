# Runbook · stuck workflow

**Use when:** an incident/task workflow is not progressing, stuck in `running`/`waiting-approval`,
or Temporal UI shows no active worker.

## Inspect

```bash
curl -fsS http://127.0.0.1:3300/api/incidents/<incident-id>/workflow
sudo journalctl -u healix-worker.service -n 80 --no-pager
sudo journalctl -u healix-temporal.service -n 80 --no-pager
```

In Temporal UI (`http://127.0.0.1:8233` locally; via loopback tunnel on the host) check the
workflow status, pending activities and last event. Check `/ready` (`temporal:true`) and
Prometheus `healix_worker_concurrency` / `healix_activity_executions_total`.

## Recover

1. If no worker is polling: `sudo systemctl restart healix-worker.service`; confirm worker metrics
   and task queue polling. Do not create duplicate deployments or branches.
2. If the workflow is failing/repeating an activity: read the failure; fix the dependency/credential
   (e.g., GitHub token, provider key) and allow Temporal retry; use retry policy controls rather
   than manual re-trigger.
3. If the incident is waiting for approval: follow the approval room/SLA runbook (`approval-sla.md`);
   do not bypass approval.
4. Only terminate a workflow after recording the reason; prefer reset/retry with the same workflow id
   so idempotent side effects (PR, deploy) are reused. A new workflow must not recreate an existing
   branch/PR.
5. Verify: workflow completes; one PR/branch only; incident timeline has the outcome.

## Escalate

If Temporal is unhealthy, use `temporal-down.md`; if queue backlog persists, use `task-backlog.md` and
check retry-storm containment.
