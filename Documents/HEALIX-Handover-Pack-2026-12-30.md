# HEALIX Operational Handover Pack

**Project:** Nelabs / HEALIX (code base: `swarm`)  
**Date:** 30 December 2026  
**Status:** Local handover pack complete; **production cutover paused/deferred per user**. Live production links, on-call roster, approver names and human training attendance are pending. A recorded local operator briefing is at `Assets/Training/HEALIX-Operator-Training-2026-12-30.m4a` (transcript in `Documents/HEALIX-Operator-Training-Narration-2026-12-30.txt`).

## 1. Architecture summary

| Layer | Implementation | Where |
|---|---|---|
| Console/API | Node.js ESM server (`src/server.mjs`) with session auth, CSRF, CSP, API keys, kill switch, settings | `/opt/healix/swarm`, systemd `healix-api`, loopback `:3300`; local `:3300` |
| Orchestration | Temporal workflows (`IncidentWorkflow`, `TickWorkflow`, `TaskWorkflow`) + thin worker activities | systemd `healix-temporal`, `healix-worker`; Temporal UI `:8233` |
| Ledger/data | PostgreSQL 19, tracked migrations (20 applied), append-only audit/incident/LLM rows via roles | `127.0.0.1:5432`; DB `swarm_local` local |
| Repair path | Cartographer diagnosis, Surgeon patch/model, Warden gates, Verifier fresh-clone tests, GitHub draft PR (never auto-merge), Herald staging deploy/canary/rollback | `src/`, `scripts/`, `deploy/` |
| LLM Brain | Single gateway with provider config via console/secret file, budgets, circuit breaker, deterministic fallbacks; no default provider/model | `src/llm/`, `docs/LLM-MODELS.md` |
| Observability | Prometheus, Alertmanager, Tempo, OTel Collector, Grafana (5 dashboards, 39 panels), 10 alert rules, 10 alert runbooks | `deploy/observability/`, `docs/runbooks/` |
| Production entry | TLS reverse proxy → loopback API; native systemd units, no containers | `deploy/nginx/`, `deploy/systemd/`, `scripts/install-production.sh` |

**Key data flow:** probe/log/alert → incident → Temporal workflow → diagnosis → Warden → Verifier tests in clean clone → draft PR → staging rehearsal/health/canary → approval → promote/rollback; all steps recorded in incident timeline.

## 2. Runbooks and operating docs

- Operational docs: `docs/PRODUCTION.md`, `docs/OPERATOR.md`, `docs/QUICKSTART.md`, `docs/WORKFLOWS.md`, `docs/TEMPORAL.md`, `docs/LLM-MODELS.md`, `docs/THREAT-MODEL.md`, `docs/STAGING.md`.
- Production runbooks: `docs/runbooks/start-stop.md`, `upgrade-rollback.md`, `schema-migration.md`, `database-restore.md`, `stuck-workflow.md`, `retry-storm.md`, `kill-switch.md`, `model-provider-outage.md`.
- Alert-linked runbooks: `api-down.md`, `postgres-down.md`, `temporal-down.md`, `approval-sla.md`, `console-errors.md`, `restore-overdue.md`, `schedule-missed.md`, `task-backlog.md`, `workflow-failed.md`, `model-spend.md`.
- Runbook rehearsal status: local equivalents rehearsed (Stage 8.4 local report); **on-host rehearsals deferred** pending production host.

## 3. Dashboards, alerts and ownership

- Dashboards: `healix-console-errors`, `healix-host-postgres`, `healix-pipeline`, `healix-llm`, `healix-temporal` (provisioned in `deploy/observability/grafana/dashboards/`).
- Alert rules: 10 (workflow failed, approval SLA, schedule missed, task backlog, Temporal down, Postgres down, API down, model spend, restore overdue, console errors). All labels currently `owner: platform-on-call`; production on-call rota/receiver **O6 pending**.
- Local endpoints (demo/diagnostics only): Grafana `127.0.0.1:3301`, Prometheus `:9095`, Alertmanager `:9093`, Tempo `:3200`, Temporal UI `:8233`; local alert sink `scripts/oncall-sink.mjs` on `:3900`. **Not a production on-call channel.**
- Production dashboard/console/API links: **TBD after Stage 8.4 host cutover**.

## 4. Escalation path

- First responder: on-call operator follows alert-linked runbook; trip kill switch first for side-effect risk.
- Approval/SLA: named approver/sponsor (**pending input**); L1/L2 approvals always require a person.
- Escalation to platform/security owner: **named contacts pending**; assign before go-live.
- Incident record: console incident room + `docs/DECISIONS.md` ledger; post-incident note with cause/owner/date.

## 5. Security and secrets

- Secrets live only in `/etc/healix/secrets.env` (mode 640 root:healix) or local `~/.config/healix/secrets.env` (600); never in DB settings, docs, logs or chat.
- GitHub token requires fine-grained Contents + Pull requests RW on connected repos; rotate after sharing/use.
- Production auth is fail-closed (`SWARM_REQUIRE_AUTH`/production mode); `/api/health` and `/ready` are the only anonymous routes.
- Local security checks: `acceptance:phase8-1` 15/15; secret scan 0 findings; permission check OK; npm audit 4 moderate findings (owner Security/Platform to review/accept).
- Production security/data review: **pending owner/date**.

## 6. Open items to close before go-live

| Item | Owner | Status |
|---|---|---|
| Linux production host, Node 24/PostgreSQL 19, Temporal/observability binaries, systemd units | Platform/Operations | Deferred — host/SSH input required |
| DNS + TLS certificate/key + nginx TLS/HSTS cutover | Platform/Operations | Deferred |
| Populate `/etc/healix/secrets.env`; apply migrations; readiness verification | Platform | Deferred |
| Rehearse all 8 runbooks on host | Operations | Deferred |
| Off-host backup destination (O5) | Operations | Open |
| Named approver/sponsor + production on-call rota/receiver (O6) | Sponsor/Operations | Open |
| Production security/data review including 4 moderate npm advisories | Security/Platform | Open |
| Stage 8.2 recipe-path gap (Python Nemeets vs JS recipe) | Engineering | Recorded gap |
| Recorded operator training session and attendee checklist | Operations | Prepared guide; recording pending |
| First live results + formal acceptance signature | Sponsor/Operations | Pending live system |

## 7. Support window entry

Phase 9 hypercare (two-week support window) starts only after M8 Go-Live Accepted sign-off. Until then, use the local demo/staging environment and this handover pack; no production support window is active.

## 8. Stage 8.5 local training and handover status

- Recorded local operator briefing: `Assets/Training/HEALIX-Operator-Training-2026-12-30.m4a` (4 min 23 s); transcript `Documents/HEALIX-Operator-Training-Narration-2026-12-30.txt`; guide `Documents/HEALIX-Operator-Training-Guide-2026-12-30.md`; session record `Documents/HEALIX-Training-Session-Record-2026-12-30.md`.
- Local hands-on exercises completed: console pages 200, fail-closed auth redirect/login, API key create/revoke, kill switch off/on, local endpoints/dashboards 200, local stack/rollback/migration/restore/durable/LLM checks.
- Pre-live results presentation: `Documents/HEALIX-First-Results-Presentation-2026-12-30.md`.
- Pending (production-dependent or human): live production console/dashboard links, on-call rotation and named approver/sponsor, team attendance signatures, host runbook rehearsals, formal acceptance. **HEALIX is not marked production-ready and M8 is not signed.**
