#!/bin/sh
# Stage 9.5 recurring soak/chaos/restore/failover drill runner.
# Local/staging only; refuses production env via acceptance scripts' local guard.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${HEALIX_DRILL_OUT:-$HOME/.local/share/healix-drills}"
mkdir -p "$OUT"
STAMP="$(date +%Y%m%d-%H%M%S)"
fail=0
cd "$ROOT"
run_step() {
  name="$1"; shift
  log="$OUT/${name}-${STAMP}.log"
  echo "== drill: $name =="
  if "$@" > "$log" 2>&1; then
    echo "PASS $name ($(tail -1 "$log" | cut -c1-160))"
  else
    echo "FAIL $name (see $log)"
    tail -8 "$log" | sed 's/^/  /'
    fail=1
  fi
}
run_step reliability node scripts/acceptance-reliability.mjs
run_step restore node scripts/restore-drill.mjs
run_step failover node scripts/acceptance-failover.mjs
run_step side-effects node scripts/acceptance-side-effects.mjs
run_step provider-failure node scripts/acceptance-provider-failure.mjs
printf '{"at":"%s","fail":%s,"out":"%s"}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$fail" "$OUT" >> "$OUT/history.jsonl"
echo "drills $( [ "$fail" = 0 ] && echo PASS || echo FAIL ) at $STAMP · logs $OUT"
exit "$fail"
