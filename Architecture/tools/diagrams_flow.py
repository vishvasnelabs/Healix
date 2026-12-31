"""07 · Incident lifecycle flowchart; 08 · Lifecycle sequence diagram."""
from __future__ import annotations
from svgkit import SVG, MUTED, DIM, tw, wrap, PAL


def _diamond(s, cx, cy, hw, hh, lines, kind="external", size=8.0, title=None):
    p = PAL.get(kind, PAL["external"])
    pts = f"{cx - hw},{cy} {cx},{cy - hh} {cx + hw},{cy} {cx},{cy + hh}"
    s.add(f'<polygon points="{pts}" fill="{p["fill"]}" stroke="{p["stroke"]}" stroke-width="1.5"/>')
    lh = size + 2.6
    n = len(lines)
    y0 = cy - (n - 1) * lh / 2 + 3
    for i, ln in enumerate(lines):
        s.text(cx, y0 + i * lh, ln, size=size, color=p["text"], anchor="middle", weight=600)


def _proc(s, x, y, w, h, title, sub=None, kind="backend", title_size=10.6, sub_size=8.0):
    s.box(x, y, w, h, title, sub, kind=kind, title_size=title_size, sub_size=sub_size)


# ---------------------------------------------------------------------------
# 07 · Lifecycle flowchart
# ---------------------------------------------------------------------------
def d07():
    W, H = 1700, 1400
    s = SVG("d07", W, H, "HEALIX end-to-end incident lifecycle flowchart")
    s.text(34, 36, "07 · END-TO-END WORKFLOW", size=11, color="#4ade80", weight=700, spacing="0.1em")
    s.text(34, 56, "From monitoring to production: every node follows pipeline.mjs / herald.mjs / orchestrator.mjs control flow",
           size=9.4, color=MUTED)

    colx, colw = 330, 570
    bx, bw = 960, 700     # branch column

    # ---- parallel log path ----
    s.zone(24, 70, 286, 600, "Parallel log path", "backend", sub="Linux only")
    s.box(38, 104, 258, 58, "journald", ["journalctl -o json --after-cursor", "cursor persisted in logs_cursor"], kind="backend", title_size=10.4, sub_size=7.8)
    s.box(38, 184, 258, 66, "Tracer", ["classify() → level", "normalise() → sha1 signature + title"], kind="backend", title_size=10.4, sub_size=7.8)
    s.box(38, 272, 258, 58, "threshold", ["≥ log_threshold (default 5)", "identical signatures grouped"], kind="backend", title_size=10.4, sub_size=7.8)
    s.box(38, 352, 258, 66, "log incident", ["severity medium → level L3", "occurrences counter", "auto-resolves after 15 quiet min"], kind="agent", title_size=10.4, sub_size=7.8)
    s.arrow([(167, 162), (167, 184)], color="#34d399")
    s.arrow([(167, 250), (167, 272)], color="#34d399")
    s.arrow([(167, 330), (167, 352)], color="#34d399")
    s.arrow([(296, 385), (312, 385), (312, 268), (330, 268)], color="#34d399", width=1.4)
    s.text(316, 330, "log incident", size=7.4, color="#34d399", anchor="middle")
    s.text(38, 462, "Only runs when a subject has log_source set.", size=7.9, color="#94a3b8")
    s.text(38, 478, "Seed subjects set log_hint only, so log scanning is idle", size=7.9, color="#94a3b8")
    s.text(38, 494, "until log_source is configured (Linux host).", size=7.9, color="#94a3b8")

    # ---- main path ----
    _proc(s, colx, 96, colw, 54, "1 · WATCH  —  Sentinel loop every 60 s (or POST /api/probe)",
          ["every enabled subject · checks[] or single health URL · status → marker → latency precedence"], kind="frontend")
    s.arrow([(615, 150), (615, 168)], color="#94a3b8")

    _diamond(s, 615, 192, 150, 24, ["healthy?"], kind="ok")
    s.arrow([(765, 192), (960, 192)], color="#4ade80")
    s.text(860, 184, "yes", size=7.8, color="#4ade80", anchor="middle")
    s.box(bx, 168, 640, 50, "healthy → auto-resolve", ["open health / latency incidents with no PR are closed (step 'resolved') · log incidents settle on a 15 min timer"], kind="ok", title_size=10.4, sub_size=7.8)
    s.arrow([(615, 216), (615, 240)], color="#fbbf24")
    s.text(626, 233, "fault", size=7.8, color="#fbbf24")

    _proc(s, colx, 242, colw, 62, "2 · INCIDENT  —  open or update",
          ["fingerprint sha1(slug|kind|title) · unique(subject_id, fingerprint) · occurrences++ · last_seen",
           "probe fault severity = high (health → L1, latency → L2) · log fault severity = medium (L3)"], kind="db")
    s.arrow([(615, 304), (615, 322)], color="#a78bfa")

    _diamond(s, 615, 348, 196, 26, ["Cartographer: confidence ≥ floor (0.55)?"], kind="external")
    s.arrow([(811, 348), (960, 348)], color="#fb7185")
    s.text(880, 340, "no", size=7.8, color="#fb7185", anchor="middle")
    s.box(bx, 324, 640, 48, "needs_human — stop", ["evidence insufficient or ambiguous: verdict 'insufficient' recorded on the incident; no patch is attempted"], kind="security", title_size=10.4, sub_size=7.8)
    s.arrow([(615, 374), (615, 394)], color="#4ade80")
    s.text(626, 388, "actionable", size=7.8, color="#4ade80")

    _proc(s, colx, 396, colw, 56, "3 · PROPOSE  —  Surgeon",
          ["kill switch off → refused (no branch written) · recipe optional-array · else LLM JSON {find, replace}",
           "find must match exactly once · prompt/response written to llm_calls"], kind="agent")
    s.arrow([(615, 452), (615, 470)], color="#60a5fa")

    _diamond(s, 615, 496, 122, 26, ["4 · Warden gates pass?"], kind="external")
    s.arrow([(737, 496), (960, 496)], color="#fb7185")
    s.text(850, 488, "block", size=7.8, color="#fb7185", anchor="middle")
    s.box(bx, 470, 640, 50, "blocked — stop", ["forbidden path glob · secret pattern in added lines · package.json / lockfile change · > 40 changed lines or > 3 files"], kind="security", title_size=10.4, sub_size=7.8)
    s.arrow([(615, 522), (615, 542)], color="#4ade80")
    s.text(626, 536, "cleared", size=7.8, color="#4ade80")

    _proc(s, colx, 544, colw, 54, "5 · TEST  —  Verifier (only if subject.require_tests)",
          ["fresh shallow clone → apply patched file → run each test_cmds via /bin/sh (180 s each)",
           "baseline suite is captured before proposing so the Surgeon can read the assertions"], kind="agent")
    s.arrow([(615, 598), (615, 616)], color="#60a5fa")

    _diamond(s, 615, 642, 108, 26, ["tests green?"], kind="external")
    s.arrow([(723, 642), (960, 642)], color="#fb7185")
    s.text(840, 634, "fail", size=7.8, color="#fb7185", anchor="middle")
    s.box(bx, 618, 640, 48, "tests_failed — stop", ["non-zero exit or no command ran is never a pass · nothing is written to GitHub"], kind="security", title_size=10.4, sub_size=7.8)
    s.arrow([(615, 668), (615, 688)], color="#4ade80")
    s.text(626, 682, "pass", size=7.8, color="#4ade80")

    _proc(s, colx, 690, colw, 54, "6 · PULL REQUEST  —  GitHub",
          ["branch swarm/incident-<id8> · putFile commit · openPR (title, cause, diff, gates, evidence)",
           "assertNotBase() refuses the base branch · no merge API exists in the code"], kind="external")
    s.arrow([(615, 744), (615, 762)], color="#fbbf24")

    _diamond(s, 615, 788, 170, 28, ["deploy manifest AND SWARM_AUTO_STAGE ≠ '0'?"], kind="external")
    s.arrow([(785, 788), (960, 788)], color="#fb7185")
    s.text(870, 780, "no", size=7.8, color="#fb7185", anchor="middle")
    s.box(bx, 764, 640, 48, "PR opened — stop", ["waiting for a human to review and merge; the swarm never merges a pull request"], kind="ok", title_size=10.4, sub_size=7.8)
    s.arrow([(615, 816), (615, 836)], color="#4ade80")
    s.text(626, 830, "yes", size=7.8, color="#4ade80")

    _proc(s, colx, 838, colw, 60, "7 · REHEARSAL  —  Herald deploys staging",
          ["fetch tarball or rsync copy tree → optional build (needs free -m headroom) → .prev swap → restart",
           "(systemd unit or local supervisor) → health gate 25 s → canary replay with latency budget max(1.5 s, 3×p95)"], kind="agent")
    s.arrow([(615, 898), (615, 916)], color="#60a5fa")

    _diamond(s, 615, 942, 150, 26, ["health gate + canary clean?"], kind="external")
    s.arrow([(765, 942), (960, 942)], color="#fb7185")
    s.text(860, 934, "no", size=7.8, color="#fb7185", anchor="middle")
    s.box(bx, 918, 640, 48, "auto rollback", ["deployment → rolled_back · .prev restored · restart · health check · incident step + webhook"], kind="security", title_size=10.4, sub_size=7.8)
    s.arrow([(615, 968), (615, 988)], color="#4ade80")
    s.text(626, 982, "deployed", size=7.8, color="#4ade80")

    _diamond(s, 615, 1014, 128, 26, ["deploy.prod.auto === true?"], kind="external")
    s.arrow([(743, 1014), (960, 1014)], color="#fbbf24")
    s.text(850, 1006, "no", size=7.8, color="#fbbf24", anchor="middle")
    s.box(bx, 990, 640, 48, "staged only — stop", ["no production target configured or auto-promote not opted in; the deployment stays at rehearsal"], kind="ok", title_size=10.4, sub_size=7.8)
    s.arrow([(615, 1040), (615, 1056)], color="#4ade80")
    s.text(626, 1054, "yes", size=7.8, color="#4ade80")

    _diamond(s, 615, 1082, 136, 24, ["level L1 or L2?"], kind="external")
    # no -> L3/L4 auto-promote straight down
    s.arrow([(615, 1106), (615, 1152)], color="#4ade80")
    s.text(626, 1128, "L3 / L4  →  auto-promote", size=7.8, color="#4ade80")
    # yes -> approval box on the right
    s.arrow([(751, 1082), (960, 1082)], color="#fb7185")
    s.text(852, 1074, "L1 / L2", size=7.8, color="#fb7185", anchor="middle")
    s.box(bx, 1058, 380, 50, "Approval — pending", ["approvals row · title, impact, level, payload(deployment)", "operator Approve / Reject via /api/approvals/:id/*"], kind="security", title_size=10.4, sub_size=7.8)
    s.box(bx + 420, 1058, 220, 50, "Reject", ["approval rejected · step"], kind="security", title_size=10.2, sub_size=7.8)
    s.arrow([(1340, 1082), (1380, 1082)], color="#fb7185")
    s.arrow([(1150, 1108), (1150, 1130), (615, 1130), (615, 1152)], color="#4ade80", width=1.5)
    s.text(1120, 1126, "approved → promote(deployment)", size=7.6, color="#4ade80", anchor="middle")

    _proc(s, colx, 1154, colw, 54, "8 · PRODUCTION  —  promote() → deploy(env = production)",
          ["requires staging deployment status = deployed · manifest deploy.prod {target_dir, unit, health, source}",
           "same gates as rehearsal: swap → restart → health gate → canary → automatic rollback on failure"], kind="agent")
    s.arrow([(615, 1208), (615, 1224)], color="#60a5fa")

    _diamond(s, 615, 1250, 140, 26, ["production healthy?"], kind="external")
    s.arrow([(755, 1250), (960, 1250)], color="#fb7185")
    s.text(858, 1242, "no", size=7.8, color="#fb7185", anchor="middle")
    s.box(bx, 1226, 640, 48, "production auto rollback", ["previous production build restored · deployment rolled_back · incident step + webhook"], kind="security", title_size=10.4, sub_size=7.8)
    s.arrow([(615, 1276), (615, 1296)], color="#4ade80")
    s.text(626, 1290, "yes", size=7.8, color="#4ade80")

    _proc(s, colx, 1298, colw, 52, "9 · PROMOTED",
          ["deployment row (env=production, deployed) · incident → verifying · step 'promoted' · webhook deployment.staged/…"],
          kind="ok")
    s.legend(34, 1368, [("backend", "process step"), ("agent", "agent / delivery step"), ("db", "database write"),
                        ("external", "decision gate"), ("security", "stop / rollback"), ("ok", "terminal success")], size=8.6)
    s.text(1666, 1376, "all steps, refusals and gates are appended to incident_steps", size=8.2, color=DIM, anchor="end")
    return dict(slug="07-incident-lifecycle", title="End-to-end incident workflow",
                subtitle="Detection → diagnosis → patch → gates → tests → PR → rehearsal → approval → production → rollback",
                svg=s.render())


