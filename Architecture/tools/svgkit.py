"""svgkit — tiny SVG drawing primitives for the HEALIX architecture book.

Everything is plain SVG 1.1 (no JS). Output is deterministic so the generated
diagrams can be checked into the folder and edited in Inkscape/Figma directly.
"""
from __future__ import annotations
import html
from typing import Iterable, Sequence

# ----------------------------------------------------------------------------
# Palette (semantic colour system used consistently across every diagram)
# ----------------------------------------------------------------------------
PAL = {
    "frontend": {"stroke": "#22d3ee", "fill": "rgba(8,51,68,0.60)", "solid": "#0c3445", "text": "#a5f3fc"},
    "backend":  {"stroke": "#34d399", "fill": "rgba(6,78,59,0.45)", "solid": "#0a3b31", "text": "#a7f3d0"},
    "agent":    {"stroke": "#60a5fa", "fill": "rgba(23,37,84,0.65)", "solid": "#141f44", "text": "#bfdbfe"},
    "db":       {"stroke": "#a78bfa", "fill": "rgba(46,16,101,0.60)", "solid": "#241157", "text": "#ddd6fe"},
    "external": {"stroke": "#fbbf24", "fill": "rgba(59,38,6,0.55)", "solid": "#372809", "text": "#fde68a"},
    "security": {"stroke": "#fb7185", "fill": "rgba(76,5,25,0.55)", "solid": "#3c0a1b", "text": "#fecdd3"},
    "storage":  {"stroke": "#94a3b8", "fill": "rgba(30,41,59,0.65)", "solid": "#182233", "text": "#cbd5e1"},
    "bus":      {"stroke": "#fb923c", "fill": "rgba(67,20,7,0.55)", "solid": "#3a1a0d", "text": "#fed7aa"},
    "neutral":  {"stroke": "#64748b", "fill": "rgba(15,23,42,0.55)", "solid": "#101a2b", "text": "#cbd5e1"},
    "ok":       {"stroke": "#4ade80", "fill": "rgba(20,83,45,0.55)", "solid": "#0d3a22", "text": "#bbf7d0"},
}

INK = "#e2e8f0"
MUTED = "#94a3b8"
DIM = "#64748b"
BG = "#020617"
PANEL_BG = "#0b1220"

ARROW_COLORS = ["#94a3b8", "#22d3ee", "#34d399", "#60a5fa", "#a78bfa", "#fbbf24",
                "#fb7185", "#fb923c", "#4ade80", "#f472b6", "#e2e8f0", "#64748b"]


def esc(s) -> str:
    return html.escape(str(s), quote=True)


def tw(s: str, size: float) -> float:
    """Approximate monospace advance width."""
    return len(str(s)) * size * 0.602


def wrap(text: str, size: float, max_w: float) -> list[str]:
    """Greedy word wrap using the monospace width estimate."""
    words = str(text).split()
    if not words:
        return [""]
    lines, cur = [], ""
    for w in words:
        trial = (cur + " " + w).strip()
        if tw(trial, size) <= max_w or not cur:
            cur = trial
        else:
            lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines


