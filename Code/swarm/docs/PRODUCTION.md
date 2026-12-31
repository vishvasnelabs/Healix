# Production host, cutover and rollback (Stage 8.4)

> For the current Mac-hosted Phase 8 pilot profile (launchd, local HTTPS, recorded deviations), see [MACOS_PRODUCTION.md](/Users/vishvaspatel/Desktop/HEALIX_2026-12-26/Code/swarm/docs/MACOS_PRODUCTION.md). This Linux/systemd document remains the target for external/public production.

This document is the Stage 8.4 runbook for the single-host native production layout. It is
written to be executed on a **Linux production host**; the macOS workstation used for earlier
phases is not the production host.

## Layout

| Component | Path / endpoint | Bind |
|---|---|---|
| HEALIX API + console | `/opt/healix/swarm`, systemd `healix-api.service` | `127.0.0.1:3300` |
| Temporal worker | `/opt/healix/swarm`, systemd `healix-worker.service` | loopback metrics `127.0.0.1:9464` |
| Temporal server + UI | `/opt/healix/temporal`, systemd `healix-temporal(-ui).service` | loopback (`7233`, `8233`) |
| PostgreSQL 19 | host service | `127.0.0.1:5432` |
| Prometheus / Alertmanager / Tempo / OTel / Grafana | `/opt/healix/observability`, systemd units | loopback (`9095`, `9093`, `3200`, `4318`, `3301`) |
| Reverse proxy | nginx TLS + HSTS → `http://127.0.0.1:3300` | public `80` redirect, `443` |
| Backups | `/var/backups/healix` | local; off-host destination required before go-live |
| Secrets | `/etc/healix/secrets.env` | `root:healix`, mode `640` |

## Prerequisites (must be supplied before cutover)

1. Linux host with systemd, root access, Node 24 LTS, npm, PostgreSQL 19 on `127.0.0.1:5432`.
   For query observability, set `shared_preload_libraries = 'pg_stat_statements'` (and optionally `pg_stat_statements.track = 'all'`) in the host PostgreSQL config, restart PostgreSQL, then apply migration `022-pg-stat-statements`; without preloading, that migration is a safe no-op. Do not expose PostgreSQL outside loopback.
   Measured local resource envelope (P4, 2026-12-30): API RSS ~154 MB idle / ~390–410 MB after sustained HTTP load; worker ~308–350 MB; API DB pool 10 + worker pool 5 (observed peak app connections 14), worker concurrency 8 activity / 4 workflow. Monitor API RSS on the production host.
2. Temporal binaries under `/opt/healix/temporal/bin` and observability binaries under
   `/opt/healix/observability/bin` (native tarballs, no containers).
3. A DNS name and TLS certificate/key for the console/API (`HEALIX_DOMAIN`, `HEALIX_TLS_CERT`,
   `HEALIX_TLS_KEY`), with HTTP redirecting to HTTPS.
4. `/etc/healix/secrets.env` from `deploy/healix-secrets.env.example` containing real values for
   `DATABASE_URL`, `SWARM_FIREBASE_WEB_API_KEY`, `SWARM_FIREBASE_PROJECT_ID`, `SWARM_OPERATOR_EMAILS` (Firebase email/password console auth is fail-closed; optional `SWARM_UI_USER`/`SWARM_UI_PASS` only for HTTP Basic scripts),
   `SWARM_LLM_KEY`, `SWARM_GITHUB_TOKEN`; keep it mode `640 root:healix`.
5. An agreed **off-host backup destination** (`OFFSITE_BACKUP_RSYNC`) and a restore owner.
6. A named approver/sponsor and an on-call channel; the local alert sink is not a production
   on-call destination.

## Install

Run from the HEALIX checkout on the Linux host:

```bash
sudo HEALIX_DOMAIN=healix.example.com \
     HEALIX_TLS_CERT=/etc/letsencrypt/live/healix.example.com/fullchain.pem \
     HEALIX_TLS_KEY=/etc/letsencrypt/live/healix.example.com/privkey.pem \
     bash scripts/install-production.sh
```

The installer creates the `healix` service user, copies the app to `/opt/healix/swarm`, runs
`npm ci --omit=dev`, applies tracked migrations, installs the versioned systemd units, enables
core/observability/backup/ledger timers, renders the nginx TLS/HSTS config, and checks
`http://127.0.0.1:3300/ready` and `https://$HEALIX_DOMAIN/ready`.

## Cutover

1. Confirm production auth is fail-closed: unauthenticated `/` redirects to `/login`; `/api/health`
   and `/ready` remain the only anonymous endpoints.
2. Confirm Temporal feature flag is on for connected projects (`SWARM_TEMPORAL=1`, mode
   `workflow`) and `SWARM_ORCHESTRATION_MODE=legacy` is the documented rollback switch.
3. Verify dashboards and alerts for 24–72 h: Prometheus targets up, Alertmanager routes to the
   agreed on-call receiver (not `127.0.0.1:3900` local sink), Grafana provisioned, Tempo traces
   arriving.
4. Record baseline: `/ready`, `/metrics`, backup timer last run, restore drill RTO/RPO, and
   current incident/approval queues.

## Rollback path

- **Pipeline rollback:** set `SWARM_TEMPORAL=0` (or `SWARM_ORCHESTRATION_MODE=legacy`) in
  `/etc/healix/secrets.env`, then `systemctl restart healix-api healix-worker`. The API returns to
  the previous in-process pipeline; Temporal history is preserved for re-enable.
- **Version rollback:** checkout the previous version under `/opt/healix/swarm`, run
  `npm ci --omit=dev`, `node scripts/migrate.mjs --status` (never downgrade schema blindly),
  `systemctl restart healix-api healix-worker`; or restore the filesystem snapshot and restart its
  units.
- **Kill switch:** `POST /api/swarm/writes {"on":false,"confirm":true}` or console header switch;
  every PR/deploy/promote/rollback refuses while off. Re-enable only after investigation.
- **Database rollback / restore:** see `docs/runbooks/database-restore.md`; never restore over
  the live DB without taking a fresh backup and stopping API/worker first.

## Stage 8.4 runbooks

Production runbooks live in `docs/runbooks/`:

- `start-stop.md` — start, stop, status and health checks
- `upgrade-rollback.md` — deploy a version and roll back
- `schema-migration.md` — inspect and apply tracked migrations
- `database-restore.md` — restore drill and production restore
- `stuck-workflow.md` — inspect and repair a stuck Temporal workflow
- `retry-storm.md` — contain and diagnose retries/outbox storms
- `kill-switch.md` — stop side effects immediately
- `model-provider-outage.md` — diagnose provider outage and deterministic fallback

Existing alert runbooks (`api-down.md`, `postgres-down.md`, `temporal-down.md`,
`approval-sla.md`, `console-errors.md`, `restore-overdue.md`, `schedule-missed.md`,
`task-backlog.md`, `workflow-failed.md`, `model-spend.md`) remain linked from the alert rules.
