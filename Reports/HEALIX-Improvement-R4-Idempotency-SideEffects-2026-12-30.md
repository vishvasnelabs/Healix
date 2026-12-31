# HEALIX Improvement R4 — Idempotency and Side-Effect Audit

**Date:** 30 December 2026  
**Scope:** Local code hardening and tests only; **no production changes, no M8 sign-off, no formal Phase 9 support window**. No GitHub/external deployment calls in the new tests.

## Write-path audit and changes

| Write path | Kill switch | Idempotency / replay | Result |
|---|---|---|---|
| Branch + PR | pipeline `assertWrites`; `openPullRequest` activity `writesOn()` | legacy pipeline now checks `pr:${incidentId}` and incident `pr_url/branch` recovery, remembers PR; activity already used `pr:${incidentId}` | Fixed legacy gap; replay returns stored PR with no GitHub call |
| Deploy (staging) | `herald.deploy` `assertWrites` | activity key `deploy:staging:${incident}:${sha|branch|head}`; legacy pipeline now uses same key; API `/api/deploy` accepts `Idempotency-Key` header / `idempotency_key` body and uses `once()` | Wrapped; optional key documented |
| Promote | `herald.deploy` production `assertWrites` | activity key `promote:${deploymentId}`; pipeline key; API promote route now uses `once('promote:${deploymentId}')` | Replays stored result |
| Rollback | `herald.rollback` `assertWrites` | activity key `rollback:${deploymentId}`; API rollback route uses `once('rollback-api:${deploymentId}')` | Replays stored result |
| Webhook / outbox | outbox delivery remains available while writes are off (alerting is not a code/deploy write) | `outbox.dedupe_key` unique + delivery status; `emitOnce` remembers webhook; duplicate event tests | Idempotent; existing duplicate drills pass |
| Task action | `taskBegin`, `taskStep`, `taskFinish`, legacy `claim`/`workTask`, chat `assign_task`/`create_agent` now check kill switch | `model:task:${taskId}:${n}` once; existing `task_steps` reuse; delegated child dedupe | Fixed task-action gap; kill switch leaves task open without side effects |
| Approval creation | covered by workflow gates | `approval:${incidentId}:${deploymentId}` in both Temporal and legacy pipeline | Idempotent |

### Changes made
- `src/pipeline.mjs`: added `remembered/remember` import; PR replay/recovery before any GitHub write; store PR result and update with staging outcome; staging deploy and approval/promote idempotency keys; webhook `patch.opened` dedupe key.
- `src/worker.mjs`: `writesOn()` checks in `claim()` and `workTask()`.
- `src/activities/index.mjs`: kill-switch checks in `taskBegin`, `taskStep`, `taskFinish` (no model call or task writes when off).
- `src/workflows/task-workflow.js`: handles `refused` results from task activities; returns `{status:'refused'}` instead of marking task done.
- `src/server.mjs`: chat `assign_task`/`create_agent` kill-switch refusal; `/api/deploy`, promote, rollback idempotency wrappers via `once()`.
- `scripts/acceptance-side-effects.mjs` (`npm run acceptance:side-effects`), added to CI.

## Tests added / results

`npm run acceptance:side-effects` — **5/5 PASS**:
- A1 `once()` executes side effect once and replays stored value
- B1 legacy pipeline PR replay returns stored PR without writing (no deployment delta)
- B2 `openPullRequest` activity replay returns stored PR without GitHub write
- C1 kill switch refuses legacy pipeline, PR activity, rehearsal, promote, rollback, raw Herald deploy/rollback (`WritesDisabledError`); deployment count unchanged
- C2 kill switch refuses Temporal `taskBegin/taskStep/taskFinish` and legacy `claim/workTask`; task stays `open`, no task steps

Existing duplicate delivery/replay coverage:
- `acceptance:reliability` — **12/12** including duplicate webhook receiver calls **1**, outbox rows **1**, duplicate delivery **0**
- `acceptance:durable` previously 15/15 (duplicate outbox/approval coverage)
- Unit **49/49**, workflows **9/9**, golden eval **GATE PASS**

## Residual notes
- `/api/deploy` without an `Idempotency-Key` remains an intentional new deployment attempt; callers wanting replay safety should send the header/body key.
- Direct low-level `herald.deploy()` is kill-switch guarded but idempotency is supplied by its callers (activities, pipeline, API wrapper); keep new callers on the keyed wrappers.
- Outbox/webhook delivery is idempotency-gated but intentionally not blocked by the code-write kill switch so alerts still reach operators.

## Status
Completed: E1/E2/E3, R1, A1, R2/P2, R3, P3, A2–A6, P4, **R4**.  
Next: **R5 provider failure / retry storm**; production remains deferred; **M8 unsigned**.
