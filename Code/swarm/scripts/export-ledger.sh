#!/usr/bin/env bash
# Nightly export of the append-only HEALIX ledger (Stage 8.1).
# Tables: incident_steps, console_audit, llm_calls.
# Writes an encrypted-at-rest? no: compressed, mode-600 dump + sha256 locally,
# then copies to the off-host destination when OFFSITE_BACKUP_RSYNC is set.
# Production requires an off-host destination: REQUIRE_OFFSITE=1 fails if unset.
# Exit codes: 0 ok, 2 no DATABASE_URL, 3 off-host destination missing when required, 1 dump failure.
set -euo pipefail

SECRETS_FILE="${SWARM_SECRETS_FILE:-}"
if [ -z "${DATABASE_URL:-}" ]; then
  for f in "$SECRETS_FILE" /etc/healix/secrets.env "$HOME/.config/healix/secrets.env"; do
    if [ -n "$f" ] && [ -f "$f" ]; then set -a; . "$f"; set +a; break; fi
  done
fi
[ -n "${DATABASE_URL:-}" ] || { echo "ledger-export: DATABASE_URL is not set" >&2; exit 2; }

PG_BIN="${PG_BIN:-}"
if [ -z "$PG_BIN" ]; then
  if command -v pg_dump >/dev/null 2>&1; then PG_BIN=""
  elif [ -x "$HOME/Applications/Postgres.app/Contents/Versions/19/bin/pg_dump" ]; then
    PG_BIN="$HOME/Applications/Postgres.app/Contents/Versions/19/bin"
  else echo "ledger-export: pg_dump not found (set PG_BIN)" >&2; exit 2
  fi
fi
PG_DUMP="${PG_BIN:+$PG_BIN/}pg_dump"

OUT_DIR="${LEDGER_EXPORT_DIR:-$HOME/.local/share/healix-ledger-exports}"
KEEP="${LEDGER_EXPORT_KEEP:-30}"
mkdir -p "$OUT_DIR"; chmod 700 "$OUT_DIR"
stamp="$(date +%Y%m%d-%H%M%S)"
out="$OUT_DIR/ledger-${stamp}.sql.gz"
tmp="$out.tmp.$$"

"$PG_DUMP" --dbname="$DATABASE_URL" --data-only --no-owner --no-privileges \
  --table=public.incident_steps --table=public.console_audit --table=public.llm_calls \
  | gzip -9 > "$tmp"
mv "$tmp" "$out"
chmod 600 "$out"
if command -v sha256sum >/dev/null 2>&1; then sha256sum "$out" > "$out.sha256"; else shasum -a 256 "$out" > "$out.sha256"; fi
chmod 600 "$out.sha256"
echo "ledger-export: wrote $out ($(du -h "$out" | cut -f1), sha256 recorded)"

offsite_ok=1
if [ -n "${OFFSITE_BACKUP_RSYNC:-}" ]; then
  mkdir -p "$OFFSITE_BACKUP_RSYNC" 2>/dev/null || true
  if ! rsync -a "$out" "$out.sha256" "$OFFSITE_BACKUP_RSYNC/"; then
    echo "ledger-export: off-host copy failed to $OFFSITE_BACKUP_RSYNC" >&2
    offsite_ok=0
  else
    echo "ledger-export: copied to off-host destination $OFFSITE_BACKUP_RSYNC"
  fi
else
  if [ "${REQUIRE_OFFSITE:-0}" = "1" ]; then
    echo "ledger-export: REQUIRE_OFFSITE=1 but OFFSITE_BACKUP_RSYNC is not configured (open item O5)" >&2
    offsite_ok=0
  else
    echo "ledger-export: local-only (OFFSITE_BACKUP_RSYNC not configured)" >&2
  fi
fi

ls -1t "$OUT_DIR"/ledger-*.sql.gz 2>/dev/null | tail -n +$((KEEP + 1)) | while read -r old; do
  rm -f "$old" "$old.sha256"
done

[ "$offsite_ok" = "1" ] || exit 3
echo "ledger-export: done"
