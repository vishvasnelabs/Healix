#!/bin/sh
# Local log rotation for HEALIX + observability logs (stage 7.1). Installed
# as a user LaunchDaemon/cron entry; production uses logrotate/systemd-journald.
# Keeps 30 compressed segments (5 MB each) of app and observability logs (30-day retention policy).
set -eu
BASE="${HEALIX_LOG_DIR:-$HOME/.local/share/healix-pg}"
OBS="${HEALIX_OBS_DIR:-$HOME/.local/share/healix-observability}/logs"
rotate() {
  f="$1"
  [ -f "$f" ] || return 0
  size=$(wc -c < "$f" | tr -d ' ')
  [ "$size" -gt 5242880 ] || return 0
  [ -f "$f.1.gz" ] && rm -f "$f.7.gz" && mv "$f.6.gz" "$f.7.gz" 2>/dev/null || true
  [ -f "$f.5.gz" ] && mv "$f.5.gz" "$f.6.gz" 2>/dev/null || true
  [ -f "$f.4.gz" ] && mv "$f.4.gz" "$f.5.gz" 2>/dev/null || true
  [ -f "$f.3.gz" ] && mv "$f.3.gz" "$f.4.gz" 2>/dev/null || true
  [ -f "$f.2.gz" ] && mv "$f.2.gz" "$f.3.gz" 2>/dev/null || true
  i=29
  while [ "$i" -ge 1 ]; do
    [ -f "$f.$i.gz" ] && mv "$f.$i.gz" "$f.$((i+1)).gz" 2>/dev/null || true
    i=$((i-1))
  done
  cp "$f" "$f.1" && gzip -f "$f.1" 2>/dev/null || true
  : > "$f"
}
rotate "$BASE/swarm.log"
rotate "$BASE/worker.log"
for f in "$OBS"/*.log; do [ -f "$f" ] && rotate "$f"; done
