#!/usr/bin/env bash
# Stage 4.1 · prepare the PostgreSQL side of Temporal and the server/UI config.
# Idempotent: creates roles/databases only when missing, initialises the schema
# only when absent, and re-renders the config files.
#
#   TEMPORAL_ADMIN_URL   superuser URL of the target cluster
#                        (default postgres://healix@127.0.0.1:5432/postgres)
#   TEMPORAL_BIN_DIR     directory holding temporal-sql-tool (default
#                        ~/.local/share/healix-temporal/bin)
#   TEMPORAL_DB_HOST/PORT default 127.0.0.1:5432
#   TEMPORAL_DB_PASSWORD / TEMPORAL_VIS_DB_PASSWORD  for non-trust clusters
#   PG_BIN               directory holding psql (auto-detected)

set -euo pipefail

TEMPORAL_VERSION="1.33.0"
TEMPORAL_SCHEMA_TEMPORAL="1.19"
TEMPORAL_SCHEMA_VISIBILITY="1.15"

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
BIN_DIR="${TEMPORAL_BIN_DIR:-$HOME/.local/share/healix-temporal/bin}"
ADMIN_URL="${TEMPORAL_ADMIN_URL:-postgres://healix@127.0.0.1:5432/postgres}"
DB_HOST="${TEMPORAL_DB_HOST:-127.0.0.1}"
DB_PORT="${TEMPORAL_DB_PORT:-5432}"
DB_USER="${TEMPORAL_DB_USER:-healix_temporal}"
VIS_USER="${TEMPORAL_VIS_DB_USER:-healix_temporal_vis}"
DB_PW="${TEMPORAL_DB_PASSWORD:-}"
VIS_PW="${TEMPORAL_VIS_DB_PASSWORD:-}"

if [ -z "${PG_BIN:-}" ]; then
  if [ -x "$HOME/Applications/Postgres.app/Contents/Versions/19/bin/psql" ]; then
    PG_BIN="$HOME/Applications/Postgres.app/Contents/Versions/19/bin"
  else PG_BIN=""
  fi
fi
PSQL="${PG_BIN:+$PG_BIN/}psql"
[ -x "${BIN_DIR}/temporal-sql-tool" ] || { echo "temporal-setup: temporal-sql-tool not in ${BIN_DIR}" >&2; exit 2; }
[ -x "${BIN_DIR}/temporal-server" ] || { echo "temporal-setup: temporal-server not in ${BIN_DIR}" >&2; exit 2; }

got="$("${BIN_DIR}/temporal-server" --version | awk '{print $3}')"
[ "$got" = "$TEMPORAL_VERSION" ] || { echo "temporal-setup: pinned server is ${TEMPORAL_VERSION}, found ${got}" >&2; exit 1; }
echo "temporal-setup: temporal-server ${got} (pinned)"

# 1 · roles (dedicated, login-only; passwords are set by the operator on real clusters)
"$PSQL" "$ADMIN_URL" -v ON_ERROR_STOP=1 -q <<SQL
do \$\$ begin
  if not exists (select 1 from pg_roles where rolname = '${DB_USER}') then
    create role ${DB_USER} login;
  end if;
  if not exists (select 1 from pg_roles where rolname = '${VIS_USER}') then
    create role ${VIS_USER} login;
  end if;
end \$\$;
SQL
echo "temporal-setup: roles ${DB_USER}, ${VIS_USER} present"

# 2 · databases, one owner each (CREATE DATABASE cannot run inside a DO block)
for pair in "temporal:${DB_USER}" "temporal_visibility:${VIS_USER}"; do
  db="${pair%%:*}"; owner="${pair##*:}"
  exists="$("$PSQL" "$ADMIN_URL" -Atc "select 1 from pg_database where datname='${db}'")"
  if [ "$exists" != "1" ]; then
    "$PSQL" "$ADMIN_URL" -v ON_ERROR_STOP=1 -q -c "create database ${db} owner ${owner};"
    echo "temporal-setup: created database ${db} owner ${owner}"
  else
    echo "temporal-setup: database ${db} already present"
  fi
done

# 3 · schema (embedded Temporal schema; version pinned to the server release)
schema_ready() {
  local url="$1"
  "$PSQL" "$url" -Atc "select coalesce((select curr_version from schema_version limit 1), '')" 2>/dev/null || true
}

TEMPORAL_DB_URL="${ADMIN_URL%/*}/temporal"
VIS_DB_URL="${ADMIN_URL%/*}/temporal_visibility"

v="$(schema_ready "$TEMPORAL_DB_URL")"
if [ "$v" != "$TEMPORAL_SCHEMA_TEMPORAL" ]; then
  echo "temporal-setup: initialising temporal schema at ${TEMPORAL_SCHEMA_TEMPORAL} (found '${v:-none}')"
  "${BIN_DIR}/temporal-sql-tool" --plugin postgres12 --ep "$DB_HOST" -p "$DB_PORT" -u "$DB_USER" --pw "$DB_PW" --db temporal \
    setup-schema --schema-name postgresql/v12/temporal --version "$TEMPORAL_SCHEMA_TEMPORAL" >/dev/null 2>&1 || {
      # stored config may require password auth; surface a useful hint
      echo "temporal-setup: schema setup failed for temporal (check role password/auth)" >&2; exit 1; }
else
  echo "temporal-setup: temporal schema already at ${v}"
fi

v="$(schema_ready "$VIS_DB_URL")"
if [ "$v" != "$TEMPORAL_SCHEMA_VISIBILITY" ]; then
  echo "temporal-setup: initialising visibility schema at ${TEMPORAL_SCHEMA_VISIBILITY} (found '${v:-none}')"
  "${BIN_DIR}/temporal-sql-tool" --plugin postgres12 --ep "$DB_HOST" -p "$DB_PORT" -u "$VIS_USER" --pw "$VIS_PW" --db temporal_visibility \
    setup-schema --schema-name postgresql/v12/visibility --version "$TEMPORAL_SCHEMA_VISIBILITY" >/dev/null 2>&1 || {
      echo "temporal-setup: schema setup failed for temporal_visibility (check role password/auth)" >&2; exit 1; }
else
  echo "temporal-setup: visibility schema already at ${v}"
fi

t="$(schema_ready "$TEMPORAL_DB_URL" 2>/dev/null || true)"
[ "$t" = "$TEMPORAL_SCHEMA_TEMPORAL" ] || { echo "temporal-setup: temporal schema version is '${t:-none}', expected ${TEMPORAL_SCHEMA_TEMPORAL}" >&2; exit 1; }
v="$(schema_ready "$VIS_DB_URL" 2>/dev/null || true)"
[ "$v" = "$TEMPORAL_SCHEMA_VISIBILITY" ] || { echo "temporal-setup: visibility schema version is '${v:-none}', expected ${TEMPORAL_SCHEMA_VISIBILITY}" >&2; exit 1; }

# 4 · config files (server + UI), 512 shards fixed at first start
node "$ROOT/scripts/temporal-config.mjs"

echo "temporal-setup: OK — schema temporal=${TEMPORAL_SCHEMA_TEMPORAL}, visibility=${TEMPORAL_SCHEMA_VISIBILITY}"
