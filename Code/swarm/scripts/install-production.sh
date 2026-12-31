#!/usr/bin/env bash
# HEALIX production installer (single Linux host, native services, no containers).
#
# Prerequisites on the host (checked by this script, not installed by it):
#   - Linux x86_64/arm64, systemd, root
#   - Node 24 LTS + npm, PostgreSQL 19 running on 127.0.0.1:5432
#   - Temporal binaries in /opt/healix/temporal/bin/
#   - Observability binaries in /opt/healix/observability/bin/
#   - nginx with TLS certificate/key already issued for HEALIX_DOMAIN
#   - /etc/healix/secrets.env populated from deploy/healix-secrets.env.example (mode 640 root:healix)
#
# Usage:
#   sudo HEALIX_DOMAIN=healix.example.com \
#        HEALIX_TLS_CERT=/etc/letsencrypt/live/healix.example.com/fullchain.pem \
#        HEALIX_TLS_KEY=/etc/letsencrypt/live/healix.example.com/privkey.pem \
#        bash scripts/install-production.sh
#
# Environment:
#   HEALIX_APP_DIR=/opt/healix/swarm (default), HEALIX_SKIP_NGINX=0 (set 1 only for a pre-proxied host)
set -euo pipefail

APP_DIR="${HEALIX_APP_DIR:-/opt/healix/swarm}"
ETC_DIR="/etc/healix"
SECRETS_FILE="$ETC_DIR/secrets.env"
DOMAIN="${HEALIX_DOMAIN:-}"
TLS_CERT="${HEALIX_TLS_CERT:-}"
TLS_KEY="${HEALIX_TLS_KEY:-}"
SKIP_NGINX="${HEALIX_SKIP_NGINX:-0}"

die() { echo "install-production: $*" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || die "required command not found: $1"; }

[ "$(id -u)" = "0" ] || die "run as root"
[ "$(uname -s)" = "Linux" ] || die "production install must run on Linux"
need systemctl; need node; need npm; need psql; need nginx; need rsync; need tar
node -e "const v=Number(process.versions.node.split('.')[0]); process.exit(v>=24?0:1)" || die "Node 24 LTS or newer is required"
[ -d /opt/healix/temporal/bin ] || die "Temporal binaries missing at /opt/healix/temporal/bin"
[ -d /opt/healix/observability/bin ] || die "Observability binaries missing at /opt/healix/observability/bin"
[ -f package.json ] && [ -f package-lock.json ] || die "run from the HEALIX swarm checkout"
[ -f "$SECRETS_FILE" ] || die "create $SECRETS_FILE from deploy/healix-secrets.env.example (mode 640 root:healix)"
if grep -q '\*\*\*' "$SECRETS_FILE"; then die "$SECRETS_FILE still contains *** placeholders"; fi
for k in SWARM_FIREBASE_WEB_API_KEY SWARM_FIREBASE_PROJECT_ID SWARM_OPERATOR_EMAILS; do
  if ! grep -q "^$k=.\\+" "$SECRETS_FILE" || grep -q "^$k=\*\*\*" "$SECRETS_FILE"; then
    die "$k must be set (Firebase console auth is fail-closed)"
  fi
done

getent group healix >/dev/null || groupadd --system healix
id -u healix >/dev/null 2>&1 || useradd --system --gid healix --home-dir /var/lib/healix --shell /usr/sbin/nologin healix
install -d -m 755 /opt/healix
install -d -m 750 -o root -g healix "$ETC_DIR"
install -d -m 750 -o healix -g healix /var/log/healix /var/backups/healix /var/lib/healix /var/lib/healix-observability
chmod 640 "$SECRETS_FILE"; chown root:healix "$SECRETS_FILE"

# Application tree (keep secrets, data and node_modules out of the sync).
install -d -m 755 "$APP_DIR"
rsync -a --delete \
  --exclude '.git' --exclude 'node_modules' --exclude 'coverage' --exclude '.env*' \
  --exclude 'Staging' --exclude 'Reports' --exclude '*.log' \
  ./ "$APP_DIR/"
cd "$APP_DIR"
npm ci --omit=dev

# Apply tracked migrations exactly once (checksum enforced by migrate.mjs).
set -a; . "$SECRETS_FILE"; set +a
pg_isready -h 127.0.0.1 -p 5432 >/dev/null || die "PostgreSQL is not ready on 127.0.0.1:5432"
node scripts/migrate.mjs --status
node scripts/migrate.mjs

# Versioned systemd units: core, backup, ledger and observability.
install -m 644 deploy/systemd/healix-*.service deploy/systemd/healix-*.timer /etc/systemd/system/
install -m 644 deploy/systemd/observability/healix-*.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now healix-temporal.service healix-api.service healix-worker.service
systemctl enable --now healix-prometheus.service healix-alertmanager.service healix-tempo.service healix-otelcol.service healix-grafana.service
systemctl enable --now healix-backup.timer healix-ledger-export.timer

# TLS reverse proxy with HSTS, upstream deliberately bound to loopback.
if [ "$SKIP_NGINX" != "1" ]; then
  [ -n "$DOMAIN" ] || die "HEALIX_DOMAIN is required unless HEALIX_SKIP_NGINX=1"
  [ -r "$TLS_CERT" ] && [ -r "$TLS_KEY" ] || die "TLS certificate/key not readable (HEALIX_TLS_CERT / HEALIX_TLS_KEY)"
  sed -e "s|__DOMAIN__|$DOMAIN|g" -e "s|__TLS_CERT__|$TLS_CERT|g" -e "s|__TLS_KEY__|$TLS_KEY|g" \
    deploy/nginx/healix.conf.template > /etc/nginx/sites-available/healix.conf
  ln -sfn /etc/nginx/sites-available/healix.conf /etc/nginx/sites-enabled/healix.conf
  nginx -t
  systemctl reload nginx
fi

# Readiness: internal loopback + public TLS proxy if nginx is in front.
for i in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:3300/ready >/dev/null 2>&1; then break; fi
  sleep 1
done
curl -fsS http://127.0.0.1:3300/ready >/dev/null || die "HEALIX local /ready failed"
[ "$SKIP_NGINX" = "1" ] || curl -fsS "https://$DOMAIN/ready" >/dev/null || die "HEALIX public /ready failed"
echo "install-production: HEALIX ready (local loopback; public TLS $( [ "$SKIP_NGINX" = "1" ] && echo skipped || echo "$DOMAIN" ))"
