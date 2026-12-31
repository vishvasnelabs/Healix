#!/bin/sh
# Native observability setup (stage 7) — downloads pinned binaries into
# ~/.local/share/healix-observability and renders local runtime configs.
# No Docker, no SaaS. Production runs the same binaries under systemd with
# /opt/healix/observability/bin and /etc/healix/observability.
set -eu

OBS_DIR="${HEALIX_OBS_DIR:-$HOME/.local/share/healix-observability}"
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/.." && pwd)"
DL="$OBS_DIR/dl"
BIN="$OBS_DIR/bin"
mkdir -p "$OBS_DIR"/{bin,dl,config,run,logs} "$OBS_DIR"/data/{prometheus,alertmanager,tempo,grafana,tempo/traces,tempo/wal}

PROM_VERSION="3.17.0"; AM_VERSION="0.35.1"; TEMPO_VERSION="3.1.2"; OTEL_VERSION="0.167.0"; GRAFANA_VERSION="13.4.1"

fetch_tar() { # name url
  if [ -f "$DL/$1" ] && [ "$(wc -c < "$DL/$1")" -gt 1000000 ]; then return 0; fi
  echo "downloading $1"
  curl -sSL --retry 5 --fail -o "$DL/$1" "$2"
}

if [ ! -x "$BIN/prometheus" ] || [ ! -x "$BIN/promtool" ]; then
  fetch_tar prometheus.tar.gz "https://github.com/prometheus/prometheus/releases/download/v${PROM_VERSION}/prometheus-${PROM_VERSION}.darwin-arm64.tar.gz"
  tar -xzf "$DL/prometheus.tar.gz" -C "$DL"
  cp "$DL/prometheus-${PROM_VERSION}.darwin-arm64/prometheus" "$BIN/"
  cp "$DL/prometheus-${PROM_VERSION}.darwin-arm64/promtool" "$BIN/"
fi
if [ ! -x "$BIN/alertmanager" ]; then
  fetch_tar alertmanager.tar.gz "https://github.com/prometheus/alertmanager/releases/download/v${AM_VERSION}/alertmanager-${AM_VERSION}.darwin-arm64.tar.gz"
  tar -xzf "$DL/alertmanager.tar.gz" -C "$DL"
  cp "$DL/alertmanager-${AM_VERSION}.darwin-arm64/alertmanager" "$BIN/"
  cp "$DL/alertmanager-${AM_VERSION}.darwin-arm64/amtool" "$BIN/"
fi
if [ ! -x "$BIN/tempo" ]; then
  fetch_tar tempo.tar.gz "https://github.com/grafana/tempo/releases/download/v${TEMPO_VERSION}/tempo_${TEMPO_VERSION}_darwin_arm64.tar.gz"
  tar -xzf "$DL/tempo.tar.gz" -C "$DL"
  cp "$DL/tempo" "$BIN/tempo"
fi
if [ ! -x "$BIN/otelcol-contrib" ]; then
  fetch_tar otelcol-contrib.tar.gz "https://github.com/open-telemetry/opentelemetry-collector-releases/releases/download/v${OTEL_VERSION}/otelcol-contrib_${OTEL_VERSION}_darwin_arm64.tar.gz"
  tar -xzf "$DL/otelcol-contrib.tar.gz" -C "$DL"
  cp "$DL/otelcol-contrib" "$BIN/otelcol-contrib"
fi
if [ ! -x "$BIN/grafana" ] && [ ! -x "$OBS_DIR/grafana/bin/grafana" ]; then
  fetch_tar grafana.tar.gz "https://dl.grafana.com/oss/release/grafana-${GRAFANA_VERSION}.darwin-arm64.tar.gz"
  tar -xzf "$DL/grafana.tar.gz" -C "$OBS_DIR/dl"
  GD="$(ls -d "$OBS_DIR/dl"/grafana-${GRAFANA_VERSION}* "$OBS_DIR/dl"/grafana-v${GRAFANA_VERSION}* 2>/dev/null | head -1 || true)"
  [ -n "$GD" ] || GD="$OBS_DIR/dl/grafana-${GRAFANA_VERSION}"
  ln -sfn "$GD" "$OBS_DIR/grafana"
fi
[ -e "$OBS_DIR/grafana/bin/grafana" ] || {
  GD="$(ls -d "$OBS_DIR/dl"/grafana-${GRAFANA_VERSION}* 2>/dev/null | head -1)"
  ln -sfn "$GD" "$OBS_DIR/grafana"
}

# Tempo local paths
sed "s|__OBS_DIR__|$OBS_DIR|g" "$REPO/deploy/observability/tempo.yaml" > "$OBS_DIR/config/tempo.yaml"

# Grafana provisioning with absolute dashboard path
mkdir -p "$OBS_DIR/config/grafana/provisioning/datasources" "$OBS_DIR/config/grafana/provisioning/dashboards"
cp "$REPO/deploy/observability/grafana/provisioning/datasources/datasources.yml" "$OBS_DIR/config/grafana/provisioning/datasources/datasources.yml"
sed "s|__REPO_DIR__|$REPO|g" "$REPO/deploy/observability/grafana/provisioning/dashboards/dashboards.yml" > "$OBS_DIR/config/grafana/provisioning/dashboards/dashboards.yml"

# Local Grafana admin password (never committed; mode 600)
if [ ! -f "$OBS_DIR/grafana-admin.txt" ]; then
  umask 077
  openssl rand -base64 18 > "$OBS_DIR/grafana-admin.txt"
  chmod 600 "$OBS_DIR/grafana-admin.txt"
fi
chmod 600 "$OBS_DIR/grafana-admin.txt" 2>/dev/null || true

echo "observability binaries ready in $BIN"
