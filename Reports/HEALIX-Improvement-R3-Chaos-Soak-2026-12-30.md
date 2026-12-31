# HEALIX Improvement R3 — Automated Local Chaos/Soak Suite

**Date:** 30 December 2026  
**Scope:** Local baseline improvement only; **no production changes, no M8 sign-off, no formal Phase 9 support window**.  
**New script:** `scripts/acceptance-reliability.mjs`; npm script `acceptance:reliability`.

## What was added

A repeatable local reliability acceptance suite that isolates itself on a temporary fixture subject (`reliability-<stamp>` built from `tests/eval/fixture-repo`), refuses non-local/production-looking environments, uses no model calls, creates no GitHub PRs or deployments, cleans up its DB rows, and leaves the local Temporal worker running.

### Scenarios

| ID | Scenario | What is checked |
|---|---|---|
| A · soak | 24 synthetic non-actionable incidents paced across a 5,000 ms window through the real Temporal worker | all 24 complete `needs_human`; one terminal transition each; no deployment/PR delta; `/ready` remains 200 |
| B · duplicate webhook | same `dedupeKey` emitted twice to a local receiver | receiver called **1** time; outbox rows **1**; second emit returns no delivery |
| C · kill switch | writes disabled, actionable Python incident sent through workflow | workflow completes; incident `needs_human`; `refused` step recorded; no patch, deployment or PR |
| D · worker outage | kill local `temporal-worker.mjs`, queue a workflow with no worker, start replacement | queued workflow survives, completes once on replacement; replacement alive; `/ready` 200 |
| E · Temporal restart | stop worker, queue workflow, stop/start native Temporal, start worker | Temporal restart succeeds; workflow history survives; workflow completes once; stack healthy |
| F · duplicate transitions | check all synthetic incidents | no incident has >1 terminal `needs_human` transition |

### Default run result (`npm run acceptance:reliability`)

**12 passed, 0 failed** (local, `2026-12-30`):

- A1: `24/24` `needs_human`; average completion latency **2,882 ms**, max **5,241 ms** including paced injection window; elapsed **5,333 ms**
- A2: deployments `10 → 10`, PRs `0 → 0`
- A3: `/ready` HTTP 200 after soak
- B1: receiver calls `1`, outbox rows `1`, duplicate delivery `0`
- C1: kill-switch workflow `COMPLETED`; incident `needs_human`; refused steps `1`; patch none
- D1/D2: worker killed (`8461`) → replacement (`8646`) resumed queued workflow `COMPLETED`; worker alive; `/ready` 200
- E1/E2/E3: Temporal stop/start both exit 0; HTTP ready; workflow survived and completed once on replacement worker (`8832`); health + ready + Temporal HTTP OK
- F1: duplicate terminal transitions `0`
- Cleanup check after run: temp subjects `0`, total subjects `4`, incidents `10`, deployments `10`, writes `true`; API `:3300` health/ready 200; local staging `:8000` 200; prod-sim `:8001` 200; Temporal UI `:8233` 200; worker alive.

Report JSON written to `~/.local/share/healix-reliability/last-run.json`.

### Honest scope limitations
- Worker outage test kills the worker **before** a new workflow is queued, proving queued-task durability and single completion; it does not kill mid-activity inside a model call/PR path. Mid-step recovery was exercised in Stage 8.3 manually; a dedicated mid-activity test workflow can be added later.
- Temporal restart test queues the workflow with workers stopped, then restarts Temporal and resumes on a replacement worker; it proves workflow-history persistence across restart, not an active RPC cutover.
- Soak uses the non-actionable diagnosis path; it does not exercise LLM/cost/PR/deploy side effects.
- The suite is local-only and not wired into CI because it kills local processes and restarts Temporal.

## Regression checks
- Unit tests **34/34**; workflow tests **9/9**; golden eval gate **GATE PASS**.
- No changes to Warden, auth, kill-switch persistence, approvals, or deployment controls.

## Status
- Completed: E1/E2/E3 eval foundation, R1 `/ready`, A1 Python recipe, R2/P2 sparse verifier clone, **R3 reliability suite**.
- Next: P3 DB/workload tuning, then A2–A6 accuracy/context/routing.
- Production remains deferred; **M8 unsigned**.
