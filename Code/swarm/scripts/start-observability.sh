#!/bin/sh
# Start/stop the native local observability stack (stage 7):
# Prometheus 9095 · Alertmanager 9093 · Tempo 3200 · OTel Collector 4317/4318
# · Grafana 3301 · local on-call webhook sink 3900. No Docker, no SaaS.
set -eu

OBS_DIR="${HEALIX_OBS_DIR:-$HOME/.local/share/healix-observability}"
HERE="$(cd "$(dirname "$0")" && pwd)"
SWARM="$(cd "$HERE/.." && pwd)"
REPO="$(cd "$SWARM/.." && pwd)"
BIN="$OBS_DIR/bin"
RUN="$OBS_DIR/run"
LOGS="$OBS_DIR/logs"
CFG="$OBS_DIR/config"
mkdir -p "$RUN" "$LOGS" "$OBS_DIR"/data/{prometheus,alertmanager,tempo,grafana,tempo/traces,tempo/wal}

[ -x "$BIN/prometheus" ] || { echo "run scripts/observability-setup.sh first"; exit 1; }
[ -f "$CFG/tempo.yaml" ] || "$SWARM/scripts/observability-setup.sh" >/dev/null

stop_one() {
  f="$RUN/$1.pid"
  if [ -f "$f" ]; then
    p="$(cat "$f" 2>/dev/null || true)"
    if [ -n "$p" ] && kill -0 "$p" 2>/dev/null; then
      kill "$p" 2>/dev/null || true
      i=0
      while [ "$i" -lt 40 ] && kill -0 "$p" 2>/dev/null; do sleep 0.25; i=$((i+1)); done
      kill -9 "$p" 2>/dev/null || true
    fi
    rm -f "$f"
  fi
}
wait_http() { # url label
  i=0
  while [ "$i" -lt 60 ]; do
    if curl -fsS -o /dev/null --max-time 1 "$1" 2>/dev/null; then return 0; fi
    sleep 0.5; i=$((i+1))
  done
  echo "$2 did not become healthy ($1) — see $LOGS/$2.log" >&2
  return 1
}

if [ "${1:-start}" = "stop" ] || [ "${1:-start}" = "restart" ]; then
  for n in grafana prometheus alertmanager otelcol tempo oncall; do stop_one "$n"; done
  sleep 1
  [ "${1:-start}" = "stop" ] && { echo "observability stopped"; exit 0; }
fi

if [ "${1:-start}" = "status" ]; then
  for n in grafana prometheus alertmanager otelcol tempo oncall; do
    f="$RUN/$n.pid"
    if [ -f "$f" ] && kill -0 "$(cat "$f")" 2>/dev/null; then echo "$n: running (pid $(cat "$f"))"; else echo "$n: stopped"; fi
  done
  printf "prometheus: "; curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:9095/-/healthy || true
  printf "alertmanager: "; curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:9093/-/ready || true
  printf "tempo: "; curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3200/ready || true
  printf "otelcol: "; curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:13133/ || true
  printf "grafana: "; curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3301/api/health || true
  exit 0
fi

start_bg() { # name cmd...
  name="$1"; shift
  nohup "$@" >> "$LOGS/$name.log" 2>&1 &
  echo $! > "$RUN/$name.pid"
  sleep 0.4
}

# 1. local on-call sink (dev stand-in for the agreed channel)
if ! ( [ -f "$RUN/oncall.pid" ] && kill -0 "$(cat "$RUN/oncall.pid")" 2>/dev/null ); then
  ( cd "$SWARM" && start_bg oncall node scripts/oncall-sink.mjs )
fi
# 2. Tempo
if ! ( [ -f "$RUN/tempo.pid" ] && kill -0 "$(cat "$RUN/tempo.pid")" 2>/dev/null ); then
  start_bg tempo "$BIN/tempo" -config.file="$CFG/tempo.yaml"
fi
# 3. OTel Collector
if ! ( [ -f "$RUN/otelcol.pid" ] && kill -0 "$(cat "$RUN/otelcol.pid")" 2>/dev/null ); then
  start_bg otelcol "$BIN/otelcol-contrib" --config="$SWARM/deploy/observability/otel-collector.yaml"
fi
# 4. Alertmanager
if ! ( [ -f "$RUN/alertmanager.pid" ] && kill -0 "$(cat "$RUN/alertmanager.pid")" 2>/dev/null ); then
  start_bg alertmanager "$BIN/alertmanager" --config.file="$SWARM/deploy/observability/alertmanager.yml" \
    --storage.path="$OBS_DIR/data/alertmanager" --web.listen-address=127.0.0.1:9093 \
    --cluster.listen-address=127.0.0.1:9094
fi
# 5. Prometheus
if ! ( [ -f "$RUN/prometheus.pid" ] && kill -0 "$(cat "$RUN/prometheus.pid")" 2>/dev/null ); then
  start_bg prometheus "$BIN/prometheus" --config.file="$SWARM/deploy/observability/prometheus.yml" \
    --storage.tsdb.path="$OBS_DIR/data/prometheus" --web.listen-address=127.0.0.1:9095 \
    --web.enable-lifecycle --storage.tsdb.retention.time=30d
fi
# 6. Grafana
if ! ( [ -f "$RUN/grafana.pid" ] && kill -0 "$(cat "$RUN/grafana.pid")" 2>/dev/null ); then
  [ -x "$OBS_DIR/grafana/bin/grafana" ] || { echo "grafana binary missing — run scripts/observability-setup.sh"; exit 1; }
  GF_PASSWORD="$(cat "$OBS_DIR/grafana-admin.txt")"
  (
    cd "$SWARM"
    GF_SECURITY_ADMIN_USER=admin GF_SECURITY_ADMIN_PASSWORD="$GF_PASSWORD" \
    GF_PATHS_DATA="$OBS_DIR/data/grafana" GF_PATHS_LOGS="$LOGS/grafana-internal" \
    GF_PATHS_PLUGINS="$OBS_DIR/data/grafana/plugins" GF_PATHS_PROVISIONING="$CFG/grafana/provisioning" \
    nohup "$OBS_DIR/grafana/bin/grafana" server --homepath "$OBS_DIR/grafana" --config "$SWARM/deploy/observability/grafana.ini" >> "$LOGS/grafana.log" 2>&1 &
    echo $! > "$RUN/grafana.pid"
  )
fi

# Wait for the dependency chain so callers get a ready stack.
wait_http http://127.0.0.1:3900/health oncall || true
wait_http http://127.0.0.1:3200/ready tempo || true
wait_http http://127.0.0.1:13133/ otelcol || true
wait_http http://127.0.0.1:9093/-/ready alertmanager || true
wait_http http://127.0.0.1:9095/-/healthy prometheus || true
wait_http http://127.0.0.1:3301/api/health grafana || true
echo "observability ready — run '$0 status' for ports"
