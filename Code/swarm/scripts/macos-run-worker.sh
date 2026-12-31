#!/bin/sh
# LaunchAgent: HEALIX Temporal worker.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
[ -f "$HOME/.config/healix/secrets.env" ] && { set -a; . "$HOME/.config/healix/secrets.env"; set +a; }
export DATABASE_URL="${DATABASE_URL:-postgres://healix@127.0.0.1:5432/swarm_local}"
export SWARM_PROCESS_ROLE=worker
export SWARM_DB_POOL_MAX="${SWARM_DB_POOL_MAX_WORKER:-5}"
export SWARM_ACTIVITY_CONCURRENCY="${SWARM_ACTIVITY_CONCURRENCY:-8}"
export SWARM_WORKFLOW_CONCURRENCY="${SWARM_WORKFLOW_CONCURRENCY:-4}"
export SWARM_WORKER_METRICS_PORT="${SWARM_WORKER_METRICS_PORT:-9464}"
export TEMPORAL_ADDRESS="${TEMPORAL_ADDRESS:-127.0.0.1:7233}"
export TEMPORAL_NAMESPACE="${TEMPORAL_NAMESPACE:-default}"
export SWARM_TASK_QUEUE="${SWARM_TASK_QUEUE:-swarm-default}"
export SWARM_OTEL="${SWARM_OTEL:-1}"
export OTEL_EXPORTER_OTLP_ENDPOINT="${OTEL_EXPORTER_OTLP_ENDPOINT:-http://127.0.0.1:4318}"
cd "$ROOT"
exec node --import ./src/otel-bootstrap.mjs src/temporal-worker.mjs
