#!/bin/sh
# LaunchAgent: HEALIX API in fail-closed production auth mode.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
[ -f "$HOME/.config/healix/secrets.env" ] && { set -a; . "$HOME/.config/healix/secrets.env"; set +a; }
export DATABASE_URL="${DATABASE_URL:-postgres://healix@127.0.0.1:5432/swarm_local}"
export PORT="${PORT:-3300}"
export SWARM_WORKERS=0
export SWARM_PROCESS_ROLE=api
export SWARM_DB_POOL_MAX="${SWARM_DB_POOL_MAX:-10}"
export SWARM_PROBE="${SWARM_PROBE:-0}"
export SWARM_BACKUP_DIR="${SWARM_BACKUP_DIR:-$HOME/.local/share/healix-backups}"
export TEMPORAL_ADDRESS="${TEMPORAL_ADDRESS:-127.0.0.1:7233}"
export TEMPORAL_NAMESPACE="${TEMPORAL_NAMESPACE:-default}"
export SWARM_TASK_QUEUE="${SWARM_TASK_QUEUE:-swarm-default}"
export SWARM_OBSERVE="${SWARM_OBSERVE:-0}"
export SWARM_REQUIRE_AUTH=1
export NODE_ENV=production
export SWARM_OTEL="${SWARM_OTEL:-1}"
export OTEL_EXPORTER_OTLP_ENDPOINT="${OTEL_EXPORTER_OTLP_ENDPOINT:-http://127.0.0.1:4318}"
cd "$ROOT"
exec node --import ./src/otel-bootstrap.mjs src/server.mjs
