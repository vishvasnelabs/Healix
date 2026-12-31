#!/usr/bin/env python3
"""Minimal Markdown -> styled HTML report (tables, fenced code, lists, inline code/bold/italic)."""
import html, re, sys
from pathlib import Path

def inline(s):
    # protect inline code first
    codes = []
    def keep(m):
        codes.append(m.group(1))
        return f"\x00{len(codes)-1}\x00"
    s = re.sub(r"`([^`]+)`", keep, s)
    s = html.escape(s, quote=False)
    s = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", s)
    s = re.sub(r"(?<![\w*])\*([^*\n]+)\*(?![\w*])", r"<em>\1</em>", s)
    def restore(m):
        return "<code>" + html.escape(codes[int(m.group(1))], quote=False) + "</code>"
    s = re.sub(r"\x00(\d+)\x00", restore, s)
    return s

def split_row(line):
    line = line.strip()
    if line.startswith("|"): line = line[1:]
    if line.endswith("|"): line = line[:-1]
    out, cur, in_code = [], [], False
    for ch in line:
        if ch == "`": in_code = not in_code; cur.append(ch)
        elif ch == "|" and not in_code:
            out.append("".join(cur).strip()); cur = []
        else: cur.append(ch)
    out.append("".join(cur).strip())
    return out

def convert(md: str) -> str:
    lines = md.splitlines()
    out, i = [], 0
    while i < len(lines):
        ln = lines[i]
        if ln.startswith("```"):
            lang = ln.strip("`").strip()
            j = i + 1
            buf = []
            while j < len(lines) and not lines[j].startswith("```"):
                buf.append(lines[j]); j += 1
            out.append("<pre><code>" + html.escape("\n".join(buf)) + "</code></pre>")
            i = j + 1; continue
        if ln.startswith("|") and i + 1 < len(lines) and re.match(r"^\s*\|[\s:\-|]+\|\s*$", lines[i+1]):
            head = split_row(ln)
            j = i + 2
            rows = []
            while j < len(lines) and lines[j].strip().startswith("|"):
                rows.append(split_row(lines[j])); j += 1
            t = ['<div class="tablewrap"><table><thead><tr>' + "".join(f"<th>{inline(c)}</th>" for c in head) + "</tr></thead><tbody>"]
            for r in rows:
                r = r + [""] * (len(head) - len(r))
                t.append("<tr>" + "".join(f"<td>{inline(c)}</td>" for c in r) + "</tr>")
            t.append("</tbody></table></div>")
            out.append("".join(t)); i = j; continue
        m = re.match(r"^(#{1,4})\s+(.*)$", ln)
        if m:
            lv = len(m.group(1)); out.append(f"<h{lv}>{inline(m.group(2))}</h{lv}>"); i += 1; continue
        if re.match(r"^\s*---+\s*$", ln):
            out.append("<hr/>"); i += 1; continue
        if ln.startswith("> "):
            out.append(f"<blockquote>{inline(ln[2:])}</blockquote>"); i += 1; continue
        if re.match(r"^\s*[-*]\s+", ln):
            items = []
            while i < len(lines) and re.match(r"^\s*[-*]\s+", lines[i]):
                items.append("<li>" + inline(re.sub(r"^\s*[-*]\s+", "", lines[i])) + "</li>"); i += 1
            out.append("<ul>" + "".join(items) + "</ul>"); continue
        if re.match(r"^\s*\d+\.\s+", ln):
            items = []
            while i < len(lines) and re.match(r"^\s*\d+\.\s+", lines[i]):
                items.append("<li>" + inline(re.sub(r"^\s*\d+\.\s+", "", lines[i])) + "</li>"); i += 1
            out.append("<ol>" + "".join(items) + "</ol>"); continue
        if ln.strip() == "":
            i += 1; continue
        buf = [ln]; j = i + 1
        while j < len(lines) and lines[j].strip() and not re.match(r"^(#{1,4}\s|\s*[-*]\s|\s*\d+\.\s|\||```|> |\s*---+\s*$)", lines[j]):
            buf.append(lines[j]); j += 1
        out.append("<p>" + inline(" ".join(x.strip() for x in buf)) + "</p>")
        i = j
    return "\n".join(out)

