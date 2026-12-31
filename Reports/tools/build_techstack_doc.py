#!/usr/bin/env python3
"""Build the HEALIX Project Summary & Technology Stack document.

Markdown -> styled HTML (A4 portrait, navy/blue palette modelled on the
reference 'AI Voice Tech Stack' document) -> Chrome print to PDF ->
footer stamped on every page ("HEALIX · Project Summary and Technology Stack"
+ "Page X of Y") with PyMuPDF.
"""
import importlib.util
import json
import subprocess
import sys
from pathlib import Path

import fitz  # PyMuPDF

HERE = Path(__file__).resolve().parent
REPORTS = HERE.parent
NAME = "HEALIX-Technology-Stack-2026-12-26"
MD = REPORTS / f"{NAME}.md"
HTML = REPORTS / f"{NAME}.html"
PDF = REPORTS / f"{NAME}.pdf"
TITLE = "HEALIX – Self-Healing AI Swarm: Project Summary and Technology Stack"
FOOTER_LEFT = "HEALIX · Project Summary and Technology Stack"

SKILL_MD = Path.home() / ".hermes/skills/software-development/technology-selection-evaluation/scripts/md_report.py"


def load_convert():
    spec = importlib.util.spec_from_file_location("md_report_ref", SKILL_MD)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.convert


CSS = """
@page { size: A4; margin: 20mm 22mm 23mm 22mm; }
* { box-sizing: border-box; }
html, body { margin:0; padding:0; }
body { font-family: 'Segoe UI', 'Source Sans 3', 'Avenir Next', 'Helvetica Neue', Arial, sans-serif;
       color:#1b2430; font-size:10.3pt; line-height:1.46; font-weight:400;
       -webkit-font-smoothing: antialiased; }
h1 { font-size:22pt; line-height:1.18; color:#0f2e6b; font-weight:700; margin:0 0 10px; letter-spacing:-0.1px; }
h1 + p { font-size:11.2pt; font-style:italic; color:#333a42; line-height:1.42; margin:0 0 22px; }
h2 { font-size:15.2pt; line-height:1.2; color:#0f2e6b; font-weight:700; margin:24px 0 10px;
     padding-bottom:6px; border-bottom:1px solid #d4dce4; break-after:avoid; }
h3 { font-size:12.7pt; line-height:1.25; color:#1344b0; font-weight:700; margin:18px 0 6px; break-after:avoid; }
h4 { font-size:10.8pt; color:#0f2e6b; font-weight:700; margin:12px 0 4px; break-after:avoid; }
p { margin:0 0 7px; orphans:2; widows:2; }
strong { font-weight:600; color:#101a26; }
em { font-style:italic; }
code { font-family: Consolas, 'SF Mono', Menlo, Monaco, monospace; font-size:8.7pt; color:#0f2e6b;
       background:#f3f6fb; border-radius:2px; padding:0 2px; }
pre { background:#f7f9fc; border:1px solid #d4dce4; border-radius:4px; padding:9px 11px; margin:8px 0 12px;
      break-inside:avoid; overflow:hidden; }
pre code { font-family: Consolas, 'SF Mono', Menlo, Monaco, monospace; font-size:7.55pt; line-height:1.32;
           color:#1b2430; background:none; padding:0; white-space:pre; }
table { width:100%; border-collapse:collapse; margin:8px 0 13px; font-size:9.05pt; line-height:1.38; }
thead { display:table-header-group; }
tr { break-inside:avoid; }
th { background:#12305b; color:#ffffff; font-weight:600; text-align:left; padding:5px 7px;
     border:1px solid #12305b; vertical-align:bottom; }
td { border:1px solid #c9d6e8; padding:5px 7px; vertical-align:top; }
tbody tr:nth-child(even) td { background:#f2f6fb; }
td code, th code { font-size:8.1pt; background:none; color:inherit; padding:0; }
ol, ul { margin:4px 0 9px 0; padding-left:20px; }
li { margin:0 0 4px; }
hr { border:none; border-top:1px solid #d4dce4; margin:18px 0; }
blockquote { margin:8px 0; padding:4px 12px; border-left:3px solid #1344b0; color:#333a42; background:#f6f9fe; }
"""


def build_html():
    convert = load_convert()
    body = convert(MD.read_text(encoding="utf-8"))
    html = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{TITLE}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Source+Sans+3:ital,wght@0,400;0,600;0,700;1,400&display=swap" rel="stylesheet">
<style>{CSS}</style>
</head><body>
{body}
</body></html>"""
    HTML.write_text(html, encoding="utf-8")
    print("html", HTML.name, HTML.stat().st_size)


def print_pdf():
    chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    subprocess.run([
        chrome, "--headless=new", "--disable-gpu", "--hide-scrollbars",
        "--no-pdf-header-footer", f"--print-to-pdf={PDF}", f"file://{HTML}",
    ], check=True, stderr=subprocess.DEVNULL)
    print("pdf", PDF.name, PDF.stat().st_size)


def stamp_footer():
    doc = fitz.open(PDF)
    n = doc.page_count
    left_col = (0.42, 0.45, 0.50)
    for i, page in enumerate(doc):
        y = page.rect.height - 34  # ~12 mm from bottom edge
        page.insert_text((62.4, y), FOOTER_LEFT, fontname="helv", fontsize=8.2, color=left_col)
        right = f"Page {i + 1} of {n}"
        w = fitz.get_text_length(right, fontname="helv", fontsize=8.2)
        page.insert_text((page.rect.width - 62.4 - w, y), right, fontname="helv", fontsize=8.2, color=left_col)
    doc.set_metadata({
        "title": TITLE,
        "author": "Nelabs / HEALIX",
        "subject": "HEALIX project summary and technology stack, Version 1, December 2026",
        "keywords": "HEALIX, orchestration, Temporal, PostgreSQL, LLM, Node.js",
        "creator": "HEALIX reports build",
        "producer": "PyMuPDF / Google Chrome",
    })
    tmp = PDF.with_suffix(".stamped.pdf")
    doc.save(tmp, garbage=3, deflate=True)
    doc.close()
    tmp.replace(PDF)
    print("stamped footers on", n, "pages")


if __name__ == "__main__":
    build_html()
    print_pdf()
    stamp_footer()
