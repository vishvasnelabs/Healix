#!/bin/bash
# Rebuild the production-readiness priorities register (Markdown -> HTML -> PDF, A4 landscape).
set -euo pipefail
cd "$(dirname "$0")/.."
NAME="HEALIX-Production-Readiness-Prioritized-Updates-2026-12-26"
SK="$HOME/.hermes/skills/software-development/technology-selection-evaluation/scripts/md_report.py"
python3 "$SK" "$NAME.md" "$NAME.html" --title "HEALIX — Production-Readiness Priorities (Final Prioritized Update List)"
python3 - <<'PY'
from pathlib import Path
import re
h=Path("HEALIX-Production-Readiness-Prioritized-Updates-2026-12-26.html")
s=h.read_text(encoding="utf-8")
x="<style>td:first-child strong{white-space:nowrap;}</style>"
if x not in s:
    h.write_text(s.replace("</head>", x+"</head>"), encoding="utf-8")
PY
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu --no-pdf-header-footer \
  --print-to-pdf="$PWD/$NAME.pdf" "file://$PWD/$NAME.html" 2>/dev/null
echo "built $NAME.pdf"
