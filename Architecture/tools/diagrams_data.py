"""05 · Database ER diagram; 06 · Data write flows."""
from __future__ import annotations
from svgkit import SVG, MUTED, DIM, tw, wrap

ROW_H = 12.4
HDR_H = 22
PAD_B = 7


def _erh(n):
    return HDR_H + n * ROW_H + PAD_B


def _er(s, x, y, w, name, cols, kind="db", tiny=False, tag=None):
    h = _erh(len(cols))
    s.rect(x, y, w, h, fill="#0b1220", stroke="none", rx=6)
    s.rect(x, y, w, h, fill="rgba(46,16,101,0.55)", stroke="#a78bfa", rx=6, sw=1.3)
    # header band
    s.add(f'<path d="M {x} {y + 6} Q {x} {y} {x + 6} {y} L {x + w - 6} {y} Q {x + w} {y} {x + w} {y + 6} '
          f'L {x + w} {y + HDR_H} L {x} {y + HDR_H} Z" fill="#3b1d7a" opacity="0.9"/>')
    s.text(x + 9, y + 15, name, size=9.8, color="#ede9fe", weight=700)
    if tag:
        s.text(x + w - 8, y + 15, tag, size=7.4, color="#c4b5fd", anchor="end")
    for i, c in enumerate(cols):
        yy = y + HDR_H + 10.6 + i * ROW_H
        col = "#f5f3ff" if "(PK)" in c else ("#c4b5fd" if "(FK" in c else "#a99bd4")
        s.text(x + 9, yy, c, size=7.5, color=col)
    return h


