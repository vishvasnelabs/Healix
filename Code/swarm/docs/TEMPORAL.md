# Temporal small deployment — operator runbook

Stage 4.1 runs **Temporal OSS 1.33.0** and **ui-server 2.61.0** as two native
processes on the HEALIX host. There is **no high availability**: one server
process runs all four services (frontend, history, matching, worker). A restart
pauses workflows without losing them.

## What runs

| Process | Version | Bind | Purpose |
|---|---|---|---|
| `temporal-server` | 1.33.0 | `127.0.0.1:7233` (gRPC frontend), `127.0.0.1:7243` (HTTP API) | Durable execution engine (all services in one process) |
| `ui-server` | 2.61.0 | `127.0.0.1:8233` | Temporal Web UI (private; `host: 127.0.0.1` in its config) |
| Temporal metrics | — | `127.0.0.1:9090` | Prometheus `/metrics` (Phase 7 scrapes it) |
| pprof | — | `127.0.0.1:7936` | Diagnostics only |

Every listener is bound to loopback. Do not expose 7233, 7243, 7936 or 9090;
reach the UI through an SSH tunnel or the private reverse proxy.

## Databases and schema

| Database | Owner role | Schema version (`schema_version.curr_version`) | Tables |
|---|---|---|---|
| `temporal` | `healix_temporal` | `1.19` | 39 |
| `temporal_visibility` | `healix_temporal_vis` | `1.15` | 3 |

- `numHistoryShards: 512` is set in the rendered config **before first start**
  and stored in the cluster metadata; `select count(*) from shards` must return
  **512**. Never change it after first start.
- Namespace `default` is registered with a 7-day retention
  (`workflowExecutionRetentionPeriod: 604800s`). `temporal-system` is internal.
- The schema is the embedded Temporal schema for the pinned server release:
  `temporal-sql-tool setup-schema --schema-name postgresql/v12/temporal --version 1.19`
  and `.../visibility --version 1.15`. `scripts/temporal-setup.sh` runs this only
  when a database has no `schema_version` yet.
- On a real cluster set passwords for both roles before starting:
  `ALTER ROLE healix_temporal PASSWORD '…'; ALTER ROLE healix_temporal_vis PASSWORD '…';`
  and put them in `/etc/healix/secrets.env` as `TEMPORAL_DB_PASSWORD` and
  `TEMPORAL_VIS_DB_PASSWORD`. Local Postgres.app uses trust auth (empty password).

## Files

| Local (macOS/dev) | Production (Linux host) |
|---|---|
| `~/.local/share/healix-temporal/bin/{temporal-server,temporal-sql-tool,ui-server}` | `/opt/healix/temporal/bin/` |
| `~/.local/share/healix-temporal/config/temporal.yaml` (mode 600) | `/etc/healix/temporal/config.yaml` (mode 640 `root:healix`) |
| `~/.local/share/healix-temporal/ui/config/development.yaml` | `/etc/healix/temporal/ui/config/development.yaml` |
| `~/.local/share/healix-temporal/{temporal.log,ui.log}` | `journalctl -u healix-temporal -u healix-temporal-ui` |
| `deploy/temporal/config.yaml.template`, `dynamicconfig.yaml`, `ui-development.yaml` | same repo files |

Render/refresh config: `node scripts/temporal-config.mjs` (reads the environment
first, then `~/.config/healix/secrets.env` / `/etc/healix/secrets.env`).

## Commands

Local launcher (starts Postgres-backed config from above):

```sh
./scripts/temporal-setup.sh      # roles, databases, schema, config (idempotent)
./scripts/start-temporal.sh start
./scripts/start-temporal.sh status
./scripts/start-temporal.sh restart
./scripts/start-temporal.sh stop
```

Production systemd:

```sh
sudo systemctl enable --now healix-temporal healix-temporal-ui
sudo systemctl status healix-temporal healix-temporal-ui
sudo journalctl -u healix-temporal -n 200
```

Quick health checks:

```sh
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:7243/api/v1/namespaces   # 200
curl -s http://127.0.0.1:7243/api/v1/namespaces | grep -o '"name":"default"'
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8233/                    # 200
curl -s http://127.0.0.1:9090/metrics | grep -c '^temporal_'                      # > 0
psql "postgres://healix@127.0.0.1:5432/temporal" -Atc 'select count(*) from shards'      # 512
```

