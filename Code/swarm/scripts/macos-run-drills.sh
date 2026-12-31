#!/bin/sh
# LaunchAgent weekly drill wrapper: source secrets and run the drill suite.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
[ -f "$HOME/.config/healix/secrets.env" ] && { set -a; . "$HOME/.config/healix/secrets.env"; set +a; }
export DATABASE_URL="${DATABASE_URL:-postgres://healix@127.0.0.1:5432/swarm_local}"
export HEALIX_DRILL_OUT="${HEALIX_DRILL_OUT:-$HOME/.local/share/healix-drills}"
cd "$ROOT"
exec sh scripts/run-drills.sh
