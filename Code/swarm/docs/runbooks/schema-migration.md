# Runbook · schema migration

**Use when:** applying or inspecting a PostgreSQL schema change.

## Inspect (always first)

```bash
cd /opt/healix/swarm
sudo -u healix node scripts/migrate.mjs --status
```

The runner records each version in `schema_migrations` with a checksum. A changed checksum is an
error, never a silent re-run.

## Apply

1. Take a backup: `sudo -u healix /opt/healix/swarm/scripts/backup-db.sh`.
2. Ensure API/worker are quiet or stop them for breaking migrations:
   `sudo systemctl stop healix-worker.service healix-api.service`
3. Apply:
   ```bash
   cd /opt/healix/swarm
   sudo -u healix node scripts/migrate.mjs
   ```
4. Start services: `sudo systemctl start healix-api.service healix-worker.service`.
5. Verify `/ready` and `schema_migrations` count:
   `psql "$DATABASE_URL" -Atc "select count(*), max(version) from schema_migrations;"`

## Failure

- Migration files are immutable; never edit an applied migration. Add a new forward migration.
- If a migration fails mid-run, the transaction rolls back that migration; read the first error,
  fix forward, and re-run `--status` before applying.
- Never drop `schema_migrations`; restore from the pre-migration dump only with
  `database-restore.md`.
