#!/usr/bin/env python3
"""HEALIX — System architecture poster in the reference (light pastel band) style.

Single-page SVG poster, 2400 × 1680. Light ground, lettered band panels (A–L),
centred white cards, thin orthogonal arrows, key grid top-right, red trust band.
Run:  python3 build_poster.py
Outputs: ../poster/HEALIX-System-Architecture-2026-12-26.svg (.html built separately)
"""
from __future__ import annotations
import html
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "poster"
OUT.mkdir(parents=True, exist_ok=True)

W, H = 2400, 1680
BG = "#F7F9FC"
INK = "#0F172A"
NAVY = "#0B2545"
BODY = "#334155"
MUTED = "#5B6573"
FAINT = "#8A97A8"
BLUE_RULE = "#2E5FD1"

TH = {
    "blue":   dict(tint="#F1F6FE", border="#4D7FC4", chip="#2E5FD1", title="#1D3F86", card="#FFFFFF", cb="#8FB3E6"),
    "violet": dict(tint="#F6F3FE", border="#8067D6", chip="#6D4BD1", title="#4C2F9E", card="#FFFFFF", cb="#B4A2E8"),
    "teal":   dict(tint="#F0FBF8", border="#2F9E8D", chip="#12897A", title="#11625A", card="#FFFFFF", cb="#86D2C5"),
    "green":  dict(tint="#F1FAF5", border="#3A8F66", chip="#2A7D54", title="#1E5A3F", card="#FFFFFF", cb="#93CDB2"),
    "amber":  dict(tint="#FFFAF0", border="#D28A28", chip="#C2760C", title="#8A4B07", card="#FFFFFF", cb="#EBC489"),
    "peach":  dict(tint="#FFF6EB", border="#C56A12", chip="#B65F0C", title="#8A4506", card="#FFF3E4", cb="#E0A25C"),
    "red":    dict(tint="#FEF4F3", border="#D9483F", chip="#C0392B", title="#8E241B", card="#FFF8F7", cb="#EFA29A"),
    "slate":  dict(tint="#F8FAFC", border="#98A5B5", chip="#64748B", title="#334155", card="#FFFFFF", cb="#C3CDDA"),
}
SW = {
    "client":   ("#EAF1FB", "#3B6FB6", None, "#1D3F86"),
    "service":  ("#FFFFFF", "#3B6FB6", None, "#1D3F86"),
    "loop":     ("#EAF1FB", "#3B6FB6", "4 3", "#1D3F86"),
    "agent":    ("#F2EEFC", "#6D5BD0", None, "#4C2F9E"),
    "llm":      ("#F2EEFC", "#6D5BD0", "4 3", "#4C2F9E"),
    "db":       ("#E8F5EE", "#2F855A", None, "#1E5A3F"),
    "audit":    ("#E7F3F3", "#2C7A7B", None, "#1F5F60"),
    "external": ("#F5F6F8", "#6B7280", "4 3", "#374151"),
    "human":    ("#FDF3E4", "#B7791F", None, "#7C4A0A"),
    "fail":     ("#FDECEC", "#C0392B", None, "#8E241B"),
    "success":  ("#E8F5EE", "#2F855A", None, "#1E5A3F"),
    "config":   ("#F5F6F8", "#94A3B8", None, "#334155"),
}


def esc(s):
    return html.escape(str(s), quote=True)


def tw(text, size, bold=False):
    """Approx Inter text width."""
    return len(str(text)) * size * (0.575 if bold else 0.52)


def wrap(text, size, maxw, bold=False):
    words = str(text).split()
    lines, cur = [], ""
    for w in words:
        trial = (cur + " " + w).strip()
        if tw(trial, size, bold) <= maxw or not cur:
            cur = trial
        else:
            lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines


class Poster:
    def __init__(self):
        self.parts = []
        self.defs = []
        self.markers = set()
        self.add(f'<rect x="0" y="0" width="{W}" height="{H}" fill="{BG}"/>')

    def add(self, s):
        self.parts.append(s)

    def marker(self, color):
        key = color.lstrip("#").lower()
        mid = f"ar-{key}"
        if mid not in self.markers:
            self.markers.add(mid)
            self.defs.append(
                f'<marker id="{mid}" viewBox="0 0 10 10" refX="8.6" refY="5" markerWidth="5.2" '
                f'markerHeight="5.2" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="{color}"/></marker>'
            )
        return mid

    # --- primitives ---------------------------------------------------------
    def text(self, x, y, s, size=10, color=INK, weight=500, anchor="start", spacing=None, family="Inter",
             style=None, opacity=1.0):
        ls = f' letter-spacing="{spacing}"' if spacing else ""
        st = f' font-style="{style}"' if style else ""
        fam = "'Space Grotesk', Inter, sans-serif" if family == "grotesk" else "'Inter', system-ui, sans-serif"
        self.add(f'<text x="{x}" y="{y}" font-family="{fam}" font-size="{size}" font-weight="{weight}" '
                 f'fill="{color}" text-anchor="{anchor}"{ls}{st} opacity="{opacity}">{esc(s)}</text>')

    def rect(self, x, y, w, h, fill, stroke="none", rx=8, sw=1.4, dash=None, opacity=1.0):
        d = f' stroke-dasharray="{dash}"' if dash else ""
        self.add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" fill="{fill}" stroke="{stroke}" '
                 f'stroke-width="{sw}" opacity="{opacity}"{d}/>')

    def band(self, x, y, w, h, letter, title, caption, theme, sub=""):
        t = TH[theme]
        self.rect(x, y, w, h, t["tint"], t["border"], rx=10, sw=1.5)
        self.rect(x + 12, y + 10, 23, 23, t["chip"], "none", rx=6)
        self.text(x + 23.5, y + 26.5, letter, size=12.2, color="#FFFFFF", weight=700, anchor="middle")
        self.text(x + 43, y + 26.5, title, size=12.4, color=t["title"], weight=700, spacing="0.045em")
        if caption:
            self.text(x + w - 12, y + 25.5, caption, size=8.3, color="#7A8698", anchor="end", style="italic")

    def box(self, x, y, w, h, title, sub="", theme="blue", fill=None, title_color=None, dashed=False,
            border=None, rx=8, tsize=10.7, ssize=8.15, align="center", sw=1.4):
        theme = {"fail": "red", "success": "green"}.get(theme, theme)
        t = TH[theme]
        self.rect(x, y, w, h, fill or t["card"], border or t["cb"], rx=rx, sw=sw, dash="3.5 3" if dashed else None)
        pad = 10 if align == "center" else 12
        tw_ = w - 2 * pad
        tl = wrap(title, tsize, tw_, True)
        sl = wrap(sub, ssize, tw_ - 2) if sub else []
        lh_t, lh_s = tsize * 1.22, ssize * 1.27
        total = len(tl) * lh_t + (3 if sl else 0) + len(sl) * lh_s
        cy = y + (h - total) / 2
        col_t = title_color or t["title"]
        for i, ln in enumerate(tl):
            if align == "center":
                self.text(x + w / 2, cy + tsize * 0.86 + i * lh_t, ln, size=tsize, color=col_t, weight=700, anchor="middle")
            else:
                self.text(x + pad, cy + tsize * 0.86 + i * lh_t, ln, size=tsize, color=col_t, weight=700)
        yy = cy + len(tl) * lh_t + (3 if sl else 0)
        for i, ln in enumerate(sl):
            if align == "center":
                self.text(x + w / 2, yy + ssize * 0.9 + i * lh_s, ln, size=ssize, color=MUTED, weight=450, anchor="middle")
            else:
                self.text(x + pad, yy + ssize * 0.9 + i * lh_s, ln, size=ssize, color=MUTED, weight=450)

    def actor(self, x, y, w, h, title, sub):
        self.box(x, y, w, h, title, sub, theme="peach", fill="#FFF4E6", title_color="#8A4506", border="#D08A3C")
        self.add(f'<circle cx="{x + 15}" cy="{y - 2}" r="4.2" fill="#FFFFFF" stroke="#C56A12" stroke-width="1.7"/>')

    def cylinder(self, x, y, w, h, title, sub, theme="green"):
        t = TH[theme]
        ry = 8
        cy = y + ry + 2
        x1, x2 = x, x + w
        sb = y + h - ry - 2
        self.add(f'<path d="M {x1} {cy} L {x1} {sb} A {w / 2} {ry} 0 0 0 {x2} {sb} L {x2} {cy} Z" fill="#FFFFFF" stroke="{t["border"]}" stroke-width="1.5"/>')
        self.add(f'<ellipse cx="{x + w / 2}" cy="{cy}" rx="{w / 2}" ry="{ry}" fill="{t["tint"]}" stroke="{t["border"]}" stroke-width="1.5"/>')
        self.text(x + w / 2, cy + 24, title, size=11.2, color=t["title"], weight=700, anchor="middle")
        for i, ln in enumerate(wrap(sub, 7.9, w - 30)):
            self.text(x + w / 2, cy + 38 + i * 10.4, ln, size=7.9, color=MUTED, anchor="middle")

    def card_left(self, x, y, w, h, title, lines, theme="green", note_lines=None):
        """Left-aligned data-group card: bold title, table list, tiny key-cols line."""
        t = TH[theme]
        self.rect(x, y, w, h, "#FFFFFF", t["cb"], rx=8, sw=1.4)
        self.text(x + 12, y + 19, title, size=9.9, color=t["title"], weight=700)
        yy = y + 33
        for ln in lines:
            for w_ln in wrap(ln, 8.0, w - 24):
                self.text(x + 12, yy, w_ln, size=8.0, color=BODY, weight=450)
                yy += 10.4
        yy += 2
        for ln in (note_lines or []):
            for w_ln in wrap(ln, 7.3, w - 24):
                self.text(x + 12, yy, w_ln, size=7.3, color="#7A8898", weight=450)
                yy += 9.6

    def pill(self, x, y, text, theme="slate", size=8.0, fill="#FFFFFF", color=None, h=21, weight=550):
        t = TH[theme]
        w = tw(text, size, False) + 18
        self.rect(x, y, w, h, fill, t["border"], rx=h / 2, sw=1.1)
        self.text(x + 9, y + h / 2 + size * 0.36, text, size=size, color=color or t["title"], weight=weight)
        return w

    def flow_pills(self, x, y, maxw, items, theme="slate", row_gap=6, gap=7, size=8.0, h=21):
        cx, cy = x, y
        for text, th_ in items:
            w = tw(text, size) + 18
            if cx + w > x + maxw:
                cx = x
                cy += h + row_gap
            self.pill(cx, cy, text, theme=th_ if th_ else theme, size=size, h=h)
            cx += w + gap
        return cy + h

    def note(self, x, y, text, maxw, size=7.8, color=MUTED, lh=11.0, weight=450, italic=False):
        yy = y
        for ln in wrap(text, size, maxw):
            self.text(x, yy, ln, size=size, color=color, weight=weight, style="italic" if italic else None)
            yy += lh
        return yy

    def arrow(self, pts, color="#5B7DB1", width=1.35, dash=None, label=None, label_at=None, label_size=7.0,
              label_anchor="middle", label_bg=True, end=True):
        d = "M " + " L ".join(f"{px:.1f} {py:.1f}" for px, py in pts)
        da = f' stroke-dasharray="{dash}"' if dash else ""
        me = f' marker-end="url(#{self.marker(color)})"' if end else ""
        self.add(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="{width}" stroke-linejoin="round" '
                 f'stroke-linecap="round"{da}{me}/>')
        if label:
            lx, ly = label_at or ((pts[0][0] + pts[-1][0]) / 2, (pts[0][1] + pts[-1][1]) / 2)
            for i, ln in enumerate(wrap(label, label_size, 240)):
                wln = tw(ln, label_size) + 8
                if label_bg:
                    self.rect(lx - wln / 2, ly - label_size + 0.5 + i * (label_size + 2), wln, label_size + 3.4,
                              BG, "none", rx=3, sw=0)
                self.text(lx, ly + i * (label_size + 2), ln, size=label_size, color=color, weight=600, anchor=label_anchor)

    def chain(self, xs, y, w, color="#5B7DB1", gap=10):
        for x in xs[:-1]:
            self.arrow([(x + w, y), (x + w + gap, y)], color=color, width=1.3)

    # --- output -------------------------------------------------------------
    def svg(self):
        defs = "\n".join(self.defs)
        body = "\n".join(self.parts)
        style = ("@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;450;500;550;600;700;800&"
                 "family=Space+Grotesk:wght@500;600;700&display=swap');"
                 "text{font-kerning:normal}")
        return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" '
                f'role="img" aria-label="HEALIX system architecture poster">\n<defs>\n{defs}\n</defs>\n'
                f'<style>{style}</style>\n{body}\n</svg>')


