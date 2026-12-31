# Runbook · kill switch

**Use when:** any unexpected side effect, runaway automation, bad patch, provider/retry storm, or
before maintenance. The kill switch is the first action, not the last.

## Trip

Console: header kill-switch control → confirm. API (loopback):

```bash
curl -fsS -X POST http://127.0.0.1:3300/api/swarm/writes \
  -H 'content-type: application/json' -d '{"on":false,"confirm":true}'
# verify:
curl -fsS http://127.0.0.1:3300/api/swarm/writes
```

Every write path (branch, PR, deploy, promote, rollback, task action) calls `assertWrites` and
returns `WritesDisabledError`/refusal. The autopilot Temporal schedule is paused. Existing
workflow state/history is preserved.

## Verify containment

- `GET /api/swarm/writes` → `{"writes":false}`.
- Triggered workflow: read its timeline; it should end/transition `needs_human`/`refused` and show
  **no PR, no deployment** after the trip.
- Check recent PRs/branches/deployments for the affected incident; close any already-created test
  PR only with an operator decision.

## Re-enable

Only after investigating and clearing the cause:
`curl -fsS -X POST http://127.0.0.1:3300/api/swarm/writes -H 'content-type: application/json' -d '{"on":true,"confirm":true}'`
and confirm the autopilot schedule resumes; watch the next probe/workflow.

## Rehearsal evidence

Stage 8.3 drilled a trip during `propose`: workflow finished `refused`, incident `needs_human`,
0 PRs, 0 deployments, switch restored on. Stage 8.2/8.4 pre-go-live should repeat on the production
host and record timestamp/operator.
