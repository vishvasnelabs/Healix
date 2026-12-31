# Runbook · database restore

**Use when:** restoring PostgreSQL from a backup (drill or real recovery).

## Safety

- Never restore over the live `swarm_local` database without a fresh backup and API/worker stopped.
- Restore into a **scratch database**, verify, then switch the connection string; keep the old DB
  and dump until sign-off.
- Backups are local under `/var/backups/healix` (systemd `healix-backup.timer`, 02:30 daily). The
  off-host destination is required before go-live (open item O5).

## Drill / production restore

```bash
export DATABASE_URL=postgres://healix_app:***@127.0.0.1:5432/swarm_local
sudo -u healix /opt/healix/swarm/scripts/restore-db.sh \
  /var/backups/healix/swarm_local-YYYYMMDD-HHMMSS.dump swarm_restore_check
```

The script recreates the scratch DB, runs `pg_restore`, and verifies table count,
`schema_migrations`, `subjects` and `incidents`. For a production cutover:

1. Stop API/worker: `sudo systemctl stop healix-worker.service healix-api.service`.
2. Back up current DB (even a broken one) and restore the selected dump to a fresh database.
3. Verify counts against the incident/ledger expectations and run `curl -fsS http://127.0.0.1:3300/ready`
   against the app pointed at the restored DB (on a temporary port if testing).
4. Point `DATABASE_URL` in `/etc/healix/secrets.env` at the verified database; restart API/worker.
5. Verify `/ready`, console login, one incident, and schedule recovery. Do not delete the old DB
   until the next successful backup + 24 h observation.
6. Record RTO/RPO and the dump checksum in the drill log/decision ledger.

## Verification commands

```bash
psql "$DATABASE_URL" -Atc "select count(*) from subjects; select count(*) from incidents; select count(*) from schema_migrations;"
test -f "$DUMP.sha256" && sha256sum -c "$DUMP.sha256"
```
