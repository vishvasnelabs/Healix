# HEALIX Operator Training Guide & Session Script

**Audience:** HEALIX operators, on-call responders, approvers, support handover team  
**Date:** 30 December 2026  
**Status:** Prepared for delivery — **training session recording is PENDING** (a live/screen-recorded session with attendees is required; this guide is the script and workbook).  
**Local demo environment:** API `http://127.0.0.1:3300`, staging `http://127.0.0.1:8000`, Temporal UI `http://127.0.0.1:8233`, Prometheus `http://127.0.0.1:9095`, Alertmanager `http://127.0.0.1:9093`, Tempo `http://127.0.0.1:3200`, Grafana local `http://127.0.0.1:3301` (production URLs/dashboards to be supplied after cutover).

## Session plan (90 minutes)

1. **Architecture and safety model (10 min)** — API/console, Temporal workflow + worker, PostgreSQL ledger, GitHub PRs, local staging target, LLM gateway, observability stack, kill switch.
2. **Sign-in and console navigation (10 min)** — fail-closed login, sessions/CSRF, project list, incident list, room, settings, keys, approvals.
3. **Reading an incident room (15 min)** — incident status/severity/level, timeline steps, hypothesis/confidence, suspect file/line, Warden findings, Verifier test output, PR link, deployment/canary evidence.
4. **Approvals (10 min)** — L1/L2 waits with countdown and SLA; Approve (promotes), Reject (closes), SLA breach escalation. Never bypass approval; use comment and audit trail.
5. **API keys and secrets (10 min)** — least-privilege keys via `/keys`, revoke/rotate; secrets only in `/etc/healix/secrets.env` (mode 640 root:healix) or local `~/.config/healix/secrets.env` (600); never in chat/settings.
6. **Kill switch (10 min)** — trip immediately for runaway writes/patches/retries; verify `GET /api/swarm/writes`; workflow refuses; no PR/deploy; re-enable only after root cause cleared.
7. **Dashboards and alerts (15 min)** — five Grafana dashboards (console errors, host/Postgres, pipeline, LLM, Temporal); 10 alert rules and first response table below.
8. **Runbook walkthrough and sign-off exercise (10 min)** — demonstrate start/stop, database restore, stuck workflow, retry storm, model outage; each attendee explains one alert response.

## First response table (alert → runbook)

| Alert | Runbook | First action |
|---|---|---|
| HealixWorkflowFailed | `docs/runbooks/workflow-failed.md` | Check Temporal/workflow failure, worker logs, retry policy; do not duplicate PR/deploy |
| HealixApprovalPastSLA | `docs/runbooks/approval-sla.md` | Escalate to approver/on-call; approval waits; never bypass |
| HealixScheduleMissed | `docs/runbooks/schedule-missed.md` | Check Temporal schedule + worker polling + `/api/schedules` |
| HealixTaskBacklogHigh | `docs/runbooks/task-backlog.md` | Check worker concurrency/queue; scale worker or reduce load |
| HealixTemporalDown | `docs/runbooks/temporal-down.md` | Check Temporal server/service/DB; restart per runbook |
| HealixPostgresDown | `docs/runbooks/postgres-down.md` | Check PG service/connection pool; trip kill switch if writes failing |
| HealixApiDown | `docs/runbooks/api-down.md` | Check `/api/health`, `/ready`, systemd logs; check nginx/upstream |
| HealixModelSpendAboveBudget | `docs/runbooks/model-spend.md` | Check `llm_calls` budget/usage; cap/rotate provider; deterministic fallback |
| HealixRestoreOverdue | `docs/runbooks/restore-overdue.md` | Run backup + restore verification; record RTO/RPO |
| HealixConsoleErrorsSpike | `docs/runbooks/console-errors.md` | Check browser/console error metrics and static assets/CSP |

All alert rules currently label owner `platform-on-call`; production on-call receiver/rota (O6) is **pending** — local sink is not a production on-call channel.

## Required hands-on checks for each attendee

- [ ] Sign in; explain fail-closed auth and find `/api/health` + `/ready`.
- [ ] Open an incident and list diagnosis, Warden, Verifier and PR evidence.
- [ ] Approve one staged L2 approval and reject one (local staging/prod-simulation only).
- [ ] Create and revoke a test API key with the minimum scope.
- [ ] Trip the kill switch and verify `GET /api/swarm/writes`; re-enable after check.
- [ ] Find each of the 5 dashboards and name the first alert/runbook response.
- [ ] Locate all 8 production runbooks and state which applies to an approval/SLA alert.
- [ ] State the rollback path: `SWARM_TEMPORAL=0` (or `SWARM_ORCHESTRATION_MODE=legacy`) + restart API/worker; never blind schema rollback.

## Recording checklist (pending)

- Session date/time, trainer, attendee list and roles.
- Screen recording link/path; demo environment version/commit.
- Completed attendee checklist; questions/open items; refresher date.
- Store recording with handover pack; record completion in DECISIONS.md.
