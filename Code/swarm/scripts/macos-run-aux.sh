#!/bin/sh
# LaunchAgent supervisor for local dependencies (PostgreSQL, Temporal, observability).
# For the Mac-hosted Phase 8 pilot only; production Linux uses systemd units.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PGBIN="$HOME/Applications/Postgres.app/Contents/Versions/19/bin"
PGDATA="$HOME/.local/share/healix-pg/data"
while true; do
  if ! "$PGBIN/pg_isready" -h 127.0.0.1 -p 5432 -q 2>/dev/null; then
    "$PGBIN/pg_ctl" -D "$PGDATA" -l "$HOME/.local/share/healix-pg/postgres.log" -o "-p 5432 -k /tmp -c listen_addresses=127.0.0.1" start >/dev/null 2>&1 || true
  fi
  curl -sf -m 2 -o /dev/null http://127.0.0.1:7243/api/v1/namespaces 2>/dev/null || "$ROOT/scripts/start-temporal.sh" start >/dev/null 2>&1 || true
  curl -sf -m 2 -o /dev/null http://127.0.0.1:9095/-/healthy 2>/dev/null || "$ROOT/scripts/start-observability.sh" start >/dev/null 2>&1 || true
  sleep 30
done
