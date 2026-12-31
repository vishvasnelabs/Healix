#!/bin/bash
# Rebuild the production-readiness priorities register v1.1 (Markdown -> HTML -> PDF, A4 landscape).
set -euo pipefail
cd "$(dirname "$0")/.."
NAME="HEALIX-Production-Readiness-Prioritized-Updates-2026-12-26-v1.1"
SK="$HOME/.hermes/skills/software-development/technology-selection-evaluation/scripts/md_report.py"
python3 "$SK" "$NAME.md" "$NAME.html" --title "HEALIX — Production-Readiness Priorities v1.1 (Final Prioritized Update List)"
python3 - "$NAME.html" <<'EOF'
import sys
from pathlib import Path
p = Path(sys.argv[1]); s = p.read_text(encoding="utf-8")
x = "<style>td:first-child strong{white-space:nowrap;}</style>"
if x not in s:
    p.write_text(s.replace("</head>", x + "</head>"), encoding="utf-8")
EOF
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu --no-pdf-header-footer \
  --print-to-pdf="$PWD/$NAME.pdf" "file://$PWD/$NAME.html" 2>/dev/null
echo "built $NAME.pdf"
