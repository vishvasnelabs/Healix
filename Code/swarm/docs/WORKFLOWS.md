# Workflows, schedules, approvals and the outbox (stages 4.2–4.5)

The API process serves the console, REST and the Temporal client. It never runs
task loops. A separate worker process owns the Temporal task queue
`swarm-default` and executes the workflows and activities. Both read the same
PostgreSQL database and both talk to Temporal on loopback.

| Process | Entry point | systemd unit | Role env |
|---|---|---|---|
| API + console | `src/server.mjs` | `healix-api.service` | `SWARM_PROCESS_ROLE=api`, `SWARM_DB_POOL_MAX=10`, `SWARM_WORKERS=0` |
| Temporal worker | `src/temporal-worker.mjs` | `healix-worker.service` | `SWARM_PROCESS_ROLE=worker`, `SWARM_DB_POOL_MAX=5` |

Local dev: `./start-healix.sh` starts Postgres, the API with `SWARM_WORKERS=0`
and the Temporal worker as a second process (`~/.local/share/healix-pg/worker.pid`,
log `worker.log`). `npm run worker` runs the worker alone.

## Readiness

`GET /ready` (unauthenticated, loopback) returns `200 {"ok":true,"database":true,"temporal":true}`
only when `SELECT 1` succeeds and Temporal answers `DescribeNamespace(default)`; otherwise
`503` with the failing side named. `GET /api/health` remains a liveness check that never
touches the database.

## Workflows

| Workflow | Workflow id | Task queue | What it does |
|---|---|---|---|
| `IncidentWorkflow` | `incident-<incidentId>` | `swarm-default` | load → specialist (spawn-depth gate) → diagnose → propose → Warden → verify → opens PR → rehearses → approval wait or auto-promote → record outcome → apply skill |
| `TaskWorkflow` | `task-<taskId>` | `swarm-default` | bounded model steps (max `SWARM_TASK_STEPS`, default 8); delegated work starts a child `TaskWorkflow` (`ABANDON`, max depth 2) |

Start from the API:

- `POST /api/incidents/:id/orchestrate` → `202 {status:"started"|"running", workflowId, runId}`;
  falls back to the legacy synchronous orchestrator only when `SWARM_TEMPORAL=0`.
- `GET /api/incidents/:id/workflow` → durable query state `{workflowId, state, step, waitingFor, since}`
  (falls back to Temporal `DescribeWorkflowExecution` when the workflow has closed).
- `POST /api/tasks` and the chat `assign_task` action enqueue a `TaskWorkflow`.

Signals (handled by `IncidentWorkflow`):

| Signal | Payload | Sent by |
|---|---|---|
| `approvalDecision` | `{approvalId, decision:"approved"\|"rejected", by, note}` | `POST /api/approvals/:id/(approve\|reject)` when a workflow is running for the incident |
| `cancelIncident` | `{reason}` | operator tooling / future console control |

Queries: `state` on both workflows.

## Activity contracts and idempotency

Activity options live in the workflow files: general ledger/read work 30 s × 3,
propose 150 s with 30 s heartbeat × 3, verify 210 s with heartbeat × 2,
rehearsal/promotion 240 s with heartbeat × 2; business refusals return values,
not retries. `NonRetryableError`/`WritesDisabledError` are non-retryable.

Every side effect is recorded in `side_effects` (migration 015) under a stable key:

| Side effect | Key | Where |
|---|---|---|
| Pull request / branch | `pr:<incidentId>` | `openPullRequest` activity (recovered from `incidents.pr_url` if the ledger row is missing) |
| Rehearsal deploy | `deploy:staging:<incidentId>:<sha>` | `rehearse` activity |
| Approval row | `approval:<incidentId>:<deploymentId>` | `planApproval` activity |
| Promotion | `promote:<deploymentId>` | `promoteDeployment` activity |
| Rollback | `rollback:<deploymentId>` | `rollbackDeployment` activity (gated inside `herald.rollback`) |
| Webhook | `webhook:<event>:<...>` (default derived from the event payload) | `emitWebhooks` activity |
| Model step | `model:task:<taskId>:<n>` | `taskStep` activity |
| Outcome / skill | `outcome:herald:<incidentId>`, `skill:<incidentId>` | `finalizeIncident` activity |

Kill switch: `openPullRequest`, `rehearse`, `promoteDeployment` check `writesOn()`
and return `{status:"refused"}` without touching the outside world. Rollback is
gated inside `herald.rollback`.

Step budget and spawn-depth ceilings: the workflow calls activities
`checkBudget` / `ensureSpecialistForIncident`, which call `state.mjs`'s
`budgetGate` and `spawnDepthAllowed`; `TaskWorkflow` also stops delegating past
depth 2.

## Failure and restart

- Kill the worker mid-workflow: Temporal resumes from history on the next worker;
  claim/step/side-effect keys prevent duplicate tasks, branches, deployments or
  model calls.
- Kill the Temporal server: API `/ready` turns 503; workflows wait (durable) and
  resume when Temporal returns; in-flight activities retry per their policy.
- Rejection signal: the workflow records the decision, closes the incident as
  `wontfix` via `rejectIncident`, and exits `rejected`.
- Cancel signal: workflow records `cancelled` and exits; no further writes occur.

## Schedules replace in-process timers (stage 4.4)

Every periodic job is a Temporal Schedule with overlap `SKIP` (one action at a
time, a slow pass is skipped rather than stacked) and a 1-minute catch-up window.
`ensureSchedules()` runs on API start and is idempotent; inspect them at
`GET /api/schedules` (or `client.schedule.getHandle(id).describe()`).

