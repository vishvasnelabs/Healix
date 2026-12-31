"""09 deployment · 10 security · 11 auth flow · 12 API map."""
from __future__ import annotations
from svgkit import SVG, MUTED, DIM, tw, wrap, PAL


# ---------------------------------------------------------------------------
# 09 · Deployment topology
# ---------------------------------------------------------------------------
def d09():
    s = SVG("d09", 1600, 1010, "HEALIX deployment topology")
    s.text(34, 36, "09 · DEPLOYMENT ARCHITECTURE", size=11, color="#fbbf24", weight=700, spacing="0.1em")
    s.text(34, 56, "Verified local stack on this Mac, the documented canonical server, and the two deploy-manifest targets",
           size=9.4, color=MUTED)

    # operator
    s.zone(24, 68, 286, 300, "Operator", "frontend")
    s.box(40, 104, 254, 68, "Browser console", ["http://127.0.0.1:3300 (local)", "live: swarm.orilee.92.60.36.177.sslip.io"], kind="frontend", title_size=10.6, sub_size=7.9)
    s.box(40, 190, 254, 60, "API / CLI clients", ["curl · scripts · CI", "Bearer swk_ · x-swarm-token"], kind="frontend", title_size=10.6, sub_size=7.9)
    s.note(40, 268, ["Basic auth is optional; server binds", "127.0.0.1. The live host sits behind a", "reverse proxy (sslip.io hostname)."],
           kind="security", w=254, size=7.6)

    # local host
    s.zone(322, 68, 620, 316, "Local dev host · this Mac (verified)", "backend", sub="no Docker")
    s.box(338, 104, 588, 58, "Node monolith · 127.0.0.1:3300", ["node src/server.mjs · start-healix.sh · SWARM_PROBE=0 · SWARM_WORKERS=2"],
          kind="backend", title_size=10.8, sub_size=7.9)
    s.box(338, 190, 288, 86, "PostgreSQL 19 · 127.0.0.1:5432", ["Postgres.app 3.0 (~/Applications)", "cluster ~/.local/share/healix-pg/data", "db swarm_local · user healix · trust on loopback"],
          kind="db", title_size=10.4, sub_size=7.7)
    s.box(640, 190, 286, 86, "Local state & logs", ["~/.local/share/healix-pg/{data, swarm.log,", "postgres.log, swarm.pid}", "SWARM_STATE_DIR=~/.swarm · repo clones"],
          kind="storage", title_size=10.4, sub_size=7.7)
    s.box(338, 292, 588, 60, "Source tree", ["~/Desktop/HEALIX_2026-12-26/Code/swarm — 28 src modules · public/ (15 pages) · db/ (schema + 13 migrations) · node_modules (pg only)"],
          kind="storage", title_size=10.2, sub_size=7.6)
    s.arrow([(480, 162), (480, 190)], color="#a78bfa", width=1.4)
    s.text(488, 180, "pg wire :5432", size=7.3, color="#a78bfa")
    s.arrow([(784, 162), (784, 190)], color="#64748b", width=1.2, dash="4 3")
    s.text(792, 180, "logs", size=7.3, color="#94a3b8")
    s.arrow([(266, 138), (338, 138)], color="#22d3ee", width=1.5)
    s.text(300, 128, "HTTP :3300", size=7.4, color="#22d3ee", anchor="middle")

    # canonical host (documented)
    s.zone(956, 68, 620, 316, "Canonical server · documented, not in this archive", "external", sub="README · STAGING.md")
    s.box(972, 104, 588, 60, "pa server · /home/ubuntu/swarm", ["systemd swarm.service · PORT 3300 · live console https://swarm.orilee.92.60.36.177.sslip.io"],
          kind="external", title_size=10.6, sub_size=7.8)
    s.box(972, 180, 286, 92, "Desktop app (documented)", ["Swarm.app Electron bundle", "same src/ in-process · 127.0.0.1:3302", "own local Postgres db swarm_local", "not inside this source archive"],
          kind="external", title_size=10.2, sub_size=7.6)
    s.box(1272, 180, 288, 92, "Staging host pieces (STAGING.md)", ["/home/ubuntu/rehearsal/orilee", "DB orilee_staging (scrambled seed)", "unit swarm-orilee-stage.service · 420 MB cap", "product live on :3200 · ~1.6 GB free"],
          kind="external", title_size=10.2, sub_size=7.6)
    s.text(972, 300, "Seeded subjects (orilee · openconnector · swarm) point their health checks at this host. No .env or secrets ship in the archive.",
           size=7.8, color="#a8b3c4")
    s.text(972, 318, "This box is a documentation reference — do not assume it is reachable from this machine's local database.",
           size=7.8, color="#a8b3c4")

    # external services zone
    s.zone(660, 400, 916, 236, "External services reached over HTTPS / DNS by the monolith", "external", sub="outbound only")
    ext = [("LLM provider", ["OpenAI-compatible", "POST /chat/completions", "GET /models"]),
           ("GitHub", ["api.github.com", "refs · contents · pulls", "tarball · optional App JWT"]),
           ("Connected projects", ["health URLs (config)", "orilee · openconnector · swarm", "journald is local-only"]),
           ("Webhook receivers", ["POST subject URL", "x-swarm-signature HMAC", "1 retry · delivery log"])]
    for i, (t, subs) in enumerate(ext):
        s.box(676 + i * 224, 436, 212, 110, t, subs, kind="external", title_size=10.0, sub_size=7.5)
    s.text(676, 576, "Local process → these services via Node fetch() (AbortSignal timeouts 4–90 s). No queue, no broker, no inbound webhooks: a webhook is only an outbound POST.",
           size=7.8, color="#a8b3c4")
    s.text(676, 592, "Configured by env: SWARM_LLM_URL/KEY/MODEL · SWARM_GITHUB_TOKEN (or GH App id+key+installation) · SWARM_NOTIFY_WEBHOOK · subject health_url / deploy.health.",
           size=7.8, color="#a8b3c4")
    s.arrow([(630, 380), (630, 400)], color="#fbbf24", width=1.5)
    s.text(638, 394, "outbound", size=7.2, color="#fbbf24")
    s.arrow([(630, 382), (630, 400)], color="#fbbf24", width=1.2, dash="3 3")

    # rehearsal target
    s.zone(24, 652, 760, 320, "Rehearsal target · per-subject deploy manifest (subject.deploy)", "agent", sub="Herald.deploy(env=staging)")
    s.box(40, 690, 352, 110, "Local target · target:'local'", ["supervisor.mjs: spawn('/bin/sh -c start_cmd')", "own process group · pid → SWARM_STATE_DIR/processes/<slug>.json", "waits for port 30 s · stop = SIGTERM then SIGKILL", "keys: target_dir, start_cmd, health, port"],
          kind="backend", title_size=10.2, sub_size=7.5)
    s.box(408, 690, 360, 110, "systemd target · Linux", ["sudo systemctl restart <unit>", "keys: target_dir, unit, health", "env_file ← PORT, SWARM_SHA, NODE_ENV", "journalctl tail logged if health fails"],
          kind="backend", title_size=10.2, sub_size=7.5)
    s.box(40, 814, 728, 140, "Swap protocol & evidence (herald.mjs)", [
        "${target_dir} = current build · ${target_dir}.new = staged · .prev = fallback · .failed = rejected build",
        "health gate: poll deploy.health ≤ 25 s · marker case-insensitive · canary replay[] with expect_status",
        "canary latency budget = max(1 500 ms, 3 × 24 h p95 of subject latency) · any bad path → rollback",
        "documented drill on PA (STAGING.md): deploy deployed · manual rollback 2 s · canary contradiction rolled_back 15 s",
        "build is refused unless free -m available ≥ build.heap_mb (default 2048) + 512 — no build is attempted on a short box",
        "source = GitHub tarball of sha, or source:{type:'copy', from} rsync of a prebuilt tree (link_node_modules/link_next)"],
        kind="agent", title_size=10.2, sub_size=7.5)
    s.arrow([(630, 382), (384, 652)], color="#60a5fa", width=1.2, dash="4 3")
    s.text(392, 560, "deploy() called by pipeline after PR", size=7.4, color="#60a5fa")
    s.text(40, 966, "In this local setup no subject has a deploy manifest, so staging/promotion are configured but idle.", size=7.9, color="#94a3b8")

    # production target
    s.zone(812, 652, 764, 320, "Production target · subject.deploy.prod", "security", sub="only through promote()")
    s.box(828, 690, 732, 78, "promote(deploymentId)", ["requires staging deployment.status = 'deployed' · deploy.prod: {target_dir, unit, health, source:{type:'copy', from}}",
                                                     "calls deploy(env='production') → same replace/restart/health/canary gates → auto rollback on failure"], kind="security", title_size=10.4, sub_size=7.6)
    s.box(828, 784, 356, 74, "Entry gate · approvals", ["L1/L2: approval row (pending) → operator approve", "L3/L4: auto when deploy.prod.auto === true", "no prod.auto → stays staged (never promotes)"], kind="security", title_size=10.0, sub_size=7.5)
    s.box(1204, 784, 356, 74, "Post-promotion", ["deployment row env=production, status=deployed", "incident → verifying · step 'promoted'", "webhook deployment.staged recorded"], kind="ok", title_size=10.0, sub_size=7.5)
    s.text(828, 902, "There is exactly one production deployment path in the codebase: promote() → deploy(). The swarm itself cannot merge a PR and cannot write",
           size=7.8, color="#a8b3c4")
    s.text(828, 918, "to the base branch (github.assertNotBase throws). On the live host the production target is a systemd unit for orilee on :3200.",
           size=7.8, color="#a8b3c4")
    s.arrow([(784, 800), (812, 800)], color="#fb7185", width=1.5)
    s.text(798, 792, "promote", size=7.0, color="#fb7185", anchor="middle")

    s.legend(34, 986, [("frontend", "client"), ("backend", "Node process"), ("db", "PostgreSQL"), ("external", "documented / external (not in archive)"),
                       ("agent", "rehearsal target"), ("security", "production gate"), ("storage", "disk / state")], size=8.0)
    return dict(slug="09-deployment-topology", title="Deployment architecture",
                subtitle="What runs where: local Mac stack, documented canonical host, rehearsal target, production target and external services",
                svg=s.render())


