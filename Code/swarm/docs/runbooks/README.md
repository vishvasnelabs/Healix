# HEALIX observability runbooks

Every alert in `deploy/observability/alert_rules.yml` carries `owner`, `severity` and `runbook_url` labels and links to one of these files. All alerts route through Alertmanager; locally they are delivered to the on-call sink (`scripts/oncall-sink.mjs`, `~/.local/share/healix-observability/oncall.log`). Production must replace the webhook receiver in `deploy/observability/alertmanager.yml` with the agreed on-call channel (open item O6: named approver/rota).

Logs are JSON lines with `request_id`, `org_id`, `incident_id`, `workflow_id`, `activity` and `attempt` where known; secrets and PII are redacted, prompts are not logged. Local retention is handled by the launcher log rotation; production retention follows the logging policy configured on the host.

## Production runbooks (Stage 8.4)

Required operational runbooks are in this directory:

- `start-stop.md` — service status, start, stop and health checks
- `upgrade-rollback.md` — production upgrade and tested rollback path
- `schema-migration.md` — inspect and apply tracked PostgreSQL migrations
- `database-restore.md` — scratch drill and production restore
- `stuck-workflow.md` — diagnose and recover Temporal workflows
- `retry-storm.md` — contain and clear outbox/activity/model retry storms
- `kill-switch.md` — trip and restore the write kill switch
- `model-provider-outage.md` — provider failure and deterministic fallback
- `hypercare.md` — Phase 9.1 support window: daily stability report, weekly report, priorities and contacts

Alert-linked runbooks: `api-down.md`, `postgres-down.md`, `temporal-down.md`, `approval-sla.md`, `console-errors.md`, `restore-overdue.md`, `schedule-missed.md`, `task-backlog.md`, `workflow-failed.md`, `model-spend.md`. See `docs/PRODUCTION.md` for host layout, cutover and rollback agreement.


## Mac-hosted pilot runbook map

See [MACOS_PRODUCTION.md](/Users/vishvaspatel/Desktop/HEALIX_2026-12-26/Code/swarm/docs/MACOS_PRODUCTION.md) for the macOS/launchd equivalents and 2026-12-30 rehearsal evidence.


## Maintenance handover and tuned settings (Stage 9.5)

- Maintenance owner for the Mac-hosted pilot: Mac owner (user); contact path console/local runbook/local on-call log. See [docs/MAINTENANCE.md](../MAINTENANCE.md).
- Tuned thresholds: `tests/eval/regression-thresholds.json`, `tests/performance/thresholds.json`, budgets in `src/llm/policies.mjs` / `docs/runbooks/model-spend.md`; measured RTO 253 ms / RPO 3 s.
- Recurring drills: `scripts/run-drills.sh`, launchd `com.nelabs.healix.drills` Sunday 02:30, GitHub `recurring-drills` weekly; monthly review pack `docs/MONTHLY_REVIEW_PACK_TEMPLATE.md` + `scripts/review-pack.mjs`.
