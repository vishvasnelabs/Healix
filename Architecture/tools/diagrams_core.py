"""HEALIX architecture diagrams — core system views (01–04)."""
from __future__ import annotations
from svgkit import SVG, PAL, INK, MUTED, DIM, tw, wrap


def _group_chip(s, x, y, w, h, title, tables, size=7.7):
    s.rect(x, y, w, h, fill="rgba(46,16,101,0.35)", stroke="#4c1d95", rx=7, sw=1.0)
    s.text(x + 10, y + 16, title, size=9.2, color="#ddd6fe", weight=700)
    lines = []
    cur = ""
    for t in tables.split(" · "):
        trial = f"{cur} · {t}" if cur else t
        if tw(trial, size) > w - 20 and cur:
            lines.append(cur)
            cur = t
        else:
            cur = trial
    if cur:
        lines.append(cur)
    for i, ln in enumerate(lines[:3]):
        s.text(x + 10, y + 28 + i * 10.0, ln, size=size, color="#b9a8ee")


# ---------------------------------------------------------------------------
# 01 · System architecture
# ---------------------------------------------------------------------------
def d01():
    s = SVG("d01", 1600, 990, "HEALIX system architecture")
    s.text(34, 36, "01 · SYSTEM ARCHITECTURE", size=11, color="#22d3ee", weight=700, spacing="0.1em")
    s.text(34, 56, "One Node.js monolith, one PostgreSQL database, five outbound integration surfaces",
           size=9.4, color=MUTED)

    # ---- clients ---------------------------------------------------------
    s.zone(30, 76, 252, 300, "Clients", "frontend")
    s.box(46, 112, 220, 74, "Operator browser", ["15 static console pages", "shell.css · app.js · fetch()", "no SPA framework, no build"],
          kind="frontend", title_size=11.4, sub_size=8.4)
    s.box(46, 206, 220, 72, "API / CLI clients", ["curl · scripts · CI", "Bearer swk_ · x-swarm-token"],
          kind="frontend", title_size=11.4, sub_size=8.8)
    s.note(46, 292, ["UI auth is optional Basic", "auth (SWARM_UI_USER/PASS).", "Server binds 127.0.0.1 only."],
           title="Exposure", kind="security", w=220, size=7.9)

    # ---- monolith --------------------------------------------------------
    s.zone(312, 76, 880, 648, "HEALIX · one Node.js process  (code name: swarm) · src/ · 28 ESM modules", "backend",
           sub="single deployable · no internal network")
    s.box(336, 110, 814, 58, "HTTP server · server.mjs", None, kind="backend", title_size=12.0)
    s.text(357, 148, "node:http · 127.0.0.1:3300 · 46 literal + 13 regex API branches · 15 page routes · /api/chat · static files",
           size=8.2, color="#cbd5e1")
    # request-facing helpers
    row = [("Console (public/)", ["15 HTML pages · shell.css", "app.js = fetch helper"]),
           ("Auth + tenancy", ["basicOk · Bearer swk_ keys", "contextFor → org → scope()"]),
           ("Chat handler", ["/api/chat · 5 allowed actions", "LLM JSON or rule fallback"]),
           ("Settings (persisted)", ["settings.llm · settings.writes", "kill switch · model list"])]
    for i, (t, sub) in enumerate(row):
        x = 336 + i * 205
        s.box(x, 180, 195, 62, t, sub, kind="frontend" if i == 0 else "backend",
              title_size=10.9, sub_size=8.7)

    # background loops
    s.text(338, 262, "IN-PROCESS LOOPS  (timers inside the same process — not separate services)",
           size=8.6, color="#34d399", weight=700, spacing="0.04em")
    loops = [("Sentinel loop", ["every 60 s · SWARM_PROBE", "probeAll · scanLogs · settle", "+ reindex stale (10 min)"]),
             ("Worker pool × SWARM_WORKERS", ["default 2 · claim task", "LLM step → delegate/report", "heartbeat · requeue stale"]),
             ("Autopilot (opt-in)", ["SWARM_AUTOPILOT=1", "every 15 min · limit 2", "diagnose → patch"]),
             ("Request handlers", ["POST /api/incidents/:id/…", "orchestrate · diagnose · patch", "deploy · promote · approve"])]
    for i, (t, sub) in enumerate(loops):
        x = 336 + i * 205
        s.box(x, 272, 195, 72, t, sub, kind="agent" if i < 3 else "backend",
              title_size=10.3, sub_size=8.6)

    # module chips
    s.text(338, 374, "AGENT & SUPPORT MODULES  (plain ESM functions — imported, not called over the network)",
           size=8.6, color="#60a5fa", weight=700, spacing="0.04em")
    rows = [
        [("Cartographer", "agent"), ("Surgeon", "agent"), ("Warden", "agent"), ("Verifier", "agent"),
         ("GitHub client", "backend"), ("Herald", "agent")],
        [("Tracer", "backend"), ("Logs", "backend"), ("Notifier", "backend"), ("Webhooks", "backend"),
         ("Factory", "agent"), ("Skills", "agent")],
        [("Indexer", "backend"), ("Inject", "backend"), ("Drills", "backend"), ("State machine", "backend"),
         ("Reports", "backend"), ("Onboarding", "backend")],
    ]
    for ri, row in enumerate(rows):
        for ci, (name, kind) in enumerate(row):
            x = 336 + ci * 136
            y = 384 + ri * 52
            s.box(x, y, 127, 44, name, None, kind=kind, title_size=10.4, dot=True)

    # db module
    s.box(336, 560, 814, 44, "db.mjs · pg Pool", None, kind="db", title_size=11.0, tag="max 4 · 5 s timeout")
    s.text(357, 592, "every data-touching module imports q() / pool from here — the only path to PostgreSQL",
           size=8.8, color="#c4b5fd")
    s.arrow([(1082, 536), (1082, 560)], color="#a78bfa", arrow_end=True)
    s.text(1072, 553, "imports q()", size=8.4, color="#a78bfa", anchor="end")

    # boot footnote inside zone
    s.text(338, 634, "BOOT", size=8.4, color="#34d399", weight=700)
    s.text(378, 634, "restore settings.writes + settings.llm → start workers → autopilot if SWARM_AUTOPILOT=1",
           size=8.7, color="#94a3b8")
    s.text(378, 650, "→ sentinel tick at +3 s then every 60 s → listen 127.0.0.1:3300",
           size=8.7, color="#94a3b8")
    s.text(338, 672, "SHUTDOWN / FACTS", size=8.4, color="#34d399", weight=700)
    s.text(476, 672, "SIGTERM → server.close() → pool.end() · Node 20+ · only dep = pg · no build step",
           size=8.7, color="#94a3b8")
    s.text(476, 688, "all routes live in server.mjs (~1 140 lines) · 28 ESM modules in src/",
           size=8.7, color="#94a3b8")

    # arrow HTTP server -> db (channel on the right)
    s.arrow([(1136, 139), (1172, 139), (1172, 575), (1150, 575)], color="#a78bfa", width=1.4)


    # ---- clients -> server ----------------------------------------------
    s.arrow([(266, 136), (336, 136)], color="#22d3ee", width=1.6)
    s.rect(287, 120, 52, 13, fill="#020617", stroke="none", rx=3)
    s.text(313, 130, "HTTP :3300", size=7.8, color="#22d3ee", anchor="middle")
    s.arrow([(266, 232), (300, 232), (300, 160), (336, 160)], color="#22d3ee", width=1.3, dash="4 3")

    # ---- monolith <-> externals -----------------------------------------
    ext = [
        (140, "LLM provider", ["OpenAI-compatible POST /chat/completions", "GET /models · optional x-opencode-session", "callers: Surgeon · chat · workers · Settings test"], 80),
        (232, "GitHub (api.github.com)", ["REST: git refs · contents · pulls · tarball", "PAT (SWARM_GITHUB_TOKEN) or GitHub App JWT", "callers: pipeline · Verifier · Herald"], 88),
        (324, "Connected projects", ["HTTP GET health checks + probes", "journald on Linux via journalctl", "seeded: orilee · openconnector · swarm"], 80),
        (406, "Webhook subscribers", ["POST + x-swarm-signature: sha256=HMAC", "1 retry · every attempt logged", "events: incident / patch / deployment"], 68),
        (494, "Staging / production targets", ["per-subject deploy manifest", "systemd unit (sudo) or local process", "health gate + canary replay GETs"], 92),
    ]
    s.zone(1212, 76, 358, 600, "External integration surfaces", "external", sub="HTTP(S) outbound only")
    for cy, title, sub, h in ext:
        y = cy - h / 2
        s.box(1228, y, 326, h, title, sub, kind="external", title_size=10.7, sub_size=8.3)
        s.arrow([(1192, cy), (1228, cy)], color="#fbbf24", width=1.5)
    s.text(1228, 560, "HOST OS TOOLS invoked by modules", size=8.4, color="#94a3b8", weight=700)
    s.text(1228, 576, "git (blame, clone) · rsync (copy tree) · tar (tarball)", size=8.0, color="#7c8ba1")
    s.text(1228, 590, "sudo systemctl · free -m (build headroom) · openssl", size=8.0, color="#7c8ba1")

    # key fact
    s.note(1212, 700, ["28 ESM modules load into ONE process.", "The nine agents are rows + functions, not", "containers. Timers (sentinel 60 s, 2 workers,",
                       "autopilot 15 min) run in-process. PostgreSQL is", "the only shared state; no broker or queue tier."],
           title="MODULAR MONOLITH — NOT MICROSERVICES", kind="backend", w=358, size=8.4)

    # ---- PostgreSQL zone -------------------------------------------------
    s.zone(312, 758, 880, 180, "PostgreSQL · database swarm_local", "db", sub="26 tables (base schema + 13 migrations)")
    groups = [
        ("Tenancy & settings · 5", "orgs · api_keys · webhooks · webhook_deliveries · settings"),
        ("Projects & telemetry · 5", "subjects · slo_samples · log_signatures · logs_cursor · notifications"),
        ("Code map · 3", "repo_files · symbols · index_runs"),
        ("Incidents & delivery · 4", "incidents · incident_steps · deployments · approvals"),
        ("Agents & skills · 3", "agents · skills · skill_runs"),
        ("Work & transcripts · 6", "runs · llm_calls · chats · tasks · task_steps · agent_messages"),
    ]
    for i, (t, tbls) in enumerate(groups):
        gx = 334 + (i % 3) * 282
        gy = 798 + (i // 3) * 56
        _group_chip(s, gx, gy, 270, 52, t, tbls, size=8.0)
    s.arrow([(1140, 724), (1140, 758)], color="#a78bfa", width=1.6)
    s.text(1128, 745, "pg wire · SQL", size=8.4, color="#a78bfa", anchor="end")

    # legend
    s.legend(34, 960, [("frontend", "console / client"), ("backend", "Node backend module"), ("agent", "AI agent module"),
                       ("db", "PostgreSQL"), ("external", "external service"), ("security", "gate / stop"), ("storage", "host tooling")],
             size=9.0)
    s.text(1566, 970, "solid = runtime call   ·   dashed = conditional / scheduled", size=8.8, color=DIM, anchor="end")
    return dict(slug="01-system-overview", title="Overall system architecture",
                subtitle="Frontend, monolith backend, background loops, agents, PostgreSQL and external integrations",
                svg=s.render())


DIAGRAMS_CORE = [d01]
