# Runbook · start / stop / status

**Use when:** bringing HEALIX up or down on the production host, or checking service health.

**Scope:** production host (`/opt/healix/swarm`, systemd). Never use this on a workstation.

## Check

```bash
systemctl status healix-api healix-worker healix-temporal healix-temporal-ui \
  healix-prometheus healix-alertmanager healix-tempo healix-otelcol healix-grafana --no-pager
systemctl status healix-backup.timer healix-ledger-export.timer --no-pager
curl -fsS http://127.0.0.1:3300/api/health
curl -fsS http://127.0.0.1:3300/ready
curl -fsS --resolve healix.example.com:443:127.0.0.1 https://healix.example.com/ready
```

`/ready` must be 200 with `"database":true,"temporal":true`. `/api/health` and `/ready` are the
only anonymous routes; the console redirects to `/login`.

## Start (dependency order)

```bash
systemctl start postgresql.service          # or the host's PostgreSQL 19 unit
systemctl start healix-temporal.service healix-temporal-ui.service
systemctl start healix-api.service healix-worker.service
systemctl start healix-prometheus.service healix-alertmanager.service healix-tempo.service healix-otelcol.service healix-grafana.service
```

## Stop

Put the kill switch off first if an incident is in flight:
`curl -fsS -X POST http://127.0.0.1:3300/api/swarm/writes -H 'content-type: application/json' -d '{"on":false,"confirm":true}'`

```bash
systemctl stop healix-worker.service healix-api.service
systemctl stop healix-temporal-ui.service healix-temporal.service
# leave PostgreSQL and observability running unless the host is going down
```

## Verify

`curl -fsS http://127.0.0.1:3300/api/health` returns `{"ok":true,...}`; `jest`/`systemctl is-active`
for every unit; Prometheus target `healix-api` is `up` after recovery.

## Escalate

If `/ready` fails, follow `postgres-down.md` / `temporal-down.md`; if only the public URL fails,
check nginx TLS/upstream (`nginx -t`, `journalctl -u nginx`).
