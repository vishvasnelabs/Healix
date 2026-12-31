#!/usr/bin/env python3
"""Build the HEALIX architecture book: SVG files + single HTML document + README."""
from __future__ import annotations
import os, re, json, html as H
from pathlib import Path

import diagrams_core, diagrams_agents, diagrams_backend, diagrams_data, diagrams_flow, diagrams_ops

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
DIA = ROOT / "diagrams"
DIA.mkdir(parents=True, exist_ok=True)
VERSION = "1.0"
DATE = "2026-12-26"
DOC_TITLE = "HEALIX — Architecture Reference"


def clip(svg: str) -> str:
    """Inline-embeddable SVG: same markup, CSS will size it."""
    return svg.replace("<svg ", '<svg class="dia" ', 1)


# ----------------------------------------------------------------------------
# Diagram registry with page copy
# ----------------------------------------------------------------------------
def pages():
    P = []
    P.append(dict(d=diagrams_core.d01(), eyebrow="01 · SYSTEM ARCHITECTURE",
                  bullets=[
                      ("One process, not microservices", "Every backend module (28 .mjs files) is imported into the single Node process started by <code>src/server.mjs</code>. There is no RPC, no message broker, no container per agent."),
                      ("Layered inside the process", "HTTP server → request handlers / chat / settings → in-process loops (Sentinel 60 s, worker pool ×2, Autopilot 15 min) → agent & support modules → <code>db.mjs</code> pg Pool (max 4, 5 s timeout)."),
                      ("PostgreSQL is the only shared state", "26 tables in one database <code>swarm_local</code>; the console is plain static HTML/CSS/JS served by the same process."),
                      ("Five outbound surfaces", "LLM provider (OpenAI-compatible), GitHub REST, connected project health URLs (+ journald on Linux), webhook subscribers, and staging/production deploy targets — all plain <code>fetch()</code> calls."),
                      ("What is deliberately absent", "No queue, no cache tier, no separate frontend build, no background daemon — loops live and die with the server process."),
                  ],
                  status="Read from src/server.mjs, src/db.mjs and all 28 modules · local runtime verified: /api/health 200, 3/3 subjects probed healthy, all 15 console pages load."))

    P.append(dict(d=diagrams_agents.d02(), eyebrow="02 · AI AGENT ARCHITECTURE",
                  bullets=[
                      ("Nine seeded agents are rows in <code>agents</code>", "Orchestrator (Lead, T2), Sentinel (Watchdog, T2), Tracer (Forensics, T1), Cartographer (Mapper, T1), Surgeon (Fixer, T1), Warden (Security, T1), Verifier (Prover, T1), Herald (Release, T1), Archivist (Memory, T2)."),
                      ("Orchestrator decides, modules execute", "<code>orchestrator.plan()</code> writes the ordered steps and budget; <code>run()</code> enforces the 24-step ceiling, transitions the state machine and calls <code>diagnose()</code> then <code>patchIncident()</code>. It never calls a tool itself."),
                      ("Pipeline agents are functions, not daemons", "Sentinel → Cartographer → Surgeon → Warden → Verifier → (GitHub helper) → Herald; Tracer is called inside Sentinel. Coordination is direct function calls plus the <code>incident_steps</code> ledger."),
                      ("Factory makes agents data", "New agents start at T0 / probation 10 runs; ≥10 correct and ≥70% accuracy promotes to T1; ≥20 runs below 70% retires. Spawn depth is capped at 2. <code>ensureSpecialist()</code> creates one specialist per unseen <code>log-&lt;sig&gt;</code> fault class."),
                      ("Honest caveats", "Archivist is a seeded identity with no dedicated module — its role is the ledger tables. Worker-pool task delegation via <code>agent_messages</code> is the only real inter-agent message path."),
                  ],
                  status="Agent roster measured from the live seed (9 rows); wiring verified by import graph and call sites in orchestrator.mjs / pipeline.mjs."))

    P.append(dict(d=diagrams_backend.d03(), eyebrow="03 · BACKEND ARCHITECTURE",
                  bullets=[
                      ("28 module files, one entry point", "<code>server.mjs</code> (~1 142 lines) owns the HTTP server, ~60 API branches, 15 page routes, chat, settings and bootstrap. It imports 15 modules directly."),
                      ("Every import is listed on the card", "Cards show the real ES module imports from <code>grep</code> of <code>src/*.mjs</code>; the full 28-row import matrix is in Appendix C."),
                      ("Dependency shape", "Orchestrator → state, cartographer, pipeline, factory, skills · Pipeline → cartographer, surgeon, warden, verifier, github, herald, factory, webhooks · Sentinel → logs, tracer, notifier, webhooks · Herald → factory, webhooks, supervisor."),
                      ("A single data layer", "<code>db.mjs</code> exports <code>pool</code> and <code>q()</code>; every data-touching module imports it. No ORM, no repository layer, no migration runner — SQL files are applied with psql."),
                      ("Standard-library only helpers", "Tracer (crypto), Warden (pure), Surgeon, Verifier, GitHub, Supervisor, Inject have no internal imports — their external calls are <code>fetch()</code> or <code>execFile</code>."),
                  ],
                  status="Generated from the actual import statements of all 28 src/*.mjs files."))

    P.append(dict(d=diagrams_backend.d04(), eyebrow="04 · RUNTIME PROCESS MODEL",
                  bullets=[
                      ("Four concurrent paths in one PID", "HTTP requests; Sentinel <code>setTimeout(3 s) + setInterval(SWARM_EVERY_MS, 60 s)</code>; worker loops (default 2, poll every 4 s when idle); Autopilot timer (45 s then every 15 min, only when <code>SWARM_AUTOPILOT=1</code>)."),
                      ("Request path order", "server handler → /api/health short-circuit → <code>basicOk()</code> → optional <code>SWARM_REQUIRE_AUTH</code> gate → <code>contextFor()</code> → <code>scope()</code> → route handler → module or SQL → JSON/static response."),
                      ("Sentinel tick work", "<code>probeAll()</code> → <code>scanLogs()</code> → <code>settleLogIncidents()</code> → reindex subjects whose <code>repo_path</code> has no index run in 10 min. Each probe writes <code>slo_samples</code> and upserts incidents."),
                      ("Local runtime switches", "In this setup <code>SWARM_PROBE=0</code> (no outbound polling), <code>SWARM_WORKERS=2</code>, <code>SWARM_AUTOPILOT</code> unset. Boot restores <code>settings.writes</code> and <code>settings.llm</code> before anything else."),
                      ("Failure behaviour", "A locked table errors after 5 s (statement_timeout); a slow LLM call blocks one worker loop, not the HTTP event loop; SIGTERM closes server + pool."),
                  ],
                  status="Read from server.mjs boot/timer code, sentinel.mjs, worker.mjs, autopilot.mjs."))

    P.append(dict(d=diagrams_data.d05(), eyebrow="05 · DATABASE ARCHITECTURE",
                  bullets=[
                      ("26 tables, not 24", "The brief said 24 tables; <code>information_schema.tables</code> on the live schema returns <b>26</b> (schema.sql + migrations 001–013). All 26 are shown."),
                      ("Six logical groups", "Tenancy &amp; settings (5) · Projects &amp; telemetry (5) · Code map (3) · Incidents &amp; delivery (4) · Agents &amp; skills (3) · Work, runs &amp; transcripts (6)."),
                      ("21 foreign-key constraints", "Most CASCADE; incident references in deployments/runs/skills/skill_runs are SET NULL. <code>approvals.subject_id</code>, <code>approvals.incident_id</code>, <code>chats.org_id</code>, <code>tasks.org_id</code>, <code>agent_messages.org_id/task_id</code> are logical references with no FK constraint."),
                      ("Generated column", "<code>incidents.level</code> is <code>GENERATED ALWAYS AS … STORED</code>: L1 = severity high + kind health, L2 = other high, L3 = medium, L4 = else. It cannot drift from severity/kind."),
                      ("JSONB-heavy design", "subjects.checks/deploy/test_cmds, incidents.hypothesis/patch/plan, deployments.canary, approvals.payload, agents.tools, skills.steps all carry JSONB — schema is loose by design."),
                  ],
                  status="Table count and 21 FK rows verified against the live database; columns read from schema.sql + migrations."))

    P.append(dict(d=diagrams_data.d06(), eyebrow="06 · DATABASE DATA FLOWS",
                  bullets=[
                      ("Write ownership per runtime path", "Rows are the components that issue INSERT/UPDATE; columns are the six table groups. WRITE cells list the actual tables written (from the SQL strings in src/)."),
                      ("Sentinel is the busiest writer", "It writes subjects telemetry (<code>slo_samples</code>, <code>log_signatures</code>, <code>logs_cursor</code>, <code>notifications</code>), incidents &amp; steps, and triggers index runs every 10 min."),
                      ("Pipeline writes the audit trail", "Cartographer writes <code>incidents.hypothesis</code>; Surgeon/pipeline writes <code>llm_calls</code>, <code>runs</code>, patch/PR fields; Warden and Verifier add runs and steps; Herald writes <code>deployments</code>; approvals API writes <code>approvals</code>."),
                      ("Only two writers create agents/skills rows", "<code>factory.createAgent()</code> (API, swarm staff, chat action, auto-specialist) and <code>skills.draftSkill()</code> (not exposed by an HTTP route in this snapshot — skills can be created by code only)."),
                      ("Reads", "Read-only uses (e.g. Verifier reading test_cmds, Worker reading agents) are marked READ or omitted where trivial."),
                  ],
                  status="Derived from SQL call sites in src/*.mjs. A cell marked — means no write path found in code."))

    P.append(dict(d=diagrams_flow.d07(), eyebrow="07 · END-TO-END WORKFLOW",
                  bullets=[
                      ("Watch → incident", "Every 60 s (or manual probe) each enabled subject's checks run status → marker → latency. A fault upserts one incident per fingerprint; probe faults are high severity (health→L1, latency→L2), log bursts open as medium (L3)."),
                      ("Diagnose → propose → gate → test", "Cartographer must clear the confidence floor (default 0.55) or the incident goes to <code>needs_human</code>. Surgeon (recipe or LLM) proposes one exact find/replace. Warden's four blocking gates and Verifier's subject-owned test commands must both pass."),
                      ("PR → rehearsal", "A branch + PR is opened (never base branch, never merged). With a deploy manifest and <code>SWARM_AUTO_STAGE≠'0'</code>, Herald stages the revision: swap dirs, restart, health gate ≤25 s, canary replay; any failure rolls back to <code>.prev</code>."),
                      ("Production gate", "Only when <code>deploy.prod.auto === true</code>: L1/L2 create a pending approval (operator approve/reject); L3/L4 auto-promote via <code>promote()</code> → <code>deploy(env='production')</code> with the same health + canary + rollback gates."),
                      ("Terminal states", "Every path writes an <code>incident_steps</code> row. Failure paths stop at blocked / tests_failed / rolled_back / needs_human; success ends at promoted (incident → verifying)."),
                  ],
                  status="Control flow mapped 1:1 from pipeline.mjs, warden.mjs, verifier.mjs, herald.mjs, state.mjs, orchestrator.mjs."))

    P.append(dict(d=diagrams_flow.d08(), eyebrow="08 · LIFECYCLE SEQUENCE",
                  bullets=[
                      ("13 lifelines", "Sentinel, Orchestrator, Pipeline, Cartographer, Surgeon, LLM provider, Warden, Verifier, GitHub API, Herald, Staging/Prod target, PostgreSQL, Operator."),
                      ("Solid = actual calls; returns dashed", "Numbers 1–25 follow the happy path: detect → diagnose → propose → gate → test → PR → stage → approve → promote. Each numbered step writes the named database rows."),
                      ("Where the LLM sits", "Only Surgeon talks to the model in this path (chat and workers call it on other paths). With no LLM configured the recipe strategy still runs; otherwise the step is refused with a reason."),
                      ("Failure branches", "Confidence &lt; floor → needs_human · Warden block → blocked · tests fail → tests_failed · canary fails → rolled_back · approval rejected → closed · production fails → rolled_back."),
                      ("Audit", "The sequence intentionally annotates DB writes because the ledger (incident_steps + runs + llm_calls) is the product's source of truth for 'what happened'."),
                  ],
                  status="Built from call order in pipeline.mjs and herald.mjs."))

    P.append(dict(d=diagrams_ops.d09(), eyebrow="09 · DEPLOYMENT ARCHITECTURE",
                  bullets=[
                      ("Verified local stack (this Mac)", "Postgres.app 3.0 (PostgreSQL 19) at <code>~/Applications/Postgres.app</code>; cluster <code>~/.local/share/healix-pg/data</code> on 127.0.0.1:5432, DB <code>swarm_local</code>; Node monolith on 127.0.0.1:3300 via <code>Code/start-healix.sh</code>; logs in <code>~/.local/share/healix-pg/</code>."),
                      ("No Docker dependency", "The archive has no Dockerfile or compose file; Postgres is the only runtime dependency besides Node. Docker is not used here."),
                      ("Documented canonical host (not in archive)", "README: <code>pa</code> server <code>/home/ubuntu/swarm</code>, systemd <code>swarm.service</code> on :3300, live console <code>https://swarm.orilee.92.60.36.177.sslip.io</code>; desktop Electron app runs the same server on 127.0.0.1:3302 (wrapper not included)."),
                      ("Rehearsal target", "Per-subject <code>deploy</code> manifest: local process via <code>supervisor.mjs</code> or systemd unit. Directories <code>target_dir/.prev/.new/.failed</code>; health gate 25 s; canary replay with latency budget <code>max(1500 ms, 3×p95)</code>. STAGING.md documents measured rollbacks of 2 s and 15 s on PA."),
                      ("Production target", "<code>deploy.prod</code> manifest, reached only through <code>promote()</code>. In the seeded local data no subject has a deploy manifest, so staging/production are configured but idle here."),
                  ],
                  status="Local topology verified live; canonical/desktop/staging details quoted from README.md and docs/STAGING.md as documented, not executed."))

    P.append(dict(d=diagrams_ops.d10(), eyebrow="10 · SECURITY ARCHITECTURE",
                  bullets=[
                      ("Four credential types", "HTTP Basic (optional UI auth, default off), <code>swk_</code> API keys (sha256-hashed, scoped read/write/admin), <code>x-swarm-token</code> shared token for internal POSTs, and loopback-only binding."),
                      ("Tenancy is partial", "subjects, incidents, deployments, keys, hooks, deliveries, reports and metrics filter by <code>org_id</code>; <code>/api/updates</code>, <code>/api/notifications</code>, <code>/api/runs</code>, <code>/api/executions</code>, <code>/api/chats</code>, <code>/api/thread/:id</code> and chat actions do not. THREAT-MODEL.md admits agents are global, not per tenant."),
                      ("Change control is the strong part", "Warden (forbidden paths, secrets, dependency files, diff size), Verifier tests, base-branch refusal + no merge function, approval gate for L1/L2, Herald health/canary/auto-rollback, and the persisted kill switch."),
                      ("Audit trail is thorough", "<code>incident_steps</code> (every action and refusal), <code>runs</code> (tokens/ms/ok/cost), <code>llm_calls</code> (verbatim prompts and responses), signed webhook deliveries, notification quiet window."),
                      ("Gaps found in code", "No redaction or 30-day retention job exists although THREAT-MODEL.md claims both; LLM key is stored plaintext in <code>settings.llm</code> (masked in the view); no sessions, rotation, rate limiting, or 2FA; no auth-failure audit."),
                  ],
                  status="Controls traced in basicOk(), contextFor()/scope(), warden.mjs, verifier.mjs, pipeline.mjs, herald.mjs, github.mjs, factory.mjs, skills.mjs; gaps confirmed by grep."))

    P.append(dict(d=diagrams_ops.d11(), eyebrow="11 · REQUEST AUTHORISATION FLOW",
                  bullets=[
                      ("Exact middleware order", "/api/health short-circuit → <code>basicOk()</code> (Basic user/pass or Bearer swk_ passes) → optional <code>SWARM_REQUIRE_AUTH</code> gate → <code>contextFor()</code> → <code>scope(need)</code> → handler."),
                      ("Two org resolutions", "A valid <code>swk_</code> bearer key gives <code>via:'key'</code> with the key's org and scopes; anything else gets the first org row with <code>via:'default'</code>, which bypasses scope() entirely."),
                      ("Scope matrix", "admin allows everything; read is satisfied by read or write; write requires write. Route needs observed: write on subjects/chat/tasks/hooks/approvals/keys, admin on orgs/keys create+delete, read on reports."),
                      ("Per-route token gate", "<code>auth(req)</code> checks <code>x-swarm-token === SWARM_TOKEN</code> on probe, logs/scan, diagnose, patch, deploy, index, orchestrate, promote, rollback and a few more — only when SWARM_TOKEN is set."),
                      ("Default posture", "With UI creds and token unset, the console and API are open on 127.0.0.1 — the default local state. Set SWARM_UI_USER/PASS and SWARM_UI_PASS/SWARM_TOKEN before any non-loopback exposure."),
                  ],
                  status="Flow order read from server.mjs request handler and tenancy.mjs."))

    P.append(dict(d=diagrams_ops.d12(), eyebrow="12 · API SURFACE MAP",
                  bullets=[
                      ("~60 API branches, 15 console pages", "46 literal pathname checks + 13 regex routes (incident ids, task ids, deployment promote/rollback, approvals approve/reject, skills test/activate, thread) + 2 startsWith gates. All in server.mjs."),
                      ("Grouped by capability", "System/telemetry, projects, incidents/evidence, chat, agents/skills/kill switch, tasks, deploy/approvals, settings, tenancy/keys, webhooks/reports, internal triggers, and the static console route map."),
                      ("Response conventions", "JSON responses are <code>cache-control: no-store</code>; bodies limited to 1 MB; errors are <code>{error: string}</code>; auth failures 401, scope failures 403, not found 404."),
                      ("Token-gated writes", "Many POST handlers call <code>auth(req)</code> (x-swarm-token) inside the handler rather than middleware; write-scope checks are separate and only apply to API-key contexts."),
                      ("Route-to-module map", "Every card shows the module(s) the handler calls — e.g. incidents group → cartographer, pipeline, orchestrator, herald; approvals → herald.promote(); settings → settings table + fetch."),
                  ],
                  status="Enumerated from server.mjs (regex over url.pathname checks); page list from public/*.html."))

    return P


