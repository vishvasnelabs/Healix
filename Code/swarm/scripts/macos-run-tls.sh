#!/bin/sh
# LaunchAgent: local HTTPS reverse proxy (8443) + HTTP redirect (8080).
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export HEALIX_TLS_CERT="${HEALIX_TLS_CERT:-$HOME/.config/healix/tls/fullchain.pem}"
export HEALIX_TLS_KEY="${HEALIX_TLS_KEY:-$HOME/.config/healix/tls/privkey.pem}"
export HEALIX_TLS_PORT="${HEALIX_TLS_PORT:-8443}"
export HEALIX_HTTP_PORT="${HEALIX_HTTP_PORT:-8080}"
export HEALIX_UPSTREAM_HOST="${HEALIX_UPSTREAM_HOST:-127.0.0.1}"
export HEALIX_UPSTREAM_PORT="${HEALIX_UPSTREAM_PORT:-3300}"
cd "$ROOT"
exec node scripts/macos-tls-proxy.mjs