# ---------------------------------------------------------------------------
# 08 · Sequence diagram
# ---------------------------------------------------------------------------
def d08():
    W, H = 1800, 1180
    s = SVG("d08", W, H, "HEALIX lifecycle sequence diagram")
    s.text(34, 36, "08 · LIFECYCLE SEQUENCE", size=11, color="#60a5fa", weight=700, spacing="0.1em")
    s.text(34, 56, "One incident, left to right through the components — the solid path is the happy case; branches are noted at the right",
           size=9.4, color=MUTED)

    actors = [("Sentinel", "backend"), ("Orchestrator", "agent"), ("Pipeline", "agent"), ("Cartographer", "agent"),
              ("Surgeon", "agent"), ("LLM provider", "external"), ("Warden", "agent"), ("Verifier", "agent"),
              ("GitHub API", "external"), ("Herald", "agent"), ("Staging / Prod", "external"),
              ("PostgreSQL", "db"), ("Operator", "frontend")]
    xs = {}
    start_x, step = 92, 134
    for i, (name, kind) in enumerate(actors):
        cx = start_x + i * step
        xs[name] = cx
        s.box(cx - 63, 80, 126, 40, name, None, kind=kind, title_size=8.5, align="center", dot=False, rx=7)
        s.add(f'<line x1="{cx}" y1="120" x2="{cx}" y2="1090" stroke="#334155" stroke-width="1.1" stroke-dasharray="4 4"/>')

    def msg(y, a, b, text, color="#94a3b8", dash=None, ret=False, size=7.4, anchor_mid=True):
        x1, x2 = xs[a], xs[b]
        # keep arrow direction truthful; for returns draw from b to a
        if ret:
            x1, x2 = x2, x1
        if abs(x1 - x2) < 4:
            x1 += 6
            x2 -= 6
        pts = [(x1, y), (x2, y)]
        s.arrow(pts, color=color, width=1.3, dash=dash)
        mx = (x1 + x2) / 2
        lines = text if isinstance(text, list) else [text]
        for j, ln in enumerate(lines):
            wpx = tw(ln, size) + 10
            yy = y - 6 - (len(lines) - 1 - j) * 10
            s.rect(mx - wpx / 2, yy - 9, wpx, 11.5, fill="#020617", stroke="none", rx=2)
            s.text(mx, yy, ln, size=size, color=color if color != "#94a3b8" else "#cbd5e1", anchor="middle")
        return y

    # messages
    y = 150
    msg(y, "Sentinel", "PostgreSQL", "1  upsert incident (fingerprint) + step 'detected'", "#34d399"); y += 38
    msg(y, "Orchestrator", "PostgreSQL", "2  plan + budget · transition diagnosing", "#60a5fa"); y += 34
    msg(y, "Orchestrator", "Cartographer", "3  diagnose(incidentId)", "#60a5fa"); y += 32
    msg(y, "Cartographer", "PostgreSQL", "4  save hypothesis (confidence, suspect, blame) · step + run", "#a78bfa"); y += 30
    s.text(xs["Cartographer"] + 8, y, "confidence < floor → needs_human (stop)", size=7.0, color="#fb7185"); y += 26
    msg(y, "Orchestrator", "Pipeline", "5  patchIncident(id)", "#60a5fa"); y += 32
    msg(y, "Pipeline", "Surgeon", "6  propose(subject, incident, hypothesis)", "#60a5fa"); y += 30
    msg(y, "Surgeon", "LLM provider", "7  POST /chat/completions  (JSON find → replace)", "#fbbf24"); y += 28
    s.text(xs["Surgeon"] + 8, y, "recipe optional-array runs first (no model call)", size=7.0, color="#fbbf24"); y += 26
    msg(y, "LLM provider", "Surgeon", "8  {find, replace, explanation} + usage", "#fbbf24", ret=True, dash="4 3"); y += 30
    msg(y, "Surgeon", "PostgreSQL", "9  llm_calls (verbatim) + runs", "#a78bfa"); y += 32
    msg(y, "Pipeline", "Warden", "10  checkPatch(files, subject) — 4 blocking gates", "#60a5fa"); y += 28
    msg(y, "Warden", "PostgreSQL", "11  blocked → step + stop · cleared → step + gate run", "#a78bfa"); y += 32
    msg(y, "Pipeline", "Verifier", "12  verify(files, test_cmds)  [if require_tests]", "#60a5fa"); y += 28
    msg(y, "Verifier", "GitHub API", "13  git clone --depth 1 (token)", "#fbbf24"); y += 28
    msg(y, "Verifier", "PostgreSQL", "14  run row + step verified / failed", "#a78bfa"); y += 32
    msg(y, "Pipeline", "GitHub API", "15  createBranch → putFile → openPR", "#fbbf24"); y += 28
    msg(y, "GitHub API", "Pipeline", "16  PR #, url, commit sha", "#fbbf24", ret=True, dash="4 3"); y += 30
    msg(y, "Pipeline", "PostgreSQL", "17  incidents.patch/pr_url/branch · steps · outcomes · webhook", "#a78bfa"); y += 34
    msg(y, "Pipeline", "Herald", "18  deploy(branch sha)  [deploy manifest && auto-stage]", "#60a5fa"); y += 30
    msg(y, "Herald", "GitHub API", "19  GET tarball/sha  [or rsync local copy tree]", "#fbbf24"); y += 28
    msg(y, "Herald", "Staging / Prod", "20  swap → restart → health gate → canary replay", "#fbbf24"); y += 28
    msg(y, "Herald", "PostgreSQL", "21  deployments (status, canary, health_ms) + steps", "#a78bfa"); y += 28
    s.text(xs["Herald"] + 8, y, "health / canary fail → rollback to .prev + restart", size=7.0, color="#fb7185"); y += 28
    msg(y, "Pipeline", "PostgreSQL", "22  L1/L2 → approvals row (pending) · L3/L4 → promote()", "#a78bfa"); y += 34
    msg(y, "Operator", "Herald", "23  Approve → promote(deploymentId)  [via /api/approvals/:id/approve]", "#22d3ee"); y += 30
    msg(y, "Herald", "Staging / Prod", "24  deploy.prod: swap → restart → health → canary", "#fbbf24"); y += 28
    msg(y, "Herald", "PostgreSQL", "25  deployments(env=production) · incident → verifying · step 'promoted'", "#a78bfa"); y += 34

    # branch notes
    s.note(32, 1110, ["Every message numbered 1–25 is accompanied by an incident_steps row (detected, diagnosed, proposed,",
                      "cleared/blocked, verified/failed, opened-pr, deployed, awaiting-approval, promoted, rolled_back, transition).",
                      "Failure branches stop the chain early and leave the incident at needs_human / failed; they never merge, never skip the gates."],
           title="AUDIT TRAIL", kind="db", w=1736, size=8.0)
    return dict(slug="08-lifecycle-sequence", title="Lifecycle sequence diagram",
                subtitle="Happy-path sequence across 13 lifelines with database writes annotated per step",
                svg=s.render())