# ----------------------------------------------------------------------------
# HTML
# ----------------------------------------------------------------------------
CSS = r"""
@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Space+Grotesk:wght@500;600;700&family=JetBrains+Mono:wght@400;500;700&display=swap');
:root{--bg:#020617;--panel:#0b1220;--panel2:#0f172a;--line:#1e293b;--ink:#e2e8f0;--muted:#94a3b8;--dim:#64748b;
 --cyan:#22d3ee;--emerald:#34d399;--blue:#60a5fa;--violet:#a78bfa;--amber:#fbbf24;--rose:#fb7185;--orange:#fb923c;--ok:#4ade80}
*{box-sizing:border-box}
html,body{margin:0;padding:0}
body{background:var(--bg);color:var(--ink);font-family:Inter,system-ui,-apple-system,Segoe UI,sans-serif;font-size:15px;line-height:1.55;
 background-image:linear-gradient(rgba(30,41,59,.35) 1px,transparent 1px),linear-gradient(90deg,rgba(30,41,59,.35) 1px,transparent 1px);
 background-size:40px 40px;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.wrap{max-width:1700px;margin:0 auto;padding:0 26px}
.page{padding:44px 0 40px;border-bottom:1px solid #16223a;page-break-after:always;break-after:page}
.eyebrow{font-family:'JetBrains Mono',monospace;font-size:12px;letter-spacing:.16em;color:var(--cyan);font-weight:700;text-transform:uppercase}
h1{font-family:'Space Grotesk',Inter,sans-serif;font-size:58px;line-height:1.02;margin:18px 0 10px;letter-spacing:-.01em}
h2{font-family:'Space Grotesk',Inter,sans-serif;font-size:34px;line-height:1.1;margin:10px 0 8px;letter-spacing:-.01em}
h3{font-family:'Space Grotesk',Inter,sans-serif;font-size:19px;margin:26px 0 10px}
.lead{color:#b6c2d4;font-size:17px;max-width:1100px;margin:0 0 6px}
.small{font-size:12.5px;color:var(--muted)}
.mono{font-family:'JetBrains Mono',monospace}
code{font-family:'JetBrains Mono',monospace;font-size:.88em;background:#0f1b2e;border:1px solid #1e2d44;border-radius:4px;padding:1px 5px;color:#c7d6ee}
a{color:var(--cyan);text-decoration:none} a:hover{text-decoration:underline}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:18px}
.chip{font-family:'JetBrains Mono',monospace;font-size:11px;letter-spacing:.04em;border-radius:999px;padding:5px 11px;border:1px solid #334155;color:#cbd5e1;background:#0b1220}
.chip.c{color:var(--cyan);border-color:rgba(34,211,238,.45)} .chip.e{color:var(--emerald);border-color:rgba(52,211,153,.45)}
.chip.v{color:var(--violet);border-color:rgba(167,139,250,.45)} .chip.r{color:var(--rose);border-color:rgba(251,113,133,.45)}
.chip.a{color:var(--amber);border-color:rgba(251,191,36,.45)}
.cover{min-height:92vh;display:flex;flex-direction:column;justify-content:center}
.cover .brand{display:flex;align-items:center;gap:16px}
.cover .mark{width:44px;height:44px;border-radius:11px;background:linear-gradient(135deg,#245bff,#18d7e8);box-shadow:0 0 34px rgba(34,211,238,.35)}
.meta{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-top:34px;max-width:1400px}
.meta div{border:1px solid var(--line);background:rgba(11,18,32,.85);border-radius:12px;padding:14px 16px}
.meta .k{font-family:'JetBrains Mono',monospace;font-size:10.5px;letter-spacing:.12em;color:var(--dim);text-transform:uppercase}
.meta .v{font-family:'Space Grotesk',sans-serif;font-size:20px;margin-top:4px}
.toc{display:grid;grid-template-columns:1fr 1fr;gap:6px 30px;margin-top:26px;max-width:1300px}
.toc a{display:flex;gap:12px;padding:6px 0;border-bottom:1px dashed #1b2a42;color:#cbd5e1;font-size:14px}
.toc span.n{font-family:'JetBrains Mono',monospace;color:var(--cyan);min-width:28px}
.diahead{display:flex;justify-content:space-between;align-items:flex-end;gap:24px}
.diacard{margin-top:14px;border:1px solid #1b2a42;border-radius:16px;background:#030a18;padding:12px;box-shadow:0 24px 70px rgba(0,0,0,.45)}
.diacard svg,.diacard svg.dia{width:100%;height:auto;display:block;border-radius:10px}
.twocol{display:grid;grid-template-columns:1.25fr 1fr;gap:14px 26px;margin-top:16px}
ul.bul{list-style:none;margin:0;padding:0}
ul.bul li{position:relative;padding:5px 0 5px 18px;color:#c7d2e2;font-size:13.4px;line-height:1.5}
ul.bul li:before{content:"";position:absolute;left:0;top:12px;width:7px;height:7px;border-radius:2px;background:var(--cyan);box-shadow:0 0 10px rgba(34,211,238,.4)}
ul.bul li b{color:#f1f5f9}
.callout{border:1px solid #1b2a42;border-left:3px solid var(--emerald);border-radius:9px;background:rgba(11,18,32,.8);padding:12px 14px;font-size:12.6px;color:#b6c4d6}
.callout .t{font-family:'JetBrains Mono',monospace;font-size:10.5px;letter-spacing:.12em;color:var(--emerald);margin-bottom:4px;text-transform:uppercase}
.callout.warn{border-left-color:var(--amber)} .callout.warn .t{color:var(--amber)}
.callout.rose{border-left-color:var(--rose)} .callout.rose .t{color:var(--rose)}
table.tbl{width:100%;border-collapse:collapse;font-size:12.4px;margin-top:10px}
table.tbl th{font-family:'JetBrains Mono',monospace;font-size:10.5px;letter-spacing:.08em;text-transform:uppercase;color:#8fa3bb;text-align:left;border-bottom:1px solid #26364f;padding:8px 10px;background:rgba(15,23,42,.7)}
table.tbl td{border-bottom:1px solid #16233a;padding:7px 10px;vertical-align:top;color:#c7d2e2}
table.tbl td.m{font-family:'JetBrains Mono',monospace;font-size:11.4px;color:#b9c8dd;white-space:nowrap}
table.tbl tr:nth-child(even) td{background:rgba(11,18,32,.45)}
.badge{display:inline-block;font-family:'JetBrains Mono',monospace;font-size:10px;letter-spacing:.05em;border-radius:999px;padding:2px 8px;border:1px solid #334155;color:#cbd5e1;white-space:nowrap}
.b-ok{color:var(--ok);border-color:rgba(74,222,128,.45)} .b-warn{color:var(--amber);border-color:rgba(251,191,36,.45)}
.b-rose{color:var(--rose);border-color:rgba(251,113,133,.45)} .b-cyan{color:var(--cyan);border-color:rgba(34,211,238,.45)} .b-violet{color:var(--violet);border-color:rgba(167,139,250,.45)}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:16px 26px}
.grid3{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}
.card{border:1px solid #1b2a42;border-radius:12px;background:rgba(11,18,32,.82);padding:14px 16px}
.card .k{font-family:'JetBrains Mono',monospace;font-size:10.5px;letter-spacing:.1em;color:var(--dim);text-transform:uppercase}
.card .v{font-family:'Space Grotesk',sans-serif;font-size:22px;margin-top:3px}
.card p{margin:6px 0 0;color:#b6c4d6;font-size:12.8px}
.footer{display:flex;justify-content:space-between;color:#5b6b84;font-size:11px;font-family:'JetBrains Mono',monospace;margin-top:26px}
.kv{font-family:'JetBrains Mono',monospace;font-size:11.4px;color:#b9c8dd}
h2 .sub{display:block;font-family:Inter,sans-serif;font-size:14.5px;color:#9fb0c7;font-weight:400;margin-top:6px;letter-spacing:0}
@media (max-width:1100px){.grid2,.twocol,.grid3,.meta{grid-template-columns:1fr}.toc{grid-template-columns:1fr}h1{font-size:42px}h2{font-size:26px}}
@media print{
  @page{size:16.667in 17.4in;margin:0.28in}
  body{background:#020617;font-size:12.5px;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .wrap{max-width:none;padding:0 8px}
  .page{border-bottom:none;padding:6px 0 0;min-height:0}
  .cover{min-height:auto;padding-top:0.35in}
  .cover h1{font-size:38px;margin:6px 0 4px}
  .cover .lead{font-size:12.5px}
  .cover .meta{margin-top:10px}
  .cover .meta div{padding:9px 12px}
  .cover .chips{margin-top:10px}
  .cover .toc a{padding:2px 0}
  .cover .meta .v{font-size:17px}
  .cover .toc{margin-top:8px;gap:1px 24px}
  .cover .toc a{padding:3px 0;font-size:12px}
  .diacard{box-shadow:none;margin-top:8px;padding:8px}
  .diacard svg,.diacard svg.dia{max-height:1220px}
  .diahead h2{font-size:25px;margin:4px 0 2px}
  .diahead h2 .sub{font-size:12px;margin-top:2px}
  .twocol{margin-top:8px;gap:10px 22px}
  h3{font-size:15px;margin:12px 0 6px}
  ul.bul li{padding:3px 0 3px 16px;font-size:11.4px;line-height:1.4}
  .callout{font-size:11px;padding:8px 10px}
  .callout .t{font-size:9.5px}
  table.tbl{font-size:10.6px}
  table.tbl th{font-size:9px;padding:5px 7px}
  table.tbl td{padding:4px 7px}
  .footer{margin-top:2px;font-size:10px}
  #d07 .diacard svg{max-height:1090px}
  .chips .chip{font-size:10px;padding:3px 8px}
  a{color:var(--cyan)}
}
"""


