#!/bin/bash
# Rebuild the production platform assessment report (Markdown -> HTML -> PDF, A4 landscape).
# Keeps ASCII diagrams (pre blocks) and their headings whole across pages.
set -euo pipefail
cd "$(dirname "$0")/.."
NAME="HEALIX-Production-Platform-Assessment-2026-12-26"
SK="$HOME/.hermes/skills/software-development/technology-selection-evaluation/scripts/md_report.py"
python3 "$SK" "$NAME.md" "$NAME.html" --title "HEALIX — Production Platform Assessment (Components, Stack & Phased Roadmap)"
python3 - "$NAME.html" <<'EOF'
import sys
from pathlib import Path
p = Path(sys.argv[1]); s = p.read_text(encoding="utf-8")
extra = "<style>pre{break-inside:avoid;}</style>"
if extra not in s:
    s = s.replace("</head>", extra + "</head>")
    p.write_text(s, encoding="utf-8")
EOF
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu --no-pdf-header-footer \
  --print-to-pdf="$PWD/$NAME.pdf" "file://$PWD/$NAME.html" 2>/dev/null
echo "built $NAME.pdf"
