"""03 · Backend module dependencies, 04 · Runtime process model."""
from __future__ import annotations
from svgkit import SVG, MUTED, DIM, tw, wrap


def _mod(s, x, y, w, h, title, role, imports, kind="backend", tag=None, title_size=10.8):
    s.box(x, y, w, h, title, None, kind=kind, title_size=title_size, tag=tag)
    s.text(x + 21, y + 36, role, size=7.9, color="#cbd5e1")
    imp = f"↳ {imports}"
    lines = wrap(imp, 7.5, w - 28)[:2]
    for i, ln in enumerate(lines):
        s.text(x + 21, y + 50 + i * 9.6, ln, size=7.5, color="#93a4b8")


# ---------------------------------------------------------------------------
# 03 · Backend architecture & module dependencies
# ---------------------------------------------------------------------------
def d03():
    s = SVG("d03", 1600, 1016, "HEALIX backend module dependencies")
    s.text(34, 36, "03 · BACKEND ARCHITECTURE", size=11, color="#34d399", weight=700, spacing="0.1em")
    s.text(34, 56, "28 ES module files, imported into one process — module map with actual import lists",
           size=9.4, color=MUTED)

    # entry
    s.box(30, 76, 1540, 86, "server.mjs — the only entry point (HTTP server + process bootstrap)", None, kind="frontend",
          tag="entry · ~1 142 lines", title_size=12.0)
    s.text(51, 117, "imports 15 internal modules:  db · sentinel · indexer · cartographer · pipeline · herald · orchestrator · skills · factory · autopilot · worker · tenancy · webhooks · reports · onboarding   (+ dynamic import of skills.mjs in /api/skills/:id/test)",
           size=8.2, color="#cbd5e1")
    s.text(51, 133, "owns: node:http server · ~60 API branches · 15 page routes · static files · /api/chat · settings + kill switch · boot: startWorkers → startAutopilot? → sentinel timer → listen",
           size=8.2, color="#cbd5e1")
    s.text(51, 149, "all routes live in this one file — no router library, no controllers directory, no build step",
           size=8.2, color="#94a3b8")

    # zone A
    s.zone(30, 190, 520, 430, "Control & execution", "backend", sub="drives the pipeline")
    mods_a = [
        ("orchestrator.mjs", "plan() / run() · budget · specialists · skills",
         "state · cartographer · pipeline · factory · skills · db"),
        ("pipeline.mjs", "diagnose→propose→gate→verify→PR→stage",
         "cartographer · surgeon · warden · verifier · github · herald · factory · webhooks · db"),
        ("autopilot.mjs", "timed loop · diagnose + patch (opt-in)",
         "cartographer · pipeline · db"),
        ("worker.mjs", "task pool · LLM steps · delegate/report",
         "db   (LLM via fetch)"),
        ("drills.mjs", "D1–D12 fault drills + red-team checks",
         "sentinel · warden · verifier · orchestrator · herald · inject · db"),
        ("probe-cli.mjs", "one-shot probe from the shell",
         "sentinel · db"),
    ]
    coords = [(46, 232), (296, 232), (46, 360), (296, 360), (46, 488), (296, 488)]
    for (t, role, imp), (x, y) in zip(mods_a, coords):
        _mod(s, x, y, 238, 104, t, role, imp, kind="agent" if t.split(".")[0] in ("orchestrator", "pipeline") else "backend")

    # zone B
    s.zone(566, 190, 500, 430, "Detection, evidence & indexing", "backend", sub="what happened, where")
    mods_b = [
        ("sentinel.mjs", "probes + log ingestion + auto-resolve", "logs · tracer · notifier · webhooks · db"),
        ("cartographer.mjs", "frames → file → symbol → blame → hypothesis", "db   (+ git CLI for blame)"),
        ("logs.mjs", "journalctl reader · durable cursor", "tracer · db"),
        ("tracer.mjs", "classify · normalise · sha1 signature", "—   (node:crypto only)"),
        ("indexer.mjs", "symbol + Next.js route index (repo_path)", "db"),
        ("notifier.mjs", "one message per fault per quiet window", "db"),
    ]
    coords_b = [(582, 232), (822, 232), (582, 360), (822, 360), (582, 488), (822, 488)]
    for (t, role, imp), (x, y) in zip(mods_b, coords_b):
        _mod(s, x, y, 228, 104, t, role, imp, kind="backend")

    # zone C
    s.zone(1082, 190, 488, 430, "Change & delivery", "agent", sub="patch to production")
    mods_c = [
        ("surgeon.mjs", "recipe / LLM one-line find → replace", "—   (fs + LLM via fetch)"),
        ("warden.mjs", "4 blocking gates · fail closed", "—   (pure functions)"),
        ("verifier.mjs", "fresh clone → apply → test_cmds", "—   (git + /bin/sh)"),
        ("github.mjs", "branch · file · PR · tarball (never merges)", "—   (fetch + App JWT)"),
        ("herald.mjs", "deploy · health · canary · rollback · promote", "factory · webhooks · supervisor · db"),
        ("supervisor.mjs", "local rehearsal process control", "—   (child_process)"),
    ]
    coords_c = [(1098, 232), (1332, 232), (1098, 360), (1332, 360), (1098, 488), (1332, 488)]
    for (t, role, imp), (x, y) in zip(mods_c, coords_c):
        _mod(s, x, y, 222, 104, t, role, imp, kind="agent" if t in ("herald.mjs", "surgeon.mjs") else "backend")

    # arrows inside zones (primary call chain)
    # zone A: orchestrator -> pipeline
    s.arrow([(284, 284), (296, 284)], color="#34d399", width=1.5)
    # zone B: sentinel -> logs -> tracer
    s.arrow([(696, 336), (696, 360)], color="#34d399", width=1.5)
    s.arrow([(810, 412), (822, 412)], color="#34d399", width=1.5)
    # zone C: surgeon -> warden -> verifier -> github -> herald -> supervisor
    s.arrow([(1320, 284), (1332, 284)], color="#60a5fa", width=1.5)
    s.arrow([(1443, 336), (1443, 348), (1209, 348), (1209, 360)], color="#60a5fa", width=1.5)
    s.arrow([(1320, 412), (1332, 412)], color="#60a5fa", width=1.5)
    s.arrow([(1443, 464), (1443, 476), (1209, 476), (1209, 488)], color="#60a5fa", width=1.5)
    s.arrow([(1320, 540), (1332, 540)], color="#60a5fa", width=1.5)
    # zone captions
    s.text(46, 610, "orchestrator → pipeline  ·  sentinel → logs → tracer  ·  surgeon → warden → verifier → github → herald → supervisor",
           size=7.4, color="#94a3b8")
    s.text(582, 610, "arrows shown are the primary call chain; every import is listed on the cards", size=7.9, color="#8ca0b3")
    s.text(1098, 610, "agent modules are library code — no agent process, no queue", size=7.9, color="#8ca0b3")

    # governance strip
    s.zone(30, 640, 1540, 172, "Governance, integrations & shared services", "storage", sub="each imports db.mjs except inject.mjs")
    govs = [
        ("factory.mjs", ["agents as rows · outcomes", "T0→T1 · retire · depth ≤2"]),
        ("skills.mjs", ["runbooks draft→tested→active", "forbidden tool list enforced"]),
        ("webhooks.mjs", ["HMAC-SHA256 deliveries", "1 retry · deliveries logged"]),
        ("tenancy.mjs", ["orgs · swk_ keys · scopes", "contextFor(req)"]),
        ("onboarding.mjs", ["validate() + createSubject()", "org_id from request ctx"]),
        ("reports.mjs", ["SLA medians by stage", "cost per agent · denominators"]),
        ("state.mjs", ["transition() + guards", "refusals recorded"]),
        ("inject.mjs", ["drill HTTP + TLS endpoint", "no db import"]),
    ]
    for i, (t, rows) in enumerate(govs):
        x = 46 + i * 190
        s.box(x, 682, 178, 92, t, rows, kind="backend" if i != 7 else "external", title_size=10.2, sub_size=7.6)

    # db bar
    s.arrow([(801, 774), (801, 834)], color="#a78bfa", width=1.5)
    s.text(810, 808, "imports q() from db.mjs", size=7.8, color="#a78bfa")
    s.box(30, 834, 1540, 62, "db.mjs — the single data-access layer", None, kind="db", title_size=11.6, tag="pg · Pool · max 4 · 5 s")
    s.text(51, 872, "export const pool = new Pool({ connectionString: DATABASE_URL, max: 4, statement_timeout: 5000, query_timeout: 5000 })     export const q = (t, p) => pool.query(t, p)",
           size=7.9, color="#c4b5fd")
    s.text(51, 886, "every SQL statement in the system is a tagged template calling q(...) directly from its module — no ORM, no repository layer, no migrations runner (SQL files applied by hand / psql)",
           size=7.6, color="#a78bfa")
    s.arrow([(801, 896), (801, 916)], color="#a78bfa", width=1.5)
    s.box(430, 916, 740, 44, "PostgreSQL · database swarm_local", None, kind="db", title_size=10.6, tag="26 tables")
    s.text(451, 948, "the only shared state across restarts · schema.sql + migrations 001–013", size=7.9, color="#c4b5fd")

    s.legend(34, 986, [("backend", "backend module"), ("agent", "agent / pipeline module"), ("frontend", "HTTP entry"),
                       ("db", "database layer"), ("external", "external-only module")], size=8.8)
    s.text(1566, 994, "full import matrix in Appendix C", size=8.4, color=DIM, anchor="end")
    return dict(slug="03-backend-modules", title="Backend architecture & module dependencies",
                subtitle="28 ESM modules in one process: what each one does and what it imports",
                svg=s.render())


