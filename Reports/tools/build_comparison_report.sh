#!/bin/bash
# Rebuild the three-option comparison report (Markdown -> HTML -> PDF, A4 landscape).
# The scorecard section is forced onto a fresh page so the table is never split.
set -euo pipefail
cd "$(dirname "$0")/.."
NAME="HEALIX-Orchestration-Three-Options-Comparison-2026-12-26"
SK="$HOME/.hermes/skills/software-development/technology-selection-evaluation/scripts/md_report.py"
python3 "$SK" "$NAME.md" "$NAME.html" --title "HEALIX — Orchestration Platform Comparison (Temporal OSS · LangGraph.js · DBOS Transact)"
python3 - "$NAME.html" <<'EOF'
import sys
from pathlib import Path
p = Path(sys.argv[1]); s = p.read_text(encoding="utf-8")
if "break-before:page" not in s:
    s = s.replace("</head>", "<style>h2:nth-of-type(5){break-before:page;}</style></head>")
    p.write_text(s, encoding="utf-8")
EOF
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu --no-pdf-header-footer \
  --print-to-pdf="$PWD/$NAME.pdf" "file://$PWD/$NAME.html" 2>/dev/null
echo "built $NAME.pdf"