class SVG:
    """Minimal ordered SVG canvas."""

    def __init__(self, uid: str, w: int, h: int, aria: str = ""):
        self.uid = uid
        self.w = w
        self.h = h
        self.aria = aria
        self.defs: list[str] = []
        self.parts: list[str] = []
        self._markers_defined: set[str] = set()
        self.add(f'<rect x="0" y="0" width="{w}" height="{h}" fill="{BG}"/>')
        self._grid()

    # -- defs / background ---------------------------------------------------
    def _grid(self):
        gid = f"{self.uid}-grid"
        self.defs.append(
            f'<pattern id="{gid}" width="40" height="40" patternUnits="userSpaceOnUse">'
            f'<path d="M 40 0 L 0 0 0 40" fill="none" stroke="#132033" stroke-width="0.6"/></pattern>'
        )
        self.add(f'<rect x="0" y="0" width="{self.w}" height="{self.h}" fill="url(#{gid})" opacity="0.75"/>')

    def marker(self, color: str) -> str:
        key = color.lstrip("#").lower()
        mid = f"{self.uid}-ar-{key}"
        if mid not in self._markers_defined:
            self._markers_defined.add(mid)
            self.defs.append(
                f'<marker id="{mid}" viewBox="0 0 10 10" refX="8.6" refY="5" markerWidth="6.4" '
                f'markerHeight="6.4" orient="auto-start-reverse">'
                f'<path d="M 0 0 L 10 5 L 0 10 z" fill="{color}"/></marker>'
            )
        return f"url(#{mid})"

    def add(self, s: str):
        self.parts.append(s)

    # -- text -----------------------------------------------------------------
    def text(self, x, y, s, size=10, color=INK, weight=400, anchor="start",
             opacity=1.0, spacing=None, cls="t"):
        extra = f' letter-spacing="{spacing}"' if spacing is not None else ""
        self.add(
            f'<text class="{cls}" x="{x}" y="{y}" font-size="{size}" fill="{color}" '
            f'font-weight="{weight}" text-anchor="{anchor}" opacity="{opacity}"{extra}>{esc(s)}</text>'
        )

    def lines(self, x, y, lines: Sequence[str], size=9.2, color=MUTED, lh=None, anchor="start", opacity=1.0):
        lh = lh or (size + 3.4)
        for i, ln in enumerate(lines):
            self.text(x, y + i * lh, ln, size=size, color=color, anchor=anchor, opacity=opacity)

    # -- shapes ---------------------------------------------------------------
    def rect(self, x, y, w, h, fill="none", stroke="none", rx=8, sw=1.3, dash=None, opacity=1.0):
        d = f' stroke-dasharray="{dash}"' if dash else ""
        self.add(
            f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" fill="{fill}" '
            f'stroke="{stroke}" stroke-width="{sw}" opacity="{opacity}"{d}/>'
        )

    def zone(self, x, y, w, h, label, kind="neutral", sub=None, dash="6 5"):
        p = PAL.get(kind, PAL["neutral"])
        stroke = p["stroke"] if kind != "neutral" else "#334155"
        self.rect(x, y, w, h, fill="rgba(15,23,42,0.30)", stroke=stroke, rx=14, sw=1.1, dash=dash, opacity=0.95)
        col = p["stroke"] if kind != "neutral" else MUTED
        self.text(x + 16, y + 21, label.upper(), size=9.6, color=col, weight=700, spacing="0.08em")
        if sub:
            self.text(x + w - 14, y + 21, sub, size=8.4, color=DIM, anchor="end")

    # -- component box --------------------------------------------------------
    def box(self, x, y, w, h, title, sub: Sequence[str] | str | None = None, kind="backend",
            tag: str | None = None, tag_color: str | None = None, dash=False, title_size=12.2,
            sub_size=9.0, align="left", badge: str | None = None, badge_kind: str | None = None,
            fill_solid: str | None = None, stroke_override: str | None = None, title_color: str | None = None,
            sub_color: str | None = None, dot=True, opacity=1.0, rx=8):
        p = PAL.get(kind, PAL["backend"])
        stroke = stroke_override or p["stroke"]
        solid = fill_solid or p["solid"]
        # opaque base so arrows behind never show through the translucent tint
        self.rect(x, y, w, h, fill=PANEL_BG if opacity >= 0.999 else PANEL_BG, stroke="none", rx=rx, opacity=opacity)
        self.rect(x, y, w, h, fill=p["fill"], stroke=stroke, rx=rx, sw=1.5,
                  dash="5 4" if dash else None, opacity=opacity)
        # subtle accent strip at the top
        self.add(f'<path d="M {x + rx} {y + 1.6} L {x + w - rx} {y + 1.6}" stroke="{stroke}" '
                 f'stroke-width="2" stroke-linecap="round" opacity="0.55"/>')
        tx = x + 13
        if align == "center":
            tx = x + w / 2
        title_col = title_color or p["text"]
        if dot and align == "left":
            self.add(f'<circle cx="{x + 12}" cy="{y + 17.5}" r="3.1" fill="{stroke}" opacity="0.95"/>')
            tx = x + 21
        self.text(tx, y + 21.5, title, size=title_size, color=title_col, weight=700, anchor=align)
        top_right = tag
        if top_right:
            self.text(x + w - 11, y + 18, top_right, size=8.2, color=tag_color or stroke, anchor="end",
                      weight=700, spacing="0.04em")
        if badge:
            bk = PAL.get(badge_kind or "ok")
            bw = tw(badge, 7.8) + 14
            bx = x + w - bw - 9
            by = y - 9
            self.rect(bx, by, bw, 17, fill="#020617", stroke=bk["stroke"], rx=8.5, sw=1.0)
            self.text(bx + bw / 2, by + 11.6, badge, size=7.8, color=bk["stroke"], anchor="middle", weight=700)
        if sub:
            sl = [sub] if isinstance(sub, str) else list(sub)
            base_y = y + 21.5 + sub_size + 4.2
            for i, ln in enumerate(sl):
                self.text(tx, base_y + i * (sub_size + 3.4), ln, size=sub_size,
                          color=sub_color or "#cbd5e1", anchor=align, opacity=0.92)
        return (x, y, w, h)

    def card(self, x, y, w, h, title, rows: Sequence[str], kind="backend", tag=None, sub_size=8.8,
             title_size=11.8, row_size=8.5):
        """Compact module card: title + monospace rows (dependencies etc.)."""
        self.box(x, y, w, h, title, None, kind=kind, tag=tag, title_size=title_size)
        yy = y + 37
        for i, r in enumerate(rows):
            self.text(x + 21, yy + i * (row_size + 2.8), r, size=row_size, color="#94a3b8")
            if yy + i * (row_size + 2.8) > y + h - 8:
                break

    def pill(self, x, y, text, kind="ok", size=8.2, pad=7):
        p = PAL.get(kind, PAL["ok"])
        w = tw(text, size) + pad * 2
        self.rect(x, y, w, size + 8, fill="rgba(2,6,23,0.9)", stroke=p["stroke"], rx=(size + 8) / 2, sw=1.0)
        self.text(x + pad, y + size + 1.6, text, size=size, color=p["stroke"], weight=700, spacing="0.02em")
        return w

    # -- arrows ---------------------------------------------------------------
    def arrow(self, pts: Sequence[tuple[float, float]], color="#94a3b8", label: str | list[str] | None = None,
              dash=None, width=1.5, label_at=None, label_size=8.6, label_offset=(0, -6), opacity=1.0,
              arrow_end=True, arrow_start=False, label_anchor="middle", label_color=None, bg=True):
        d = "M " + " L ".join(f"{px:.1f} {py:.1f}" for px, py in pts)
        me = f' marker-end="url(#{self.marker(color)})"' if arrow_end else ""
        ms = f' marker-start="url(#{self.marker(color)})"' if arrow_start else ""
        da = f' stroke-dasharray="{dash}"' if dash else ""
        self.add(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="{width}" '
                 f'stroke-linejoin="round" stroke-linecap="round" opacity="{opacity}"{da}{me}{ms}/>')
        if label:
            lines = [label] if isinstance(label, str) else list(label)
            if label_at is None:
                # midpoint along polyline length
                total, best, acc = 0.0, pts[0], 0.0
                for a, b in zip(pts, pts[1:]):
                    seg = ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) ** 0.5
                    total += seg
                half = total / 2
                for a, b in zip(pts, pts[1:]):
                    seg = ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) ** 0.5
                    if acc + seg >= half:
                        t = (half - acc) / seg if seg else 0
                        best = (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
                        break
                    acc += seg
                lx, ly = best
            else:
                lx, ly = label_at
            lx += label_offset[0]
            ly += label_offset[1]
            lh = label_size + 2.6
            block_h = lh * len(lines)
            maxw = max(tw(l, label_size) for l in lines)
            if label_anchor == "middle":
                bx, tx = lx - maxw / 2 - 4, lx
            elif label_anchor == "start":
                bx, tx = lx - 3, lx
            else:
                bx, tx = lx - maxw - 5, lx
            if bg:
                self.add(f'<rect x="{bx:.1f}" y="{ly - label_size - 1.5:.1f}" width="{maxw + 9:.1f}" '
                         f'height="{block_h + 1.5:.1f}" rx="3" fill="{BG}" opacity="0.86"/>')
            for i, ln in enumerate(lines):
                self.text(tx, ly + i * lh, ln, size=label_size, color=label_color or color,
                          anchor=label_anchor, weight=500)

    def note(self, x, y, lines: Sequence[str], title=None, kind="neutral", w=300, size=8.6, pad=10):
        """Small annotation callout with a left rule."""
        p = PAL.get(kind, PAL["neutral"])
        lh = size + 3.2
        h = pad * 2 + (13 if title else 0) + lh * len(lines)
        self.add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="6" fill="rgba(2,6,23,0.72)" '
                 f'stroke="rgba(51,65,85,0.9)" stroke-width="1"/>')
        self.add(f'<rect x="{x}" y="{y}" width="3" height="{h}" rx="1.5" fill="{p["stroke"]}"/>')
        yy = y + pad
        if title:
            self.text(x + pad + 4, yy + 9, title, size=9.0, color=p["stroke"], weight=700)
            yy += 15
        for i, ln in enumerate(lines):
            self.text(x + pad + 4, yy + 8.5 + i * lh, ln, size=size, color="#cbd5e1")
        return h

    def legend(self, x, y, items: Sequence[tuple[str, str]], cols=None, gap=22, sw=11, sh=11, size=8.6):
        """Row of colour swatches. items = [(kind, label), ...]"""
        cx, cy = x, y
        for kind, label in items:
            p = PAL.get(kind, PAL["neutral"])
            self.rect(cx, cy, sw, sh, fill=p["fill"], stroke=p["stroke"], rx=3, sw=1.1)
            self.text(cx + sw + 6, cy + sh - 2, label, size=size, color=MUTED)
            cx += sw + 6 + tw(label, size) + gap

    # -- output ---------------------------------------------------------------
    def render(self) -> str:
        defs = "\n".join(self.defs)
        body = "\n".join(self.parts)
        return (
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {self.w} {self.h}" '
            f'width="{self.w}" height="{self.h}" role="img" aria-label="{esc(self.aria)}" '
            f'data-uid="{self.uid}">\n'
            f'<defs>\n{defs}\n</defs>\n'
            f'<style>text{{font-family:\'JetBrains Mono\',\'IBM Plex Mono\',ui-monospace,Menlo,Consolas,monospace}}</style>\n'
            f'{body}\n</svg>'
        )