# ---------------------------------------------------------------------------
# 05 · Database ER
# ---------------------------------------------------------------------------
def d05():
    W, H = 1780, 1190
    s = SVG("d05", W, H, "HEALIX database ER diagram, 26 tables")
    s.text(34, 36, "05 · DATABASE ARCHITECTURE", size=11, color="#a78bfa", weight=700, spacing="0.1em")
    s.text(34, 56, "PostgreSQL swarm_local — 26 tables in 6 logical groups (information_schema count; the brief said 24, the schema has 26)",
           size=9.4, color=MUTED)

    # ---------- Zone A: tenancy & settings ----------
    s.zone(24, 70, 540, 330, "Tenancy & settings · 5 tables", "db")
    _er(s, 190, 100, 220, "orgs", ["id (PK)", "slug (unique)", "name", "created_at"], tag="tenant root")
    _er(s, 36, 200, 212, "webhooks", ["id (PK)", "org_id (FK→orgs)", "url · secret (hmac)", "events (jsonb)", "active"])
    _er(s, 268, 200, 282, "api_keys", ["id (PK)", "org_id (FK→orgs)", "name · prefix", "key_hash (unique)", "scopes (jsonb)", "last_used_at · revoked_at"])
    _er(s, 36, 312, 212, "webhook_deliveries", ["id (PK)", "webhook_id (FK→webhooks)", "event · payload", "status · attempts · at"])
    _er(s, 268, 318, 282, "settings", ["key (PK) — 'llm' | 'writes'", "value (jsonb)", "updated_at"], tag="persisted config")
    s.arrow([(240, 180), (240, 188), (140, 188), (140, 200)], color="#a78bfa", width=1.2)
    s.arrow([(360, 180), (360, 188), (410, 188), (410, 200)], color="#a78bfa", width=1.2)
    s.arrow([(140, 293), (140, 312)], color="#a78bfa", width=1.2)

    # ---------- Zone B: projects & telemetry ----------
    s.zone(24, 416, 540, 540, "Projects & telemetry · 5 tables", "db")
    _er(s, 36, 448, 318, "subjects", ["id (PK)", "org_id (FK→orgs)", "slug (unique) · name", "tier (T0/T1/T2) · enabled",
                                     "health_url · expect_marker", "checks (jsonb) · latency_ms", "repo · repo_path",
                                     "log_source · log_threshold", "deploy (jsonb manifest)", "test_cmds · require_tests",
                                     "confidence_floor · forbidden_paths", "max_diff_lines · max_files"], tag="one watched project")
    _er(s, 36, 646, 240, "slo_samples", ["id (PK)", "subject_id (FK)", "metric · label", "value · at"])
    _er(s, 292, 646, 236, "log_signatures", ["id (PK)", "subject_id (FK)", "signature (uq w/ subj)", "level · count", "sample · last_seen"])
    _er(s, 36, 746, 240, "logs_cursor", ["source (PK)", "cursor", "updated_at"], tag="journald offset")
    _er(s, 292, 760, 236, "notifications", ["id (PK)", "incident_id (FK)", "fingerprint · channel", "ok · error · at"])
    s.arrow([(150, 628), (150, 646)], color="#a78bfa", width=1.2)
    s.arrow([(352, 628), (352, 646)], color="#a78bfa", width=1.2)
    s.text(42, 632, "subject_id FK in every table of this zone and the code-map zone →", size=7.2, color="#8b7ec9")

    # ---------- Zone C: code map ----------
    s.zone(24, 972, 540, 190, "Code map · 3 tables", "db")
    _er(s, 36, 1004, 250, "repo_files", ["id (PK)", "subject_id (FK)", "path (uq w/ subj)", "sha · lines · route", "seen_at"])
    _er(s, 302, 1004, 250, "symbols", ["id (PK)", "subject_id (FK)", "file · name · kind", "line · route"])
    _er(s, 36, 1098, 250, "index_runs", ["id (PK)", "subject_id (FK)", "head_sha · files", "changed · symbols · ms"])

    # ---------- Zone D: incidents & delivery ----------
    s.zone(584, 70, 668, 650, "Incidents & delivery · 4 tables", "db")
    _er(s, 600, 104, 348, "incidents", ["id (PK)", "subject_id (FK→subjects)", "kind · severity · level *generated*",
                                       "status · occurrences", "title · detail · fingerprint", "hypothesis (jsonb)",
                                       "patch (jsonb) · plan · budget", "pr_url · pr_number · branch", "specialist_id (FK→agents)",
                                       "needs_human · resolved_at", "first_seen · last_seen"], tag="1 row per fault")
    _er(s, 972, 104, 264, "incident_steps", ["id (PK, bigserial)", "incident_id (FK)", "agent · action", "summary · payload", "created_at"], tag="audit ledger")
    _er(s, 600, 314, 348, "deployments", ["id (PK)", "subject_id (FK→subjects)", "incident_id (FK→incidents)", "sha · branch · env",
                                         "status · rolled_back", "health_ms · canary (jsonb)", "error · timestamps"], tag="staging + production")
    _er(s, 600, 478, 348, "approvals", ["id (PK) · kind='promote'", "org_id · subject_id (no FK)", "incident_id (no FK)", "level · title · impact",
                                       "status (pending/approved/rejected)", "decided_by · decided_at · note", "payload (jsonb) — deployment id"], tag="human gate")

    s.note(972, 318, ["21 FK constraints exist in this schema.",
                      "These references have NO FK constraint:",
                      "  approvals.subject_id / incident_id",
                      "  chats.org_id · tasks.org_id",
                      "  agent_messages.org_id / task_id",
                      "ON DELETE is mostly CASCADE;",
                      "deployments/runs/skills/skill_runs incident",
                      "references are SET NULL.",
                      "* level is GENERATED: L1 high+health,",
                      "  L2 other high, L3 medium, L4 else."],
           title="CONSTRAINTS", kind="db", w=264, size=7.6)

    # arrows inside zone D
    s.arrow([(948, 180), (972, 180)], color="#a78bfa", width=1.3)
    s.text(950, 170, "1:N", size=7.2, color="#a78bfa")
    s.arrow([(760, 270), (760, 314)], color="#a78bfa", width=1.3)
    s.text(768, 296, "incident_id", size=7.2, color="#a78bfa")
    s.arrow([(774, 460), (774, 478)], color="#a78bfa", width=1.2, dash="4 3")
    s.text(782, 474, "logical only", size=7.0, color="#c4b5fd")

    # ---------- Zone E: agents & skills ----------
    s.zone(1268, 70, 486, 440, "Agents & skills · 3 tables", "db")
    _er(s, 1284, 104, 454, "agents", ["id (PK)", "name (unique) · persona · purpose", "tools (jsonb) · tier · probation",
                                     "status · accuracy · runs_count", "correct_count · spawn_depth", "fault_class · skills_md",
                                     "created_by · promoted_at · retired_at"], tag="9 seeded rows")
    _er(s, 1284, 250, 454, "skills", ["id (PK) · name · version (uq w/ name)", "status (draft/tested/active)",
                                     "steps · tests · rollback (jsonb)", "trigger · uses · incident_id (FK)"])
    _er(s, 1284, 352, 454, "skill_runs", ["id (PK)", "skill_id (FK→skills)", "incident_id (FK→incidents)", "ok · detail · at"])
    s.arrow([(1500, 234), (1500, 250)], color="#a78bfa", width=1.2)
    s.arrow([(1500, 330), (1500, 352)], color="#a78bfa", width=1.2)
    s.text(1284, 466, "incidents.specialist_id (FK→agents, SET NULL) links an incident to its auto-created specialist.", size=7.6, color="#8b7ec9")

    # ---------- Zone F: work & transcripts ----------
    s.zone(584, 736, 1170, 300, "Work, runs & transcripts · 6 tables", "db")
    _er(s, 600, 768, 360, "runs", ["id (PK, bigserial)", "agent · incident_id (FK→incidents, SET NULL)", "action · ok · ms",
                                  "model · tokens_in · tokens_out", "reasoning_tokens · cost_usd", "at"])
    _er(s, 978, 768, 360, "llm_calls", ["id (PK, bigserial)", "incident_id (FK→incidents)", "agent · provider · model",
                                       "prompt (text) · response (text)", "tokens_in · tokens_out · reasoning", "ms · ok · error · at"])
    _er(s, 1356, 768, 382, "chats", ["id (PK, bigserial)", "org_id (no FK) · project", "agent · role (check)",
                                    "content · kind · action · ok", "model · tokens_in/out · ms", "at"])
    _er(s, 600, 902, 360, "tasks", ["id (PK, bigserial)", "org_id · agent · title · detail", "status (open/doing/done/dropped)",
                                   "worker · attempts · progress", "parent_id · result · claimed_at", "last_beat · created_at · updated_at"])
    _er(s, 978, 902, 360, "task_steps", ["id (PK, bigserial)", "task_id (FK→tasks, CASCADE)", "n · agent · thought", "did · ok · at"])
    _er(s, 1356, 894, 382, "agent_messages", ["id (PK, bigserial)", "org_id · task_id (no FK)", "from_agent · to_agent",
                                             "kind · content · read_at", "at"])
    s.arrow([(960, 950), (978, 950)], color="#a78bfa", width=1.3)
    s.text(962, 940, "1:N", size=7.0, color="#a78bfa")
    s.text(600, 1024, "runs and llm_calls are incident-scoped audit tables; chats, tasks, task_steps and agent_messages are conversation / work tables. See 06 for who writes each group.",
           size=7.6, color="#8b7ec9")

    # ---------- cross-zone relations ----------
    # orgs -> subjects (vertical corridor between zone A and B at x=560? use left edge channel x=14)
    s.arrow([(14, 160), (14, 470), (36, 470)], color="#a78bfa", width=1.2, dash="5 4")
    s.text(20, 330, "org_id", size=7.0, color="#8b7ec9")
    # subjects -> incidents (right side of left zone, via corridor x=572)
    s.arrow([(354, 520), (572, 520), (572, 282), (640, 282), (640, 270)], color="#a78bfa", width=1.3)
    s.text(580, 512, "subject_id 1:N", size=7.2, color="#a78bfa")
    # incidents -> deployments already done; incidents -> agents via specialist (dashed, top corridor)
    s.arrow([(948, 128), (1268, 128)], color="#a78bfa", width=1.1, dash="4 3")
    s.text(1108, 122, "specialist_id (SET NULL)", size=7.0, color="#8b7ec9", anchor="middle")

    s.legend(34, 1162, [("db", "table (violet)"), ("external", "note / legend")], size=8.6)
    s.text(370, 1170, "PK = primary key · FK = foreign key with constraint · (no FK) = logical reference without a constraint · arrows = parent → child (1:N)", size=8.0, color=DIM)
    return dict(slug="05-database-er", title="Database architecture — entity relationship diagram",
                subtitle="All 26 tables grouped by purpose, with key columns and their relationships",
                svg=s.render())