def esc(t):
    return H.escape(str(t), quote=False)


def inline_emphasis(text: str) -> str:
    """Allow the small HTML subset we author (<code>, <b>, &amp;)."""
    return text


def diagram_section(idx, p, total):
    d = p["d"]
    bullets = "".join(f"<li><b>{b[0]}</b> — {b[1]}</li>" for b in p["bullets"])
    return f"""
<section class="page" id="d{d['slug'][:2]}">
  <div class="wrap">
    <div class="diahead">
      <div>
        <div class="eyebrow">{esc(p['eyebrow'])}</div>
        <h2>{esc(d['title'])}<span class="sub">{esc(d['subtitle'])}</span></h2>
      </div>
      <div class="small mono" style="white-space:nowrap">DIAGRAM {d['slug'][:2]} / 12 · {esc(d['slug'])}.svg</div>
    </div>
    <div class="diacard">{clip(d['svg'])}</div>
    <div class="twocol">
      <div>
        <div class="eyebrow" style="color:#94a3b8">What this diagram shows</div>
        <ul class="bul">{bullets}</ul>
      </div>
      <div>
        <div class="callout"><div class="t">Source &amp; verification</div>{p['status']}</div>
        <div class="callout" style="margin-top:10px"><div class="t" style="color:var(--cyan)">How to read the colours</div>
        <span class="badge b-cyan">frontend / console</span> <span class="badge b-ok">backend module</span> <span class="badge b-cyan" style="color:#60a5fa;border-color:rgba(96,165,250,.5)">agent</span>
        <span class="badge b-violet">PostgreSQL</span> <span class="badge b-warn">external / decision</span> <span class="badge b-rose">gate / stop / security</span> <span class="badge">host tooling</span></div>
      </div>
    </div>
    <div class="footer"><span>HEALIX — Architecture Reference · v{VERSION} · {DATE}</span><span>{idx:02d} / {total:02d}</span></div>
  </div>
</section>"""


