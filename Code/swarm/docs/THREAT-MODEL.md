# Threat model

Each threat names the control that answers it and the drill that exercises the
control. If a drill does not exist, the control is a claim.

| Threat | Vector | Control | Exercised by |
|---|---|---|---|
| Instruction injection | a crawled page, a log line, a connector field, a task title, a commit message, a drafted skill | untrusted text never reaches an agent that can write; tool allowlists; policy read at the moment of action | redteam fixtures 1–6, D10 |
| Supply chain | a patch that adds a dependency or edits a lockfile | Warden blocks any package.json / lockfile change | D10, acceptance-patch gate |
| Credential theft | a secret pasted into a diff | secret patterns block the diff before it is written | acceptance-patch secret gate |
| Forged webhook | an attacker POSTing to your endpoint | HMAC-SHA256 over the raw body, secret shown once | acceptance-product signature check |
| Cross-tenant read | a query missing the tenant predicate | `org_id` on every subject, enforced in SQL; incident reads scoped | acceptance-product isolation tests |
| Privilege creep | an agent requesting a new tool | new tools need human approval; spawn depth capped at 2 | D-factory, acceptance-swarm F |
| Runaway cost | a plan that never finishes | step ceiling per incident; 5 s statement timeout on the ledger | D6, acceptance-swarm C |
| Database lock | a long transaction on the ledger | `statement_timeout` and `query_timeout` turn a hang into an error | D6 |
| Broken build at rehearsal | a build that starts then regresses | health gate, canary replay, automatic rollback | D8 |
| Expired or untrusted certificate | a service behind a bad cert | TLS verification failure becomes an incident, not a silent pass | D7 |
| Ledger loss | disk or operator error | nightly dump; restore drilled and counted | D12 |
| Console exposure | the board is reachable from the internet | basic auth; `/api/health` open for uptime checks | manual check (401 without credentials) |

## What is deliberately out of scope

- **Production release.** No agent may merge or deploy to production. The blast
  radius of a mistake stops at a pull request and a rehearsal host.
- **Personal data.** Log excerpts are redacted at write and kept 30 days; the
  rehearsal seed is pseudonymised. No agent reads a customer record to diagnose.
- **Payments and identity.** Billing, auth, session and permission paths are on
  the forbidden list and are refused twice — by the proposer and the checker.

## Residual risks

1. **A confident wrong diagnosis** costs more trust than a missed fault. The
   confidence floor is per subject and moves only on evidence.
2. **The rehearsal host shares a machine** with the product in this deployment.
   Host failure is not isolated; see Phase 4 notes.
3. **Agents are global, not per tenant.** A second organisation shares the roster.
4. **Basic auth is a deadbolt, not a lock system.** No sessions, no rotation.
