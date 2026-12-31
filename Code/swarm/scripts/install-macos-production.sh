#!/bin/sh
# Install and start the Mac-hosted HEALIX production profile (Phase 8, macOS adaptation).
# Native launchd services + local HTTPS reverse proxy; no Docker, no sudo.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
HOME_DIR="${HOME:-/Users/vishvaspatel}"
UID_NUM="$(id -u)"
PROD_ROOT="$HOME_DIR/.local/share/healix-prod/swarm"
LOGDIR="$HOME_DIR/.local/share/healix-prod/logs"
PLIST_SRC="$ROOT/deploy/launchd"
PLIST_DST="$HOME_DIR/Library/LaunchAgents"
PATH_VALUE="$HOME_DIR/.local/node/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
mkdir -p "$LOGDIR" "$PLIST_DST" "$HOME_DIR/.local/share/healix-prod"
chmod 700 "$HOME_DIR/.local/share/healix-prod" "$LOGDIR"
chmod +x "$ROOT"/scripts/macos-*.sh "$ROOT"/scripts/make-macos-tls.sh 2>/dev/null || true

echo "== 0. macOS TCC-safe production app copy =="
# launchd jobs cannot read ~/Desktop under macOS TCC; deploy a copy to ~/.local/share.
for label in api worker tls aux backup ledger hypercare drills; do
  launchctl bootout "gui/$UID_NUM/com.nelabs.healix.$label" >/dev/null 2>&1 || true
done
rsync -a --delete --exclude '.git' --exclude 'node_modules/.cache' --exclude '*.log' "$ROOT/" "$PROD_ROOT/"
chmod +x "$PROD_ROOT"/scripts/*.sh "$PROD_ROOT"/scripts/*.mjs 2>/dev/null || true
ln -sfn "$HOME_DIR/.config/healix" "$PROD_ROOT/.healix-config" 2>/dev/null || true

echo "== 1. secrets and TLS =="
[ -f "$HOME_DIR/.config/healix/secrets.env" ] || { echo "missing ~/.config/healix/secrets.env" >&2; exit 1; }
for k in SWARM_FIREBASE_WEB_API_KEY SWARM_FIREBASE_PROJECT_ID SWARM_OPERATOR_EMAILS; do
  grep -q "^$k=." "$HOME_DIR/.config/healix/secrets.env" || { echo "missing $k in secrets.env (Firebase console auth is fail-closed)" >&2; exit 1; }
done
sh "$ROOT/scripts/check-secret-perms.sh" --fix >/dev/null 2>&1 || true
node "$ROOT/scripts/sync-macos-ui-auth.mjs"
sh "$ROOT/scripts/make-macos-tls.sh"

echo "== 2. dependencies =="
PGBIN="$HOME_DIR/Applications/Postgres.app/Contents/Versions/19/bin"
PGDATA="$HOME_DIR/.local/share/healix-pg/data"
if ! "$PGBIN/pg_isready" -h 127.0.0.1 -p 5432 -q 2>/dev/null; then
  "$PGBIN/pg_ctl" -D "$PGDATA" -l "$HOME_DIR/.local/share/healix-pg/postgres.log" -o "-p 5432 -k /tmp -c listen_addresses=127.0.0.1" start >/dev/null
fi
"$ROOT/scripts/start-temporal.sh" start >/dev/null 2>&1 || echo "warn: temporal start had issues" >&2
"$ROOT/scripts/start-observability.sh" start >/dev/null 2>&1 || echo "warn: observability start had issues" >&2

echo "== 3. stop dev launchers and old agents =="
for f in "$HOME_DIR/.local/share/healix-pg/swarm.pid" "$HOME_DIR/.local/share/healix-pg/worker.pid"; do
  if [ -f "$f" ]; then
    p="$(cat "$f" 2>/dev/null || true)"
    if [ -n "$p" ] && kill -0 "$p" 2>/dev/null; then
      kill "$p" 2>/dev/null || true
      i=0; while kill -0 "$p" 2>/dev/null && [ $i -lt 30 ]; do i=$((i+1)); sleep 0.2; done
      kill -9 "$p" 2>/dev/null || true
    fi
    rm -f "$f"
  fi
done
for label in api worker tls aux backup ledger hypercare drills; do
  launchctl bootout "gui/$UID_NUM/com.nelabs.healix.$label" >/dev/null 2>&1 || true
  i=0; while launchctl print "gui/$UID_NUM/com.nelabs.healix.$label" >/dev/null 2>&1 && [ $i -lt 20 ]; do i=$((i+1)); sleep 0.15; done
  rm -f "$PLIST_DST/com.nelabs.healix.$label.plist"
done

echo "== 4. render and load LaunchAgents =="
render() {
  name="$1"; label="com.nelabs.healix.$name"
  src="$PLIST_SRC/$label.plist.template"; dst="$PLIST_DST/$label.plist"
  sed -e "s#__ROOT__#$PROD_ROOT#g" -e "s#__HOME__#$HOME_DIR#g" -e "s#__LOGDIR__#$LOGDIR#g" -e "s#__PATH__#$PATH_VALUE#g" "$src" > "$dst"
  plutil -lint "$dst" >/dev/null
  chmod 644 "$dst"
}
for name in api worker tls aux backup ledger hypercare drills; do render "$name"; done
for name in api worker tls aux backup ledger hypercare drills; do
  label="com.nelabs.healix.$name"
  launchctl enable "gui/$UID_NUM/$label" >/dev/null 2>&1 || true
  if ! launchctl bootstrap "gui/$UID_NUM" "$PLIST_DST/$label.plist" 2>/dev/null; then
    sleep 0.5
    launchctl bootstrap "gui/$UID_NUM" "$PLIST_DST/$label.plist" 2>/dev/null || true
  fi
done

echo "== 5. wait for health =="
i=0
while [ $i -lt 60 ]; do
  curl -sf -m 2 -o /dev/null http://127.0.0.1:3300/api/health 2>/dev/null && break
  i=$((i+1)); sleep 0.5
done
curl -sf -m 3 http://127.0.0.1:3300/api/health >/dev/null || { echo "API failed to start; log:"; tail -20 "$LOGDIR/api.log"; exit 1; }
curl -sf -m 5 -o /dev/null --noproxy '*' --cacert "$HOME_DIR/.config/healix/tls/ca.pem" --resolve healix.localhost:8443:127.0.0.1 https://healix.localhost:8443/api/health || { echo "TLS proxy failed; log:"; tail -20 "$LOGDIR/tls.log"; exit 1; }
i=0
while [ $i -lt 30 ]; do
  curl -sf -m 3 -o /dev/null http://127.0.0.1:3300/ready 2>/dev/null && break
  i=$((i+1)); sleep 0.5
done
for name in api worker tls aux backup ledger hypercare drills; do
  launchctl print "gui/$UID_NUM/com.nelabs.healix.$name" >/dev/null 2>&1 || { echo "$name LaunchAgent not loaded" >&2; exit 1; }
done
echo "== Mac-hosted production profile is up =="
echo "API local:  http://127.0.0.1:3300 (fail-closed auth)"
echo "HTTPS:      https://healix.localhost:8443 (local CA: ~/.config/healix/tls/ca.pem)"
echo "HTTP redirect: http://127.0.0.1:8080 -> https://healix.localhost:8443"
echo "Logs:       $LOGDIR"
echo "Agents:     com.nelabs.healix.{api,worker,tls,aux,backup,ledger,hypercare,drills}"
