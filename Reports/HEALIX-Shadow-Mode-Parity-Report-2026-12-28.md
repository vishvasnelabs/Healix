# HEALIX · Shadow-Mode Parity Report

**Date:** 28 December 2026 · **Stage:** 4.6 (Phase 4) · **Harness:** `scripts/shadow-parity.mjs`

## Scope and method

- Incident trace: **orilee (fixture)** (`tests/fixtures/shadow-incident.json`). The numbered values mirror the legacy pipeline's recorded decisions for the fixture incident.
- Replay: the real `IncidentWorkflow` (current workflow bundle) was executed in Temporal's time-skipping test environment with **stubbed activities** — no database writes, no model call, no GitHub call, no deploy. Only the decision trace and calls were observed.
- Timestamps: 2026-12-28T05:43:34.326Z

## Parity checks (workflow replay vs legacy trace)

| Check | Workflow | Legacy | Match |
|---|---|---|---|
| Same incident chosen | 11111111-1111-4111-8111-111111111111 | 11111111-1111-4111-8111-111111111111 | yes |
| Gate outcome (Warden) | true | true | yes |
| Verification outcome | true | true | yes |
| PR opened | 1 | 1 | yes |
| Rehearsal deploy | 1 | deployed | yes |
| Promotion | 1 | deployed | yes |
| Approval decision | 1 | approved | yes |
| Final status | promoted | promoted | yes |
| Duplicate PR / deploy | none | none expected | yes |
| State drift | stubbed activities, no DB rows touched | — | yes (by construction) |

**Verdict:** PARITY PASS on the fixture trace — no differences.

## Differences and explanations

- None in this fixture run. Every side-effecting decision was taken once, in the same order and with the same gate/verification outcomes as the legacy trace.

## Live Orilee shadow

**Status: BLOCKED — not run live.** Phase 1 inputs **O1** (Orilee test command) and **O2** (Orilee repository/base-branch access) are still open, and **O4** (OpenCode Go plan + production model IDs) has not been supplied. Without them a live parallel run cannot diagnose, verify or deploy a real Orilee incident. When they are available, run the same fixture-driven replay against the recorded Orilee incident trace and replace this section with the live table; do not enable live dual execution until that comparison passes.

## Switchable feature flag and rollback

- `SWARM_ORCHESTRATION_MODE=workflow` (default): `POST /api/incidents/:id/orchestrate` starts `IncidentWorkflow` and returns 202 with the workflow id.
- `SWARM_ORCHESTRATION_MODE=legacy`: the same route runs the synchronous `runIncident` pipeline (immediate rollback path, no redeploy needed — restart the API with the env var set).
- Temporal worker can be drained without losing workflows; the flag only decides how new orchestration requests enter the system.

## How to rerun

```sh
node scripts/shadow-parity.mjs            # fixture replay + rewrite this report
npm run test:workflows                    # 9 time-skipping workflow tests
```