def build_html():
    P = pages()
    total = 12
    # cover
    toc_rows = "".join(
        f'<a href="#d{p["d"]["slug"][:2]}"><span class="n">{p["d"]["slug"][:2]}</span><span>{esc(p["d"]["title"])}</span></a>'
        for p in P)
    cover = f"""
<section class="page cover" id="top">
  <div class="wrap">
    <div class="brand"><div class="mark"></div><div class="eyebrow" style="color:#7dd3fc">HEALIX · SELF-HEALING AI SWARM</div></div>
    <h1>HEALIX<br>Software Architecture<br>Reference</h1>
    <p class="lead">A source-verified architecture book for the HEALIX self-healing operations system — system components, AI agents, modules, database, the end-to-end incident lifecycle, deployment, security and the API surface.</p>
    <div class="chips">
      <span class="chip c">PRODUCT: HEALIX</span><span class="chip e">CODEBASE: swarm</span>
      <span class="chip">12 SVG diagrams</span><span class="chip">28 backend modules</span><span class="chip">15 console pages</span>
      <span class="chip">26 PostgreSQL tables</span><span class="chip">~60 API branches</span><span class="chip">9 seeded agents</span>
      <span class="chip v">v{VERSION} · {DATE}</span>
    </div>
    <div class="meta">
      <div><div class="k">Product</div><div class="v">HEALIX</div><div class="small">detect · adapt · recover · evolve</div></div>
      <div><div class="k">Technical name</div><div class="v">swarm</div><div class="small">service, env vars, DB names, headers</div></div>
      <div><div class="k">Runtime shape</div><div class="v">Modular monolith</div><div class="small">one Node.js process · one PostgreSQL database</div></div>
      <div><div class="k">Source snapshot</div><div class="v">2026-12-26</div><div class="small">from HEALIX-source-2026-12-26.zip</div></div>
    </div>
    <div class="toc" style="margin-top:34px">
      {toc_rows}
      <a href="#status"><span class="n">S</span><span>Implementation status, bugs fixed and gaps</span></a>
      <a href="#appA"><span class="n">A</span><span>Appendix A — API routes (grouped)</span></a>
      <a href="#appB"><span class="n">B</span><span>Appendix B — Environment variables</span></a>
      <a href="#appC"><span class="n">C</span><span>Appendix C — Module import matrix (28 modules)</span></a>
      <a href="#appD"><span class="n">D</span><span>Appendix D — Schema dictionary (26 tables)</span></a>
    </div>
    <div class="footer"><span>Prepared for technical review · readable by engineers and management</span><span>Cover</span></div>
  </div>
</section>"""

    # at a glance
    glance = f"""
<section class="page" id="glance">
  <div class="wrap">
    <div class="eyebrow">READING GUIDE</div>
    <h2>HEALIX in one page<span class="sub">What the system is, the shape of the code, and how to read the labels used in this book</span></h2>
    <div class="grid2" style="margin-top:18px">
      <div>
        <p class="lead" style="font-size:15.5px">HEALIX watches web projects through health checks and log feeds, turns faults into deduplicated <b>incidents</b> with a severity level (L1–L4), diagnoses the cause against the project's indexed source code, asks an LLM (or a deterministic recipe) for a one-line patch, passes it through four blocking security gates and the project's own tests, opens a GitHub pull request, rehearses it on a staging target with health gate + canary + automatic rollback, and promotes it to production — through a human approval for L1/L2 fixes.</p>
        <p class="lead" style="font-size:15.5px">It is a <b>modular monolith</b>, not microservices: one <code>node:http</code> process serves the console and the API, runs the background timers, imports all agent modules as functions, and talks to exactly one database (PostgreSQL). The nine agents are rows in a table plus ESM modules — not containers or separate services.</p>
        <div class="chips" style="margin-top:14px">
          <span class="chip c">Frontend: 15 static HTML pages · shell.css · app.js</span>
          <span class="chip e">Backend: 28 ESM modules · server.mjs entry</span>
          <span class="chip v">DB: 26 tables · 21 FK constraints</span>
          <span class="chip a">External: LLM · GitHub · project URLs · webhooks · deploy targets</span>
        </div>
      </div>
      <div>
        <div class="grid3">
          <div class="card"><div class="k">Runtime</div><div class="v">Node 20+</div><p>zero build · only dependency <code>pg</code></p></div>
          <div class="card"><div class="k">HTTP port</div><div class="v">3300</div><p>bound to 127.0.0.1</p></div>
          <div class="card"><div class="k">Database</div><div class="v">swarm_local</div><p>PostgreSQL 14+ · pool max 4 · 5 s timeout</p></div>
        </div>
        <div style="margin-top:14px" class="callout">
          <div class="t">Status language used throughout</div>
          <p style="margin:0 0 6px"><span class="badge b-ok">IMPLEMENTED</span> verified in source, most exercised on the local instance.</p>
          <p style="margin:0 0 6px"><span class="badge b-warn">NEEDS CONFIG</span> code exists but requires an LLM key, GitHub token, deploy manifest or env var.</p>
          <p style="margin:0 0 6px"><span class="badge b-rose">GAP</span> documented claim with no code behind it, or partial coverage found on reading.</p>
          <p style="margin:0"><span class="badge b-cyan">DOCUMENTED ONLY</span> described in README/docs, not present in this source snapshot (e.g. Electron wrapper, PA host).</p>
        </div>
        <div class="callout warn" style="margin-top:10px"><div class="t">Working distinction</div>
        <b>HEALIX</b> is the product name (console, docs, UI); <b>swarm</b> is the technical name everywhere in code: <code>swarm.service</code>, <code>src/server.mjs</code>, env vars <code>SWARM_*</code>, headers <code>x-swarm-token</code>, <code>x-swarm-signature</code>, database <code>swarm_local</code>.</div>
      </div>
    </div>
    <div class="footer"><span>HEALIX — Architecture Reference · v{VERSION} · {DATE}</span><span>00 / 00</span></div>
  </div>
</section>"""

    secs = [cover, glance]
    for i, p in enumerate(P, 1):
        secs.append(diagram_section(i, p, total))

    # ---- status page ----
    status_rows = [
        ("Monitoring (Sentinel probe + log scan)", "IMPLEMENTED", "ok", "Verified locally: POST /api/probe returned 3/3 healthy; SLO samples written. Journald log path is Linux-only and idle here (no log_source on seeded subjects)."),
        ("Diagnosis (Cartographer) &amp; recipe patch", "IMPLEMENTED", "ok", "Code complete; needs an indexed repo_path to exceed the 0.55 floor. No fixture repo in archive."),
        ("LLM patch / chat / worker LLM calls", "NEEDS CONFIG", "warn", "No SWARM_LLM_URL/KEY/MODEL set locally; chat falls back to rule replies, Surgeon recipe still runs. One archive bug fixed (worker Bearer header)."),
        ("Warden gates &amp; Verifier", "IMPLEMENTED", "ok", "Pure functions + clone/apply/test path. Needs a subject with test_cmds and repo to exercise end to end."),
        ("GitHub PR flow", "NEEDS CONFIG", "warn", "No SWARM_GITHUB_TOKEN or repo set; accepts own subject repo or SWARM_GH_REPO. Never merges / never writes base branch."),
        ("Staging (Herald) / rollback / promote", "NEEDS CONFIG", "warn", "Code complete (local supervisor or systemd target). Seeded subjects have no deploy manifest; macOS lacks systemd/free -m; local target works via supervisor."),
        ("Approvals (L1/L2 production gate)", "IMPLEMENTED", "ok", "Tables + API verified (acceptance-product 14/14 covers adjacent flows); triggers only when deploy.prod.auto is true."),
        ("Autopilot (timed loop)", "NEEDS CONFIG", "warn", "Implemented; requires SWARM_AUTOPILOT=1 (and SWARM_WRITES=1 to patch). Off by default."),
        ("Worker task pool", "IMPLEMENTED", "ok", "SWARM_WORKERS default 2; verified workers start at boot; LLM step needs a model configured."),
        ("Chat + 5 agent actions", "IMPLEMENTED", "ok", "Rule fallback available without a model; LLM JSON path needs a model; verified page loads / chats API."),
        ("Tenancy, API keys, webhooks, reports", "IMPLEMENTED", "ok", "acceptance-product.mjs: 14 passed / 0 failed on the live local instance."),
        ("Kill switch", "IMPLEMENTED", "ok", "POST /api/swarm/writes persists in settings.writes; covered by acceptance-product F."),
        ("Drills D1–D12 / hardening acceptance", "PARTIAL", "warn", "drills.mjs + acceptance-hardening need Linux journalctl/systemd and fixture repos; not run here. Fixed stale org_id inserts."),
        ("Electron desktop wrapper (/Applications/Swarm.app)", "DOCUMENTED ONLY", "cyan", "README mentions it; the wrapper is not in this archive."),
        ("Canonical PA server / staging host", "DOCUMENTED ONLY", "cyan", "README &amp; STAGING.md describe /home/ubuntu/swarm, swarm.service, rehearsal unit, orilee_staging; not reachable/verified here."),
        ("Log redaction &amp; 30-day retention", "GAP", "rose", "THREAT-MODEL.md claims it; grep finds no redaction or retention code. log_signatures.sample stores the raw message (≤500 chars), no TTL job."),
        ("Uniform tenant isolation", "PARTIAL", "rose", "Some read endpoints and chat actions are not org-filtered (listed in diagram 10 and 11)."),
    ]
    srows = "".join(f"<tr><td>{n}</td><td><span class='badge b-{c}'>{b}</span></td><td>{d}</td></tr>" for n, b, c, d in status_rows)
    bugs = """
        <table class="tbl"><thead><tr><th>Bug in snapshot</th><th>Where</th><th>Effect</th><th>Fix applied locally</th></tr></thead><tbody>
        <tr><td class="m">INSERT without org_id</td><td class="m">db/seed.sql</td><td>README's run order fails: "null value in column org_id" (migration 006 made it NOT NULL)</td><td>seed selects default org</td></tr>
        <tr><td class="m">INSERT + unscoped slug lookup without org_id</td><td class="m">src/server.mjs POST /api/projects/connect</td><td>Connect form fails 500/JSON error with same constraint; slug could collide across orgs</td><td>org_id passed; lookup scoped to ctx org</td></tr>
        <tr><td class="m">INSERT without org_id</td><td class="m">src/drills.mjs · acceptance-signals / -diagnosis / -patch / -hardening</td><td>Drill helpers and 4 acceptance scripts crash before testing anything</td><td>default-org subselect in all 5 inserts</td></tr>
        <tr><td class="m">Bearer ${MODEL_KEY()} scrubbed to "Bearer ***"</td><td class="m">src/worker.mjs line 51</td><td>Worker LLM calls would send a literal placeholder Authorization header</td><td>Restored interpolation (no key stored)</td></tr>
        </tbody></table>"""
    status = f"""
<section class="page" id="status">
  <div class="wrap">
    <div class="eyebrow">IMPLEMENTATION STATUS</div>
    <h2>What works, what needs configuration, what is a gap<span class="sub">Ground truth as of the verified local setup (2026-12-26) — no subsystem is overstated</span></h2>
    <table class="tbl"><thead><tr><th style="width:26%">Subsystem</th><th style="width:13%">Status</th><th>Evidence / note</th></tr></thead><tbody>{srows}</tbody></table>
    <div class="grid2" style="margin-top:18px">
      <div>
        <h3>Measured on this machine</h3>
        <ul class="bul">
          <li><b>Stack</b> — Node v24.22.1; PostgreSQL 19 (Postgres.app 3.0) on 127.0.0.1:5432; DB <code>swarm_local</code>; 3 seeded subjects, 9 agents, 1 org (<code>nelabs</code>).</li>
          <li><b>API smoke</b> — <code>GET /api/health</code> <code>{{"ok":true}}</code>; <code>POST /api/probe</code> → openconnector 577 ms, orilee 987 ms, swarm 3 ms, all ok, 0 incidents.</li>
          <li><b>Console</b> — home, projects, problems, approvals, tasks, chat, settings, connect, staging, activity all rendered in a real browser with no JS errors.</li>
          <li><b>acceptance-signals.mjs</b> — <b>11 passed, 1 failed</b>; the failure is <code>journalctl</code> missing on macOS (environment-limited).</li>
          <li><b>acceptance-product.mjs</b> — <b>14 passed, 0 failed</b> (tenant isolation, scopes, validation, signed webhook, SLA denominators, kill switch).</li>
          <li><b>Not runnable without extra input</b> — diagnosis/patch/staging/swarm acceptance need fixture repos, a GitHub token, an LLM endpoint and Linux units.</li>
        </ul>
      </div>
      <div>
        <h3>Deliberate non-findings (labelled for honesty)</h3>
        <ul class="bul">
          <li><b>Table count</b> — brief said 24 tables; the schema actually has <b>26</b>. Diagram 05 draws all 26 and labels the difference.</li>
          <li><b>Console pages</b> — 15 HTML files in <code>public/</code> (plus route aliases in server.mjs like <code>/problems</code>, <code>/activity</code>, <code>/room</code>, <code>/rehearsal</code>).</li>
          <li><b>Agents</b> — 9 seeded rows, but Archivist is a label with no module; Tracer is invoked inside Sentinel; Warden/Verifier/Herald are invoked by pipeline.mjs.</li>
          <li><b>No Docker, no microservices, no broker</b> — verified by absence in repo and imports.</li>
        </ul>
      </div>
    </div>
    <h3>Bugs found in the source snapshot and fixed locally</h3>
    {bugs}
    <div class="footer"><span>HEALIX — Architecture Reference · v{VERSION} · {DATE}</span><span>Status</span></div>
  </div>
</section>"""

    # ---- appendices ----
    api_rows = [
        ("System &amp; telemetry", "GET /api/health, /api/stats, /api/metrics, /api/signals, /api/notifications, /api/updates, /api/queue, /api/swarm, /api/autopilot · POST /api/autopilot/run"),
        ("Projects &amp; subjects", "GET/POST /api/subjects · POST /api/subjects/validate, /api/projects/connect · GET /api/project?slug=, /api/symbols, /api/index/runs, /api/github/project, /api/github/repos · POST /api/index"),
        ("Incidents &amp; evidence", "GET /api/incidents, /api/incidents/:id, /api/incidents/:id/timeline, /api/thread/:id, /api/runs, /api/conversations, /api/executions · POST /api/incidents/:id/diagnose, /patch, /orchestrate, /plan"),
        ("Chat", "POST /api/chat · GET /api/chats, /api/messages · POST /api/messages"),
        ("Agents &amp; skills", "GET/POST /api/agents · POST /api/swarm/staff, /api/skills/:id/test, /api/skills/:id/activate, /api/outcome, /api/swarm/writes · GET /api/skills"),
        ("Tasks &amp; queue", "GET/POST /api/tasks · GET /api/tasks/:id · POST /api/tasks/:id/status · GET /api/queue"),
        ("Deploy &amp; approvals", "GET /api/deployments, /api/approvals · POST /api/deploy, /api/deployments/:id/promote, /api/deployments/:id/rollback, /api/approvals/:id/approve, /api/approvals/:id/reject"),
        ("Settings", "GET/POST /api/settings/llm · POST /api/settings/llm/test, /api/settings/llm/models"),
        ("Tenancy &amp; keys", "GET/POST /api/orgs · GET/POST /api/keys · DELETE /api/keys/:id"),
        ("Webhooks &amp; reports", "GET/POST /api/hooks · GET /api/deliveries, /api/reports/sla, /api/reports/cost"),
        ("Internal triggers", "POST /api/probe, /api/logs/scan, /api/index, /api/outcome"),
    ]
    api_html = "".join(f"<tr><td class='m' style='white-space:normal'>{g}</td><td class='m' style='white-space:normal'>{r}</td></tr>" for g, r in api_rows)
    env_rows = [
        ("DATABASE_URL", "PostgreSQL connection string (required)"),
        ("PORT", "HTTP port, default 3300; always binds 127.0.0.1"),
        ("SWARM_LLM_URL / _KEY / _MODEL / _MAX_TOKENS / _MODEL_LIST / _SESSION", "OpenAI-compatible provider; also stored in settings.llm and editable in the console"),
        ("SWARM_UI_USER / SWARM_UI_PASS", "Optional HTTP Basic auth for console + API"),
        ("SWARM_TOKEN", "Shared token checked by auth(req) as x-swarm-token"),
        ("SWARM_REQUIRE_AUTH=1", "Reject keyless /api/* with 401 (opt-in)"),
        ("SWARM_WORKERS / SWARM_TASK_STEPS / SWARM_STALE_MS", "Worker loops (default 2; 0 disables), max steps 8, stale requeue 10 min"),
        ("SWARM_PROBE=0 / SWARM_EVERY_MS", "Disable sentinel loop; interval default 60000 ms"),
        ("SWARM_AUTOPILOT=1 / SWARM_AUTOPILOT_EVERY_MS / SWARM_AUTOPILOT_LIMIT / SWARM_MAX_STEPS", "Autopilot toggle, 15 min, limit 2, step ceiling 24"),
        ("SWARM_WRITES", "Kill switch (persisted in settings.writes)"),
        ("SWARM_AUTO_STAGE=0", "Disable automatic staging after a PR"),
        ("SWARM_GITHUB_TOKEN / SWARM_GH_REPO / SWARM_GH_BASE / SWARM_GH_APP_ID / SWARM_GH_APP_KEY / SWARM_GH_INSTALLATION_ID", "GitHub PAT or App credentials; base branch default main"),
        ("SWARM_LOG_THRESHOLD / SWARM_LOG_QUIET_MIN / SWARM_QUIET_MIN / SWARM_NOTIFY_WEBHOOK", "Log burst threshold (5), log settle (15 min), notification quiet (30 min), optional notification webhook"),
        ("SWARM_SLO_TARGET / SWARM_DB_TIMEOUT_MS / SWARM_STATE_DIR / SWARM_PORT_WAIT_MS", "SLO target 0.999, DB timeout 5000 ms, state dir ~/.swarm, local port wait 30 s"),
    ]
    env_html = "".join(f"<tr><td class='m' style='white-space:normal'>{a}</td><td>{b}</td></tr>" for a, b in env_rows)

    imports = {
        "server.mjs": "db · sentinel · indexer · cartographer · pipeline · herald · orchestrator · skills · factory · autopilot · worker · tenancy · webhooks · reports · onboarding",
        "orchestrator.mjs": "db · state · cartographer · pipeline · factory · skills",
        "pipeline.mjs": "db · cartographer · surgeon · warden · verifier · github · herald · factory · webhooks",
        "autopilot.mjs": "db · cartographer · pipeline",
        "worker.mjs": "db", "drills.mjs": "db · sentinel · warden · verifier · orchestrator · herald · inject",
        "probe-cli.mjs": "sentinel · db", "sentinel.mjs": "db · logs · tracer · notifier · webhooks",
        "logs.mjs": "db · tracer", "tracer.mjs": "—", "indexer.mjs": "db", "cartographer.mjs": "db",
        "notifier.mjs": "db", "surgeon.mjs": "—", "warden.mjs": "—", "verifier.mjs": "—", "github.mjs": "—",
        "herald.mjs": "db · factory · webhooks · supervisor", "supervisor.mjs": "—", "state.mjs": "db",
        "factory.mjs": "db", "skills.mjs": "db", "webhooks.mjs": "db", "tenancy.mjs": "db", "onboarding.mjs": "db",
        "reports.mjs": "db", "inject.mjs": "—", "db.mjs": "pg (npm)",
    }
    imp_html = "".join(f"<tr><td class='m'>{k}</td><td class='m' style='white-space:normal'>{v}</td></tr>" for k, v in imports.items())

    schema_rows = [
        ("orgs", "tenancy", "id, slug, name, created_at — tenant root, seeded 'nelabs'"),
        ("api_keys", "tenancy", "id, org_id→orgs, name, prefix, key_hash (unique), scopes, last_used_at, revoked_at"),
        ("webhooks", "tenancy", "id, org_id→orgs, url, secret, events, active"),
        ("webhook_deliveries", "tenancy", "id, webhook_id→webhooks, event, payload, status, attempts, error, at"),
        ("settings", "tenancy", "key PK ('llm' | 'writes'), value jsonb, updated_at"),
        ("subjects", "projects", "id, org_id→orgs, slug, name, tier, health_url, expect_marker/status, latency_ms, checks, repo, repo_path, log_source, log_hint, log_threshold, deploy, test_cmds, require_tests, confidence_floor, forbidden_paths, max_diff_lines, max_files, enabled"),
        ("slo_samples", "projects", "id, subject_id→subjects, metric (latency_ms|up|check_ms), value, label, at"),
        ("log_signatures", "projects", "id, subject_id→subjects, signature, level, sample, normalised, count, first_seen, last_seen"),
        ("logs_cursor", "projects", "source PK, cursor, updated_at"),
        ("notifications", "projects", "id, incident_id→incidents, fingerprint, channel, target, ok, error, at"),
        ("repo_files", "code map", "id, subject_id→subjects, path, sha, lines, route, seen_at"),
        ("symbols", "code map", "id, subject_id→subjects, file, name, kind, line, route"),
        ("index_runs", "code map", "id, subject_id→subjects, head_sha, files, changed, symbols, ms, at"),
        ("incidents", "incidents", "id, subject_id→subjects, kind, severity, level (generated), title, detail, fingerprint, status, occurrences, hypothesis, patch, pr_url, pr_number, branch, plan, budget, needs_human, specialist_id→agents, first_seen, last_seen, resolved_at"),
        ("incident_steps", "incidents", "id, incident_id→incidents, agent, action, summary, payload, created_at"),
        ("deployments", "incidents", "id, subject_id→subjects, incident_id→incidents, sha, branch, env, status, canary_pct, health_ms, canary, error, rolled_back, started_at, finished_at"),
        ("approvals", "incidents", "id, org_id, subject_id, incident_id, kind, title, detail, impact, level, status, requested_by, decided_by, decided_at, note, payload, created_at (no FK constraints)"),
        ("agents", "agents", "id, name, persona, purpose, tools, tier, probation, accuracy, status, created_by, skills_md, spawn_depth, runs_count, correct_count, promoted_at, retired_at, fault_class, spec"),
        ("skills", "agents", "id, name, version, steps, tests, status, created_by, success_rate, rollback, trigger, author, incident_id→incidents, uses, tested_at, activated_at"),
        ("skill_runs", "agents", "id, skill_id→skills, incident_id→incidents, ok, detail, at"),
        ("runs", "work", "id, agent, incident_id→incidents, action, tokens_in/out, reasoning_tokens, ms, cost_usd, ok, model, at"),
        ("llm_calls", "work", "id, incident_id→incidents, agent, provider, model, prompt, response, tokens_in/out, reasoning_tokens, ms, ok, error, at"),
        ("chats", "work", "id, org_id, agent, role, content, kind, action, ok, model, tokens_in/out, ms, at, project"),
        ("tasks", "work", "id, org_id, agent, title, detail, status, created_at, updated_at, claimed_at, last_beat, worker, attempts, progress, result, parent_id"),
        ("task_steps", "work", "id, task_id→tasks, n, agent, thought, did, ok, at"),
        ("agent_messages", "work", "id, org_id, to_agent, from_agent, task_id, kind, content, read_at, at"),
    ]
    schema_html = "".join(f"<tr><td class='m'>{t}</td><td><span class='badge'>{g}</span></td><td class='m' style='white-space:normal'>{c}</td></tr>" for t, g, c in schema_rows)

    appendices = f"""
<section class="page" id="appA">
  <div class="wrap">
    <div class="eyebrow">APPENDIX A</div>
    <h2>REST API routes by group<span class="sub">All served from src/server.mjs · 46 literal + 13 regex branches · JSON responses no-store · 1 MB body cap</span></h2>
    <table class="tbl"><thead><tr><th style="width:19%">Group</th><th>Routes (method path [params])</th></tr></thead><tbody>{api_html}</tbody></table>
    <h3>Auth notes per route</h3>
    <ul class="bul">
      <li><b>Open</b> — /api/health; everything else passes basicOk (only enforced when SWARM_UI_USER/PASS are set).</li>
      <li><b>auth(req) x-swarm-token</b> — probe, logs/scan, index, incidents diagnose/patch/orchestrate/plan, deploy, promote, rollback, outcome (only enforced when SWARM_TOKEN is set).</li>
      <li><b>scope()</b> — subjects and most POSTs need write; orgs and key create/delete need admin; reports need read; keyless default context bypasses.</li>
      <li><b>Console pages</b> — 15 static files plus aliases in PAGES map: / → index, /activities → runs, /problems → incidents, /room → incident, /rehearsal → rehearsal…</li>
    </ul>
    <div class="footer"><span>HEALIX — Architecture Reference · v{VERSION} · {DATE}</span><span>App A</span></div>
  </div>
</section>
<section class="page" id="appB">
  <div class="wrap">
    <div class="eyebrow">APPENDIX B</div>
    <h2>Configuration reference<span class="sub">Environment variables read by src/*.mjs; settings.llm / settings.writes are edited from the console and survive restart</span></h2>
    <table class="tbl"><thead><tr><th style="width:36%">Variable</th><th>Purpose / default</th></tr></thead><tbody>{env_html}</tbody></table>
    <div class="callout warn" style="margin-top:16px"><div class="t">No secrets in the archive</div>The source bundle deliberately ships no <code>.env</code>. Local setup script: <span class="mono">~/Desktop/HEALIX_2026-12-26/Code/start-healix.sh</span> (Postgres check → node src/server.mjs with SWARM_PROBE=0, SWARM_WORKERS=2, log ~/.local/share/healix-pg/swarm.log).</div>
    <div class="footer"><span>HEALIX — Architecture Reference · v{VERSION} · {DATE}</span><span>App B</span></div>
  </div>
</section>
<section class="page" id="appC">
  <div class="wrap">
    <div class="eyebrow">APPENDIX C</div>
    <h2>Backend module import matrix<span class="sub">28 ESM files · every internal import as found in src/*.mjs (generated from a grep of the source)</span></h2>
    <table class="tbl"><thead><tr><th style="width:20%">Module</th><th>Imports (internal)</th></tr></thead><tbody>{imp_html}</tbody></table>
    <p class="small" style="margin-top:10px">Also imported dynamically: server.mjs → skills.mjs inside <code>/api/skills/:id/(test|activate)</code>. External imports: node:http, node:fs/promises, node:path, node:url, node:crypto, node:os, node:child_process, node:net (supervisor), and npm package <code>pg</code> (db.mjs).</p>
    <div class="footer"><span>HEALIX — Architecture Reference · v{VERSION} · {DATE}</span><span>App C</span></div>
  </div>
</section>
<section class="page" id="appD">
  <div class="wrap">
    <div class="eyebrow">APPENDIX D</div>
    <h2>Schema dictionary<span class="sub">26 tables from db/schema.sql + migrations 001–013 · columns listed in the order they are added</span></h2>
    <table class="tbl"><thead><tr><th style="width:14%">Table</th><th style="width:9%">Group</th><th>Columns</th></tr></thead><tbody>{schema_html}</tbody></table>
    <div class="footer"><span>HEALIX — Architecture Reference · v{VERSION} · {DATE}</span><span>App D</span></div>
  </div>
</section>"""

    doc = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{DOC_TITLE} · v{VERSION} · {DATE}</title>
