#!/bin/sh
# LaunchAgent: nightly logical backup.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
[ -f "$HOME/.config/healix/secrets.env" ] && { set -a; . "$HOME/.config/healix/secrets.env"; set +a; }
export DATABASE_URL="${DATABASE_URL:-postgres://healix@127.0.0.1:5432/swarm_local}"
export BACKUP_DIR="${BACKUP_DIR:-$HOME/.local/share/healix-backups}"
cd "$ROOT"
exec bash scripts/backup-db.sh