# ---------------------------------------------------------------------------
# 04 · Runtime process model
# ---------------------------------------------------------------------------
def d04():
    s = SVG("d04", 1600, 940, "HEALIX runtime process model")
    s.text(34, 36, "04 · RUNTIME PROCESSES", size=11, color="#34d399", weight=700, spacing="0.1em")
    s.text(34, 56, "One OS process, one event loop — four concurrent execution paths scheduled by timers",
           size=9.4, color=MUTED)

    s.zone(30, 76, 1540, 654, "Node.js process · server.mjs · 127.0.0.1:3300  (SWARM_WORKERS=2, SWARM_PROBE=0 in this local setup)",
           "backend", sub="in-process timers + HTTP handler · no child workers, no queue")

    def lane(y, h, label, kind, chips, xs=None):
        s.rect(44, y, 1512, h, fill="rgba(15,23,42,0.45)", stroke="#1e293b", rx=10, sw=1.0)
        s.text(58, y + 18, label, size=9.6, color={"agent": "#60a5fa", "backend": "#34d399", "frontend": "#22d3ee"}[kind],
               weight=700, spacing="0.05em")
        n = len(chips)
        w = (1484 - 14 * (n - 1)) / n
        for i, (t, sub) in enumerate(chips):
            x = 58 + i * (w + 14)
            lines = wrap(sub, 7.0, w - 18)[:3]
            s.box(x, y + 26, w, h - 40, t, lines, kind=kind if i < n - 1 else "db", title_size=9.2, sub_size=7.0, rx=7)
            if i < n - 1:
                s.arrow([(x + w, y + 26 + (h - 40) / 2), (x + w + 14, y + 26 + (h - 40) / 2)],
                        color="#475569", width=1.3)

    lane(126, 132, "PATH 1 · HTTP REQUEST  —  any browser page, API client or console fetch", "frontend", [
        ("Incoming HTTP", "server.mjs: createServer handler"),
        ("basicOk(req)", "Basic auth if UI creds are set · /api/health open · Bearer swk_ accepted"),
        ("contextFor(req)", "swk_ key → org + scopes · else default org (first row)"),
        ("scope(need)", "read / write / admin · 'default' context bypasses"),
        ("route handler", "if (url.pathname === …) chain, ~60 branches"),
        ("module or SQL", "call pipeline / cartographer / herald, or q(...) directly"),
        ("Response", "JSON (no-store) · static file · 401/404/500"),
    ])
    lane(268, 132, "PATH 2 · SENTINEL TICK  —  setInterval every 60 s (SWARM_EVERY_MS); first tick 3 s after boot; SWARM_PROBE=0 disables", "backend", [
        ("tick()", "setTimeout(3s) + setInterval(60s)"),
        ("probeAll()", "each enabled subject · checks[] or single health"),
        ("runCheck()", "status→marker→latency precedence"),
        ("write samples", "slo_samples · upsert incidents"),
        ("scanLogs()", "journalctl --after-cursor per log_source"),
        ("settleLogs()", "close kind=log after 15 quiet min"),
        ("reindex stale", "subjects with repo_path · every 10 min"),
        ("notify + emit", "notifications · HMAC webhooks"),
    ])
    lane(410, 132, "PATH 3 · WORKER POOL  —  SWARM_WORKERS loops (default 2); each awaits claim() every 4 s when idle", "agent", [
        ("claim()", "UPDATE tasks … FOR UPDATE SKIP LOCKED"),
        ("workTask()", "loop up to SWARM_TASK_STEPS (8)"),
        ("think()", "POST LLM chat/completions · JSON thought+action"),
        ("persist step", "task_steps · task progress · heartbeat"),
        ("delegate / report", "child task + agent_messages row"),
        ("finish", "status=done · message to Orchestrator"),
    ])
    lane(552, 132, "PATH 4 · AUTOPILOT TIMER  —  opt-in: SWARM_AUTOPILOT=1; first run 45 s, then every 15 min (SWARM_AUTOPILOT_EVERY_MS); limit 2", "agent", [
        ("tick()", "select open incidents without PR"),
        ("diagnose()", "cartographer · confidence score"),
        ("gate checks", "skip < 0.55 or insufficient"),
        ("writes guard", "requires SWARM_WRITES=1 · dryRun honoured"),
        ("patchIncident()", "propose → gate → verify → PR → stage"),
        ("record", "autopilot step on incident"),
    ])

    s.text(58, 704, "BOOT  restore settings.writes + settings.llm → startWorkers(SWARM_WORKERS) → startAutopilot() when SWARM_AUTOPILOT=1 → sentinel timer → listen 127.0.0.1:PORT",
           size=8.1, color="#94a3b8")
    s.text(58, 720, "STOP  SIGTERM → server.close() → pool.end() → process.exit(0); background timers are not individually cleared",
           size=8.1, color="#94a3b8")

    # external boundary strip
    boxes = [
        (30, 330, "Browser / API clients", ["HTTP :3300", "Basic / swk_ / x-swarm-token"], "frontend", 162),
        (360, 250, "PostgreSQL 5432", ["pg Pool max 4 · 5 s timeout", "26 tables · only shared state"], "db", 222),
        (654, 300, "Outbound HTTPS (fetch)", ["LLM · GitHub · project health URLs", "webhooks · staging/prod health + canary"], "external", 480),
        (1010, 340, "Host OS via execFile", ["journalctl · git · rsync · tar · sudo systemctl", "free -m · openssl · /bin/sh · local spawn"], "storage", 780),
        (1394, 176, "Filesystem", ["SWARM_STATE_DIR (~/.swarm)", "repo_path clone · deploy target dirs"], "storage", 835),
    ]
    for x, w, t, sub, kind, cy in boxes:
        s.box(x, 770, w, 72, t, sub, kind=kind, title_size=10.6, sub_size=7.9)
        s.arrow([(x + w / 2, 730), (x + w / 2, 770)], color="#64748b", width=1.2, dash="4 3")
    s.text(34, 862, "Every path above runs inside the same PID. A slow LLM call blocks one worker loop (await) but not the HTTP event loop; a locked table fails fast because the pool enforces statement_timeout = 5 s.",
           size=8.2, color="#94a3b8")
    s.text(34, 878, "No child worker processes, no cron, no queue broker: background work exists only while server.mjs is running (systemd restarts it on the live host).",
           size=8.2, color="#94a3b8")
    s.legend(34, 902, [("frontend", "request path"), ("backend", "sentinel path"), ("agent", "LLM-driven loops"), ("db", "PostgreSQL"), ("external", "outbound network"), ("storage", "host OS / disk")], size=8.8)
    return dict(slug="04-runtime-processes", title="Runtime process model",
                subtitle="The four paths in one Node process: HTTP requests, sentinel tick, worker pool and autopilot",
                svg=s.render())