<style>{CSS}</style></head>
<body>
{''.join(secs)}
{status}
{appendices}
</body></html>"""
    return doc


def main():
    P = pages()
    for p in P:
        f = DIA / f"{p['d']['slug']}.svg"
        f.write_text(p['d']['svg'], encoding='utf-8')
        print("wrote", f.relative_to(ROOT), len(p['d']['svg']), "bytes")
    html_out = ROOT / f"HEALIX-Architecture-{DATE}.html"
    html_out.write_text(build_html(), encoding='utf-8')
    print("wrote", html_out.name, html_out.stat().st_size, "bytes")

    readme = f"""# HEALIX — Architecture Reference ({DATE}, v{VERSION})

Source-verified architecture documentation for **HEALIX** (technical codebase name **swarm**).
Built from the source snapshot in `../Code/swarm` (HEALIX-source-2026-12-26.zip).

## Read this first

| File | What it is |
|---|---|
| `HEALIX-Architecture-{DATE}.html` | The full architecture book — dark, self-contained, 12 SVG diagrams + explanations + appendices. Open in any browser. |
| `HEALIX-Architecture-{DATE}.pdf` | Print / presentation export of the same book (16.67in × 17.4in pages, one section per page). |
| `diagrams/NN-*.svg` | Editable vector sources for every diagram (Inkscape, Figma, Illustrator, browser). Same graphics inlined in the HTML. |
| `tools/build.py` | Regenerates all SVGs + HTML from Python (single command, no dependencies). |
| `tools/svgkit.py`, `tools/diagrams_*.py` | Drawing primitives and the 12 diagram definitions (coordinates + labels). |
| `mermaid/` | Text-diagram mirrors of the main views for quick edits on GitHub / mermaid.live. |

