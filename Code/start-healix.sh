#!/bin/sh
# HEALIX local dev launcher — starts the native Postgres 19 cluster and the swarm server.
# Usage: ./start-healix.sh          (server on http://127.0.0.1:3300)
#        SWARM_PROBE=1 ./start-healix.sh   (also probe subjects every 60s)
set -eu

PGBIN="$HOME/Applications/Postgres.app/Contents/Versions/19/bin"
PGDATA="$HOME/.local/share/healix-pg/data"
APPDIR="$(cd "$(dirname "$0")/swarm" && pwd)"

# 1. Postgres (idempotent)
if ! "$PGBIN/pg_isready" -h 127.0.0.1 -p 5432 -q; then
  "$PGBIN/pg_ctl" -D "$PGDATA" -l "$HOME/.local/share/healix-pg/postgres.log" \
    -o "-p 5432 -k /tmp -c listen_addresses=127.0.0.1" start >/dev/null
fi

# 2. Swarm server (kill any previous instance on the port first)
pidfile="$HOME/.local/share/healix-pg/swarm.pid"
if [ -f "$pidfile" ] && kill -0 "$(cat "$pidfile")" 2>/dev/null; then
  kill "$(cat "$pidfile")" 2>/dev/null || true
  sleep 1
fi

if [ -f "$HOME/.config/healix/secrets.env" ]; then
  set -a; . "$HOME/.config/healix/secrets.env"; set +a
fi
export DATABASE_URL="${DATABASE_URL:-postgres://healix@127.0.0.1:5432/swarm_local}"
export PORT="${PORT:-3300}"
export SWARM_WORKERS=0                       # API process never runs task loops (stage 4.2)
export SWARM_PROCESS_ROLE=api
export SWARM_DB_POOL_MAX="${SWARM_DB_POOL_MAX:-10}"
export SWARM_PROBE="${SWARM_PROBE:-0}"      # keep off until you want outbound probes
export TEMPORAL_ADDRESS="${TEMPORAL_ADDRESS:-127.0.0.1:7233}"
export TEMPORAL_NAMESPACE="${TEMPORAL_NAMESPACE:-default}"
export SWARM_TASK_QUEUE="${SWARM_TASK_QUEUE:-swarm-default}"
export SWARM_LLM_URL="${SWARM_LLM_URL:-}"
export SWARM_LLM_KEY="${SWARM_LLM_KEY:-}"
export SWARM_LLM_MODEL="${SWARM_LLM_MODEL:-}"
export SWARM_OTEL="${SWARM_OTEL:-1}"
export OTEL_EXPORTER_OTLP_ENDPOINT="${OTEL_EXPORTER_OTLP_ENDPOINT:-http://127.0.0.1:4318}"

cd "$APPDIR"
nohup node --import ./src/otel-bootstrap.mjs src/server.mjs > "$HOME/.local/share/healix-pg/swarm.log" 2>&1 &
echo $! > "$pidfile"
sleep 1.5
echo "swarm listening on http://127.0.0.1:$PORT  (log: ~/.local/share/healix-pg/swarm.log)"

# 3. Temporal worker — separate process, its own pid and log
wpidfile="$HOME/.local/share/healix-pg/worker.pid"
if [ -f "$wpidfile" ] && kill -0 "$(cat "$wpidfile")" 2>/dev/null; then
  oldw="$(cat "$wpidfile")"
  kill "$oldw" 2>/dev/null || true
  # Wait for the old worker to drain and release its metrics port before the
  # replacement starts; a fixed 0.7 s sleep raced and produced EADDRINUSE:9464.
  i=0
  while kill -0 "$oldw" 2>/dev/null && [ $i -lt 30 ]; do i=$((i+1)); sleep 0.2; done
  if kill -0 "$oldw" 2>/dev/null; then kill -9 "$oldw" 2>/dev/null || true; sleep 0.3; fi
fi
if [ "${SWARM_TEMPORAL_WORKER:-1}" != "0" ]; then
  (
    cd "$APPDIR"
    SWARM_PROCESS_ROLE=worker SWARM_OTEL="${SWARM_OTEL:-1}" OTEL_EXPORTER_OTLP_ENDPOINT="${OTEL_EXPORTER_OTLP_ENDPOINT:-http://127.0.0.1:4318}" SWARM_DB_POOL_MAX="${SWARM_DB_POOL_MAX_WORKER:-5}" SWARM_ACTIVITY_CONCURRENCY="${SWARM_ACTIVITY_CONCURRENCY:-8}" SWARM_WORKFLOW_CONCURRENCY="${SWARM_WORKFLOW_CONCURRENCY:-4}" \
      nohup node --import ./src/otel-bootstrap.mjs src/temporal-worker.mjs > "$HOME/.local/share/healix-pg/worker.log" 2>&1 &
    echo $! > "$wpidfile"
  )
  sleep 1.2
  if kill -0 "$(cat "$wpidfile")" 2>/dev/null; then
    echo "temporal worker polling (pid $(cat "$wpidfile"), log: ~/.local/share/healix-pg/worker.log)"
  else
    echo "temporal worker did not stay up — is Temporal running? ./scripts/start-temporal.sh start"
  fi
fi
