#!/bin/sh
# O1 deterministic local staging/prod-sim control (macOS).
# Usage: scripts/local-staging.sh [status|start|stop|restart] [staging|prodsim|all]
set -eu
BASE="$HOME/Desktop/HEALIX_2026-12-26/Staging"
ACTION="${1:-status}"
TARGET="${2:-all}"

port_pid() { lsof -nP -tiTCP:"$1" -sTCP:LISTEN 2>/dev/null | head -1 || true; }
healthy() { curl -sf -m 2 "http://127.0.0.1:$1/health" >/dev/null 2>&1; }

name_port() {
  case "$1" in
    staging) echo 8000 ;;
    prodsim) echo 8001 ;;
    *) return 1 ;;
  esac
}
name_script() {
  case "$1" in
    staging) echo "$BASE/nemeets-start-staging.sh" ;;
    prodsim) echo "$BASE/nemeets-start-prodsim.sh" ;;
    *) return 1 ;;
  esac
}
name_log() {
  case "$1" in
    staging) echo "$BASE/nemeets-staging.log" ;;
    prodsim) echo "$BASE/nemeets-prodsim.log" ;;
  esac
}
status_one() {
  p=$(name_port "$1"); pid=$(port_pid "$p")
  if [ -n "$pid" ] && healthy "$p"; then echo "$1: running pid $pid on :$p (healthy)"; return 0; fi
  if [ -n "$pid" ]; then echo "$1: listening pid $pid on :$p but health failing"; return 1; fi
  echo "$1: stopped (:$p)"; return 1
}
stop_one() {
  p=$(name_port "$1"); pid=$(port_pid "$p")
  if [ -z "$pid" ]; then echo "$1: already stopped"; return 0; fi
  kill "$pid" 2>/dev/null || true
  i=0; while [ $i -lt 40 ] && kill -0 "$pid" 2>/dev/null; do i=$((i+1)); sleep 0.25; done
  if kill -0 "$pid" 2>/dev/null; then kill -9 "$pid" 2>/dev/null || true; sleep 0.2; fi
  echo "$1: stopped pid $pid"
}
start_one() {
  p=$(name_port "$1"); script=$(name_script "$1"); log=$(name_log "$1")
  if [ -n "$(port_pid "$p")" ] && healthy "$p"; then echo "$1: already running on :$p"; return 0; fi
  if [ -n "$(port_pid "$p")" ]; then stop_one "$1"; fi
  nohup sh "$script" >> "$log" 2>&1 &
  echo $! > "$BASE/nemeets-$1.pid"
  i=0; while [ $i -lt 80 ]; do
    if healthy "$p"; then echo "$1: started pid $(port_pid "$p") on :$p"; return 0; fi
    i=$((i+1)); sleep 0.25
  done
  echo "$1: FAILED to become healthy on :$p (see $log)" >&2; return 1
}

case "$ACTION" in
  status)
    rc=0; for s in staging prodsim; do if [ "$TARGET" = all ] || [ "$TARGET" = "$s" ]; then status_one "$s" || rc=1; fi; done; exit $rc ;;
  stop)
    for s in staging prodsim; do if [ "$TARGET" = all ] || [ "$TARGET" = "$s" ]; then stop_one "$s"; fi; done ;;
  start)
    for s in staging prodsim; do if [ "$TARGET" = all ] || [ "$TARGET" = "$s" ]; then start_one "$s"; fi; done ;;
  restart)
    for s in staging prodsim; do if [ "$TARGET" = all ] || [ "$TARGET" = "$s" ]; then stop_one "$s"; start_one "$s"; fi; done ;;
  *) echo "usage: scripts/local-staging.sh [status|start|stop|restart] [staging|prod|all]" >&2; exit 2 ;;
esac
