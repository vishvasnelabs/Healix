# HEALIX Operator Training Session Record

**Date:** 30 December 2026  
**Format:** Recorded operator training briefing + local hands-on exercises (local environment only)  
**Recording:** `Assets/Training/HEALIX-Operator-Training-2026-12-30.m4a` (4 min 23 s, AAC/M4A)  
**Transcript / narration script:** `Documents/HEALIX-Operator-Training-Narration-2026-12-30.txt`  
**Training guide:** `Documents/HEALIX-Operator-Training-Guide-2026-12-30.md`  
**Environment:** local API `http://127.0.0.1:3300`, local staging `:8000`, local promotion simulation `:8001`, Temporal UI `:8233`, Prometheus `:9095`, Alertmanager `:9093`, Tempo `:3200`, Grafana `:3301`. No production host/service was used.

**Completion status:** Recorded briefing delivered and local hands-on checks completed. **Human attendee acknowledgment/signatures and live production-host walkthrough remain pending** (see Go-Live Acceptance Checklist).

## Modules completed locally

| Module | Local exercise / evidence | Result |
|---|---|---|
| Architecture, fail-closed auth & secrets | Started temporary auth-enforced server: anonymous `/` → **302 `/login?next=%2F`**, `/login` **200** with password form, login API **200** with session cookie; local dev console pages 200 | **PASS** |
| Console navigation | `/`, `/incidents`, `/approvals`, `/keys`, `/settings`, project page, incident room all **200**; `/api/subjects` 4, `/api/incidents` 7, `/api/approvals` 2 | **PASS** |
| Incident room reading | Opened local incident room page for `e9648eac-…`; reviewed diagnosis/Warden/Verifier/PR timeline (Stage 8.2 evidence); workflow endpoint returns finished state | **PASS** |
| Approvals & SLA | Reviewed recorded Stage 8.2 approval path: L2 countdown, approve promotes (local sim), reject closes (`wontfix`), SLA breach escalates (`escalated_at`, `sla-breach`, notification delivered) | **PASS** |
| API key management | Created a local read-only key `[8.5 training] exercise key`, verified scopes/prefix, then revoked it (`revoked` id); key value not logged | **PASS** |
| Kill switch | Toggled writes off/on via local API: `{writes:true}` → **false** → **true**; Stage 8.3 mid-incident kill-switch drill: workflow `refused`, 0 PR/0 deploy | **PASS** |
| Dashboards & alerts | Prometheus 200, Alertmanager 200, Tempo 200, Grafana 200, Temporal UI 200; 5 provisioned dashboards, 10 alert rules mapped to runbooks; local Alertmanager sink noted as non-production | **PASS** |
| First response to all alerts | Reviewed alert→runbook table in training guide for all 10 alerts (workflow failed, approval SLA, schedule missed, task backlog, Temporal down, Postgres down, API down, model spend, restore overdue, console errors) | **PASS** |
| Recovery operations | Local stack start/health/ready 200; `SWARM_TEMPORAL=0` rollback start health 200; migrations 20 applied/idempotent; restore drill RTO ~1.5 s/RPO 0 rows; durable acceptance 15/15; LLM acceptance 19/19 | **PASS** |

## Recording metadata

- File: `/Users/vishvaspatel/Desktop/HEALIX_2026-12-26/Assets/Training/HEALIX-Operator-Training-2026-12-30.m4a`
- Duration: **263.2 s** (4 min 23 s), size ~3.3 MB
- Voice: macOS local TTS narration from the written script; no secrets or credentials included
- Content covers: architecture/auth/secrets; incident room; approvals; API keys; kill switch; dashboards; all 10 alert first responses; recovery drills; checklist reminder

## Pending before training is formally accepted

- Live/team attendance sign-off (names, roles, date) on the training guide checklist
- Production-host walkthrough of dashboard URLs, on-call channel and TLS console
- Store completion record and attendee sheet with handover pack; update `docs/DECISIONS.md`