## Restart behaviour

- **Safe to restart.** Workflow state, timers and task queues are in PostgreSQL.
  A restart pauses a workflow; pollers reconnect and resumes it, with no lost
  history. Activities already running are retried when their retry policy allows
  (idempotency keys make retries safe — added with the workflow activities in 4.3).
- `systemctl restart` / `start-temporal.sh restart` stops gracefully (SIGTERM,
  30 s timeout) and starts again. Allow 5–10 seconds before the first workflow
  task is picked up.
- **Expected boot noise:** during the first ~1 second after start, the history
  service logs `Queue reader unable to retrieve tasks … "shard status unknown"`
  once per pending queue reader while the ring acquires shards. These errors stop
  on their own and are not an incident. Anything logged after the services are
  up is not boot noise.
- The Web UI being down does **not** stop workflows; it is read-only tooling.
- No HA: while the single server process is down, schedules do not fire, timers
  do not advance, and workers cannot poll. Keep restarts short and planned.
  (A second server needs a larger host and is a later decision; do not split
  databases to add replicas.)

## Failure modes

| Symptom | Likely cause | What to do |
|---|---|---|
| Server exits at start with `connection refused`/`password authentication failed` | Postgres down or wrong role password | Check Postgres, role passwords and `config.yaml`; run `scripts/temporal-setup.sh` |
| `version mismatch` / schema error | Server binary does not match schema version (temporal 1.19, visibility 1.15) | Run the matching `temporal-sql-tool` for this release before starting the server |
| Server starts, API returns 500s, logs `shard status unknown` persist | Ring not formed: stale pid, port in use, or `broadcastAddress` unreachable | Check `lsof -iTCP:7233 -iTCP:6933`; ensure only one server process; confirm `broadcastAddress: 127.0.0.1`; restart |
| `default` namespace missing in UI | Namespace never registered | Register via HTTP API or Temporal CLI (`temporal operator namespace create --namespace default --retention 168h`) |
| UI loads but shows "temporal not reachable" | UI started before server or `temporalGrpcAddress` wrong | `start-temporal.sh restart`; confirm `host: 127.0.0.1`, `port: 8233`, `temporalGrpcAddress: 127.0.0.1:7233` |
| Backup run omits Temporal databases | Postgres dump role cannot read the DB or DB missing | `scripts/backup-db.sh` must print a line for `temporal` and `temporal_visibility`; restore test: `pg_restore --list <dump> | grep -c 'TABLE DATA'` returns 39 |
| Disk full | History growth / 7-day retention, WAL | Check `df -h`; retention applies to closed workflows only; extend volume before deleting anything |

## Backup and restore

`scripts/backup-db.sh` dumps `swarm_local` (ledger), `temporal` and
`temporal_visibility` every run (nightly timer `healix-backup.timer` at 02:30,
14-day retention per database, sha256 per dump). All three must be present in
the backup directory and in the off-host copy (O5).

For a consistent restore: stop `healix-api`, `healix-worker` and
`healix-temporal`, restore `swarm_local`, `temporal` and `temporal_visibility`
from dumps taken in the same run (nightly run timestamps match), then start
Temporal, API and workers; verify the counts above and the `default` namespace.
A missing Temporal restore means workflows restart from empty history even if
the ledger is intact — always verify both sides.

## Schema upgrade (when the server version changes)

1. Read the release notes and note the embedded schema version for the new tag.
2. Stop API/workers and Temporal; take a backup of all three databases.
3. Run the new release's `temporal-sql-tool update-schema` with that release's
   PostgreSQL v12 schema directory against `temporal` and `temporal_visibility`
   (or `setup-schema --schema-name` only on an empty database).
4. Update the pinned versions in `scripts/temporal-setup.sh`,
   `deploy/temporal/` and this document; render config; start Temporal; verify
   `/api/v1/namespaces` and `schema_version.curr_version`.
5. Record `select count(*) from shards` (must stay 512) and run a workflow smoke
   test before pointing workers at the new server.