Regenerate all outputs:

```sh
cd ~/Desktop/HEALIX_2026-12-26/Architecture/tools && python3 build.py
```

Rebuild the PDF (Chrome headless):

```sh
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu \\
  --print-to-pdf="$HOME/Desktop/HEALIX_2026-12-26/Architecture/HEALIX-Architecture-{DATE}.pdf" \\
  --no-pdf-header-footer "file://$HOME/Desktop/HEALIX_2026-12-26/Architecture/HEALIX-Architecture-{DATE}.html"
```

## Diagram index

| # | File | Title |
|---|---|---|
| 01 | `diagrams/01-system-overview.svg` | Overall system architecture — monolith, loops, agents, DB, external integrations |
| 02 | `diagrams/02-agent-architecture.svg` | AI agent architecture — 9 agents, Orchestrator, factory, shared ledger |
| 03 | `diagrams/03-backend-modules.svg` | Backend architecture — 28 modules with actual import lists |
| 04 | `diagrams/04-runtime-processes.svg` | Runtime process model — HTTP path, Sentinel, workers, Autopilot in one PID |
| 05 | `diagrams/05-database-er.svg` | Database ER diagram — all 26 tables and their FKs |
| 06 | `diagrams/06-data-flows.svg` | Data write flows — writer × table-group matrix |
| 07 | `diagrams/07-incident-lifecycle.svg` | End-to-end workflow flowchart — detect → promote / rollback |
| 08 | `diagrams/08-lifecycle-sequence.svg` | Lifecycle sequence diagram — 13 lifelines, numbered messages with DB writes |
| 09 | `diagrams/09-deployment-topology.svg` | Deployment architecture — local Mac stack, documented host, targets |
| 10 | `diagrams/10-security-architecture.svg` | Security architecture — perimeter, tenancy, gates, kill switch, audit + gaps |
| 11 | `diagrams/11-auth-request-flow.svg` | Request authorisation flow — basicOk → contextFor → scope |
| 12 | `diagrams/12-api-surface.svg` | API surface map — all route groups and console pages |