# ---------------------------------------------------------------------------
# 06 · Data write flows (writer × table-group matrix)
# ---------------------------------------------------------------------------
def d06():
    W, H = 1600, 900
    s = SVG("d06", W, H, "HEALIX data write flows")
    s.text(34, 36, "06 · DATABASE DATA FLOWS", size=11, color="#a78bfa", weight=700, spacing="0.1em")
    s.text(34, 56, "Who writes which table group — every write path in the codebase (read-only access not shown)",
           size=9.4, color=MUTED)

    cols = [("Tenancy & settings", "orgs · api_keys · webhooks\nwebhook_deliveries · settings"),
            ("Subjects & telemetry", "subjects · slo_samples · log_signatures\nlogs_cursor · notifications"),
            ("Code map", "repo_files · symbols · index_runs"),
            ("Incidents & delivery", "incidents · incident_steps\ndeployments · approvals"),
            ("Agents & skills", "agents · skills · skill_runs"),
            ("Work & transcripts", "runs · llm_calls · chats\ntasks · task_steps · agent_messages")]
    x0, y0 = 300, 128
    cw, ch = 208, 46
    # column headers
    for i, (name, tables) in enumerate(cols):
        cx = x0 + i * (cw + 6)
        s.rect(cx, 84, cw, 38, fill="rgba(46,16,101,0.55)", stroke="#7c3aed", rx=6, sw=1.1)
        s.text(cx + cw / 2, 100, name, size=8.6, color="#ede9fe", weight=700, anchor="middle")
        for j, ln in enumerate(tables.split("\n")):
            s.text(cx + cw / 2, 111 + j * 9.2, ln, size=6.8, color="#b9a8ee", anchor="middle")

    rows = [
        ("Server API (HTTP)", [
            ("W", "settings · orgs · keys · hooks\nwebhook_deliveries", "W"),
            ("W", "subjects (create / validate)\nonboarding.createSubject", "W"),
            ("R", "read /api/symbols only", "R"),
            ("W", "approvals decisions\nincident_steps", "W"),
            ("W", "agents / skills (POST)\n/tasks /messages", "W"),
            ("W", "chats · runs · tasks\nagent_messages", "W")]),
        ("Sentinel loop (60 s)", [
            ("—", "", "—"),
            ("W", "slo_samples · incidents upsert\nlog_signatures · notifications", "W"),
            ("W", "index_runs · repo_files\nsymbols (reindex)", "W"),
            ("W", "incidents · incident_steps\n(detected / resolved)", "W"),
            ("—", "", "—"),
            ("W", "notifications\n(webhook attempts → tenancy)", "W")]),
        ("Cartographer + diagnosis", [
            ("—", "", "—"), ("R", "subjects · repo_files", "R"), ("R", "symbols · files", "R"),
            ("W", "incidents.hypothesis\nincident_steps · runs", "W"), ("—", "", "—"), ("W", "runs", "W")]),
        ("Surgeon + pipeline", [
            ("—", "", "—"), ("R", "subjects manifest", "R"), ("R", "hypothesis file", "R"),
            ("W", "incidents.patch / pr_url\nincident_steps", "W"), ("W", "recordOutcome → agents", "W"),
            ("W", "llm_calls · runs", "W")]),
        ("Warden / Verifier", [
            ("—", "", "—"), ("R", "subject test_cmds", "R"), ("—", "", "—"),
            ("W", "incident_steps\n(failed / verified)", "W"), ("—", "", "—"), ("W", "runs", "W")]),
        ("Herald deploy / rollback", [
            ("—", "", "—"), ("R", "subjects.deploy", "R"), ("—", "", "—"),
            ("W", "deployments · incident_steps\n(status, canary, rollback)", "W"), ("W", "recordOutcome → agents", "W"),
            ("W", "runs", "W")]),
        ("Orchestrator / State / Autopilot", [
            ("—", "", "—"), ("R", "subjects", "R"), ("—", "", "—"),
            ("W", "incidents.status / plan / budget\nincident_steps · needs_human", "W"),
            ("W", "ensureSpecialist → agents", "W"), ("W", "runs · skill_runs (skills.mjs)", "W")]),
        ("Factory / skills", [
            ("—", "", "—"), ("—", "", "—"), ("—", "", "—"), ("W", "incident_steps (outcomes)", "W"),
            ("W", "agents · skills · skill_runs", "W"), ("—", "", "—")]),
        ("Worker pool (tasks)", [
            ("—", "", "—"), ("—", "", "—"), ("—", "", "—"), ("—", "", "—"),
            ("R", "agents (roster lookup)", "R"), ("W", "tasks · task_steps\nagent_messages", "W")]),
        ("Chat handler", [
            ("W", "webhooks? no — reads settings.llm", "R"), ("R", "agents · subjects", "R"), ("—", "", "—"),
            ("W", "actions may call diagnose →\nincidents / steps", "W"), ("W", "create_agent → agents", "W"),
            ("W", "chats · runs", "W")]),
        ("Webhook emit (all agents)", [
            ("W", "webhook_deliveries", "W"), ("—", "", "—"), ("—", "", "—"),
            ("—", "", "—"), ("—", "", "—"), ("—", "", "—")]),
        ("Approvals API", [
            ("—", "", "—"), ("—", "", "—"), ("—", "", "—"),
            ("W", "approvals.status / note\nincident_steps", "W"), ("—", "", "—"), ("—", "", "—")]),
    ]
    rh = 50
    for r, (label, cells) in enumerate(rows):
        y = y0 + r * (rh + 4)
        s.rect(34, y, 1530, rh, fill="rgba(15,23,42,0.45)" if r % 2 == 0 else "rgba(2,6,23,0.35)",
               stroke="#1e293b", rx=6, sw=0.9)
        s.text(48, y + 19, label, size=8.9, color="#e2e8f0", weight=700)
        for c, (mark, text, kind) in enumerate(cells):
            cx = x0 + c * (cw + 6)
            if mark == "—":
                s.text(cx + cw / 2, y + 28, "·", size=11, color="#334155", anchor="middle")
                continue
            okind = "ok" if mark == "W" else "storage"
            s.pill(cx + 6, y + 9, "WRITE" if mark == "W" else "READ", okind, size=6.8, pad=5)
            lines = text.split("\n")
            for j, ln in enumerate(lines[:2]):
                s.text(cx + 6, y + 31 + j * 9.4, ln, size=7.1, color="#cbd5e1" if mark == "W" else "#94a3b8")
    s.legend(34, 860, [("ok", "WRITE — INSERT / UPDATE / UPSERT"), ("storage", "READ — SELECT / lookup"), ("db", "table group")], size=8.4)
    s.text(1566, 868, "derived from the SQL in src/*.mjs  ·  reads that only support a handler are abbreviated", size=8.0, color=DIM, anchor="end")
    return dict(slug="06-data-flows", title="Database data flows",
                subtitle="Write and read ownership: which runtime component touches which table group",
                svg=s.render())
