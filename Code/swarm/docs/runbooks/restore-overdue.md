# Runbook — HealixRestoreOverdue

- **Alert:** `HealixRestoreOverdue`
- **Owner:** `platform-on-call` (role-based; named rotation/channel is open item O6)
- **Severity:** `critical`
- **Threshold:** `healix_backup_overdue == 1 for 10m`
- **Alert rule:** `deploy/observability/alert_rules.yml`

## Triage

1. Confirm the alert is firing in Alertmanager/Grafana and note the labels shown in the alert.
2. Find the matching structured log line(s) by `request_id` / `workflow_id` / `incident_id`, or the trace in Tempo for the same timeframe.
3. Use the dashboard panels linked from the alert to identify the failing component and timestamp.

## Action

Run scripts/backup-db.sh, verify the newest dump in the backup directory, then perform the documented restore check. Record the destination and owner with the backup plan.

## Verify recovery

- The alert resolves in Alertmanager (and the on-call receiver records a resolved notification when enabled).
- The affected dashboard panel and `/ready` return to normal.
- No new `healix_console_errors_total` or repeated activity failures appear for 15 minutes.

## Escalate

Escalate to the engineering lead if not resolved within 15 minutes, or immediately for data loss/security risk.
