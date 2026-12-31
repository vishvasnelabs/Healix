# Runbook · upgrade and rollback

**Use when:** deploying a new HEALIX version to production or restoring the previous version.

## Upgrade

1. Announce the window and take a fresh backup:
   `sudo -u healix BACKUP_DIR=/var/backups/healix /opt/healix/swarm/scripts/backup-db.sh`
   Confirm the newest dump + `.sha256` exist.
2. On the host, in the release checkout:
   ```bash
   sudo rsync -a --delete --exclude '.git' --exclude 'node_modules' --exclude '.env*' ./ /opt/healix/swarm/
   cd /opt/healix/swarm && sudo npm ci --omit=dev
   sudo -u healix node scripts/migrate.mjs --status
   sudo -u healix node scripts/migrate.mjs
   sudo systemctl restart healix-api.service healix-worker.service
   ```
3. Verify `curl -fsS http://127.0.0.1:3300/ready` and `curl -fsS https://healix.example.com/ready`.
   Check `/metrics` error rate and the console sign-in.
4. Keep the previous release directory (or `/opt/healix/swarm.prev`) until the next window.

## Rollback

1. Stop writes if the new version is misbehaving:
   `curl -fsS -X POST http://127.0.0.1:3300/api/swarm/writes -H 'content-type: application/json' -d '{"on":false,"confirm":true}'`
2. **Pipeline flag first (no files):** set `SWARM_TEMPORAL=0` (or
   `SWARM_ORCHESTRATION_MODE=legacy`) in `/etc/healix/secrets.env`; restart API/worker. This is the
   documented fast rollback to the previous pipeline.
3. **Application version:** restore the previous release checkout / `/opt/healix/swarm.prev`,
   run `npm ci --omit=dev` if needed, restart API/worker.
4. **Schema:** do not roll back migrations blindly. If a migration must be reverted, use the
   forward-fix migration or restore the pre-upgrade dump with `database-restore.md`.
5. Verify `/ready`, sign-in, one incident read, and dashboards; record the rollback in the incident
   room/decision ledger.

## Rollback agreement

`SWARM_TEMPORAL=0` returns to the previous in-process pipeline and keeps Temporal history intact for
re-enable. systemd restart uses the previous release directory; no container rollback is required.