# ---------------------------------------------------------------------------
# 10 · Security architecture
# ---------------------------------------------------------------------------
def d10():
    W, H = 1600, 1010
    s = SVG("d10", W, H, "HEALIX security architecture")
    s.text(34, 36, "10 · SECURITY ARCHITECTURE", size=11, color="#fb7185", weight=700, spacing="0.1em")
    s.text(34, 56, "Five layers of control, each mapped to the code that enforces it — gaps are labelled, not hidden",
           size=9.4, color=MUTED)

    # Layer 1
    s.zone(24, 76, 1552, 170, "Layer 1 · Perimeter & authentication", "security", sub="server.mjs: basicOk() · auth() · server.listen('127.0.0.1')")
    l1 = [("HTTP Basic auth for UI", ["SWARM_UI_USER + SWARM_UI_PASS", "checked on every path except /api/health", "401 + WWW-Authenticate when wrong"], "API keys pass basicOk if Bearer swk_…", "OPT-IN", "external"),
          ("API keys swk_…", ["Bearer header → sha256 hash lookup", "plaintext shown once, never stored", "revoked_at checked; last_used updated"], "name · prefix · scopes jsonb", "IMPLEMENTED", "ok"),
          ("Shared token auth()", ["x-swarm-token header = SWARM_TOKEN", "gates internal POST routes when set", "returns 401 'token required'"], "probe, diagnose, patch, deploy, promote, rollback, index, logs/scan", "OPT-IN", "external"),
          ("Network binding", ["http.createServer().listen(PORT, '127.0.0.1')", "no TLS in the app — proxy terminates", "SWARM_REQUIRE_AUTH=1 rejects keyless /api/*"], "console exposure residual risk in THREAT-MODEL", "IMPLEMENTED", "ok")]
    for i, (t, subs, extra, badge, bk) in enumerate(l1):
        x = 40 + i * 386
        s.box(x, 116, 370, 112, t, subs, kind=("ok" if bk == "ok" else "external"), badge=badge, badge_kind=bk, title_size=10.4, sub_size=7.7)
        s.text(x + 8, 268, extra, size=7.2, color="#94a3b8")

    # Layer 2
    s.zone(24, 264, 1552, 196, "Layer 2 · Identity & tenancy  (tenancy.mjs, server.mjs)", "security", sub="scopes: read · write · admin")
    steps = [("Request arrives", "Authorization header"), ("basicOk()", "open /api/health; basic or swk_ passes"), ("contextFor(req)", "resolveKey → api_keys join orgs"),
             ("scope(need)", "key scopes, or via='default' allows"), ("Handler SQL", "org_id predicate where written")]
    for i, (t, sub) in enumerate(steps):
        x = 40 + i * 242
        s.box(x, 302, 228, 58, t, [sub], kind="backend", title_size=10.0, sub_size=7.5)
        if i < 4:
            s.arrow([(x + 228, 331), (x + 242, 331)], color="#fb7185", width=1.4)
    s.box(40, 378, 720, 66, "can(key, need) — tenancy.mjs", ["admin scope allows everything · read satisfied by read or write · write requires write · default context (no key) is allowed everywhere",
                                                              "POST /api/subjects, /api/projects/connect, /api/orgs, /api/keys require write/admin; approvals need write; reports need read"],
          kind="security", title_size=10.0, sub_size=7.4)
    s.box(776, 378, 784, 66, "Tenant coverage — uneven (be honest)", ["org-filtered: subjects · incidents · deployments · project · keys · hooks · deliveries · reports · metrics",
                                                                    "NOT org-filtered: /api/updates · /api/notifications · /api/runs · /api/executions · /api/chats · /api/thread/:id · chat actions",
                                                                    "THREAT-MODEL residual risk: 'agents are global, not per tenant'"], kind="external", badge="PARTIAL", badge_kind="external",
          title_size=10.0, sub_size=7.3)

    # Layer 3
    s.zone(24, 476, 1552, 268, "Layer 3 · Change control — nothing reaches production without passing these, enforced in code", "security", sub="pipeline.mjs · warden.mjs · verifier.mjs · herald.mjs · github.mjs")
    chain = [("Warden · 4 gates", ["forbidden path globs (auth/billing/migrations/.env/…)", "secret patterns in added lines", "package.json / lockfile change → block", "> 40 changed lines or > 3 files → block", "fail-closed: any finding blocks"], "warden.mjs"),
             ("Verifier · tests", ["fresh shallow clone · apply patch", "run subject test_cmds (each 180 s)", "no command / non-zero = fail", "test_cmds declared by subject, never from incident text"], "verifier.mjs"),
             ("GitHub · write limits", ["assertNotBase() throws on base branch", "no merge function exists in code", "one branch + one PR per incident", "PR body carries cause, diff, gates"], "github.mjs"),
             ("Approval gate", ["L1/L2 + deploy.prod.auto → pending approval", "approve runs promote(); reject closes", "L3/L4 auto-promote when prod.auto", "no naming product: no approval = no prod"], "pipeline.mjs · server.mjs"),
             ("Herald · release gates", ["health gate ≤ 25 s on target", "canary replay with latency budget", "any failure → rollback to .prev", "production rollback is automatic"], "herald.mjs")]
    for i, (t, subs, mod) in enumerate(chain):
        x = 40 + i * 308
        s.box(x, 512, 294, 118, t, subs, kind="security", title_size=10.3, sub_size=7.3)
        s.text(x + 8, 646, f"↳ {mod}", size=7.2, color="#fb7185")
        if i < 4:
            s.arrow([(x + 294, 571), (x + 308, 571)], color="#fb7185", width=1.5)
    s.box(40, 666, 1520, 62, "Kill switch — the manual override  ·  POST /api/swarm/writes {on:false}  ·  persisted in settings.writes  ·  restored into SWARM_WRITES at boot",
          ["orchestrator.run() refuses before any branch when SWARM_WRITES=0 · autopilot skips when not '1' · skills/skills_md cannot add tools; forbidden skill tools (deploy, merge, release, rotate-key, delete-data) rejected at testSkill()"],
          kind="external", badge="ENFORCED", badge_kind="ok", title_size=10.2, sub_size=7.6)

    # Layer 4
    s.zone(24, 758, 1552, 172, "Layer 4 · Audit trail & data protection", "db", sub="what is written down, and what is not")
    aud = [("incident_steps", ["every action, refusal, transition", "approval, deploy, rollback"]),
           ("runs · llm_calls", ["tokens, ms, ok, cost", "verbatim prompt + response"]),
           ("Webhook signing", ["sha256=HMAC(secret, raw body)", "x-swarm-signature header"]),
           ("Secrets hygiene", ["api_keys: hash only, prefix shown", "webhook secret shown once"]),
           ("GAPS in this snapshot", ["no log-excerpt redaction code", "no 30-day retention job", "LLM key stored plaintext in settings", "no sessions / rotation / 2FA"])]
    for i, (t, subs) in enumerate(aud):
        x = 40 + i * 308
        s.box(x, 794, 294, 84, t, subs, kind="security" if i == 4 else "db", title_size=10.0, sub_size=7.3,
              badge=("DOC CLAIM ONLY" if i == 4 else None), badge_kind="security")
    s.text(40, 904, "THREAT-MODEL.md claims 'log excerpts are redacted at write and kept 30 days' — grep of src/ finds no redaction or retention code; log_signatures.sample stores the raw message (≤ 500 chars). Treat the claim as pending.",
           size=7.9, color="#fda4af")

    s.legend(34, 962, [("security", "control / gate"), ("backend", "enforcement code"), ("db", "audit data"), ("external", "opt-in / partial"), ("ok", "implemented")], size=8.6)
    s.text(1566, 970, "status badges: IMPLEMENTED · OPT-IN (env) · PARTIAL (scope) · GAP", size=8.0, color=DIM, anchor="end")
    return dict(slug="10-security-architecture", title="Security architecture",
                subtitle="Perimeter, identity & tenancy, change-control gates, kill switch and the audit ledger — with gaps labelled",
                svg=s.render())


