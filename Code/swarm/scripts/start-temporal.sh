#!/usr/bin/env bash
# Local launcher for the Temporal small deployment (macOS/dev host).
# Production uses deploy/systemd/healix-temporal.service and healix-temporal-ui.service.
#
#   scripts/start-temporal.sh [start|stop|status|restart]
#
# State: ~/.local/share/healix-temporal/{config/temporal.yaml, ui/, temporal.log, ui.log, *.pid}

set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
STATE_DIR="${TEMPORAL_STATE_DIR:-$HOME/.local/share/healix-temporal}"
BIN_DIR="${TEMPORAL_BIN_DIR:-$STATE_DIR/bin}"
SERVER_CONFIG="${TEMPORAL_SERVER_CONFIG:-$STATE_DIR/config/temporal.yaml}"
UI_ROOT="${TEMPORAL_UI_ROOT:-$STATE_DIR/ui}"
SERVER_PID="$STATE_DIR/temporal.pid"
UI_PID="$STATE_DIR/ui.pid"

alive() { [ -f "$1" ] && kill -0 "$(cat "$1")" 2>/dev/null; }

ensure_config() {
  if [ ! -f "$SERVER_CONFIG" ] || [ ! -f "$UI_ROOT/config/development.yaml" ]; then
    node "$ROOT/scripts/temporal-config.mjs" >/dev/null
  fi
}

start_all() {
  ensure_config
  mkdir -p "$STATE_DIR"
  if alive "$SERVER_PID"; then
    echo "temporal: server already running (pid $(cat "$SERVER_PID"))"
  else
    nohup "$BIN_DIR/temporal-server" --config-file "$SERVER_CONFIG" start >> "$STATE_DIR/temporal.log" 2>&1 &
    echo $! > "$SERVER_PID"
    for i in $(seq 1 60); do
      if curl -sf -o /dev/null "http://127.0.0.1:7243/api/v1/namespaces" 2>/dev/null; then break; fi
      sleep 0.5
    done
    if alive "$SERVER_PID"; then echo "temporal: server started (pid $(cat "$SERVER_PID"))"; else echo "temporal: server failed to start — see $STATE_DIR/temporal.log" >&2; tail -20 "$STATE_DIR/temporal.log" >&2; exit 1; fi
  fi
  if alive "$UI_PID"; then
    echo "temporal: ui already running (pid $(cat "$UI_PID"))"
  else
    TEMPORAL_ADDRESS="127.0.0.1:7233" TEMPORAL_UI_PORT="8233" \
      nohup "$BIN_DIR/ui-server" --root "$UI_ROOT" start >> "$STATE_DIR/ui.log" 2>&1 &
    echo $! > "$UI_PID"
    for i in $(seq 1 40); do
      if curl -sf -o /dev/null "http://127.0.0.1:8233/" 2>/dev/null; then break; fi
      sleep 0.25
    done
    if alive "$UI_PID"; then echo "temporal: ui started (pid $(cat "$UI_PID"))"; else echo "temporal: ui failed to start — see $STATE_DIR/ui.log" >&2; tail -20 "$STATE_DIR/ui.log" >&2; exit 1; fi
  fi
  echo "temporal: frontend 127.0.0.1:7233 · HTTP API 127.0.0.1:7243 · UI http://127.0.0.1:8233 · metrics 127.0.0.1:9090"
}

stop_all() {
  for f in "$UI_PID" "$SERVER_PID"; do
    if alive "$f"; then
      pid="$(cat "$f")"; kill -TERM "$pid" 2>/dev/null || true
      for i in $(seq 1 40); do kill -0 "$pid" 2>/dev/null || break; sleep 0.25; done
      kill -0 "$pid" 2>/dev/null && kill -KILL "$pid" 2>/dev/null || true
      echo "temporal: stopped $(basename "$f" .pid) (pid $pid)"
    fi
    rm -f "$f"
  done
}

status_all() {
  if alive "$SERVER_PID"; then echo "server: running (pid $(cat "$SERVER_PID"))"; else echo "server: stopped"; fi
  if alive "$UI_PID"; then echo "ui: running (pid $(cat "$UI_PID"))"; else echo "ui: stopped"; fi
  curl -s -o /dev/null -w "api: HTTP %{http_code}\n" "http://127.0.0.1:7243/api/v1/namespaces" || true
  curl -s -o /dev/null -w "ui:  HTTP %{http_code}\n" "http://127.0.0.1:8233/" || true
  curl -s -o /dev/null -w "metrics: HTTP %{http_code}\n" "http://127.0.0.1:9090/metrics" || true
}

case "${1:-start}" in
  start) start_all ;;
  stop) stop_all ;;
  status) status_all ;;
  restart) stop_all; sleep 0.5; start_all ;;
  *) echo "usage: $0 [start|stop|status|restart]" >&2; exit 2 ;;
esac
