#!/bin/sh
# LaunchAgent: ledger export (local by default on the Mac pilot; off-host not available).
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
[ -f "$HOME/.config/healix/secrets.env" ] && { set -a; . "$HOME/.config/healix/secrets.env"; set +a; }
export DATABASE_URL="${DATABASE_URL:-postgres://healix@127.0.0.1:5432/swarm_local}"
export LEDGER_EXPORT_DIR="${LEDGER_EXPORT_DIR:-$HOME/.local/share/healix-ledger-exports}"
export REQUIRE_OFFSITE="${REQUIRE_OFFSITE:-0}"
cd "$ROOT"
exec bash scripts/export-ledger.sh