# ---------------------------------------------------------------------------
# 11 · Auth request flow
# ---------------------------------------------------------------------------
def d11():
    W, H = 1560, 944
    s = SVG("d11", W, H, "HEALIX request authentication and authorisation flow")
    s.text(34, 36, "11 · REQUEST AUTHORISATION FLOW", size=11, color="#fb7185", weight=700, spacing="0.1em")
    s.text(34, 56, "From an incoming HTTP request to an org-scoped SQL query — every branch taken in server.mjs",
           size=9.4, color=MUTED)

    def dec(cx, cy, hw, hh, lines, kind="external"):
        p = PAL[kind]
        pts = f"{cx - hw},{cy} {cx},{cy - hh} {cx + hw},{cy} {cx},{cy + hh}"
        s.add(f'<polygon points="{pts}" fill="{p["fill"]}" stroke="{p["stroke"]}" stroke-width="1.5"/>')
        lh = 8.4
        y0 = cy - (len(lines) - 1) * lh / 2 + 3
        for i, ln in enumerate(lines):
            s.text(cx, y0 + i * lh + i * 2, ln, size=8.2, color=p["text"], anchor="middle", weight=600)

    # row 1
    s.box(34, 92, 250, 56, "Incoming HTTP request", ["method + url + headers"], kind="frontend", title_size=10.4, sub_size=7.8)
    s.arrow([(284, 120), (324, 120)], color="#94a3b8")
    dec(440, 120, 96, 32, ["path = /api/health ?"], "ok")
    s.arrow([(536, 120), (600, 120)], color="#4ade80")
    s.box(600, 98, 340, 44, "200 {ok:true} — no auth", [], kind="ok", title_size=10.2)
    s.text(300, 108, "yes", size=7.6, color="#4ade80")
    s.text(470, 168, "no", size=7.6, color="#fbbf24", anchor="middle")
    s.arrow([(440, 152), (440, 176)], color="#fbbf24")

    # row 2 : basicOk
    dec(440, 236, 190, 34, ["UI_USER and UI_PASS set?"], "external")
    s.arrow([(630, 236), (736, 236)], color="#94a3b8")
    s.text(680, 228, "no → allow", size=7.5, color="#94a3b8", anchor="middle")
    dec(880, 236, 134, 34, ["Authorization header", "is Basic or Bearer swk_ ?"], "external")
    s.arrow([(440, 270), (440, 300)], color="#fbbf24")
    s.text(450, 294, "yes", size=7.6, color="#fbbf24")
    s.box(230, 302, 420, 56, "basicOk(req) — server.mjs", ["Basic user/pass === env values OR header /^Bearer\\s+swk_/ (API keys authenticate downstream)",
                                                           "fail → 401 text 'authentication required' + WWW-Authenticate: Basic realm=\"swarm\""],
          kind="security", title_size=10.0, sub_size=7.4)
    s.arrow([(1014, 236), (1066, 236)], color="#fb7185")
    s.text(1040, 228, "no", size=7.5, color="#fb7185")
    s.box(1066, 210, 460, 52, "401 authentication required", ["WWW-Authenticate: Basic realm=\"swarm\" (browser prompts)"], kind="security", title_size=10.2, sub_size=7.8)
    s.arrow([(394, 302), (394, 270)], color="#4ade80")
    s.text(360, 290, "pass", size=7.5, color="#4ade80")

    # row 3
    s.text(34, 392, "then", size=8.0, color="#94a3b8")
    s.arrow([(440, 358), (440, 388)], color="#94a3b8")
    dec(440, 420, 206, 30, ["SWARM_REQUIRE_AUTH=1 AND /api/* AND no Authorization?"], "external")
    s.arrow([(646, 420), (700, 420)], color="#fb7185")
    s.text(672, 412, "yes", size=7.5, color="#fb7185")
    s.box(700, 398, 360, 44, "401 {error: 'an API key is required'}", [], kind="security", title_size=10.0)
    s.arrow([(440, 450), (440, 480)], color="#4ade80")
    s.text(450, 474, "no", size=7.5, color="#4ade80")

    # context
    s.box(34, 486, 760, 128, "contextFor(req) — tenancy.mjs", [
        "1 · resolveKey(header):  match /^Bearer\\s+(swk_\\S+)$/ → hashKey() sha256 → select from api_keys join orgs",
        "     where key_hash=$1 and revoked_at is null → update last_used_at → ctx = { org, key, via:'key' }",
        "2 · no key → defaultOrg(): first row of orgs order by created_at → ctx = { org, key:null, via:'default' }",
        "3 · scope(need):  if ctx.via === 'default' return true (console / keyless internal call);  else can(key, need)"],
        kind="security", title_size=10.6, sub_size=7.8)
    s.arrow([(440, 486), (440, 480)], color="#94a3b8", arrow_end=False)
    s.arrow([(794, 550), (850, 550)], color="#fb7185", width=1.4)
    dec(1010, 550, 158, 40, ["scope(need) passes?"], "external")
    s.arrow([(1168, 550), (1212, 550)], color="#4ade80")
    s.text(1188, 542, "yes", size=7.5, color="#4ade80")
    s.box(1212, 522, 314, 56, "route handler runs", ["module call and/or q(...) with org_id predicate"], kind="backend", title_size=10.2, sub_size=7.8)
    s.arrow([(1010, 590), (1010, 618)], color="#fb7185")
    s.text(1020, 612, "no", size=7.5, color="#fb7185")
    s.box(760, 620, 420, 46, "403 {error: '… scope required'}", ["write / admin / read scope missing"], kind="security", title_size=10.2, sub_size=7.8)

    # scopes matrix
    s.box(34, 684, 560, 152, "can(key, need) — scope rules", ["key.scopes is a jsonb array: ['read'] · ['write'] · ['admin']",
        "admin → everything       read → scopes has read OR write       write → scopes has write",
        "via='default' (no API key on a loopback console request) bypasses scope() entirely",
        "Several POST routes additionally check auth(req): x-swarm-token === SWARM_TOKEN when that env is set",
        "Route-level needs in server.mjs: scope('write') on subjects/chat/tasks/hooks/approvals/keys-write,",
        "scope('admin') on orgs + keys, scope('read') on reports.",
        "auth(req) token gate: probe · logs/scan · diagnose · patch · deploy · index · orchestrate · promote · rollback"],
        kind="security", title_size=10.4, sub_size=7.6)

    # header auth summary
    s.box(610, 684, 916, 152, "Three credentials, three places they are checked", [
        "HTTP Basic (UI_USER/UI_PASS) — basicOk(), every request except /api/health, only when both env vars are set; unset ⇒ console is open",
        "API key swk_ (per org, scopes) — accepted by basicOk as Bearer, then resolved by contextFor; shown once at creation, stored as sha256 only",
        "x-swarm-token (SWARM_TOKEN) — auth(req) inside ~10 internal POST handlers; only enforced when env is set, returns 401 'token required'",
        "SWARM_REQUIRE_AUTH=1 — rejects keyless /api/* requests with 401 before contextFor (opt-in; not set locally)",
        "Note: a keyless loopback request falls back to the first org with via='default' and can use every route when UI auth is unset.",
        "Every protected handler logs nothing about auth attempts; refused writes only appear where a gate records a step."],
        kind="backend", title_size=10.4, sub_size=7.7)
    s.legend(34, 862, [("frontend", "request"), ("security", "auth / tenancy code"), ("external", "decision"), ("ok", "open or allowed"), ("backend", "handler")], size=8.6)
    s.text(34, 894, "This flow is the actual order in server.mjs: /api/health short-circuit → basicOk() → SWARM_REQUIRE_AUTH check → contextFor() → scope() → handler. auth(req) is per-route and separate.",
           size=8.0, color="#94a3b8")
    s.text(34, 910, "Gaps: no rate limiting, no session cookie, no CSRF (Basic auth only), no audit log of 401/403 responses.", size=8.0, color="#fda4af")
    return dict(slug="11-auth-request-flow", title="Request authorisation flow",
                subtitle="How server.mjs authenticates a call and decides which organisation's data it may touch",
                svg=s.render())


