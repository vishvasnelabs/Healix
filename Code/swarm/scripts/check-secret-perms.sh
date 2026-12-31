#!/bin/sh
# Verify secret files are not readable by other users (Stage 8.1).
# Checks SWARM_SECRETS_FILE, /etc/healix/secrets.env and ~/.config/healix/secrets.env.
# Accepts mode 600 or 640 (640 only makes sense for /etc/healix/secrets.env root:healix).
# Usage: check-secret-perms.sh [--fix]
set -eu
FIX=0
[ "${1:-}" = "--fix" ] && FIX=1
FILES=""
[ -n "${SWARM_SECRETS_FILE:-}" ] && FILES="$SWARM_SECRETS_FILE"
FILES="$FILES /etc/healix/secrets.env $HOME/.config/healix/secrets.env"
[ -n "${SWARM_EXTRA_SECRET_FILES:-}" ] && FILES="$FILES $SWARM_EXTRA_SECRET_FILES"
bad=0
for f in $FILES; do
  [ -f "$f" ] || continue
  mode=$(stat -f '%Lp' "$f" 2>/dev/null || stat -c '%a' "$f" 2>/dev/null || echo "")
  case "$mode" in
    600|640) ;;
    *)
      if [ "$FIX" = "1" ]; then
        chmod 600 "$f"; echo "fixed permissions: $f (was $mode -> 600)"
      else
        echo "BAD permissions $mode on secret file $f (expected 600, or 640 for /etc/healix/secrets.env)" >&2
        bad=1
      fi
      ;;
  esac
done
[ "$bad" = "0" ] && echo "secret file permissions: OK"
exit "$bad"
