#!/usr/bin/env bash
# HEALIX backup · nightly logical dump of the ledger and both Temporal databases
# (HX-07). One dump per database per run; keeps the newest BACKUP_KEEP files.
#
#   DATABASE_URL   connection string for the database to dump (swarm_local);
#                  if unset it is read from the secret file (/etc/healix/secrets.env
#                  or ~/.config/healix/secrets.env)
#   BACKUP_DIR     destination (default: ~/.local/share/healix-backups)
#   BACKUP_DBS     comma-separated databases to dump (default:
#                  DATABASE_URL's database, temporal, temporal_visibility — missing
#                  ones are skipped with a note)
#   BACKUP_KEEP    number of dumps to keep per database (default 14)

set -euo pipefail

SECRETS_FILE="${SWARM_SECRETS_FILE:-}"
if [ -z "${DATABASE_URL:-}" ]; then
  for f in "$SECRETS_FILE" /etc/healix/secrets.env "$HOME/.config/healix/secrets.env"; do
    if [ -n "$f" ] && [ -f "$f" ]; then
      set -a; . "$f"; set +a
      break
    fi
  done
fi
[ -n "${DATABASE_URL:-}" ] || { echo "backup: DATABASE_URL is not set" >&2; exit 2; }

PG_BIN="${PG_BIN:-}"
if [ -z "$PG_BIN" ]; then
  if command -v pg_dump >/dev/null 2>&1; then PG_BIN=""
  elif [ -x "$HOME/Applications/Postgres.app/Contents/Versions/19/bin/pg_dump" ]; then
    PG_BIN="$HOME/Applications/Postgres.app/Contents/Versions/19/bin"
  else echo "backup: pg_dump not found (set PG_BIN)" >&2; exit 2
  fi
fi
PG_DUMP="${PG_BIN:+$PG_BIN/}pg_dump"

BACKUP_DIR="${BACKUP_DIR:-$HOME/.local/share/healix-backups}"
BACKUP_KEEP="${BACKUP_KEEP:-14}"
mkdir -p "$BACKUP_DIR"; chmod 700 "$BACKUP_DIR"

base_db="$(printf '%s' "$DATABASE_URL" | sed -E 's#^.*/([^/?]+)(\?.*)?$#\1#')"
DBS="${BACKUP_DBS:-${base_db},temporal,temporal_visibility}"
prefix_url="${DATABASE_URL%/*}"

stamp="$(date +%Y%m%d-%H%M%S)"
for db in $(printf '%s' "$DBS" | tr ',' ' '); do
  url="$prefix_url/$db"
  out="$BACKUP_DIR/${db}-${stamp}.dump"
  if ! "$PG_DUMP" --dbname="$url" -Fc --no-owner --no-privileges -f "$out" 2>/tmp/healix-backup-err.$$; then
    if grep -q "does not exist" /tmp/healix-backup-err.$$; then
      echo "backup: database $db not present on this cluster — skipped"
      rm -f "$out"
      continue
    fi
    cat /tmp/healix-backup-err.$$ >&2; echo "backup: $db failed" >&2; exit 1
  fi
  rm -f /tmp/healix-backup-err.$$
  chmod 600 "$out"
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$out" > "$out.sha256";
  else shasum -a 256 "$out" > "$out.sha256"; fi
  echo "backup: $db -> $out ($(du -h "$out" | cut -f1), sha256 recorded)"
  # prune older dumps for this database
  ls -1t "$BACKUP_DIR/${db}-"*.dump 2>/dev/null | tail -n +$((BACKUP_KEEP + 1)) | while read -r old; do
    rm -f "$old" "$old.sha256"
  done
done
echo "backup: done ($(date +%Y-%m-%dT%H:%M:%S%z))"