CSS = """
@page { size: A4 landscape; margin: 13mm 12mm 12mm 12mm; }
* { box-sizing: border-box; }
body { font-family: 'Inter', -apple-system, 'Helvetica Neue', Arial, sans-serif; color:#1E293B; margin:0; background:#EEF2F7; font-size:10.2pt; line-height:1.48; }
.page { max-width: 1180px; margin: 0 auto; background:#fff; padding: 46px 54px 60px; box-shadow: 0 1px 4px rgba(15,23,42,.08); }
.eyebrow { font-size: 8.4pt; letter-spacing:.16em; color:#2E5FD1; font-weight:700; text-transform:uppercase; margin:0 0 8px; }
h1 { font-family:'Space Grotesk', Inter, sans-serif; font-size: 25pt; line-height:1.15; margin:0 0 10px; color:#0B2545; }
h1 + p { color:#475569; font-size:10.6pt; }
h2 { font-family:'Space Grotesk', Inter, sans-serif; font-size: 14.6pt; color:#0B2545; margin: 30px 0 10px; padding-bottom:5px; border-bottom:2px solid #2E5FD1; break-after: avoid; }
h3 { font-size: 11.6pt; color:#1D3F86; margin: 20px 0 6px; break-after: avoid; }
h4 { font-size: 10.4pt; color:#334155; margin: 14px 0 4px; }
p { margin: 6px 0 9px; }
strong { color:#0F172A; }
code { font-family:'JetBrains Mono', ui-monospace, Menlo, monospace; font-size: 8.9pt; background:#F1F5F9; border:1px solid #E2E8F0; border-radius:4px; padding:1px 4px; color:#0F3A6B; }
pre { background:#F8FAFC; border:1px solid #DCE5F0; border-radius:8px; padding:12px 14px; overflow:hidden; font-size:8.2pt; line-height:1.35; }
pre code { background:none; border:none; padding:0; color:#1E293B; font-size:8.2pt; white-space:pre-wrap; }
.tablewrap { margin: 10px 0 14px; overflow: visible; }
table { border-collapse: collapse; width:100%; font-size:8.1pt; line-height:1.36; }
th { background:#EAF1FB; color:#1D3F86; text-align:left; font-weight:700; border:1px solid #C9D8EE; padding:5px 6px; vertical-align:bottom; }
td { border:1px solid #DDE5EF; padding:5px 6px; vertical-align:top; }
tbody tr:nth-child(even) td { background:#FAFCFF; }
tr { break-inside: avoid; }
ul, ol { margin: 4px 0 10px 0; padding-left: 20px; }
li { margin: 2px 0; }
hr { border:none; border-top:1px solid #E2E8F0; margin: 22px 0; }
blockquote { border-left:3px solid #2E5FD1; margin:10px 0; padding:4px 12px; color:#334155; background:#F6F9FE; }
h2 + p, h2 + ul { margin-top: 6px; }
@media print { body { background:#fff; } .page { max-width:none; box-shadow:none; padding: 0; margin:0; } }
"""

def build(md_path: Path, html_path: Path, title: str):
    body = convert(md_path.read_text(encoding="utf-8"))
    page = f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{html.escape(title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Space+Grotesk:wght@500;600;700&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
<style>{CSS}</style></head><body><div class="page">{body}</div></body></html>"""
    html_path.write_text(page, encoding="utf-8")

if __name__ == "__main__":
    md = Path(sys.argv[1]); out = Path(sys.argv[2])
    build(md, out, "HEALIX — Open-Source Orchestration Platform Evaluation")
    print("wrote", out, out.stat().st_size)