# ---------------------------------------------------------------------------
# 12 · API surface map
# ---------------------------------------------------------------------------
def d12():
    W, H = 1600, 1030
    s = SVG("d12", W, H, "HEALIX API surface map")
    s.text(34, 36, "12 · API SURFACE MAP", size=11, color="#22d3ee", weight=700, spacing="0.1em")
    s.text(34, 56, "46 literal + 13 regex /api/ branches and 15 page routes, grouped by capability — all served by server.mjs",
           size=9.4, color=MUTED)

    groups = [
        ("System & telemetry", "6 GET · 2 POST", ["GET  /api/health · /api/stats · /api/metrics", "GET  /api/signals · /api/notifications · /api/updates",
         "GET  /api/queue · /api/swarm · /api/autopilot", "POST /api/autopilot/run"], "db · sentinel · autoStatus · swarmView"),
        ("Projects & subjects", "8 endpoints", ["GET/POST /api/subjects", "POST     /api/subjects/validate",
         "POST     /api/projects/connect", "GET      /api/project?slug= · /api/symbols",
         "POST     /api/index · GET /api/index/runs", "GET      /api/github/project · /api/github/repos"], "onboarding · indexer · probeAll · GitHub fetch"),
        ("Incidents & evidence", "13 endpoints", ["GET  /api/incidents · /api/incidents/:id", "GET  /api/incidents/:id/timeline · /api/thread/:id",
         "POST /api/incidents/:id/diagnose|patch", "POST /api/incidents/:id/orchestrate|plan",
         "GET  /api/runs · /api/conversations · /api/executions", "GET  /api/signals"], "cartographer · pipeline · orchestrator · herald"),
        ("Chat", "4 endpoints", ["POST /api/chat   {agent, message, project, model}", "GET  /api/chats?agent=&project=",
         "GET  /api/messages?agent=", "POST /api/messages   {from,to,kind,content}"], "LLM fetch or rule fallback · 5 allowed actions"),
        ("Agents & skills", "6 endpoints", ["GET/POST /api/agents", "POST     /api/swarm/staff            {count}",
         "GET      /api/skills", "POST     /api/skills/:id/test|activate", "POST     /api/swarm/writes {on}  ← kill switch"],
         "factory · skills · settings.writes"),
        ("Tasks & work", "5 endpoints", ["GET/POST /api/tasks", "POST     /api/tasks/:id/status {status}",
         "GET      /api/tasks/:id   (steps, children, messages)", "GET      /api/queue   (worker status)"], "tasks tables · worker · agent_messages"),
        ("Deploy & approvals", "8 endpoints", ["GET  /api/deployments", "POST /api/deploy   {subject, sha, branch}",
         "POST /api/deployments/:id/promote", "POST /api/deployments/:id/rollback",
         "GET  /api/approvals?status=", "POST /api/approvals/:id/approve|reject"], "herald · promote() · approvals"),
        ("Settings · LLM", "4 endpoints", ["GET/POST /api/settings/llm", "POST     /api/settings/llm/test",
         "POST     /api/settings/llm/models", "GET      /api/settings/llm (masked key hint)", ], "settings table · process.env · provider fetch"),
        ("Tenancy · keys", "5 endpoints", ["GET/POST /api/orgs", "GET/POST /api/keys",
         "DELETE   /api/keys/:id   (revoke)", "— scope: admin for orgs + keys"], "tenancy.mjs · org_id from context"),
        ("Webhooks & reports", "6 endpoints", ["GET/POST /api/hooks", "GET  /api/deliveries",
         "GET  /api/reports/sla?days=", "GET  /api/reports/cost?days="], "webhooks.mjs · HMAC · reports.mjs"),
        ("Internal triggers", "4 endpoints", ["POST /api/probe", "POST /api/logs/scan",
         "POST /api/index?subject=", "POST /api/outcome   {agent, correct}"], "sentinel · indexer · factory (token-gated)"),
        ("Console pages (15)", "static HTML", ["/  projects  project  connect  chat", "/p/<slug>/chat  problems  incident  room  approvals",
         "/tasks  task  activity  runs  executions", "/staging  rehearsal  settings  agents", "aliases: incidents→incidents.html etc."], "public/*.html · shell.css · app.js"),
    ]
    cw, ch, gap = 500, 208, 14
    x0, y0 = 34, 88
    for i, (title, count, routes, mods) in enumerate(groups):
        col = i % 3
        row = i // 3
        x = x0 + col * (cw + gap)
        y = y0 + row * (ch + gap)
        s.box(x, y, cw, ch, title, None, kind="frontend", title_size=11.0, tag=count)
        yy = y + 40
        for r in routes:
            s.text(x + 20, yy, r, size=7.6, color="#cbd5e1")
            yy += 11.6
        s.text(x + 20, y + ch - 12, f"→ {mods}", size=7.6, color="#22d3ee")
    s.legend(34, 980, [("frontend", "API group / console"), ("backend", "handler module")], size=8.8)
    s.text(1566, 990, "all JSON responses carry cache-control: no-store  ·  body limit 1 MB  ·  errors are {error: string}",
           size=8.0, color=DIM, anchor="end")
    return dict(slug="12-api-surface", title="API surface map",
                subtitle="Every REST group and console page, the parameters that matter, and the module behind each",
                svg=s.render())