# ============================================================================
# BUILD THE POSTER
# ============================================================================
def build():
    p = Poster()

    # ---------------------------------------------------------------- header
    p.text(44, 60, "HEALIX  ·  SELF-HEALING AI SWARM", size=10.4, color="#2458C6", weight=700, spacing="0.16em")
    p.text(42, 112, "System architecture", size=55, color=NAVY, weight=700, family="grotesk")
    p.text(44, 136, "Every component, store, model and control in one view. Detailed diagrams 01–12 in HEALIX-Architecture-2026-12-26.html explain each band.",
           size=12.4, color="#4B5563")
    p.add(f'<line x1="44" y1="148" x2="2356" y2="148" stroke="{BLUE_RULE}" stroke-width="2"/>')

    # ---------------------------------------------------------------- key (top right)
    kx0, ky0 = 1598, 50
    p.text(kx0, 40, "KEY", size=7.8, color="#64748B", weight=700, spacing="0.14em")
    key_items = [("client / console", "client"), ("service module", "service"), ("background loop", "loop"),
                 ("agent module", "agent"), ("LLM / external model", "llm"), ("PostgreSQL", "db"),
                 ("audit / ledger", "audit"), ("external / host tool", "external"), ("human / approval", "human"),
                 ("failure / stop", "fail"), ("success", "success"), ("config / setting", "config")]
    for i, (lab, sw) in enumerate(key_items):
        col, row = i % 4, i // 4
        x = kx0 + col * 192
        y = ky0 + row * 23
        fill, stroke, dash, _ = SW[sw]
        p.rect(x, y, 12, 12, fill, stroke, rx=3.2, sw=1.3, dash=dash)
        p.text(x + 18, y + 10, lab, size=8.3, color="#4B5563", weight=500)
    p.text(2356, 132, "Colour is never the only signal: shape, label and dash carry the meaning too.", size=7.8, color="#7A8698",
           anchor="end", style="italic")

    # ======================================================================
    # A · CLIENTS & ENTRY POINTS  (left, 156..466)
    # ======================================================================
    AX, AY, AW, AH = 44, 156, 384, 310
    p.band(AX, AY, AW, AH, "A", "CLIENTS & ENTRY POINTS", "all requests are plain HTTP", "blue")
    ax, aw = AX + 14, AW - 28
    p.actor(ax, 206, aw, 58, "Operator browser", "15 static console pages · shell.css · app.js · plain fetch()")
    p.actor(ax, 274, aw, 58, "API / CLI clients", "curl · scripts · CI · Bearer swk_ · x-swarm-token")
    p.box(ax, 346, aw, 56, "Optional HTTP Basic", "SWARM_UI_USER / SWARM_UI_PASS — unset ⇒ console open on loopback",
          theme="blue", dashed=True)
    p.note(ax, 424, "No SPA framework and no build step. server.listen(PORT, '127.0.0.1'); the live host sits behind a reverse proxy.",
           aw, size=7.6, lh=10.6)

    # ======================================================================
    # B · HTTP API & REQUEST PATH  (center, 156..448)
    # ======================================================================
    BX, BY, BW, BH = 446, 156, 884, 292
    p.band(BX, BY, BW, BH, "B", "HTTP API & REQUEST PATH", "server.mjs · one file holds every route", "blue")
    bx, bw = BX + 14, BW - 28
    xs5 = [bx + i * (163 + 10) for i in range(5)]
    r1 = [("HTTP server", "node:http · 127.0.0.1:3300 · body ≤ 1 MB · server.mjs (~1 142 lines)"),
          ("basicOk()", "UI creds or Bearer swk_ pass · /api/health is open · 401 + WWW-Authenticate"),
          ("contextFor()", "swk_ key → org + scopes · no key → first org, via='default'"),
          ("scope(need)", "read / write / admin · default context bypasses · REQUIRE_AUTH gate is optional"),
          ("Route handler", "46 literal + 13 regex branches · JSON no-store · 15 static pages")]
    for x, (t, s) in zip(xs5, r1):
        p.box(x, 204, 163, 82, t, s, theme="blue")
    p.chain(xs5, 245, 163, "#4D7FC4")
    r2 = [("REST API groups × 11", "system · projects · incidents · chat · agents/skills · tasks · deploy + approvals · settings · tenancy · webhooks · triggers"),
          ("Console · 15 static pages", "index · projects · project · connect · chat · problems · incident · approvals · tasks · staging · settings · agents"),
          ("Token-gated internals (auth())", "probe · logs/scan · index · diagnose · patch · orchestrate · deploy · promote · rollback")]
    xs3 = [bx + i * (278 + 11) for i in range(3)]
    for x, (t, s) in zip(xs3, r2):
        p.box(x, 298, 278, 66, t, s, theme="blue")
    p.note(bx, 386, "Order in server.mjs: /api/health → basicOk() → SWARM_REQUIRE_AUTH (opt-in) → contextFor() → scope() → handler. swk_ keys are sha256-hashed and shown once. A keyless loopback call falls back to the first org (via='default') and bypasses scope(); many POSTs also check x-swarm-token (auth()).",
           bw, size=7.7, lh=10.8)

    # ======================================================================
    # C · DETECTION & TELEMETRY  (center, 460..776)
    # ======================================================================
    CX, CY, CW, CH = 446, 460, 884, 316
    p.band(CX, CY, CW, CH, "C", "DETECTION & TELEMETRY", "timers inside the same process · not separate services", "teal")
    cx, cw = CX + 14, CW - 28
    xs4 = [cx + i * (206 + 10) for i in range(4)]
    c1 = [("1 · Sentinel tick", "every 60 s · SWARM_EVERY_MS · first tick +3 s · SWARM_PROBE=0 disables · manual POST /api/probe"),
          ("2 · runCheck() per check", "status → marker → latency precedence · abort timeout = 3× latency budget"),
          ("3 · slo_samples + incident", "fingerprint sha1(slug|kind|title) · occurrences++ · probe faults are high severity"),
          ("4 · healthy → resolve", "open health / latency incidents with no PR close (step 'resolved')")]
    for x, (t, s) in zip(xs4, c1):
        p.box(x, 508, 206, 86, t, s, theme="teal")
    p.chain(xs4, 551, 206, "#2F9E8D")
    c2 = [("5 · journald log scan", "journalctl --after-cursor · cursor in logs_cursor · Linux hosts only"),
          ("6 · Tracer signature", "normalise volatile tokens → sha1 · classify() by priority + message"),
          ("7 · threshold → log incident", "default 5 identical · severity medium → L3 · repeats bump occurrences"),
          ("8 · settle + reindex (10 min)", "log quiet 15 min → resolved · Indexer → repo_files · symbols")]
    for x, (t, s) in zip(xs4, c2):
        p.box(x, 608, 206, 86, t, s, theme="teal")
    p.chain(xs4, 651, 206, "#2F9E8D")
    p.note(cx, 716, "Probe faults are high severity (health → L1, latency → L2); log bursts are medium → L3. One fault is one fingerprint (unique with subject_id): occurrences count instead of new rows. Only subjects with log_source set are scanned — the seeded subjects set log_hint only.",
           cw, size=7.7, lh=10.8)

    # ======================================================================
    # D · DIAGNOSIS & PATCH PIPELINE  (center, 788..1180)
    # ======================================================================
    DX, DY, DW, DH = 446, 788, 884, 392
    p.band(DX, DY, DW, DH, "D", "DIAGNOSIS & PATCH PIPELINE", "one incident · one suspect file · one changed line", "violet")
    dx, dw = DX + 14, DW - 28
    xs5d = [dx + i * (163 + 10) for i in range(5)]
    d1 = [("1 · Cartographer", "stack frame → file → symbol → git blame · confidence 0.05–0.95 · floor 0.55 · writes hypothesis + steps"),
          ("2 · Surgeon", "recipe optional-array, else LLM JSON find/replace · find matches exactly once · writes llm_calls"),
          ("3 · Warden · 4 gates", "forbidden paths · secrets in added lines · dependency / lockfile edits · > 40 lines or > 3 files"),
          ("4 · Verifier", "fresh shallow clone → apply patch → test_cmds via /bin/sh (180 s) · no command = not a pass"),
          ("5 · GitHub client", "branch swarm/incident-<id8> · putFile · openPR · assertNotBase · never merges")]
    for x, (t, s) in zip(xs5d, d1):
        p.box(x, 834, 163, 112, t, s, theme="violet")
    p.chain(xs5d, 890, 163, "#8067D6")
    p.text(dx, 968, "STOP CONDITIONS — EVERY ONE IS WRITTEN TO incident_steps", size=7.6, color="#6B7280", weight=700, spacing="0.05em")
    stops = [("confidence < floor → needs_human", "fail"), ("Warden block → blocked", "fail"),
             ("tests fail → tests_failed", "fail"), ("SWARM_WRITES=0 → refused", "fail"),
             ("PR opens → human review", "amber")]
    for x, (t, th) in zip(xs5d, stops):
        p.box(x, 976, 163, 40, t, "", theme=th, tsize=8.0, dashed=(th == "fail"))
    p.box(dx, 1034, dw, 52, "Shared audit across every step",
          "incident_steps (actions + refusals) · runs (tokens, ms, ok, cost) · llm_calls (verbatim prompt + response) · incidents.hypothesis / patch / pr_url / branch",
          theme="violet", dashed=True)
    p.note(dx, 1108, "Diagnosis never guesses: an ambiguous path resolves nothing, confidence stays ≤ 0.20 and no proposal is made. Warden is a pure function and fails closed. The kill switch is checked by orchestrator.run() before a branch exists. A fix may never touch auth, billing, migrations, .env, session, secrets or tenancy paths.",
           dw, size=7.6, lh=10.6)

    # ======================================================================
    # E · DELIVERY, APPROVALS & PRODUCTION  (center, 1192..1482)
    # ======================================================================
    EX, EY, EW, EH = 446, 1192, 884, 290
    p.band(EX, EY, EW, EH, "E", "DELIVERY, APPROVALS & PRODUCTION", "staging is automatic · production is gated", "amber")
    ex, ew = EX + 14, EW - 28
    e1 = [("1 · pipeline.mjs", "diagnose → propose → gate → verify → PR → auto-stage when a deploy manifest exists"),
          ("2 · Herald · staging deploy", "tarball or rsync copy → build headroom check → .prev swap → restart → health 25 s → canary"),
          ("3 · deployments row", "status · canary · health_ms · error · any failure → rollback .prev + restart"),
          ("4 · Approval — L1 / L2 only", "pending row when deploy.prod.auto · approve → promote() · reject → closed")]
    for x, (t, s) in zip(xs4, e1):
        p.box(x, 1238, 206, 86, t, s, theme="amber")
    p.chain(xs4, 1281, 206, "#D28A28")
    e2 = [("5 · promote()", "requires staging status 'deployed' · deploy.prod {target_dir, unit, health, source}"),
          ("6 · deploy(env=production)", "same swap → restart → health → canary gates · deployments row env=production"),
          ("7 · promoted", "incident → verifying · step 'promoted' · webhook"),
          ("8 · production fail", "auto rollback to previous build · rolled_back")]
    for i, (x, (t, s)) in enumerate(zip(xs4, e2)):
        p.box(x, 1340, 206, 72, t, s, theme=("green" if i == 2 else ("red" if i == 3 else "amber")),
              dashed=(i == 3))
    p.chain(xs4, 1376, 206, "#D28A28")
    # approved -> promote wrap
    p.arrow([(901, 1324), (901, 1333), (563, 1333), (563, 1340)], color="#8A6A2C", width=1.3)
    p.text(732, 1330, "approved → promote()", size=6.8, color="#7A5B1E", anchor="middle", weight=600)
    p.note(ex, 1432, "Staging runs automatically when the subject has a deploy manifest and SWARM_AUTO_STAGE ≠ '0'. Production auto-promotes only for L3/L4 with deploy.prod.auto === true; L1/L2 always wait for an approval row. Both paths roll back automatically on a failed health gate or canary.",
           ew, size=7.6, lh=10.6)

    # ======================================================================
    # F · ORCHESTRATION, AUTONOMY & WORKERS  (right, 156..522)
    # ======================================================================
    FX, FY, FW, FH = 1348, 156, 1008, 366
    p.band(FX, FY, FW, FH, "F", "ORCHESTRATION, AUTONOMY & WORKERS", "one coordinator · agents are rows + modules, never services", "violet")
    fx, fw = FX + 16, FW - 32
    xs3f = [fx + i * (318 + 11) for i in range(3)]
    f1 = [("Orchestrator — the only decider", "plan() → ordered steps + budget · run() enforces the 24-step ceiling · transition() via state.mjs · calls diagnose() + patchIncident() · ensureSpecialist() · applySkill() · writes a 'refused' step on refusal"),
          ("State machine · state.mjs", "open → diagnosing → patching → verifying → staged → released (human only) / rolled_back · guards: has_budget · actionable · gate_cleared · tests_green · refusals recorded"),
          ("Autopilot — opt-in timer", "SWARM_AUTOPILOT=1 · every 15 min · limit 2 open incidents · skip confidence < 0.55 · requires SWARM_WRITES=1 · calls diagnose() + patchIncident()")]
    for x, (t, s) in zip(xs3f, f1):
        p.box(x, 202, 318, 100, t, s, theme="violet")
    f2 = [("Worker pool × SWARM_WORKERS", "default 2 · claim(): UPDATE tasks … FOR UPDATE SKIP LOCKED · up to 8 LLM steps · delegate / report via agent_messages · heartbeat · requeue stale"),
          ("Agent factory · factory.mjs", "createAgent → T0 · probation 10 runs · ≥70% accuracy and ≥10 correct → T1 · ≥20 runs below 70% → retired · spawn depth ≤ 2 · auto-specialists per log-<sig>"),
          ("Skills — learned runbooks", "draft → tested → active · needs steps + assertions + rollback · forbidden tools: deploy · merge · release · rotate-key · delete-data")]
    for x, (t, s) in zip(xs3f, f2):
        p.box(x, 314, 318, 100, t, s, theme="violet")
    p.box(fx, 426, fw, 64, "Chat & tasks — the human interface to agents",
          "POST /api/chat: 5 allowed actions — check_everything · list_problems · diagnose_incident · assign_task · create_agent · LLM JSON reply or rule fallback · tasks are claimed by the worker pool",
          theme="violet")
    p.text(fx, 508, "No agent-to-agent RPC exists: Orchestrator and pipeline call module functions in-process, and every action lands in incident_steps.", size=7.6, color=MUTED)
    # orchestration drives diagnosis + patch (gutter arrow to D)
    p.arrow([(1364, 252), (1339, 252), (1339, 862), (1331, 862)], color="#8067D6", width=1.4)
    p.text(1334, 852, "run()", size=6.8, color="#6D4BD1", anchor="end", weight=600)
    # Orchestrator -> factory (elbow below row1)
    p.arrow([(1650, 302), (1650, 309), (1860, 309), (1860, 314)], color="#8067D6", width=1.2, dash="3 2")

    # ======================================================================
    # G · AGENT ROSTER  (right, 534..766)
    # ======================================================================
    GX, GY, GW, GH = 1348, 534, 1008, 232
    p.band(GX, GY, GW, GH, "G", "AGENT ROSTER — NINE SEEDED AGENTS", "rows in agents · persona · tier · accuracy", "violet")
    gx = GX + 16
    cw5 = 187
    xs5g = [gx + i * (cw5 + 10) for i in range(5)]
    agents = [
        ("Orchestrator", "Lead · T2", "decomposes, delegates, enforces budget & policy"),
        ("Sentinel", "Watchdog · T2", "probes every subject, opens incidents"),
        ("Tracer", "Forensics · T1", "normalises logs, clusters stack traces"),
        ("Cartographer", "Mapper · T1", "failure → file, function, commit"),
        ("Surgeon", "Fixer · T1", "writes the patch on a branch"),
        ("Warden", "Security · T1", "gates any patch before verification"),
        ("Verifier", "Prover · T1", "runs acceptance suites in a clean clone"),
        ("Herald", "Release · T1", "stages, canaries, rolls back, promotes"),
        ("Archivist", "Memory · T2", "keeps the incident ledger — seeded row only"),
    ]
    for i, (name, meta, purpose) in enumerate(agents):
        col, row = i % 5, i // 5
        x, y = xs5g[col], 580 + row * 76
        dashed = name == "Archivist"
        p.rect(x, y, cw5, 68, "#FFFFFF", "#B4A2E8", rx=8, sw=1.4, dash="3.5 3" if dashed else None)
        p.text(x + cw5 / 2, y + 18, name, size=10.1, color="#4C2F9E", weight=700, anchor="middle")
        p.text(x + cw5 / 2, y + 31, meta, size=7.7, color="#6D4BD1", weight=650, anchor="middle")
        for j, ln in enumerate(wrap(purpose, 7.4, cw5 - 16)[:2]):
            p.text(x + cw5 / 2, y + 44 + j * 9.2, ln, size=7.4, color=MUTED, anchor="middle")
    # auto-specialist dashed card (10th slot)
    x, y = xs5g[4], 580 + 76
    p.rect(x, y, cw5, 68, "#FFFFFF", "#B4A2E8", rx=8, sw=1.4, dash="3.5 3")
    p.text(x + cw5 / 2, y + 18, "Auto-specialists", size=10.1, color="#4C2F9E", weight=700, anchor="middle")
    p.text(x + cw5 / 2, y + 31, "created on demand · T0", size=7.7, color="#6D4BD1", weight=650, anchor="middle")
    p.text(x + cw5 / 2, y + 44, "one per unseen log-<sig> fault class", size=7.4, color=MUTED, anchor="middle")
    p.text(gx, 750, "Archivist has no module wiring — the ledger tables fulfil its role. Tracer is called inside Sentinel; Warden, Verifier and Herald are called by pipeline.mjs.",
           size=7.5, color=MUTED)
    # F -> G arrow (band to band)
    p.arrow([(1852, 522), (1852, 534)], color="#8067D6", width=1.2)

    # ======================================================================
    # K · DEPLOYMENT & ENVIRONMENTS  (right, 778..1088)
    # ======================================================================
    KX, KY, KW, KH = 1348, 778, 1008, 310
    p.band(KX, KY, KW, KH, "K", "DEPLOYMENT & ENVIRONMENTS", "documented in README / STAGING.md — not executed here", "slate")
    kx = KX + 16
    kw2 = 482
    kx2 = [kx, kx + kw2 + 12]
    k1 = [("Local dev host · this Mac — verified", "blue",
           "Postgres.app 3.0 (PostgreSQL 19) 127.0.0.1:5432 · db swarm_local · user healix · Node monolith 127.0.0.1:3300 · Code/start-healix.sh · state ~/.local/share/healix-pg · no Docker"),
          ("Canonical host — documented, not in archive", "slate",
           "pa: /home/ubuntu/swarm · systemd swarm.service :3300 · live console swarm.orilee.92.60.36.177.sslip.io · Swarm.app Electron :3302 with its own swarm_local")]
    for x, (t, th, s) in zip(kx2, k1):
        p.box(x, 824, kw2, 92, t, s, theme=th, dashed=(th == "slate"))
    k2 = [("Rehearsal target · subject.deploy", "amber",
           "local: supervisor.mjs spawns /bin/sh -c start_cmd · or systemd unit (sudo systemctl) · dirs .new / .prev / .failed · health 25 s · canary replay"),
          ("Production target · deploy.prod", "amber",
           "only via promote() · staging status must be 'deployed' · same gates · production rollback is automatic")]
    for x, (t, th, s) in zip(kx2, k2):
        p.box(x, 926, kw2, 92, t, s, theme=th)
    p.note(kx, 1036, "Seeded local subjects have no deploy manifest, so staging and production are configured but idle here. STAGING.md records measured rollbacks of 2 s (manual) and 15 s (canary contradiction); a build is refused when free -m available < heap + 512 MB.",
           KW - 32, size=7.6, lh=10.6)

    # ======================================================================
    # J · EXTERNAL INTEGRATIONS & HOST TOOLS  (right, 1100..1482)
    # ======================================================================
    JX, JY, JW, JH = 1348, 1100, 1008, 382
    p.band(JX, JY, JW, JH, "J", "EXTERNAL INTEGRATIONS & HOST TOOLS", "outbound HTTPS only — nothing calls in", "slate")
    jx = JX + 16
    jx2 = [jx, jx + kw2 + 12]
    ext = [("LLM provider — OpenAI compatible", "llm", "POST /chat/completions · GET /models · optional x-opencode-session · callers: Surgeon · chat · workers · Settings test · UNSET locally → rule fallback"),
           ("GitHub API — api.github.com", "external", "git refs · contents · pulls · tarball · PAT (SWARM_GITHUB_TOKEN) or GitHub App JWT · never merges a PR"),
           ("Connected projects", "external", "HTTP GET health checks + probes · journald on Linux via journalctl · seeded: orilee · openconnector · swarm"),
           ("Webhook subscribers", "external", "POST · x-swarm-signature: sha256=HMAC · 1 retry · every attempt logged · events: incident / patch / deployment"),
           ("Staging / production targets", "external", "health gate 25 s · canary replay GETs · restart: systemctl or local spawn · rollback to .prev"),
           ("Host OS tools — execFile", "config", "git · rsync · tar · journalctl · sudo systemctl · free -m · openssl · /bin/sh")]
    for i, (t, th, s) in enumerate(ext):
        col, row = i % 2, i // 2
        x, y = jx2[col], 1146 + row * 84
        key = {"llm": ("violet", True), "external": ("slate", True), "config": ("slate", False)}[th]
        p.box(x, y, kw2, 76, t, s, theme=key[0], dashed=key[1])
    p.note(jx, 1408, "Everything outbound is Node fetch() with AbortSignal timeouts; nothing is inbound except HTTP on 127.0.0.1:3300. Credentials are env-only and absent from this archive (SWARM_LLM_*, SWARM_GITHUB_TOKEN, SWARM_NOTIFY_WEBHOOK).",
           JW - 32, size=7.6, lh=10.6)

    # ======================================================================
    # H · DATA & STORES  (left, 478..1290)
    # ======================================================================
    HX, HY, HW, HH = 44, 478, 384, 812
    p.band(HX, HY, HW, HH, "H", "DATA & STORES — POSTGRESQL", "every module imports the same q() pool", "green")
    hx, hw = HX + 14, HW - 28
    p.cylinder(hx, 518, hw, 82, "PostgreSQL 19 · swarm_local", "127.0.0.1:5432 · pool max 4 · statement_timeout 5 s · only shared state across restarts", theme="green")
    groups = [
        ("Tenancy & settings · 5", "orgs · api_keys · webhooks · webhook_deliveries · settings",
         "key: org_id → orgs · key_hash unique · scopes jsonb · settings.key ('llm' | 'writes')"),
        ("Projects & telemetry · 5", "subjects · slo_samples · log_signatures · logs_cursor · notifications",
         "subjects: tier · health_url · checks jsonb · deploy jsonb · test_cmds · confidence_floor"),
        ("Code map · 3", "repo_files · symbols · index_runs",
         "subject_id → subjects in all three · symbols: file · name · kind · line · route"),
        ("Incidents & delivery · 4", "incidents · incident_steps · deployments · approvals",
         "level GENERATED: L1 high+health · L2 other high · L3 medium · L4 else · occurrences · hypothesis · patch"),
        ("Agents & skills · 3", "agents · skills · skill_runs",
         "agents: tier · accuracy · spawn_depth · skills_md · fault_class · tools jsonb"),
        ("Work, runs & transcripts · 6", "runs · llm_calls · chats · tasks · task_steps · agent_messages",
         "incident_id FK on runs + llm_calls · org_id without FK on chats / tasks / agent_messages"),
    ]
    gy = 612
    for (t, tabs, cols) in groups:
        p.card_left(hx, gy, hw, 92, t, [tabs], theme="green", note_lines=[cols])
        gy += 100
    p.note(hx, 1224, "26 tables (schema.sql + migrations 001–013) — the brief said 24; information_schema returns 26. 21 FK constraints, most ON DELETE CASCADE, incident refs SET NULL. No FK on approvals.subject_id/incident_id, chats.org_id, tasks.org_id, agent_messages.org_id/task_id.",
           hw, size=7.4, lh=10.2)

    # E -> J external connector (gutter between center and right columns)
    p.arrow([(1330, 1300), (1348, 1300)], color="#64748B", width=1.3)

    # center -> H data arrows (through the 18 px gutter at x 428..446)
    p.arrow([(446, 556), (429, 556)], color="#2F9E8D", width=1.3)   # C writes telemetry/incidents
    p.arrow([(446, 900), (429, 900)], color="#8067D6", width=1.3)   # D writes hypothesis/patch/llm_calls
    p.arrow([(446, 1230), (438, 1230), (438, 1272), (429, 1272)], color="#D28A28", width=1.3)  # E writes deployments

    # ======================================================================
    # I · CONFIG & DEFAULTS  (left, 1302..1482)
    # ======================================================================
    IX, IY, IW, IH = 44, 1302, 384, 180
    p.band(IX, IY, IW, IH, "I", "CONFIG & DEFAULTS", "env vars · settings table", "slate")
    ix, iw = IX + 14, IW - 28
    cfg_l = ["SWARM_PROBE=0 · probes off", "SWARM_EVERY_MS=60000", "SWARM_WORKERS=2", "SWARM_AUTOPILOT unset", "SWARM_WRITES=on · persisted", "SWARM_MAX_STEPS=24"]
    cfg_r = ["SWARM_TASK_STEPS=8", "confidence floor 0.55", "log_threshold 5", "log quiet 15 min", "SWARM_AUTO_STAGE ≠ 0", "SWARM_UI creds unset"]
    for i in range(6):
        yy = 1348 + i * 15.2
        p.add(f'<rect x="{ix}" y="{yy - 6}" width="5" height="5" rx="1.2" fill="#94A3B8"/>')
        p.text(ix + 10, yy, cfg_l[i], size=7.5, color=BODY, weight=500)
        p.add(f'<rect x="{ix + iw/2 + 4}" y="{yy - 6}" width="5" height="5" rx="1.2" fill="#94A3B8"/>')
        p.text(ix + iw / 2 + 14, yy, cfg_r[i], size=7.5, color=BODY, weight=500)
    p.note(ix, 1452, "settings: llm {url, key, model, models} · writes {on} — saved from the console, restored at boot into process.env.",
           iw, size=7.2, lh=9.8)

    # ======================================================================
    # L · TRUST BOUNDARIES & SECURITY CONTROLS  (full width, 1496..1624)
    # ======================================================================
    LX, LY, LW, LH = 44, 1496, 2312, 128
    p.band(LX, LY, LW, LH, "L", "TRUST BOUNDARIES & SECURITY CONTROLS",
           "gates every write, deploy and outbound action — enforced in code", "red")
    pills = [("HTTP Basic auth — optional", None), ("swk_ keys — sha256, scoped", None), ("x-swarm-token internal POSTs", None),
             ("loopback 127.0.0.1 only", None), ("org filters — partial", "red"), ("Warden: forbidden paths", None),
             ("Warden: secret patterns", None), ("no dep / lockfile edits", None), ("diff ≤ 40 lines · ≤ 3 files", None),
             ("no base-branch writes · never merges", None), ("subject tests pass", None), ("L1/L2 approval gate", None),
             ("health gate · canary · rollback", None), ("kill switch SWARM_WRITES=0", None), ("HMAC-signed webhooks", None),
             ("audit: steps · runs · llm_calls", None), ("GAP: no redaction or retention", "red"), ("GAP: uneven tenancy", "red")]
    y_end = p.flow_pills(LX + 14, LY + 40, LW - 28, pills, theme="slate", size=7.6, h=21, row_gap=5, gap=5)
    print("pill rows span y", LY + 40, "->", y_end)
    p.text(LX + 14, y_end + 18 if y_end > LY + 62 else LY + 84, "A fix cannot merge a PR or touch auth, billing, migrations, .env, session, secrets or tenancy paths. Staging and production roll back on a failed health gate or canary; L1/L2 production promotion needs a human approval row.",
           size=7.6, color="#8E241B", weight=450)

    # ---------------------------------------------------------------- footer
    p.text(44, 1652, "HEALIX · System architecture poster · v1.0 · 2026-12-26 · source snapshot HEALIX-source-2026-12-26.zip · 28 modules · 26 tables · 9 agents · 15 console pages · companion: HEALIX-Architecture-2026-12-26.html (12 diagrams)",
           size=7.4, color="#8FA0B3")
    p.text(2356, 1652, "Sheet 1 / 1 · light poster · verified against the local instance", size=7.4, color="#8FA0B3", anchor="end")
    return p.svg()


HTML_WRAP = """<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>HEALIX — System architecture poster · 2026-12-26</title>
<style>
  html,body{{margin:0;padding:0;background:#EEF2F7}}
  .sheet{{max-width:2400px;margin:0 auto;padding:0}}
  svg{{display:block;width:100%;height:auto}}
  @media print{{
    @page{{size:25in 17.5in;margin:0}}
    html,body{{background:#F7F9FC}}
    .sheet{{max-width:none;margin:0;padding:0}}
    svg{{width:2400px;height:1680px}}
  }}
</style></head>
<body><div class="sheet">{svg}</div></body></html>"""

if __name__ == "__main__":
    svg = build()
    f = OUT / "HEALIX-System-Architecture-2026-12-26.svg"
    f.write_text(svg, encoding="utf-8")
    h = OUT / "HEALIX-System-Architecture-2026-12-26.html"
    h.write_text(HTML_WRAP.format(svg=svg), encoding="utf-8")
    print("wrote", f.name, len(svg), "bytes ·", h.name, h.stat().st_size, "bytes")
