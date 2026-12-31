#!/usr/bin/env bash
# HEALIX restore drill (HX-07) · restore the newest (or given) dump into a
# scratch database and prove the ledger answers questions again.
#
#   scripts/restore-db.sh [dump-file] [target-db]
#
# Defaults: newest *.dump in BACKUP_DIR, target swarm_restore_check. The scratch
# database is dropped and recreated; it never touches the live database.

set -euo pipefail

if [ -z "${DATABASE_URL:-}" ]; then
  for f in "${SWARM_SECRETS_FILE:-}" /etc/healix/secrets.env "$HOME/.config/healix/secrets.env"; do
    if [ -n "$f" ] && [ -f "$f" ]; then set -a; . "$f"; set +a; break; fi
  done
fi
[ -n "${DATABASE_URL:-}" ] || { echo "restore: DATABASE_URL is not set" >&2; exit 2; }

PG_BIN="${PG_BIN:-}"
if [ -z "$PG_BIN" ]; then
  if command -v pg_restore >/dev/null 2>&1; then PG_BIN=""
  elif [ -x "$HOME/Applications/Postgres.app/Contents/Versions/19/bin/pg_restore" ]; then
    PG_BIN="$HOME/Applications/Postgres.app/Contents/Versions/19/bin"
  else echo "restore: pg_restore not found (set PG_BIN)" >&2; exit 2
  fi
fi
PSQL="${PG_BIN:+$PG_BIN/}psql"
PG_RESTORE="${PG_BIN:+$PG_BIN/}pg_restore"

BACKUP_DIR="${BACKUP_DIR:-$HOME/.local/share/healix-backups}"
DUMP="${1:-$(ls -1t "$BACKUP_DIR"/*.dump 2>/dev/null | head -1)}"
TARGET="${2:-swarm_restore_check}"
[ -f "$DUMP" ] || { echo "restore: no dump file found in $BACKUP_DIR" >&2; exit 2; }

ADMIN_URL="${DATABASE_URL%/*}/postgres"
TARGET_URL="${DATABASE_URL%/*}/$TARGET"

t0=$(date +%s)
"$PSQL" "$ADMIN_URL" -v ON_ERROR_STOP=1 -q -c "drop database if exists \"$TARGET\" with (force);"
"$PSQL" "$ADMIN_URL" -v ON_ERROR_STOP=1 -q -c "create database \"$TARGET\";"
"$PG_RESTORE" --no-owner --no-privileges -j 2 --dbname="$TARGET_URL" "$DUMP" >/tmp/healix-restore.log 2>&1 || {
  # pg_restore exits non-zero on harmless warnings; check the result below before failing
  grep -qi "error" /tmp/healix-restore.log && { cat /tmp/healix-restore.log >&2; exit 1; } || true
}
tables="$("$PSQL" "$TARGET_URL" -Atc "select count(*) from information_schema.tables where table_schema='public';")"
migrations="$("$PSQL" "$TARGET_URL" -Atc "select count(*) from schema_migrations;" 2>/dev/null || echo 0)"
subjects="$("$PSQL" "$TARGET_URL" -Atc "select count(*) from subjects;" 2>/dev/null || echo 0)"
incidents="$("$PSQL" "$TARGET_URL" -Atc "select count(*) from incidents;" 2>/dev/null || echo 0)"
t1=$(date +%s)
elapsed=$((t1 - t0))

echo "restore: dump $DUMP -> $TARGET"
echo "restore: tables=$tables schema_migrations=$migrations subjects=$subjects incidents=$incidents"
echo "restore: elapsed ${elapsed}s (RTO measurement)"
if [ "$tables" -lt 20 ] || [ "$subjects" -lt 1 ]; then
  echo "restore: VERIFY FAILED (expected the ledger to be intact)" >&2; exit 1
fi
echo "restore: VERIFY OK"

if [ "${KEEP_SCRATCH:-0}" != "1" ]; then
  "$PSQL" "$ADMIN_URL" -v ON_ERROR_STOP=1 -q -c "drop database if exists \"$TARGET\" with (force);"
  echo "restore: scratch database dropped"
fi