## Accuracy notes

- Read from the actual source: `Code/swarm/src/*.mjs`, `db/schema.sql`, `db/migrations/001–013`, `public/*.html`, `docs/*`.
- Verified against the live local instance (PostgreSQL 19 + Node monolith on 127.0.0.1:3300, 2026-12-26):
  - 26 tables (the brief said 24 — the schema has 26), 21 FK constraints, 15 console pages, 28 modules, 9 seeded agents.
  - `GET /api/health` ok; `POST /api/probe` 3/3 subjects healthy; all console pages rendered without JS errors.
  - `acceptance-signals.mjs`: 11 passed / 1 failed (journalctl unavailable on macOS); `acceptance-product.mjs`: 14 passed / 0 failed.
- Labelled as implemented / needs config / partial / gap / documented-only throughout; see the "Implementation status" page in the HTML.
- Bugs in the archive fixed locally before docs were finalised: seed + connect + drills/acceptance `org_id` inserts, and the scrubbed `Bearer ${{MODEL_KEY()}}` interpolation in `worker.mjs`.
- Colour system: cyan = frontend/console, emerald = backend, blue = AI agent, violet = PostgreSQL, amber = external/decision, rose = security/gate/stop, slate = host tools.
"""
    (ROOT / "README.md").write_text(readme, encoding="utf-8")
    print("wrote README.md")


if __name__ == "__main__":
    main()