| Schedule id | Kind | Interval | Calls |
|---|---|---|---|
| `probe-subjects` | `probe` | 60 s | `probeSubjects` (probeAll) |
| `log-scan` | `log-scan` | 10 min | `scanLogsActivity` |
| `settle-drift` | `settle` | 5 min | `settleLogsActivity` |
| `reindex` | `reindex` | 10 min | `reindexDueSubjects` (subjects not indexed in 10 min) |
| `autopilot` | `autopilot` | 15 min | `autopilotTickActivity` (paused while the kill switch is off) |
| `outbox-dispatch` | `outbox` | 5 s | `dispatchOutboxActivity` (retries pending outbox rows) |
| `llm-retention` | `llm-retention` | 24 h | `purgeLlmRetentionActivity` (nulls prompt/response after `SWARM_LLM_RETENTION_DAYS`, default 30) |

All ticks execute `TickWorkflow({kind})` on task queue `swarm-default`. The API
process has no `setInterval`; the legacy `worker.mjs` loop no longer registers a
requeue timer (Temporal retries and heartbeats cover it). The kill-switch POST
pauses/resumes the `autopilot` schedule.

Signals (IncidentWorkflow): `approvalDecision`, `cancelIncident`, `retryNow`
(acknowledged in the ledger), `killSwitchChanged`. Queries: `state` (status,
step, `waitingFor`, `since`, `slaDueAt`, `expiresAt`, `approvalId`) and
`pendingApproval` (waiting flag, approvalId, since, slaDueAt, expiresAt,
escalated, waitingSinceMs). `GET /api/incidents/:id/workflow` returns both.

## Durable approvals and SLA clock (stages 4.4 / 4.5)

- Approval rows created by `planApproval` carry: incident, subject, level,
  `requested_by='Orchestrator'`, `workflow_id`, `payload.staging` (deployment,
  status, canary paths, health ms), `sla_due_at` and `expires_at`.
- SLA = **4 working hours** (Mon–Fri 09:00–17:00 local, crossing nights/weekends;
  `src/working-hours.mjs`). Hard expiry = **24 hours wall time**.
- Workflow waits on the signal, not a poll. A durable timer wakes it at the SLA
  → `recordSlaBreach` sets `approvals.escalated_at`, writes an `sla-breach` ledger
  step and enqueues `approval.escalated` (notification, dedupe `approval.sla:<id>`).
  A second timer at 24 h → `recordApprovalExpired` sets approval `expired`,
  incident `needs_human`, ledger step `approval-expired`, notification
  `approval.expired`; the workflow exits `expired` and **never auto-promotes**.
- Approve/reject signal runs `recordApprovalDecision` in a transaction: updates
  status, `decided_by`, `decided_at`, `note`; ledger step
  `approval-approved`/`approval-rejected` with actor, comment and timestamp;
  notification `approval.approved`/`approval.rejected` (dedupe
  `approval.decided:<id>`). Rejection closes the incident as `wontfix`.
- `approvalTimings` fills/returns deadlines for older rows.

## Transactional outbox (stage 4.5)

Table `outbox` (migration 016): `org_id, kind(webhook|notification), event,
payload, dedupe_key UNIQUE, status(pending|delivered|failed), attempts,
last_error, available_at, delivered_at, created_at`.

- `enqueueOutbox(..., client)` inserts inside the caller's transaction
  (`withTransaction`); the row rolls back with the state change. `enqueueNotification`
  is the notification shorthand.
- Delivery (`deliverOutboxRow`): webhooks are signed
  `x-swarm-signature: sha256=<HMAC-SHA256(secret, body)>` with
  `x-swarm-outbox-id` and `x-swarm-attempt`; each attempt writes
  `webhook_deliveries(..., outbox_id)`. A hook that already accepted this outbox
  id is skipped on retries. Notifications post the same body to
  `SWARM_NOTIFY_WEBHOOK` (or ledger-only) and keep exactly one `notifications`
  row per outbox id (later attempts update it).
- Retries: pending rows are re-attempted by `outbox-dispatch` every 5 s with
  exponential backoff (10 s, 20 s, 40 s, 80 s, 160 s) up to 5 attempts, then
  status `failed` (row retained). Duplicate `dedupe_key` enqueues are ignored.
- `emit()` and `notifyIncident()` write the outbox row and immediately attempt
  delivery, so callers keep synchronous semantics while the row still provides
  durable retry. Workflow activities use explicit dedupe keys
  (`webhook:patch.opened:<incident>` etc.).
- Verify: `acceptance-durable.mjs` — rollback atomicity, failure→backoff→retry
  with valid HMAC, dedupe no second call, notification once + quiet window.


## Feature flag, rollback and shadow parity (stage 4.6)

- `SWARM_ORCHESTRATION_MODE=workflow` (default when Temporal is enabled):
  `POST /api/incidents/:id/orchestrate` starts `IncidentWorkflow` and returns 202.
- `SWARM_ORCHESTRATION_MODE=legacy` (or `SWARM_TEMPORAL=0`): the same route runs
  the synchronous `runIncident` pipeline. This is the rollback switch: change the
  env var and restart the API; no schema or workflow rollback is required.
- Workflow tests: `npm run test:workflows` uses `@temporalio/testing` time-skipping
  with stubbed model/GitHub/deploy activities — happy path, Warden refusal,
  verifier failure, approval approve/reject, SLA breach → expiry, rehearsal
  rollback, promotion rollback, TaskWorkflow.
- Shadow parity: `node scripts/shadow-parity.mjs` replays a recorded incident
  trace through the real workflow with stubbed activities and compares decisions
  with the legacy trace (same incident, gate/verify outcome, PR once, deployment
  once, no rollback, no state drift) and writes
  `Reports/HEALIX-Shadow-Mode-Parity-Report-2026-12-28.md`. The fixture trace
  passes; live Orilee replay is blocked on O1/O2/O4.
