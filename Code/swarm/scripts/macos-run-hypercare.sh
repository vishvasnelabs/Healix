#!/bin/sh
# LaunchAgent: daily hypercare stability check (Phase 9.1).
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
[ -f "$HOME/.config/healix/secrets.env" ] && { set -a; . "$HOME/.config/healix/secrets.env"; set +a; }
export DATABASE_URL="${DATABASE_URL:-postgres://healix@127.0.0.1:5432/swarm_local}"
cd "$ROOT"
exec node scripts/hypercare-check.mjs
