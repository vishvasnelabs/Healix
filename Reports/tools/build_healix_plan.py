#!/usr/bin/env python3
"""Build the HEALIX Development & Implementation Plan (A4, Hintonn-style template).

Produces:
  Reports/HEALIX-Development-Plan-2026-12-26.html
  Reports/HEALIX-Development-Plan-2026-12-26.pdf

Layout mirrors the reference 'Hintonn AI BD Agent Implementation Plan':
typographic cover, Contents, Parts A-F, phases with Objective / Team, Timing
& What to Watch / What This Phase Produces / Stages / Sign-off Checks /
MILESTONE | EXIT GATE callout, navy-header zebra tables, running header and
'HEALIX · Confidential · Page N' footer stamped with PyMuPDF.
"""
import subprocess
from pathlib import Path

import fitz

HERE = Path(__file__).resolve().parent
REPORTS = HERE.parent
NAME = "HEALIX-Development-Plan-2026-12-26"
HTML = REPORTS / f"{NAME}.html"
PDF = REPORTS / f"{NAME}.pdf"
HEADER_TEXT = "HEALIX — Self-Healing AI Swarm  |  Development Plan"
FOOTER_CENTER = "HEALIX · Confidential · Page {n}"

# --------------------------------------------------------------------------- helpers


def h(s: str) -> str:
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def P(text: str) -> str:
    return f"<p>{text}</p>"


def UL(items, cls: str = "") -> str:
    c = f' class="{cls}"' if cls else ""
    lis = "".join(f"<li>{i}</li>" for i in items)
    return f"<ul{c}>{lis}</ul>"


def TABLE(headers, rows, widths=None, cls: str = "t", raw: bool = False) -> str:
    widths = widths or [None] * len(headers)
    ths = "".join(
        f'<th style="width:{w}">{hdr}</th>' if w else f"<th>{hdr}</th>"
        for hdr, w in zip(headers, widths)
    )
    body = []
    for row in rows:
        cells = []
        for cell in row:
            if isinstance(cell, (list, tuple)):
                cell = "<br>".join(cell)
            cells.append(f"<td>{cell}</td>")
        body.append("<tr>" + "".join(cells) + "</tr>")
    return (
        f'<table class="{cls}"><thead><tr>{ths}</tr></thead>'
        f"<tbody>{''.join(body)}</tbody></table>"
    )


def SECTION(title: str) -> str:
    return f'<h2 class="section">{title}</h2>'


def STAGE(num, title, para, instage, bullets):
    s = f'<h3 class="stage">Stage {num} — {title}</h3>' + P(para)
    if instage:
        s += f'<p class="instage">{instage}</p>'
    s += UL(bullets, "instage")
    return s


def MILESTONE(num: str, text: str) -> str:
    return (
        f'<div class="milestone"><span class="mlabel">MILESTONE&nbsp; | &nbsp;EXIT GATE&nbsp;&nbsp;</span>'
        f"{text}</div>"
    )


def NOTE(text: str) -> str:
    return f'<div class="note"><b>NOTE:</b>&nbsp; {text}</div>'


def PART(letter: str, title: str, subtitle: str, newpage: bool = True) -> str:
    pb = " page-break" if newpage else ""
    return (
        f'<div class="part-head{pb}"><span class="lbl">PART {letter}</span>{title}</div>'
        f'<div class="subtitle">{subtitle}</div>'
    )


def PHASE_OPEN(num: int, title: str, subtitle: str) -> str:
    return (
        f'<section class="phase page-break">'
        f'<div class="part-head"><span class="lbl">PHASE {num}</span>{title}</div>'
        f'<div class="subtitle">{subtitle}</div>'
    )


def TEAM_TABLE(who: str, when: str) -> str:
    return TABLE(["Who is involved", "When it happens"], [[who, when]], widths=["55%", "45%"])


# --------------------------------------------------------------------------- CSS

CSS = """
@page { size: A4; margin: 24mm 25mm 22mm 25mm; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  font-family: 'Calibri', 'Carlito', 'Helvetica Neue', Arial, sans-serif;
  font-size: 10.4pt; line-height: 1.36; color: #475569; font-weight: 400;
  -webkit-font-smoothing: antialiased;
}
strong, b { font-weight: 700; }
p { margin: 0 0 5pt; orphans: 2; widows: 2; }
ul { margin: 2pt 0 7pt; padding-left: 15pt; }
li { margin: 0 0 2.6pt; padding-left: 1pt; }
.page-break { break-before: page; }
.part { }
.part-head {
  font-size: 16.6pt; font-weight: 700; line-height: 1.2; color: #0f1b33;
  border-bottom: 1.6pt solid #136afc; padding-bottom: 4pt; margin: 0 0 6pt;
  break-after: avoid;
}
.part-head .lbl { color: #136afc; margin-right: 9pt; }
.subtitle { font-style: italic; color: #475569; font-size: 10.3pt; margin: 0 0 9pt; }
h2.section { font-size: 12.2pt; line-height: 1.25; color: #136afc; font-weight: 700;
  margin: 12pt 0 4pt; break-after: avoid; }
h3.stage { font-size: 11.2pt; line-height: 1.28; color: #0f1b33; font-weight: 700;
  margin: 11pt 0 3pt; break-after: avoid; }
p.instage { margin: 3pt 0 1pt 14pt; }
ul.instage { margin: 1pt 0 8pt 14pt; padding-left: 13pt; }
table.t { width: 100%; border-collapse: collapse; margin: 4pt 0 9pt; font-size: 8.9pt;
  line-height: 1.34; }
table.t thead { display: table-header-group; }
table.t tr { break-inside: avoid; }
table.t th { background: #0f1b33; color: #ffffff; font-weight: 700; text-align: left;
  padding: 4pt 5.5pt; border: 0.6pt solid #0f1b33; vertical-align: bottom; }
table.t td { border: 0.6pt solid #cbd5e1; padding: 3.8pt 5.5pt; vertical-align: top; color: #334155; }
table.t tbody tr:nth-child(even) td { background: #f1f5f9; }
table.t td b { color: #0f1b33; }
table.t.keep { break-inside: avoid; }
.nw { white-space: nowrap; }
.milestone { background: #f2f5fa; border: 0.9pt solid #136afc; padding: 5pt 8pt 5pt 10pt;
  font-size: 10.1pt; line-height: 1.36; color: #0f1b33; margin: 8pt 0 6pt; break-inside: avoid; }
.milestone .mlabel { color: #136afc; font-weight: 700; }
.note { background: #fff7ed; border-left: 2.4pt solid #92400e; padding: 4.5pt 8pt;
  margin: 6pt 0 8pt; font-size: 9.5pt; line-height: 1.36; color: #92400e; break-inside: avoid; }
.note b { font-weight: 700; }

/* cover */
.cover { height: 246mm; position: relative; break-after: page; }
.cover .brand { text-align: center; padding-top: 7mm; }
.brand .b1 { font-size: 27pt; font-weight: 700; color: #136afc; letter-spacing: 0.3pt; line-height: 1.05; }
.brand .b2 { font-size: 12.9pt; font-weight: 700; color: #0f1b33; margin-top: 1pt; }
.brand .b3 { font-size: 9.4pt; font-style: italic; color: #475569; margin-top: 2pt; }
.cover .tblock { text-align: center; margin-top: 17mm; }
.tblock .t1 { font-size: 16.6pt; font-weight: 700; color: #0f1b33; letter-spacing: 0.4pt; }
.tblock .t2 { font-size: 13.5pt; font-weight: 700; color: #136afc; margin-top: 2pt; }
.tblock .t3 { font-size: 9.6pt; font-style: italic; color: #475569; margin: 5pt auto 0; max-width: 152mm; line-height: 1.38; }
.cover .ctables { margin-top: 15mm; }
.cover .ctables table.t { font-size: 8.8pt; margin-bottom: 6pt; }
.cover .ctables th { font-size: 8.2pt; letter-spacing: 0.25pt; padding: 4pt 6pt; }
.cover .ctables td { padding: 5pt 6pt; line-height: 1.42; color: #334155; }
.cover .ctables tbody tr td { background: #ffffff; }
.cover .ctables tbody tr:nth-child(even) td { background: #ffffff; }
.cover .refbox { margin-top: 1pt; }
.cover .conf-line { text-align: center; color: #475569; font-size: 9.2pt; margin-top: 7pt; }

/* contents */
.contents-page { padding-top: 1mm; }
.contents-h { font-size: 17pt; font-weight: 700; color: #0f1b33; margin: 0 0 11pt; }
.toc { font-size: 10.5pt; line-height: 1.5; }
.toc .row { margin: 0 0 3pt; }
.toc .plabel { color: #136afc; font-weight: 700; display: inline-block; min-width: 22mm; }
.toc .ptitle { color: #0f1b33; font-weight: 700; }
.toc .phase-item { padding-left: 23mm; color: #475569; font-size: 10.2pt; }
"""

# --------------------------------------------------------------------------- document content

S: list[str] = []

# ===== COVER =====
S.append(
    f"""
<section class="cover">
  <div class="brand">
    <div class="b1">HEALIX</div>
    <div class="b2">Self-Healing AI Swarm</div>
    <div class="b3">Nelabs Engineering &middot; Artificial Intelligence for Production Systems</div>
  </div>
  <div class="tblock">
    <div class="t1">SELF-HEALING AI SWARM PLATFORM</div>
    <div class="t2">Development &amp; Implementation Plan</div>
    <div class="t3">Detect production faults, diagnose them with evidence, verify one-line repairs,<br>rehearse deployments and keep a person in control of every production change.</div>
  </div>
  <div class="ctables">
    {TABLE(["PREPARED FOR", "PREPARED BY"], [[
        "Nelabs &mdash; Product &amp; Engineering<br>HEALIX programme &middot; Internal<br>Build, engineering and operations",
        "HEALIX delivery team<br>Nelabs Engineering<br>Plan owner: Engineering Lead"
    ]], widths=["50%", "50%"])}
    <div class="refbox">
      {TABLE(["Plan reference"], [["NLB/HLX/SWARM/IMP-PLAN-01"]], widths=["100%"])}
    </div>
    <div class="conf-line">Confidential&nbsp; | &nbsp;Prepared for Nelabs&nbsp; | &nbsp;December 2026&nbsp; | &nbsp;Final (v2.0)</div>
  </div>
</section>
"""
)

# ===== CONTENTS =====
toc_phases = [
    "Phase 1 — Discovery &amp; Safety Baseline",
    "Phase 2 — Architecture Baseline &amp; Build Contracts",
    "Phase 3 — Platform Hardening &amp; Security Foundation",
    "Phase 4 — Durable Orchestration Build",
    "Phase 5 — LLM Brain &amp; Model Gateway",
    "Phase 6 — Console UI &amp; Operator Controls",
    "Phase 7 — Observability &amp; Resilience Build",
    "Phase 8 — Pilot, Security Review &amp; Go-Live",
    "Phase 9 — Support, Evaluation &amp; Optimization",
]
toc = "".join(
    f'<div class="phase-item">{p}</div>' for p in toc_phases
)
S.append(
    f"""
<section class="contents-page page-break">
  <h1 class="contents-h">Contents</h1>
  <div class="toc">
    <div class="row"><span class="plabel">PART A</span><span class="ptitle">About This Plan</span></div>
    <div class="row"><span class="plabel">PART B</span><span class="ptitle">The Solution — What We Are Building</span></div>
    <div class="row"><span class="plabel">PART C</span><span class="ptitle">Roadmap at a Glance</span></div>
    {toc}
    <div class="row"><span class="plabel">PART D</span><span class="ptitle">Milestones at a Glance</span></div>
    <div class="row"><span class="plabel">PART E</span><span class="ptitle">Reference — Glossary, Roles &amp; Next Steps</span></div>
    <div class="row"><span class="plabel">PART F</span><span class="ptitle">Common Questions</span></div>
  </div>
</section>
"""
)

# ===== PART A =====
S.append(
    PART("A", "About This Plan", "Document control, approvals, how to read, and the executive summary.", newpage=True)
)
S.append(SECTION("Document Control"))
S.append(TABLE(["Field", "Details"], [
    ["Document", "HEALIX — Self-Healing AI Swarm: Development &amp; Implementation Plan"],
    ["Programme", "HEALIX — Nelabs internal product (code base: <b>swarm</b>)"],
    ["Prepared by", "Nelabs Engineering — HEALIX delivery team (Engineering Lead; development: platform/workflow engineer, console/observability engineer; QA &amp; DevOps shared)"],
    ["Plan reference", "NLB/HLX/SWARM/IMP-PLAN-01"],
    ["Version", "2.0 (Final — approved baseline)"],
    ["Status", "Final — approved for delivery"],
    ["Date", "26 December 2026"],
    ["Approval", "Approved for delivery by the Sponsor, Engineering Lead and Operations Owner — 26 December 2026"],
    ["Confidentiality", "Confidential — internal"],
], widths=["25%", "75%"]))
S.append(SECTION("Approvals"))
S.append(TABLE(["Role", "Name", "Decision"], [
    ["Sponsor / Product Owner (Reviewer)", "Nelabs product leadership", "Approved — scope, priorities and success targets (26 Dec 2026)"],
    ["Engineering Lead (Reviewer)", "HEALIX delivery team", "Approved — plan and architecture decisions (26 Dec 2026)"],
    ["Operations Owner (Reviewer)", "Nelabs operations", "Approved — runbooks, alerting and on-call handover (26 Dec 2026)"],
], widths=["33%", "30%", "37%"]))
S.append(SECTION("How to Read This Plan"))
S.append(P("This plan explains what HEALIX is, what we are changing to make it production-ready, and how the work will be delivered, step by step. It is written to be read quickly."))
S.append(UL([
    "The solution is described first (Part B), so we agree on what is being built and what it will do before reading the delivery steps.",
    "A one-page roadmap (Part C) shows the whole build — 9 phases, their order and the Milestone that closes each one.",
    "Work is split into 9 phases. Each phase contains a few clear stages with checkable outputs.",
    "Every phase ends with a Milestone — a short list of things that must be true before the next phase starts.",
    "Milestones are the control points. Nothing moves forward until a milestone is met and agreed.",
]))
S.append(SECTION("What This Plan Contains"))
S.append(P("Use this short index to jump straight to the part you need."))
S.append(TABLE(["Part", "What it gives you"], [
    ["PART A — About This Plan", "Document control, approvals, how to read, and the executive summary."],
    ["PART B — The Solution", "The problem, what HEALIX does, the 12-step flow, build blocks, a worked example, scope and success criteria."],
    ["PART C — Roadmap at a Glance", "The 9 phases, estimates, the delivery timeline, and how milestones gate progress."],
    ["PART D — Milestones at a Glance", "All nine gates on one page, what each unlocks, roles and reporting."],
    ["PART E — Reference", "Glossary, operating rhythm, data and security, risks, inputs and next steps."],
    ["PART F — Common Questions", "Straight answers to the questions a reviewer usually asks."],
], widths=["33%", "67%"], cls="t keep"))
S.append(SECTION("Executive Summary"))
S.append(P("HEALIX turns production faults in connected software projects into verified, reviewable repairs. It watches project health and logs, opens one incident per distinct fault, gathers evidence down to the line of code and the commit that last changed it, proposes the smallest plausible one-line fix, refuses anything unsafe, tests the fix in a fresh clone, opens a pull request and rehearses the change on a staging target. Production changes only after a person approves."))
S.append(P("The repair loop exists in the prototype. This plan delivers the production platform around it: fail-closed authentication and tenant isolation, secrets out of the database, one central kill switch, retry and worker safety, tracked migrations, tested backups, CI and unit tests; durable workflow orchestration on Temporal; one LLM gateway (the LLM Brain) using the OpenCode Go subscription in production and Ollama in local development; hardened observability with metrics, traces and alerts; and a console with sign-in, API-key management, SLA-counted approvals and guarded kill-switch controls. The target architecture is already decided and documented in the 12-diagram architecture book, the system architecture poster, the technology-stack document and the LLM Brain design — Node.js 24 LTS ESM, PostgreSQL as the only data store, Temporal OSS orchestration, one in-repo LLM Brain, a static console and a native systemd host with no containers; this plan does not redesign it."))
S.append(P("We will deliver this in <b>9 phases over about 4 weeks with two engineers using AI-assisted development</b> (about 7–8 weeks with one engineer), followed by a <b>two-week hypercare window</b> (Phase 9). Build effort is about <b>36 engineer-days to go-live</b> and about <b>6 engineer-days in hypercare</b> — <b>42 engineer-days in total</b>, roughly 37% less than the traditional estimate of 66.5 engineer-days. Each phase closes with a Milestone, so the team always knows exactly where the build stands and what has been agreed. Containers are deliberately not used: the stack runs natively on one Linux host under systemd."))
S.append(NOTE("This is the final, approved development plan (Version 2.0, 26 December 2026). It replaces no commercial agreement and makes no staffing or pricing commitments. The earlier assessment, priorities register, technology-stack, architecture and LLM Brain design documents remain the reference for component detail; this plan is the delivery schedule and gate structure for them. Scope, estimates, durations, milestones and build contracts are approved for delivery; any change after approval goes through change control and is re-baselined as a new version."))

# ===== PART B =====
S.append(
    PART("B", "The Solution — What We Are Building", "A shared picture of the product and the platform so the phases make sense.", newpage=True)
)
S.append(SECTION("The Problem"))
S.append(P("Teams that run Node.js services on PostgreSQL spend hours finding, understanding and fixing production faults — often after customers notice. The work is repetitive, evidence is scattered between logs, stack traces, Git history and dashboards, and an AI agent cannot simply be given production access: a wrong one-line change shipped without review costs more than the fault it was meant to fix."))
S.append(P("HEALIX is designed for that gap. It automates the repeatable middle of incident response — detection, diagnosis, the smallest safe patch, verification and a rehearsal — while keeping the irreversible step, changing production, behind deterministic gates and a person."))
S.append(SECTION("The Product"))
S.append(P("HEALIX is a self-healing AI swarm: a Node.js service and worker backed by PostgreSQL, nine seeded specialist agents plus factory-created specialists, a durable workflow engine and a console. Every fault follows the same controlled path. Agents propose; plain code decides what is allowed; tests prove the fix; a person approves production."))
S.append(NOTE("&ldquo;Self-healing&rdquo; here means faults are detected, diagnosed, patched, tested and rehearsed automatically within hard safety limits — not that the system changes production without a human decision. Every production promotion for a critical or high-level incident waits for an approval."))
S.append(SECTION("How HEALIX Works — 12 Steps"))
S.append(P("Every incident moves through the same flow. Each step is a defined function of the system."))
S.append(TABLE(["#", "Step", "What happens"], [
    ["1", "Connect", "A project is registered with a health URL and checks, a repository, a test command and, for rehearsal and production, a deploy manifest. The first three connected projects are Orilee, OpenConnector and HEALIX itself."],
    ["2", "Watch", "Sentinel probes health every 60 seconds and scans logs (journald with a cursor per source). A failed check or a log burst above its threshold opens a fault."],
    ["3", "Open an incident", "Faults are fingerprinted (project, kind, title). Repeats increment the occurrence count on the same incident instead of creating noise."],
    ["4", "Gather evidence", "Cartographer maps the stack frame to a file, a symbol and the commit that last changed it, and records a hypothesis with a confidence between 0.05 and 0.95 (floor 0.55 per project, moved only on evidence)."],
    ["5", "Propose a fix", "Surgeon first checks a known recipe. If none matches, the LLM Brain is asked for exactly one line replaced by one line — an exact <i>find</i> string, a <i>replace</i> string and a one-sentence reason — validated against a schema."],
    ["6", "Refuse what is unsafe", "Warden blocks forbidden paths (auth, billing, migrations, sessions, secrets, tenancy), secret patterns in the diff, dependency or lockfile edits, and changes over 40 lines or 3 files."],
    ["7", "Verify in isolation", "Verifier clones the repository fresh, applies the patch and runs the project's own test command (180-second limit). No tests means no pass."],
    ["8", "Open a pull request", "The GitHub client creates a branch <b>swarm/incident-&lt;id8&gt;</b>, commits the patch and opens a PR. It never writes to the base branch and never merges."],
    ["9", "Rehearse", "Herald copies the build, checks memory headroom, swaps the previous release aside, restarts the service, waits out a 25-second health gate and replays canary checks. Any failure restores the previous release automatically."],
    ["10", "Wait for a person", "A production promotion for a critical or high-level incident (L1/L2) writes an approval row and the workflow pauses durably — for an hour or a day. Approval or rejection resumes it; an SLA timer escalates."],
    ["11", "Promote or roll back", "Promotion deploys the production target only when staging succeeded and, for L1/L2, a person approved. A failed production gate rolls back automatically."],
    ["12", "Record and learn", "Every action, refusal, prompt, token and deployment is appended to the ledger. Resolution updates the owning agent's accuracy; a fix that keeps working can become a tested skill."],
], widths=["4%", "19%", "77%"]))
S.append(SECTION("What We Are Building — Component Blocks"))
S.append(P("Each block is one job in the system. The detailed component-level design is the reference technology-stack and architecture documents."))
S.append(TABLE(["Block", "Job"], [
    ["Watch &amp; detect", "Probes, journald log scanning, fingerprints and incident records — the system notices the fault before a customer does."],
    ["Triage &amp; evidence", "Normalises log lines into signatures, classifies severity and maps stack frames to file, symbol and commit with a scored hypothesis."],
    ["Repair engine", "Recipes first, then the LLM Brain for a one-line patch proposal under a strict, validated JSON contract."],
    ["Safety gates", "Warden and Verifier — forbidden paths, secret patterns, dependency edits, diff limits, clean-clone tests. Plain code, never a model."],
    ["Delivery rail", "GitHub branch and pull request only; never the base branch, never a merge."],
    ["Rehearsal &amp; promotion", "Herald builds, checks headroom, restarts, waits on a 25-second health gate, replays canary checks and rolls back automatically; promotion only after staging and approval."],
    ["Durable orchestration", "Temporal OSS: workflows, activities, schedules, signals, SLA timers and status queries — every repair survives a restart."],
    ["LLM Brain", "One in-repo gateway for every model call: tiers, budgets, retries, schema validation, redaction, audit. OpenCode Go in production; Ollama locally."],
    ["Console &amp; operator experience", "15 static pages with sign-in, sessions and CSRF, API-key management, incident room, approvals with SLA, kill switch and staging view."],
    ["Ledger &amp; data", "PostgreSQL 19 with 26 ledger tables plus Temporal's two databases; tracked migrations, backups, point-in-time recovery and retention."],
    ["Observability &amp; operations", "Structured logs, Prometheus metrics, OpenTelemetry traces, Grafana dashboards, alerts, CI/CD, runbooks and periodic drills."],
], widths=["26%", "74%"]))
S.append(SECTION("A Worked Example — One Fault's Journey"))
S.append(P("To make the flow concrete, here is how a single fault would travel through the system."))
S.append(UL([
    "<b>A fault occurs.</b> At 02:14 a health probe on a connected project (say Orilee) starts failing; Sentinel records the failure and opens one incident, tagged L2 High with a fingerprint.",
    "<b>Evidence is gathered.</b> Cartographer reads the stack frame, locates the file and the symbol, and finds the commit that last touched it. It records a hypothesis with a confidence above the project's floor.",
    "<b>The fix is drafted.</b> Surgeon finds no matching recipe and asks the LLM Brain for a one-line patch. The model returns an exact find/replace pair, which passes the schema and the once-only match check.",
    "<b>A gate refuses one attempt.</b> The first proposal touches an authentication path — a forbidden path — so Warden refuses it without appeal. A second proposal in safe code passes every gate.",
    "<b>Verification runs.</b> Verifier clones the repository fresh, applies the change and runs the project's test command. The tests pass; the evidence is stored on the incident.",
    "<b>A pull request opens.</b> The GitHub client pushes <b>swarm/incident-&lt;id8&gt;</b> and opens a PR against the base branch. It does not merge.",
    "<b>Staging is rehearsed.</b> Herald swaps the previous release aside, restarts the service, clears the 25-second health gate and replays canary checks.",
    "<b>A person approves.</b> Because the incident is L2, promotion is waiting on an approval row. An engineer opens the incident room, reads the evidence, patch and rehearsal result, and clicks Approve.",
    "<b>Production promotes.</b> The promote activity deploys the production target. If the production health gate fails, the previous release is restored automatically.",
    "<b>The ledger records everything.</b> Every step, refusal, prompt, token, PR, deployment and approval is stored; the owning agent's outcome is counted and a proven recipe can become a tested skill.",
]))
S.append(SECTION("What You Will See and Control"))
S.append(P("The console gives the team one view and real control without needing a terminal."))
S.append(UL([
    "<b>See:</b> system health, open incidents with level and status, the evidence and patch behind each hypothesis, gate outcomes, test results, pull requests, staged deployments, approvals waiting with an SLA countdown, and every model call's purpose, model, tokens and cost.",
    "<b>Control:</b> sign in and sign out; create, scope and revoke API keys; approve or reject production promotion; flip the central kill switch; inspect the incident room and transcript; pause or adjust connected projects; review agent accuracy and skills.",
]))
S.append(SECTION("In-Scope and Out-of-Scope"))
S.append(TABLE(["In scope", "Out of scope"], [
    ["Detection, diagnosis, one-line repair, safety gates, verification, PR creation, rehearsal, promoting with approvals", "Automatic merging to the base branch or autonomous production release without a person"],
    ["Durable workflows on Temporal, API/worker split, schedules, signals, SLA escalation and outbox delivery", "Multi-swarm master coordinators, tenant namespaces and high availability (Phase 3 / trigger-based)"],
    ["Console UI: sign-in, sessions/CSRF, API keys, incident room, approvals SLA, kill switch, states and accessibility", "Billing system, mobile app, marketing site and general-purpose chat unrelated to incidents"],
    ["LLM Brain gateway, budgets, redaction, retention, evaluation library and prompt regression tests", "Model training or fine-tuning; autonomous code generation beyond a single-line replace"],
    ["Observability, CI/CD pipeline, tests, backups/PITR, restore/chaos drills and runbooks", "Containerisation, Kubernetes, infrastructure-as-code, object storage and long-term log store (deferred)"],
], widths=["50%", "50%"]))
S.append(SECTION("What Good Looks Like (Success Criteria)"))
S.append(P("Success is measured on outcomes, not activity. Target ranges are confirmed in Phase 1 (Discovery) from the pilot baseline."))
S.append(TABLE(["Metric", "What it tells us", "Target"], [
    ["Verified repairs delivered", "Faults fixed through the logged, tested path per month", "Set in Phase 1"],
    ["Diagnosis accuracy on the golden set", "Hypothesis names the right file and cause before the patch", "Set in Phase 1; confidence floor stays 0.55 until evidence moves it"],
    ["Patch acceptance rate", "Proposed one-liners accepted and kept without rework", "Set in Phase 1 (baseline 80% on the evaluation set)"],
    ["Warden catch rate", "Unsafe changes refused, good changes allowed", "100% of forbidden-path probes refused; false-block rate agreed in Phase 1"],
    ["Time from incident to pull request", "Speed of the automated pipeline, excluding human approval time", "Set in Phase 1 from the staging pilot"],
    ["Approval response time (SLA)", "Whether people keep the last gate fast and real", "Within the agreed SLA (alert escalates on breach)"],
    ["Rollback success in drills", "Rehearsal and recovery actually work", "100% of drills recover on the first rollback"],
    ["Restore drill (RTO / RPO)", "Backups can be turned into a working database", "RTO &lt; 1 hour; RPO &lt; 5 minutes (confirmed in Phase 1)"],
    ["LLM spend per incident and month", "The model layer stays within its budget cap", "Within the agreed cap with alerts before it is exceeded"],
    ["Console use", "The team uses the console for approvals and incident review", "Weekly during the pilot; every approval via the console"],
], widths=["26%", "42%", "32%"]))
S.append(SECTION("Assumptions"))
S.append(UL([
    "Each connected project has a reachable health endpoint, a repository and a reliable test command; a project without tests goes to a person rather than shipping a guess.",
    "Nelabs provides a Linux host (or access to one), a PostgreSQL 19 instance, a domain/TLS endpoint, and GitHub credentials with permission to create branches and PRs.",
    "Nelabs keeps an active OpenCode Go subscription and decides the production model tiers and the monthly cap before Phase 5 closes; Ollama and a 16 GB Apple Silicon laptop are enough for local development.",
    "One person owns approvals and the on-call channel for the new alerts; two engineers work on the build with AI-assisted tooling for about 4 weeks to go-live, or one engineer for about 7–8 weeks.",
    "All work stays in the existing repository and host — no containers, Kubernetes, message broker or vector database in this scope.",
]))

# ===== PART C =====
S.append(
    PART("C", "Roadmap at a Glance", "The whole delivery on one view. Each phase closes with a Milestone.", newpage=True)
)
S.append(SECTION("Phase Roadmap"))
S.append(P("The delivery runs across 9 phases. Phase 1 fixes scope; Phase 2 confirms the already-approved architecture against the code baseline and turns it into build contracts; Phases 3–7 build the platform, orchestration, LLM gateway, console and observability in parallel; Phase 8 pilots and launches by Day 20; Phase 9 is a two-week hypercare window. Durations (working days from a Day 1 Monday start) and build effort are shown for each."))
S.append(TABLE(["Phase", "Aim", "Duration", "Effort", "Closes with"], [
    ["1. Discovery &amp; Safety Baseline", "Agree which projects, what may be touched and who approves", "Days 1–2", "2.0 d", "M1"],
    ["2. Architecture Baseline &amp; Build Contracts", "Confirm the approved architecture and turn it into build contracts (no redesign)", "Days 2–3", "1.0 d", "M2"],
    ["3. Platform Hardening &amp; Security Foundation", "Close the P0 blockers: auth, secrets, kill switch, safety, backups, CI", "Days 2–7", "5.5 d", "M3"],
    ["4. Durable Orchestration Build", "Temporal, workflow/activity build, schedules, approvals, outbox", "Days 4–12", "11.0 d", "M4"],
    ["5. LLM Brain &amp; Model Gateway", "One gateway for every model call: budgets, retries, redaction", "Days 5–8", "3.0 d", "M5"],
    ["6. Console UI &amp; Operator Controls", "Sign-in, API keys, approvals SLA, incident room, states, accessibility", "Days 5–10", "3.5 d", "M6"],
    ["7. Observability &amp; Resilience Build", "Logs, metrics, traces, dashboards, alerts, runbooks", "Days 6–12", "4.5 d", "M7"],
    ["8. Pilot, Security Review &amp; Go-Live", "Pilot on one project, load/restore drills, security review, cut over", "Days 11–20", "5.5 d", "M8"],
    ["9. Support, Evaluation &amp; Optimization", "Two-week hypercare, eval harness, hardening and handover", "Days 21–30", "6.0 d", "M9"],
], widths=["25%", "33%", "14%", "12%", "16%"]))
S.append(P("<b>Total effort: 42.0 engineer-days</b> — 36.0 engineer-days across Phases 1–8 to reach go-live (including 3.0 days of discovery and architecture baseline) and 6.0 engineer-days in Phase 9 during the two-week hypercare window. <b>Capacity check:</b> two engineers provide 40 engineer-days over the 20 working days to cutover, leaving about 4 days (≈10%) buffer — if any gate fails, the date moves rather than the standard. Estimates are ±40% and assume a team familiar with the codebase. One host; native services under systemd; no containers."))
S.append(NOTE("<b>AI-assisted delivery:</b> every engineer works with an AI coding assistant (an agent CLI plus an in-IDE assistant) for implementation, test writing, migrations, console scaffolding and documentation. This cuts build effort about 35–45% on the implementation phases versus the traditional 66.5-day estimate; calendar-bound work (workshops, pilot observation, security review, drills, hypercare) compresses less. The estimates already include the time to review, run and correct AI-generated output — they do not assume unreleased or unreviewed code."))
S.append(SECTION("How the Phases Fit Together"))
S.append(P("The phases build in a strict order, but five workstreams run in parallel so the total is about 4 weeks to go-live with two engineers using AI-assisted development (about 7–8 weeks with one)."))
S.append(UL([
    "Discovery (1) and the Architecture Baseline (2) finish by Day 3 — they fix the safety baseline, confirm the approved architecture and lock the build contracts everything else depends on.",
    "Platform Hardening (3) starts on Day 2 and must land by Day 7, before any production traffic; Orchestration (4) starts once the build contracts are signed (Day 3).",
    "LLM Brain (5), Console UI (6) and Observability (7) run alongside Orchestration from Days 5–12, and feed each other (the incident room needs model audit rows; model calls need the console's key screens).",
    "Pilot (8) begins on Day 11 once Orchestration reaches a testable state; its findings feed straight back into the workstreams before cutover.",
    "Pilot (8) gates Go-Live on Day 20; Support (9) runs as a two-week hypercare window. Nothing goes live until it is designed, hardened, tested and piloted.",
]))
S.append(SECTION("Delivery Timeline (Weeks 1–6, two engineers with AI assistance)"))
S.append(P("A simple day and week view of when things happen (Day 1 is a Monday). Phase 9 is the two-week hypercare window immediately after go-live. A solo engineer using the same AI-assisted approach stretches this to about 7–8 weeks to go-live and about 9–10 weeks in total."))
S.append(TABLE(["Week", "What happens"], [
    ["Week 1<br><span class=\"nw\">(Days 1–5)</span>", "Discovery (Days 1–2, M1) and Architecture Baseline / build contracts (Days 2–3, M2) complete; Platform Hardening starts Day 2; Temporal setup begins Day 4; LLM Brain and Console UI start Day 5."],
    ["Week 2<br><span class=\"nw\">(Days 6–10)</span>", "Platform Hardening closes Day 7 (M3); LLM Brain closes Day 8 (M5); Console UI closes Day 10 (M6); Orchestration and Observability continue in parallel."],
    ["Week 3<br><span class=\"nw\">(Days 11–15)</span>", "Orchestration closes Day 12 (M4); Observability closes Day 12 (M7); staging pilot begins on one connected project; security review, load baseline and restore drills."],
    ["Week 4<br><span class=\"nw\">(Days 16–20)</span>", "Pilot fixes and chaos drills; production host built; runbooks tested; operator training; production cutover on Day 20 with monitored first hours; acceptance (M8)."],
    ["Weeks 5–6<br><span class=\"nw\">(Days 21–30)</span>", "Two-week hypercare: daily support, eval harness and prompt-regression suite, provider failover and spend alerts, OpenAPI docs, console E2E, chaos/soak automation, DB tuning; summary and maintenance handover (M9)."],
], widths=["19%", "81%"]))
S.append(SECTION("What Happens If a Milestone Is Not Met"))
S.append(P("A milestone is a promise that a phase is genuinely done. If it is not met, the build stops there until it is."))
S.append(UL([
    "We fix the gap in the same phase before moving on — nothing is carried forward silently.",
    "The sponsor is told immediately, with a plain-language explanation of the gap and what it costs in time.",
    "The fix is confirmed against the same checklist, then the milestone is re-approved.",
    "If a delay is unavoidable, we agree the new date honestly and update the plan.",
    "This is what keeps quality high and the plan honest.",
]))
S.append(SECTION("How Milestones Work"))
S.append(UL([
    "Every phase has a Milestone — a short, checkable list of what must be true before work moves on.",
    "The Engineering Lead shares each Milestone at the phase review.",
    "The sponsor approves a Milestone before the next phase starts where sponsor approval is listed (M1, M2, M6, M8, M9); engineering approves the technical gates (M3, M4, M5, M7).",
    "If a Milestone is not met, we fix the gap in that phase before proceeding.",
    "This keeps the build transparent: everyone always knows where we are and what has been agreed.",
]))
S.append(SECTION("Delivery Notes"))
S.append(UL([
    "Build (Phases 3–8) and pilot overlap, so the total is about 4 weeks to go-live with two engineers using AI-assisted development. Phase 9 is a two-week hypercare window right after go-live (6 engineer-days of planned work).",
    "AI-assisted development: coding agents and in-IDE AI assistants draft implementation, tests, migrations, console scaffolding and documentation. The estimates assume every engineer uses them and still reviews, runs and corrects the output.",
    "Gates and scope are unchanged: no milestone is skipped to save time. If a gate fails, the calendar moves — not the quality bar.",
    "Work runs on native systemd services on one Linux host. There is no container build: the deploy step pulls the tagged commit, runs <b>npm ci</b> and restarts the systemd units.",
    "Each phase ends with a short review (30–45 minutes) and a written milestone note. There are no surprise stages between gates.",
    "Estimates are ±40%. One engineer with AI assistance: about 7–8 weeks to go-live, 9–10 weeks total. Two engineers with AI assistance: 4 weeks to go-live, 6 weeks total to M9.",
    "Change control: this plan (v2.0, final) is the approved baseline. After approval, scope, schedule or milestone changes are agreed in writing, recorded in the decision log and re-baselined as a new version (v2.1, v3.0).",
]))

# ===== PHASES =====

# ---- Phase 1
S.append(PHASE_OPEN(1, "Discovery &amp; Safety Baseline", "Days 1–2 (Week 1) — 2.0 engineer-days — Agreeing what HEALIX may touch before anything is built"))
S.append(SECTION("Objective"))
S.append(P("Agree exactly which projects HEALIX will connect to, what the AI may and may not change, who approves production changes, and where data and credentials may live. Nothing is built in this phase — it is the thinking that makes the build correct."))
S.append(SECTION("Team, Timing &amp; What to Watch"))
S.append(TEAM_TABLE(
    "The Engineering Lead runs the workshop with the product sponsor and project owners; the operations owner confirms access and the on-call channel.",
    "Days 1–2 (Week 1), starting as soon as the plan is approved; overlaps the start of the Architecture Baseline. About 2.0 engineer-days."))
S.append(P("Watch out for these in this phase:"))
S.append(UL([
    "Test commands are the hard prerequisite: a project without a reliable test command cannot be repaired automatically. Agree now which projects qualify.",
    "The safety baseline is easier to keep strict from day one than to tighten after an incident; decide forbidden paths and approval levels before any code is written.",
    "Access — host, Git repository, OpenCode Go key, model choices, backup destination — must be granted early so later phases are not blocked.",
]))
S.append(SECTION("What This Phase Produces"))
S.append(UL([
    "Connected-project register — health URLs, repositories, test commands, deploy manifests",
    "Safety baseline — forbidden paths, secret patterns, diff limits and approval matrix",
    "Environment and access plan — host, PostgreSQL, secrets storage, GitHub credentials, model account",
    "Success targets and measurement plan — signed off baseline numbers",
]))
S.append(STAGE("1.1", "Confirm Connected Projects and Test Commands",
    "We hold a short workshop to confirm which projects HEALIX will watch first and what counts as a proven fix. The initial set is Orilee, OpenConnector and HEALIX itself.",
    "In this stage we record the precise entry point for every project so search, probing and verification have a defined target.",
    [
        "For each project: health URL and checks, repository URL, branch, test command and timeout.",
        "Confirm the staging and production deploy manifests (or mark the project detect-only for the pilot).",
        "Agree the confidence floor per project (default 0.55) and the incident levels (L1 critical to L4 low).",
        "Record the register in a short document and get sign-off.",
    ]))
S.append(STAGE("1.2", "Agree the Safety Baseline",
    "We fix what the agents are never allowed to do, before any agent exists in production.",
    "In this stage we write the rules that will be enforced in code by Warden, Verifier and the approval gate.",
    [
        "Forbidden paths: authentication, billing, database migrations, sessions, secrets and tenancy.",
        "Always refused: secret patterns in the diff; dependency and lockfile edits; changes over 40 lines or 3 files.",
        "Approval rules: L1 and L2 production promotion always waits for a person; L3 and L4 may auto-promote only after staging succeeds.",
        "Never: write to the base branch, merge a pull request, or auto-promote without an approval row.",
        "Forever: every side-effecting action must pass the single kill-switch check.",
    ]))
S.append(STAGE("1.3", "Confirm Access, Environments and Secrets",
    "We prepare the places the system will run in and the credentials it will use, so later phases are not blocked.",
    "In this stage we confirm every dependency on Nelabs' side and how secrets will be stored and rotated.",
    [
        "Linux host access (SSH), domain/TLS endpoint, and PostgreSQL 19 instance or managed equivalent with backup destination.",
        "GitHub access with permission to create branches and pull requests on the connected repositories.",
        "OpenCode Go subscription account and key; decision on production model tiers and the monthly cap.",
        "Secret storage method (environment or secret files, mode 600; SOPS with age if committed) and the rotation owner.",
        "On-call channel and the names of people who can approve production promotions.",
    ]))
S.append(STAGE("1.4", "Set Targets and the Measurement Plan",
    "We agree how success will be judged, so the evaluation library in Phase 9 measures the right things.",
    "In this stage we fix the numbers that Phase 8's pilot and Phase 9's tuning will be scored against.",
    [
        "Baseline: median time-to-repair, incidents per week, share repaired without a human patch, approval response time.",
        "Quality: diagnosis accuracy on the golden-incident set, patch acceptance rate, Warden catch rate.",
        "Operations: restore point and time (RTO/RPO), rollback success in drills, LLM spend per incident and month.",
        "Adoption: approvals and incident reviews happening through the console every week.",
    ]))
S.append(f'<h2 class="section">Sign-off Checks for This Phase</h2>')
S.append(UL([
    "The connected-project register is agreed with health URLs, test commands and deploy targets.",
    "The safety baseline is approved: forbidden paths, diff limits, approval levels and kill-switch rule.",
    "Access to the host, database, GitHub and model provider is available or has named owners and dates.",
    "Success targets are agreed and recorded.",
    "The milestone below is approved before Phase 2.",
]))
S.append(MILESTONE("M1", "Baseline Agreed: connected projects, safety limits, access and success targets are agreed and recorded."))
S.append("</section>")

# ---- Phase 2
S.append(PHASE_OPEN(2, "Architecture Baseline &amp; Build Contracts", "Days 2–3 (Week 1) — 1.0 engineer-day — Confirming the approved architecture and turning it into build contracts (no redesign)"))
S.append(SECTION("Objective"))
S.append(P("The architecture is already decided and documented — the 12-diagram architecture book, the System Architecture poster, the Technology Stack document and the LLM Brain design, with the fixed choices: Node.js 24 LTS ESM modular monolith, PostgreSQL 19 as the only data store, Temporal OSS durable orchestration, one in-repo LLM Brain (OpenCode Go in production, Ollama locally), a static 15-page console and a native systemd host with no containers. <b>This phase does not design architecture again.</b> It confirms the documented architecture against the current code baseline and converts it into build-ready contracts: workflow and activity definitions, data and migration deltas, LLM schemas and policy, API and console interface changes, and a traceability map from every update to the phase that builds it."))
S.append(SECTION("Team, Timing &amp; What to Watch"))
S.append(TEAM_TABLE(
    "Architecture confirmation led by the Engineering Lead; the platform/workflow engineer and the console/observability engineer review the contracts; the sponsor reviews the scope outcomes.",
    "Days 2–3 (Week 1), overlapping Discovery and the start of Platform Hardening; about 1.0 engineer-day. AI drafts the contracts directly from the existing architecture documents; the team reviews and signs them."))
S.append(P("Watch out for these in this phase:"))
S.append(UL([
    "Do not reopen settled architecture decisions unless the code contradicts them; record any genuine conflict as a short decision note rather than redesigning.",
    "Close the few open parameters here — production model ids and monthly cap, hosting choice, approval SLA hours, backup destination — so nothing is decided mid-build.",
    "Every contract must match the existing architecture pack; anything that differs is either one of the listed updates or out of scope.",
]))
S.append(SECTION("What This Phase Produces"))
S.append(UL([
    "Architecture confirmation note — the approved architecture checked line-by-line against the current code baseline, with the build delta (solid vs planned parts)",
    "Temporal build contract — workflow, activity, schedule, signal/query, timeout, retry and idempotency-key tables",
    "Data and migration contract — <b>schema_migrations</b>, roles, retention jobs, indexes, backup/PITR parameters",
    "LLM Brain contract pack — zod schemas per purpose, model allow-list per tier, budgets, redaction and retention rules",
    "API and console interface deltas plus the UI state checklist (login, keys, SLA approvals, workflow status, kill switch, CSP)",
    "Traceability map — every production-ready update mapped to a phase, stage and sign-off check",
]))
S.append(STAGE("2.1", "Reconcile the Approved Architecture with the Code Baseline",
    "We walk the existing architecture pack against the repository and mark what already exists, what is partial and what is planned.",
    "In this stage we confirm the documented component map and produce the build delta — no new diagram is designed.",
    [
        "Inputs: the 12-diagram architecture book (diagrams 01–12), the System Architecture poster, the Technology Stack document, the LLM Brain design and the priorities register.",
        "Mark each component as built, partial or planned against the code; confirm the 28 existing modules keep their jobs and the 26 tables are the baseline.",
        "Produce the delta list — the P0/P1/P2 updates — mapped to phases; flag anything in the diagrams that contradicts the code for a decision note.",
        "Record the fixed decisions as signed decision records: Node.js 24 LTS ESM; PostgreSQL only; Temporal OSS; in-repo LLM Brain; static console; native systemd, no containers.",
    ]))
S.append(STAGE("2.2", "Freeze the Temporal Workflow and Activity Contracts",
    "We convert the orchestration band of the architecture into exact workflow and activity contracts the code can be written against.",
    "This is specification, not design: the workflows and boundaries are already in the architecture and assessment; we fill in the parameters.",
    [
        "Workflows: <b>IncidentWorkflow</b> (one incident) and <b>TaskWorkflow</b> (one task, up to 8 model steps) — names, inputs, outputs and the guard calls into <b>state.mjs</b>.",
        "Activity list with per-activity timeout, retry policy (2–4 attempts, backoff, non-retryable set), heartbeat on long calls and idempotency key.",
        "Schedules: probe 60 s, log scan, settle, reindex 10 min, autopilot 15 min; signal and query names for approval decision, kill switch and status; approval SLA timer.",
        "Small deployment topology as already specified: one server process under systemd, <b>temporal</b> + <b>temporal_visibility</b> databases, private Web UI, 512 history shards.",
    ]))
S.append(STAGE("2.3", "Freeze the Data and Migration Contract",
    "We confirm the data layer from the architecture (PostgreSQL 19, 26 ledger tables) and specify only the additions the updates need.",
    "In this stage the schema stays as diagrammed; we fix the migration mechanics, roles and retention parameters.",
    [
        "Additions only where listed: <b>schema_migrations</b> table; approval and staging reference fields if missing; indexes for approvals by status/expiry and runs by workflow.",
        "Roles and grants: app, migration, reporting and backup roles; append-only ledger rules.",
        "Retention job parameters for samples, transcripts and step logs; backup window, point-in-time recovery and restore-procedure owner.",
        "Confirm the six table groups and 26 tables match the architecture poster; no redesign.",
    ]))
S.append(STAGE("2.4", "Freeze the LLM Brain Contract and Policy Table",
    "We turn the approved LLM Brain design into exact request/response contracts and a single policy table.",
    "In this stage the gateway shape is fixed; we only pin the schemas, model ids and limits for build.",
    [
        "Purposes: <i>diagnosis.patch</i>, <i>worker.think</i>, <i>chat.reply</i>, <i>log.classify</i>, <i>summary</i>, <i>settings.test</i> — each with a zod schema, tier, timeout and token cap.",
        "Model allow-list per tier on OpenCode Go, and the local Ollama defaults (gemma4:12b, qwen3.5:9b, ministral-3:14b); chosen here against the subscription and cap.",
        "Policy: budgets per incident, task, organisation/day and provider window; retry and circuit-breaker thresholds; redaction rules; 30-day retention.",
        "Rules: OpenAI-compatible endpoint; session header only on opencode.ai; no <b>chat/completions</b> call outside <b>src/llm/</b>; Warden and Verifier never import the Brain.",
    ]))
S.append(STAGE("2.5", "Freeze the API and Console Interface Deltas",
    "We list the exact endpoint, payload and screen changes the console updates need against the existing 15 pages and the shared script and stylesheet.",
    "In this stage the console design is the current static UI plus the listed updates — no redesign of the page set.",
    [
        "Endpoints: sessions (login/logout), key create/list/revoke, approvals with SLA (pending, approve, reject, escalate), workflow status, kill switch, LLM budget and masked settings — with request/response examples.",
        "Screen deltas and a state checklist: login/logout, key screen, approvals countdown, incident-room workflow/approval fields, kill-switch banner, loading/empty/error states on all 15 pages.",
        "CSP change: move inline scripts and styles into <b>app.js</b> and <b>shell.css</b>; strict CSP without <code>unsafe-inline</code>; responsive and accessibility acceptance checklist.",
    ]))
S.append(STAGE("2.6", "Close Open Parameters and Sign the Traceability Map",
    "We close the few parameters still open and map every update to a phase, stage and check.",
    "In this stage the plan becomes a build order, with no open decisions left for mid-build.",
    [
        "Close: production model ids and monthly cap; host and managed-PostgreSQL choice; approval SLA duration and on-call channel; backup destination; secondary-provider trigger.",
        "Traceability: every production-ready update (the 36 updates, including the two UI items) mapped to a phase, stage and sign-off check.",
        "Confirm milestone owners and the risk register; sign the decision log — this is the build's definition of ready.",
    ]))
S.append(f'<h2 class="section">Sign-off Checks for This Phase</h2>')
S.append(UL([
    "The approved architecture is confirmed against the code baseline; the delta list matches the updates register.",
    "Temporal, data, LLM, API and console contracts are written and reviewed; nothing conflicts with the architecture pack.",
    "Open parameters (model ids/cap, hosting, SLA hours, backup destination) are closed and recorded.",
    "The traceability map covers every production-ready update and lists no orphan scope.",
    "The milestone below is approved before build work proceeds.",
]))
S.append(MILESTONE("M2", "Build Contracts Signed: the approved architecture is confirmed against the code baseline and translated into workflow/activity, data, LLM, console and API build contracts with a traceability map; no architecture is redesigned and the open parameters are closed."))
S.append("</section>")

# ---- Phase 3
S.append(PHASE_OPEN(3, "Platform Hardening &amp; Security Foundation", "Days 2–7 (Weeks 1–2) — 5.5 engineer-days — Making HEALIX safe and reproducible before it moves"))
S.append(SECTION("Objective"))
S.append(P("Close the P0 blockers: fail-closed authentication and tenant isolation, secrets out of the database, a central kill switch on every write path, loop and worker safety, a tracked migration runner, tested backups, a CI pipeline and a unit-test baseline. These are the foundations every later phase depends on."))
S.append(SECTION("Team, Timing &amp; What to Watch"))
S.append(TEAM_TABLE(
    "Platform/workflow engineer builds; Engineering Lead reviews; DevOps helps with CI, host setup and backup storage; QA writes the cross-organisation and gate tests.",
    "Days 2–7 (Weeks 1–2), overlapping Discovery and the Architecture Baseline; about 5.5 engineer-days with AI-assisted test writing, CI setup and migration scaffolding."))
S.append(P("Watch out for these in this phase:"))
S.append(UL([
    "Authentication and tenant isolation gaps are release-blocking — never ship a default-organisation fallback or an unauthenticated admin route.",
    "Backups are not real until a restore has been executed; schedule the restore check, don't defer it.",
    "The kill switch must be tested while work is in flight, not just on an idle system.",
    "Add no new runtime dependencies beyond the PostgreSQL driver without review.",
]))
S.append(SECTION("What This Phase Produces"))
S.append(UL([
    "Fail-closed authentication, scoped API keys and complete organisation isolation",
    "Secrets out of the database in environment or secret files, masked in settings",
    "One central write-protection switch exercised on every side-effecting path",
    "Safe loops, retries, shutdown and spawn-depth ceilings",
    "Migration runner with <b>schema_migrations</b>, least-privilege roles, backups and a tested restore",
    "GitHub Actions CI and unit tests for the state machine, Warden, fingerprints and factory thresholds",
]))
S.append(STAGE("3.1", "Authentication, Access Control and Tenant Isolation",
    "We make it impossible to reach the console or API without valid credentials, and impossible to see another organisation's data.",
    "In this stage we finish the access plumbing behind the console screens that arrive in Phase 6.",
    [
        "Production startup refuses to run without auth configuration; every keyless request outside health returns 401.",
        "Scoped API keys (<b>swk_</b>) stored as SHA-256 hashes with read/write/admin scopes; rejected keys never fall back to a default organisation.",
        "Organisation predicate applied through one shared helper on every query; fix the uneven filters found in the code audit.",
        "Cross-organisation tests for every route class (read, write, approve, admin).",
        "Server binds to loopback by default; internal trigger endpoints require a bearer key or loopback.",
    ]))
S.append(STAGE("3.2", "Secrets and Configuration Hygiene",
    "We move model keys, GitHub tokens and database credentials out of the settings table into managed secret files.",
    "In this stage we remove plaintext secrets from the database and make rotation a documented, ordinary operation.",
    [
        "Provider key, GitHub token and database URL read from environment or secret files (mode 600; SOPS with age if committed).",
        "Settings UI shows masked values and never returns a secret; old values removed from the database.",
        "Rotation runbook for the OpenCode Go key and GitHub token; no secret in logs, errors or ledger prompts.",
    ]))
S.append(STAGE("3.3", "Central Kill Switch on Every Write Path",
    "We add one switch that stops every side effect, and make every path respect it.",
    "In this stage we put a single write check in front of every action that could change anything.",
    [
        "A shared <b>assertWrites()</b> check reading the persistent kill-switch setting, called by workflow gates, the patch pipeline, deploy, promote, rollback and tool actions.",
        "Kill-switch change recorded in the ledger; console control is built in Phase 6.",
        "Test: trip the kill switch mid-incident and confirm nothing new writes, deploys or promotes.",
    ]))
S.append(STAGE("3.4", "Loop, Worker and Shutdown Safety",
    "We fix the prototype's reliability gaps so a slow task cannot pile up and a restart cannot duplicate work.",
    "In this stage we close the loop, retry and shutdown issues found in the audit, ahead of moving execution to Temporal in Phase 4.",
    [
        "Overlap guard on timer ticks; no run starts while the previous one is alive.",
        "Bounded attempts (maximum 3) with backoff and a clear terminal state.",
        "Task claim via database lease; bounded steps (8 by default) and enforced spawn depth.",
        "SIGTERM handling drains the server, stops workers and releases leases; systemd unit has a stop timeout that fits.",
    ]))
S.append(STAGE("3.5", "Migrations, Roles, Backups and Restore",
    "We make the database safe to change and safe to recover.",
    "In this stage we replace hand-run SQL with a tracked runner and prove a backup restores to a working database.",
    [
        "Migration runner: numbered files, <b>schema_migrations</b> table, applied before the service starts; CI builds a database from scratch to prove the set.",
        "Least-privilege roles (app, migration, reporting, backup) with the minimum grants each needs; ledger write grants exclude update/delete.",
        "Nightly dump plus write-ahead-log archiving for point-in-time recovery; off-host copy to the agreed destination.",
        "Restore drill: restore the latest backup into a scratch database, start the API against it, confirm health and row counts, record timings (RTO/RPO).",
    ]))
S.append(STAGE("3.6", "CI Pipeline and Unit-Test Baseline",
    "Every change is checked automatically before it can merge or deploy.",
    "In this stage we put the CI workflow and the first meaningful unit tests in place.",
    [
        "GitHub Actions: install, syntax check, lint, unit tests, the existing acceptance scripts against an ephemeral PostgreSQL, migration check.",
        "Unit tests with <b>node:test</b> for state guards, Warden rules, fingerprints, confidence logic and factory thresholds (positive and negative cases).",
        "Deploy job prepared as native systemd update (pull tagged commit, <b>npm ci --omit=dev</b>, restart unit) — no image build.",
        "Branch protection: tests required before merge; no secrets in the repository (secret scanning enabled).",
    ]))
S.append(f'<h2 class="section">Sign-off Checks for This Phase</h2>')
S.append(UL([
    "In production mode the console and API refuse unauthenticated requests and invalid keys, with no default-organisation fallback.",
    "A cross-organisation test suite passes for reads, writes, approvals and admin routes.",
    "Secrets no longer live in the database; settings show masked values only.",
    "Kill switch stops in-flight writes, deploys and promotions in a test.",
    "Migrations run from zero on a clean database; backup restores into a working database with recorded timing.",
    "CI enforces unit tests and acceptance scripts on every pull request.",
    "The milestone below is approved before substantial build work proceeds.",
]))
S.append(MILESTONE("M3", "Platform Hardened: authentication, tenant isolation, secrets, kill switch, loop safety, migrations, restore-tested backups, CI and unit tests are all working and proven."))
S.append("</section>")

# ---- Phase 4
S.append(PHASE_OPEN(4, "Durable Orchestration Build", "Days 4–12 (Weeks 1–3) — 11.0 engineer-days — Moving every repair into recoverable workflows"))
S.append(SECTION("Objective"))
S.append(P("Replace in-process timers and loops with Temporal: deploy Temporal OSS natively, split the API and worker processes, implement the incident and task workflows with their activities, schedules, signals, SLA-counted approvals and a transactional outbox, then prove behaviour parity in shadow mode."))
S.append(SECTION("Team, Timing &amp; What to Watch"))
S.append(TEAM_TABLE(
    "Platform/workflow engineer builds the Temporal deployment and workflows; the second engineer pairs on activity wrappers and tests; Engineering Lead reviews workflow boundaries; DevOps owns systemd units and backups.",
    "Days 4–12 (Weeks 1–3), starting once the build contracts are signed (Day 3); about 11.0 engineer-days — still the longest workstream."))
S.append(P("Watch out for these in this phase:"))
S.append(UL([
    "The small Temporal deployment has no high availability — a restart pauses workflows without losing them. State that plainly and keep both Temporal databases in the backup job.",
    "Idempotency keys are mandatory on every side-effecting activity: a retry must never open a second pull request or deploy twice.",
    "Keep planning and policy in HEALIX's own modules and state machine; workflows orchestrate, they do not become the policy layer.",
    "Write the stuck-workflow and retry-storm runbooks before cutover, not during an incident.",
]))
S.append(SECTION("What This Phase Produces"))
S.append(UL([
    "A running Temporal small deployment under systemd, with its databases and private Web UI",
    "Separate API and worker processes started by systemd units",
    "<b>IncidentWorkflow</b> and <b>TaskWorkflow</b> with activity wrappers, retries, heartbeats and idempotency",
    "Schedules, signals and queries replacing timers; durable approvals with SLA escalation",
    "Transactional outbox for webhooks and notifications",
    "Workflow tests and a shadow-mode parity report on one project",
]))
S.append(STAGE("4.1", "Stand Up Temporal (Small Deployment)",
    "We install and run Temporal OSS on the host as a native service, with its schema, databases and Web UI.",
    "In this stage we stand up the durable engine every later workflow runs on.",
    [
        "Temporal Server as one native process under systemd; pinned version; PostgreSQL databases <b>temporal</b> and <b>temporal_visibility</b> with dedicated roles.",
        "Schema created and upgraded by the Temporal schema tool run as a one-off job; history shard count (512) set before first start and recorded.",
        "Web UI bound to loopback/private network only; metrics endpoint enabled for Phase 7.",
        "Both Temporal databases added to the backup job; restart behaviour and failure modes written in the runbook.",
    ]))
S.append(STAGE("4.2", "Split the API and Worker Processes",
    "We separate serving requests from running workflows so a console deploy cannot interrupt a repair.",
    "In this stage we create the two-process layout that systemd will manage.",
    [
        "API process runs <b>server.mjs</b> (console + REST + Temporal client); worker process runs the Temporal worker with its task queue.",
        "Systemd units for both, with ordered start, stop timeout, restart policy and environment loaded from the secret file.",
        "Readiness endpoint reports database and Temporal connectivity; 503 when either is down.",
        "Connection pool sizing and graceful shutdown reviewed for the two-process model.",
    ]))
S.append(STAGE("4.3", "Build IncidentWorkflow and Activities",
    "We move one incident's complete path — detect, diagnose, propose, gate, verify, PR, rehearse, wait, promote, record — into a durable workflow.",
    "In this stage we implement the workflow as thin orchestration over the existing domain modules.",
    [
        "Workflow: load incident → ensure open → guard level/state → diagnose → propose patch → Warden check → verify → open PR → deploy staging → wait for approval when required → promote (after staging + approval) → record outcome → apply skill.",
        "Activities wrap existing modules: probe, scanLogs, diagnose, proposePatch, checkPatch, verify, openPr, deployStaging, promote, rollback, recordOutcome, applySkill, emitWebhooks.",
        "Per-activity timeout, retry policy (2–4 attempts, backoff, non-retryable set) and heartbeat for long calls; 60–90 s model calls, 180 s verification, 25 s health gate.",
        "Idempotency key recorded in the ledger per side effect (PR, deploy, rollback, promote, webhook, model step).",
        "Step budget and spawn-depth ceilings enforced in workflow code through <b>state.mjs</b>, not only in the old loop.",
        "TaskWorkflow for queued tasks, delegation between agents and the bounded model-step loop.",
    ]))
S.append(STAGE("4.4", "Schedules, Signals and Queries Replace Timers",
    "We replace every in-process interval with a durable schedule and make control commands durable signals.",
    "In this stage we move time and commands out of process memory.",
    [
        "Schedules: health probes every 60 s; log scan; settle; reindex every 10 minutes; autopilot every 15 minutes — each with overlap prevention and paused-state handling.",
        "Signals and updates: approval decision (approve/reject with actor and comment), kill-switch change, retry-now, cancel.",
        "Queries: incident status, current step, time waiting for approval, listing for console views.",
        "SLA timer: on entering an approval wait, schedule an escalation; cancel on decision; record breach.",
    ]))
S.append(STAGE("4.5", "Durable Approvals and Outbox Delivery",
    "Production promotion waits durably for a person, and notifications are delivered exactly once from the ledger.",
    "In this stage we wire the human gate and the outbound delivery queue.",
    [
        "Approval row created with incident, level, staging result reference, requester and expiry; workflow waits on a signal, not on a polling loop.",
        "Rejections close the incident as rejected cleanly; approvals record actor, time and comment in the ledger.",
        "SLA breach escalates to the configured channel; the workflow keeps waiting until a decision or an explicit cancel.",
        "Transactional outbox for webhooks and notifications: written in the same transaction as the state change, delivered with HMAC signature, retries and idempotency.",
    ]))
S.append(STAGE("4.6", "Workflow Tests and Shadow-Mode Parity",
    "We prove the new orchestration behaves like the existing patch pipeline before switching it on.",
    "In this stage we test workflows without real clocks and compare decisions against the current pipeline on one project.",
    [
        "Workflow tests using <b>@temporalio/testing</b> with a time-skipping environment and stubbed model, GitHub and deploy activities: happy path, gate refusal, test failure, approval wait, SLA breach, rollback.",
        "Shadow mode on one connected project (for example Orilee): run the Temporal workflow alongside the existing pipeline and compare decisions per incident.",
        "Parity checks: same incident chosen, same gate outcome, no duplicate PR or deployment, no state drift.",
        "Switchable feature flag and rollback; shadow report written with any differences explained.",
    ]))
S.append(f'<h2 class="section">Sign-off Checks for This Phase</h2>')
S.append(UL([
    "Temporal runs in staging under systemd; the Web UI is reachable only privately; backups include both Temporal databases.",
    "An incident travels detect → diagnose → gate → verify → PR → rehearsal → approval wait → promote → record entirely through workflows.",
    "Killing a worker or the Temporal server mid-run resumes the workflow with no duplicate PR, deployment or notification.",
    "Approval wait survives a restart for at least the test duration; SLA breach escalates; reject closes cleanly.",
    "Every schedule replaced; no in-process <b>setInterval</b> remains in the execution path.",
    "Workflow tests pass in CI; shadow-mode parity report is reviewed with zero unexplained differences.",
]))
S.append(MILESTONE("M4", "Orchestration Durable: Temporal runs on the host, incident and task workflows complete through every path, approvals wait with SLA escalation, the outbox delivers exactly once, and workflow tests plus shadow parity pass."))
S.append("</section>")

# ---- Phase 5
S.append(PHASE_OPEN(5, "LLM Brain &amp; Model Gateway", "Days 5–8 (Weeks 1–2) — 3.0 engineer-days — One controlled gateway for every model call"))
S.append(SECTION("Objective"))
S.append(P("Build the in-repo LLM Brain and route every agent's model call through it: one adapter for OpenCode Go in production and Ollama locally, schema-validated structured outputs, retries and circuit breaking, hard budgets, redaction and retention, and an audited row for every attempt. Remove the scattered fetch calls and hard-coded default model."))
S.append(SECTION("Team, Timing &amp; What to Watch"))
S.append(TEAM_TABLE(
    "Platform/workflow engineer builds <b>src/llm/</b>; Engineering Lead agrees model tiers and budgets; operations confirms the OpenCode Go account and spend cap.",
    "Days 5–8 (Weeks 1–2), in parallel with Orchestration, Console UI and Observability; about 3.0 engineer-days."))
S.append(P("Watch out for these in this phase:"))
S.append(UL([
    "OpenCode Go draws from usage limits over 5 hours, weekly and monthly. Pick Go-covered production models, not the free-tier model that OpenCode reserves for its own client, and align budgets to those windows.",
    "One failed model call must never stop an incident: recipes, rule-based chat and deterministic steps are the fallback.",
    "Prompts may contain logs and code — redact before sending and before storing, and keep the retention window.",
    "Warden and Verifier never call a model, and CI enforces that fact.",
]))
S.append(SECTION("What This Phase Produces"))
S.append(UL([
    "One in-repo LLM Brain module with purpose-based API and a single policy table",
    "OpenCode Go and Ollama adapters behind an OpenAI-compatible contract",
    "Schema validation with one repair, timeouts, retry/backoff and a circuit breaker",
    "Budget enforcement (incident, task, organisation/day, provider window) and cost accounting",
    "Redaction, 30-day default retention and complete <b>llm_calls</b> audit rows",
    "The four existing call sites consolidated and the CI import/call gate in place",
]))
S.append(STAGE("5.1", "Consolidate Every Model Call into One Adapter",
    "We move the four existing call paths into one module and make any other provider request fail CI.",
    "In this stage we create <b>src/llm/</b> and the single request contract every agent uses.",
    [
        "API: <b>llm.ask({purpose, agent, orgId, incidentId, messages, schema})</b> with purposes <i>diagnosis.patch</i>, <i>worker.think</i>, <i>chat.reply</i>, <i>log.classify</i>, <i>summary</i>, <i>settings.test</i>.",
        "Adapters: OpenCode Go (base URL env-driven; session header only on opencode.ai; session id per purpose/incident) and Ollama (local OpenAI-compatible base URL).",
        "Move calls out of Surgeon, the worker loop, the chat route and the settings test; delete hard-coded default model constants from the three files.",
        "CI check: no <b>chat/completions</b> path outside <b>src/llm/</b>; no LLM import in Warden or Verifier modules.",
    ]))
S.append(STAGE("5.2", "Structured Outputs, Timeouts, Retry and Circuit Breaker",
    "We make model output predictable and failures survivable.",
    "In this stage we put the reliability policy in code, in one place.",
    [
        "zod contracts per purpose; validate, retry the same request once on invalid output with a repair instruction, then fail with a typed error.",
        "Purpose timeouts (60 s diagnosis, 45 s worker, 20 s chat, 15 s test); abort signal on every fetch.",
        "Retry up to two times with jittered backoff on 429, 5xx and timeout; never retry a refused or invalid request blindly.",
        "Circuit breaker after repeated failures for a provider; open state routes to fallback, half-open probe closes it.",
        "Typed errors returned to the workflow; the caller's deterministic fallback (recipe / rule-based step) is always defined.",
    ]))
S.append(STAGE("5.3", "Budgets, Redaction, Retention and Audit",
    "We cap what the model layer can spend and what it can see, and record every attempt.",
    "In this stage we add the budget gates, privacy filters and the audit trail.",
    [
        "Budgets: per incident (max 3 patch calls), per task (max 8 model steps), per organisation per day, and provider-window counters for the Go 5-hour/weekly/monthly limits; a denied call records a denial row.",
        "Redaction before send and before store: API keys, tokens, DSNs, email/phone patterns and configured secret patterns; redactor unit-tested.",
        "Retention job trims stored prompts/responses after 30 days by default (configurable); incident evidence remains.",
        "One <b>llm_calls</b> row per attempt — success, failure, denial, retry — with purpose, agent, provider, model, tokens in/out (and reasoning tokens where present), cost, latency, outcome, error code.",
        "Metrics hooks for tokens, cost, latency, failure and circuit state; logging rules that keep prompts out of ordinary logs.",
    ]))
S.append(STAGE("5.4", "Model Tiers, Local Development and Fallback Plan",
    "We choose which models serve which tier, prove the local loop works, and write down when a second provider is added.",
    "In this stage we settle the model allow-list and test it against real incident material.",
    [
        "Production: pick Go-covered model ids for strong, standard and fast tiers; record the allow-list and the reason for each.",
        "Local development: Ollama on the 16 GB Apple Silicon laptop — <b>gemma4:12b</b> as default, <b>qwen3.5:9b</b> as the faster alternative, <b>ministral-3:14b</b> where tool-call accuracy matters.",
        "Verify each purpose end to end (patch proposal, worker step, chat reply, classify) on sample incidents; record latency and token figures.",
        "Document the trigger for adding a second OpenAI-compatible provider (Phase 9, HX-31): only if Go limits or an outage actually blocks the loop, with Alertmanager spend alerts.",
    ]))
S.append(f'<h2 class="section">Sign-off Checks for This Phase</h2>')
S.append(UL([
    "Every model call in the codebase goes through <b>src/llm/</b>; the CI gate passes; no default free model remains.",
    "Each purpose returns schema-valid output or a typed error; invalid output triggers exactly one repair attempt.",
    "A simulated 429/5xx/timeout sequence retries with backoff, trips the breaker and lets the incident fall back without stalling.",
    "Budgets deny over-cap calls and record the denial; redaction removes keys/tokens from test prompts both outbound and at rest.",
    "<b>llm_calls</b> holds one complete row per attempt, including failures and latency.",
    "Model allow-list, local Ollama path and second-provider trigger are documented.",
]))
S.append(MILESTONE("M5", "LLM Gateway Live: all model calls pass through one Brain with contracts, budgets, retries, circuit breaking, redaction and audit; no direct provider access exists outside the module; an outage falls back cleanly."))
S.append("</section>")

# ---- Phase 6
S.append(PHASE_OPEN(6, "Console UI &amp; Operator Controls", "Days 5–10 (Weeks 1–2) — 3.5 engineer-days — Making the operator's screen trustworthy"))
S.append(SECTION("Objective"))
S.append(P("Deliver the console work people need to run HEALIX: sign-in and sign-out with sessions and CSRF protection, API-key management, approvals with an SLA countdown, workflow-status and incident-room accuracy, a visible guarded kill switch, honest loading/empty/error states, accessibility and responsive fixes, and strict-CSP-safe scripts."))
S.append(SECTION("Team, Timing &amp; What to Watch"))
S.append(TEAM_TABLE(
    "Console engineer builds; platform engineer exposes any endpoints needed (sessions, key management, approvals SLA, workflow status); Engineering Lead reviews with the operations owner.",
    "Days 5–10 (Weeks 1–2), alongside Phases 4, 5 and 7; about 3.5 engineer-days with AI-assisted page scaffolding and state handling."))
S.append(P("Watch out for these in this phase:"))
S.append(UL([
    "Every one of the 15 pages carries an inline script today; they must move out before a strict CSP without <code>unsafe-inline</code> can be enforced.",
    "Never show missing data as a zero or a success state — say when data is unavailable or still loading.",
    "Navigation already wraps at laptop widths (Settings, Staging); prove the fix at laptop and tablet widths, not just on a desktop monitor.",
    "Secrets must never be echoed back to the page after saving; show the value once on key creation only.",
]))
S.append(SECTION("What This Phase Produces"))
S.append(UL([
    "Sign-in, sign-out, session cookie, CSRF token, expiry and rate-limited login",
    "API-key screens: list, create with scope and show-once value, revoke",
    "Operator views: approvals with SLA countdown, workflow phase, incident room, kill-switch banner and guarded control",
    "Truthful loading, empty and error states on every page, plus accessible keyboard/focus/contrast behaviour",
    "Externalised scripts/styles so a strict CSP can be enforced",
]))
S.append(STAGE("6.1", "Sign-in, Sessions and CSRF Protection",
    "We add the browser session the console needs after authentication exists on the server.",
    "In this stage we build the login/logout flow and protect every state change.",
    [
        "Sign-in page and sign-out action; session cookie HttpOnly, Secure, SameSite; expiry and idle timeout.",
        "Session backed by PostgreSQL (or signed token) — no new datastore; logout revokes immediately.",
        "CSRF token on every POST/PUT/PATCH/DELETE from the console; reject missing or mismatched tokens.",
        "Login throttling per IP and account; errors do not reveal whether an account exists.",
        "Unauthenticated browser requests redirect to sign-in; API-key requests still work for scripts and CI.",
    ]))
S.append(STAGE("6.2", "API-Key Management Screens",
    "We give the team a safe way to create and revoke the keys that scripts and the console use.",
    "In this stage we build the key lifecycle with the secret shown only once.",
    [
        "Key list: prefix, label, scopes, created, last used, revoked state.",
        "Create: scope picker (read / write / admin), one-time display with copy, warning that it cannot be shown again.",
        "Revoke: confirmation and immediate effect; ledger entry for audit.",
        "Masked secret fields across settings; no key value in logs or HTML after creation.",
    ]))
S.append(STAGE("6.3", "Operator Views and the Incident Room",
    "We make the incident room and approvals screen fit the new durable workflow data.",
    "In this stage we show evidence, gates, approvals and workflow phase accurately.",
    [
        "Approvals view: incident, level, staging result, time waiting, SLA countdown and escalation state; approve/reject with comment and confirmation.",
        "Incident room: evidence and hypothesis with confidence, the patch find/replace, Warden and Verifier results, PR link, rehearsal result, transcript and model metadata.",
        "Incident/task pages show workflow phase and a clear &ldquo;waiting for approval&rdquo; state.",
        "Kill-switch banner in the shell plus a guarded toggle with a confirmation step; backend call recorded.",
        "Settings: LLM purpose/model view with masked key, budget usage and a test-connection check against the LLM Brain.",
    ]))
S.append(STAGE("6.4", "States, Accessibility, Responsive Layout and CSP",
    "We bring all 15 pages to a consistent, accessible, honest standard.",
    "In this stage we finish the polish and the security hardening of the front end.",
    [
        "Loading, empty and error states on every page (and on every panel that fetches); no fake zero when a fetch is pending or failed.",
        "Move inline scripts/styles into <b>app.js</b> and the stylesheet; set a strict CSP without <code>unsafe-inline</code> (self scripts/styles; connect-src to the API origin).",
        "Keyboard navigation, visible focus, labels for controls, colour contrast and reduced-motion behaviour; test with a keyboard-only pass.",
        "Fix navigation wrapping; verify laptop (1280) and tablet (820) widths; consistent timestamps/timezone; brand asset cleanup.",
    ]))
S.append(f'<h2 class="section">Sign-off Checks for This Phase</h2>')
S.append(UL([
    "A browser user signs in, creates a scoped key, sees it once, and revokes it; logged-out pages redirect to sign-in.",
    "A missing or wrong CSRF token rejects the request; login is rate-limited and errors do not leak account existence.",
    "Approvals show the SLA countdown and escalation state; approve and reject complete the workflow and update the ledger.",
    "All 15 pages show loading and error states; keyboard-only navigation reaches every control; nav fits laptop and tablet widths.",
    "Strict CSP without <code>unsafe-inline</code> is active with no console errors.",
    "The kill switch from the console is guarded and takes effect on the next write.",
]))
S.append(MILESTONE("M6", "Console Operator-Ready: sign-in and sessions, key management, SLA approvals, incident room, guarded kill switch, truthful page states, accessibility and strict CSP are delivered and reviewed."))
S.append("</section>")

# ---- Phase 7
S.append(PHASE_OPEN(7, "Observability &amp; Resilience Build", "Days 6–12 (Weeks 2–3) — 4.5 engineer-days — Making the system visible so failures do not hide"))
S.append(SECTION("Objective"))
S.append(P("Put structured logs, Prometheus metrics, OpenTelemetry traces, Grafana dashboards and alerts in place for HEALIX, Temporal and PostgreSQL, so one incident can be followed by ID across API, workflow, model call, GitHub and deployment — and every alert points to a runbook and an owner."))
S.append(SECTION("Team, Timing &amp; What to Watch"))
S.append(TEAM_TABLE(
    "Console/observability engineer builds the stack; platform engineer adds workflow and activity instrumentation; DevOps owns host services and the alert channel; operations owner confirms the on-call route.",
    "Days 6–12 (Weeks 2–3), once workflows run real steps; about 4.5 engineer-days."))
S.append(P("Watch out for these in this phase:"))
S.append(UL([
    "Prompts, logs and evidence may contain sensitive text — logs must not carry secrets, PII or raw prompts; the retention window applies.",
    "Keep label cardinality bounded: never label a metric by incident id or user input; use fixed outcome/state/model labels.",
    "An alert without a runbook and an owner is noise; write both before enabling the rule.",
    "Self-hosted on the same host: native Prometheus, Grafana, Alertmanager, an OpenTelemetry Collector and Tempo — no containers, no SaaS.",
]))
S.append(SECTION("What This Phase Produces"))
S.append(UL([
    "Structured JSON logs with request/org/incident/workflow correlation IDs",
    "Prometheus metrics endpoint, health and readiness checks, uptime probe",
    "OpenTelemetry tracing across API, Temporal workflows and activities, model calls and deploys, stored in Tempo",
    "Grafana dashboards (pipeline, Temporal, LLM spend, host/database, console errors)",
    "Alertmanager rules routed to the on-call channel with runbook links",
]))
S.append(STAGE("7.1", "Structured Logs with Correlation IDs",
    "We make every log line tell us which incident, workflow and organisation it belongs to.",
    "In this stage we standardise the log format and its privacy rules.",
    [
        "JSON log lines with <b>request_id</b>, <b>org_id</b>, <b>incident_id</b>, <b>workflow_id</b>, <b>activity</b> and <b>attempt</b>.",
        "Redaction helper applied to logs: no keys, tokens, DSNs, prompts or personal data.",
        "Levels and log categories agreed (HTTP, workflow, model, gate, deploy); log retention aligned with operations policy.",
        "Console fetch errors surface a request id the operator can quote.",
    ]))
S.append(STAGE("7.2", "Metrics, Health and Readiness",
    "We expose the health and workload of the system as measurable series.",
    "In this stage we instrument the app and check the endpoints the probes will call.",
    [
        "<b>/metrics</b> via prom-client (loopback or proxy-protected): HTTP latency histogram, error counts, incident counts by state and level, approvals waiting and SLA breaches.",
        "Workload: Temporal SDK metrics (task queue backlog, schedule-to-start, failures), worker concurrency, schedule run outcomes.",
        "Model layer: calls, failures, latency, tokens and cost by purpose and model; breaker state.",
        "Infrastructure signals: PostgreSQL connections, slow queries, host memory headroom (as Herald checks it).",
        "<b>/api/health</b> (open liveness) and <b>/ready</b> (database + Temporal); uptime probe every minute.",
    ]))
S.append(STAGE("7.3", "Distributed Tracing",
    "We connect one incident's whole journey into a single trace.",
    "In this stage we add OpenTelemetry across the API, Temporal workflows/activities, model calls and deploy actions.",
    [
        "OpenTelemetry SDK and auto-instrumentation for HTTP, <b>pg</b> and fetch; W3C trace context propagated in requests.",
        "Temporal OpenTelemetry interceptors on the worker and client; <b>incident_id</b> and <b>workflow_id</b> attached as span attributes.",
        "Spans for model calls (purpose, model, tokens, latency), Warden, Verifier, GitHub and deploy activities.",
        "OTLP export to a local Collector, then to Tempo; sampling configured for normal load with full traces on errors.",
    ]))
S.append(STAGE("7.4", "Dashboards, Alerts and Runbooks",
    "We turn the metrics and traces into views people actually use and alerts people can act on.",
    "In this stage we build the dashboards and the alert rules with links to runbooks.",
    [
        "Dashboards: Incident pipeline (detect → diagnose → gate → verify → PR → rehearse → approve → promote), Temporal task queues and schedules, LLM spend/latency/breaker, Host &amp; PostgreSQL, Console errors.",
        "Alerts: failed workflow run, approval waiting beyond SLA, schedule missed, task backlog above threshold, Temporal or PostgreSQL down, model spend above budget, restore overdue.",
        "Each alert has an owner, a threshold and a runbook link; Alertmanager routes to the agreed on-call channel; a test alert is delivered and acknowledged.",
        "Staging and production dashboards labelled by environment; no dashboard depends on the console being up.",
    ]))
S.append(f'<h2 class="section">Sign-off Checks for This Phase</h2>')
S.append(UL([
    "Logs carry correlation IDs and no secrets/PII; a test log pass confirms redaction.",
    "<b>/metrics</b>, <b>/ready</b> and health behave correctly with the database and Temporal up and down.",
    "One incident is traceable end to end in Tempo by incident id, from API request through workflow and model call to PR and deploy.",
    "Dashboards show live pipeline, queues, spend and database health.",
    "Every alert rule fires in a test and carries an owner and runbook link; routing reaches the on-call channel.",
]))
S.append(MILESTONE("M7", "Observable System: structured logs, metrics, traces, dashboards and alerts are live; one incident can be followed end to end by ID; alert rules are tested and routed with runbooks."))
S.append("</section>")

# ---- Phase 8
S.append(PHASE_OPEN(8, "Pilot, Security Review &amp; Go-Live", "Days 11–20 (Weeks 3–4) — 5.5 engineer-days — Proving it on one project, then cutting over"))
S.append(SECTION("Objective"))
S.append(P("Prove HEALIX on one real connected project in staging/shadow mode, complete the security and data review, measure a load baseline and run restore and chaos drills, finish the supply-chain and audit hygiene, then set up the production host, hold a monitored cutover and hand over to the operators."))
S.append(SECTION("Team, Timing &amp; What to Watch"))
S.append(TEAM_TABLE(
    "Engineering Lead runs the pilot and review; platform engineer runs drills and builds the host; console engineer fixes UI findings; DevOps and operations owner check cutover, alerts and runbooks; sponsor accepts go-live.",
    "Days 11–20 (Weeks 3–4); about 5.5 engineer-days. Pilot and drills stay calendar-paced; AI speeds up the fixes they produce."))
S.append(P("Watch out for these in this phase:"))
S.append(UL([
    "The pilot is controlled — real faults on one project, one incident at a time, production promotion only after the approval test has passed.",
    "Test the rollback on purpose; an untested rollback is not a plan.",
    "Native installs drift: run the install script and unit files from the repository on a fresh check, never edit the host by hand without recording it.",
    "Measure RTO and RPO from the drill, not from the backup job's configuration.",
]))
S.append(SECTION("What This Phase Produces"))
S.append(UL([
    "Pilot report on one project with real detected faults and verified repairs",
    "Security and data review findings closed or accepted with owners",
    "Load baseline and restore/chaos drill results with measured RTO/RPO",
    "Production host (native systemd + TLS proxy), cutover executed and monitored",
    "Runbooks, operator training recording and formal go-live acceptance",
]))
S.append(STAGE("8.1", "Supply-Chain Hygiene and Audit Roles",
    "We close the remaining security controls before production traffic.",
    "In this stage we finish the hygiene items that do not depend on the pilot.",
    [
        "Dependabot/Renovate for dependency updates; <b>npm audit</b> in CI; lockfile-only installs (<b>npm ci</b>); pinned Node 24 LTS.",
        "Dedicated non-root service user for the API, worker and Temporal; file permissions on secret files.",
        "Append-only audit: database roles for the ledger without update/delete; nightly ledger export to the off-host backup location.",
        "Secret scanning enabled on the repository; no secrets in CI logs; production environment never prints prompts or config dumps.",
    ]))
S.append(STAGE("8.2", "Staging Pilot on One Project",
    "We let HEALIX handle real faults from one connected project through rehearsal, without touching production.",
    "In this stage we watch the whole flow on real material and capture every gap.",
    [
        "Pick the pilot project (Orilee by default) and confirm its health checks, repository and test command.",
        "Rehearse the complete path on staging: a failing probe, a log burst, a recipe fix and one model-drafted one-line patch.",
        "Confirm Warden refuses an unsafe probe patch, Verifier runs the project's tests in a fresh clone, and the PR is opened but never merged.",
        "Confirm staging deploy, health gate, canary replay and automatic rollback on a deliberately failing release.",
        "Walk the approval path: L1/L2 waits with countdown; approve promotes; reject closes; SLA breach escalates.",
        "Record results in the pilot report: detected, diagnosed, gate outcomes, test pass/fail, PR, rehearsal, approvals, time per step.",
    ]))
S.append(STAGE("8.3", "Load Baseline, Restore and Chaos Drills",
    "We prove the system recovers from the failures that will actually happen.",
    "In this stage we measure performance and recovery rather than assuming them.",
    [
        "HTTP baseline with k6 or autocannon; workflow throughput with a controlled number of incidents on two workers; record p95 latency and throughput as the release baseline.",
        "Restore drill: restore the latest backup to a scratch database, start the app against it, verify counts and health; record measured RTO and RPO.",
        "Chaos drills: kill a worker mid-workflow, restart the Temporal server, duplicate a webhook delivery, trip the kill switch mid-incident — confirm no duplicate PR/deploy and no lost workflow.",
        "Record results, gaps and owners; repeat any failed drill before go-live.",
    ]))
S.append(STAGE("8.4", "Production Host, Cutover and Runbooks",
    "We build the production system natively on one host and switch it on with a tested rollback path.",
    "In this stage we deploy the production stack and prove each runbook exists and works.",
    [
        "Production host: Linux, Node 24 LTS, PostgreSQL 19, Temporal (small), Prometheus/Grafana/Alertmanager/Tempo, all under systemd; TLS reverse proxy with HSTS; loopback binding for internal services.",
        "Install script and systemd unit files versioned in the repository; environment from secret files; migrations applied; readiness verified.",
        "Runbooks written and rehearsed once each: start/stop, upgrade and rollback, schema migration, database restore, stuck workflow, retry storm, kill switch, model provider outage.",
        "Cutover: enable production mode with the fail-closed auth check, turn on the Temporal feature flag for connected projects, watch dashboards and alerts for the first days.",
        "Rollback path agreed: flag off returns to the previous pipeline; systemd restart/previous version procedure documented.",
    ]))
S.append(STAGE("8.5", "Training, Acceptance and Go-Live Sign-off",
    "We train the people who will run HEALIX and take formal acceptance of the live system.",
    "In this stage we hand over operationally and close the build.",
    [
        "Operator training session (recorded): reading the incident room, approving/rejecting, managing API keys, using the kill switch, reading dashboards, first response to each alert.",
        "Handover pack: architecture summary, runbooks, escalation path, dashboard links, list of alert owners.",
        "First live results presented; confirm the system matches the agreed scope.",
        "Formal acceptance signed; enter the Phase 9 support window.",
    ]))
S.append(f'<h2 class="section">Sign-off Checks for This Phase</h2>')
S.append(UL([
    "Pilot report shows real faults handled end to end; gates refused unsafe probes and tests passed in a clean clone.",
    "Security and data review is clear, or every finding has an owner and an accepted date.",
    "Restore drill and chaos drills passed with measured RTO/RPO; release baseline recorded.",
    "Production is live in fail-closed mode behind TLS; no containers; install script and units are in the repository.",
    "Every runbook has been executed once; the team completed training and has the handover pack.",
    "The milestone below is approved before Phase 9 support begins.",
]))
S.append(MILESTONE("M8", "Go-Live Accepted: the pilot is approved, the security review is clear, restore and chaos drills passed with measured RTO/RPO, production is live and monitored, the team is trained and the runbooks are in use."))
S.append("</section>")

# ---- Phase 9
S.append(PHASE_OPEN(9, "Support, Evaluation &amp; Optimization", "Days 21–30 (Weeks 5–6, two-week hypercare) — 6.0 engineer-days — Watching real faults, proving quality and handing to steady operation"))
S.append(SECTION("Objective"))
S.append(P("Support HEALIX through the first two weeks of live operation (hypercare) and finish the quality and operations items deliberately deferred from cutover: the agent evaluation harness and prompt regression suite, second-provider fallback with spend alerts, API documentation, console end-to-end smoke tests, automated chaos/soak drills and the performance suite with database tuning — then hand over to steady maintenance."))
S.append(SECTION("Team, Timing &amp; What to Watch"))
S.append(TEAM_TABLE(
    "Engineering Lead runs support reviews; both engineers take the evaluation and hardening items; operations owner uses daily stability reports; sponsor reviews the end-of-hypercare summary.",
    "Two-week hypercare window immediately after go-live (Days 21–30); about 6.0 engineer-days."))
S.append(P("Watch out for these in this phase:"))
S.append(UL([
    "Tune from measured data, not guesses: do not change models, prompts or thresholds without an evaluation run behind the change.",
    "Keep the team able to run HEALIX themselves; support is not a black box.",
    "Spend is easiest to control early: set budget alerts from the first week and review actual usage weekly.",
    "Close the window only when the system is stable and the team is confident, and the maintenance owner is named.",
]))
S.append(SECTION("What This Phase Produces"))
S.append(UL([
    "Two-week hypercare support: daily monitoring, stability reports, fixes and an end-of-hypercare summary",
    "Golden-incident evaluation harness and prompt-regression suite wired into CI",
    "Second-provider fallback and Alertmanager spend alerts",
    "OpenAPI 3 specification, webhook docs and usage notes",
    "Playwright console smoke tests, automated chaos/soak drills and the performance suite with tuned indexes",
    "Clean handover to ongoing maintenance",
]))
S.append(STAGE("9.1", "Run the Support Window",
    "We keep HEALIX healthy through its two-week hypercare window and respond to whatever real operation surfaces.",
    "In this stage we operate alongside the team and resolve issues as they arise.",
    [
        "Daily: dashboard, alert and ledger review; triage and fix defects within the agreed support priority.",
        "End of each week: stability report — incidents handled, verified repairs, approvals within SLA, failures/rollbacks, LLM spend, restore status.",
        "Collect real faults, decisions and operator feedback for the evaluation set and the next tuning pass.",
        "Answer the team's questions and guide first-line use of the console and runbooks.",
    ]))
S.append(STAGE("9.2", "Agent Evaluation and Prompt-Regression Suite",
    "We build the measurement that tells us whether a prompt, model or threshold change is actually better.",
    "In this stage we turn real incidents into a scored evaluation library that runs in CI.",
    [
        "Golden-incident set: past incidents with their evidence, correct diagnosis, acceptable patch, gate outcome and expected decision.",
        "Scoring: diagnosis accuracy, patch acceptance rate, Warden precision/recall, time-to-PR, LLM cost per incident, escalation rate and MTTR.",
        "Harness runs the set against the current model/prompt/recipe configuration and records scores per run.",
        "Regression gate: any change to a prompt, model, contract or recipe must not drop below the agreed threshold; a drop reverts the change.",
        "Record baseline scores at go-live and show measured deltas, not adjectives.",
    ]))
S.append(STAGE("9.3", "Second-Provider Fallback and Spend Alerts",
    "We make the model layer survive a provider problem and stay inside its budget visibly.",
    "In this stage we configure failover only to the level the pilot data justifies.",
    [
        "Configure a second OpenAI-compatible provider behind the same LLM Brain adapter, used only when the primary is unavailable or over its window.",
        "Alertmanager rules for daily/monthly spend, budget utilisation and repeated circuit-breaker openings, routed to the owner.",
        "Review actual tokens and cost per incident; adjust per-incident, per-task and organisation caps; record the final budget table.",
        "Test failover by disabling the primary in a controlled run and confirm incidents still complete (recipe or secondary model).",
    ]))
S.append(STAGE("9.4", "API Contract, Console E2E Smoke and Performance Tuning",
    "We document the API, lock the console against regressions and tune the database from real workload.",
    "In this stage we close the remaining quality items.",
    [
        "Publish an OpenAPI 3 document covering the API routes, auth scopes, error envelope and webhook signatures; add usage notes.",
        "Playwright smoke test over all 15 console pages in CI against a seeded database — a broken page blocks merge.",
        "Performance suite: HTTP baseline and workflow throughput thresholds tracked per release; slow-query review from pg_stat_statements; add or remove indexes based on measured plans.",
        "Confirm retention jobs are running and the restore schedule is current; record results.",
    ]))
S.append(STAGE("9.5", "Automated Chaos/Soak Drills and Maintenance Handover",
    "We schedule the drills and hand the system to its long-term owner.",
    "In this stage we leave behind routines, not just a working product.",
    [
        "Scheduled soak test (sustained mixed incidents for a fixed window) and chaos drills (worker kill, Temporal restart, restore, duplicate delivery, kill switch mid-incident) on a recurring schedule in CI/staging.",
        "Recurring review pack template (monthly after handover): uptime, repairs, accuracy, spend, RTO/RPO drill result, open risks.",
        "Final runbook update with tuned thresholds and settings; maintenance owner and contact path confirmed.",
        "End-of-hypercare summary presented; close the support window with the sponsor's confirmation.",
    ]))
S.append(f'<h2 class="section">Sign-off Checks for This Phase</h2>')
S.append(UL([
    "The system stayed stable through the two-week hypercare window with no unhandled incident.",
    "Evaluation harness and prompt-regression gate are in CI with recorded baseline scores.",
    "Failover to the secondary provider was tested; spend alerts fired in a test and routed correctly.",
    "OpenAPI documentation published; Playwright console smoke tests and performance thresholds run in CI.",
    "Chaos/soak schedule is live; runbooks updated; maintenance owner confirmed.",
]))
S.append(MILESTONE("M9", "Support Closed: the system is stable after the two-week hypercare window, quality is measured and improving from the evaluation harness, spend is within budget with alerts, documentation and drills are automated, and maintenance has been handed over."))
S.append("</section>")

# ===== PART D =====
S.append(PART("D", "Milestones at a Glance", "Your control points — a single checklist of every phase gate.", newpage=True))
S.append(SECTION("All Milestones on One Page"))
S.append(P("These are the nine checks the build stops at. Each one must be met and approved before the next phase starts."))
S.append(TABLE(["Gate", "Passes when", "Approved by"], [
    ["M1", "Connected projects, safety baseline, access and success targets are agreed and recorded.", "Sponsor &amp; Engineering Lead"],
    ["M2", "The approved architecture is confirmed against the code baseline and converted into workflow, data, LLM, console and API build contracts with a traceability map.", "Sponsor &amp; Engineering Lead"],
    ["M3", "Authentication, tenant isolation, secrets, kill switch, loop safety, migrations, restore-tested backups, CI and unit tests work.", "Engineering Lead"],
    ["M4", "Temporal runs; workflows, schedules, approvals with SLA, outbox, workflow tests and shadow parity pass.", "Engineering Lead"],
    ["M5", "All model calls pass through one Brain with contracts, budgets, retries, redaction and audit; fallback works.", "Engineering Lead"],
    ["M6", "Sign-in, sessions, key management, SLA approvals, incident room, guarded kill switch, states, accessibility and CSP are delivered.", "Sponsor &amp; Engineering Lead"],
    ["M7", "Logs, metrics, traces, dashboards and alerts are live; one incident follows end to end by ID.", "Engineering Lead"],
    ["M8", "Pilot approved, security review clear, drills passed, production live and monitored, team trained, runbooks used.", "Sponsor"],
    ["M9", "Two-week hypercare closed, evaluation in CI, failover tested, docs and drills automated, maintenance handed over.", "Sponsor"],
], widths=["7%", "68%", "25%"]))
S.append(SECTION("What Each Milestone Unlocks for You"))
S.append(P("A milestone is not only an internal check — each one makes something real possible for the business."))
S.append(NOTE("The gates are strong protections against surprise: nothing moves forward until the check is honestly met."))
S.append(TABLE(["Gate", "What crossing it unlocks for you"], [
    ["M1", "You know exactly which projects are covered, what HEALIX may change and who approves production."],
    ["M2", "The build is planned against your real projects and risks; cost and scope are predictable."],
    ["M3", "The system is safe to run at all: no open doors, secrets out of the database, one stop button, recoverable data."],
    ["M4", "Repairs no longer depend on a process staying up; approvals survive restarts and SLA breaches are visible."],
    ["M5", "AI cost and risk are capped and measurable; a provider problem cannot stall an incident."],
    ["M6", "Your team can actually operate HEALIX from the browser: review evidence, approve production, manage keys, stop it."],
    ["M7", "You can see every incident end to end and get alerted before a customer notices."],
    ["M8", "HEALIX is producing verified repairs on a real project, and you have proven recovery and rollback."],
    ["M9", "HEALIX is stable, measured, improving and owned by a named maintenance team."],
], widths=["8%", "92%"]))
S.append(SECTION("Roles and Responsibilities"))
S.append(TABLE(["Role", "Responsibility"], [
    ["Sponsor (Product Owner)", "Confirms scope, priorities and success targets; approves the sponsor gates (M1, M2, M6, M8, M9)."],
    ["Engineering Lead", "Owns the plan, the architecture decisions and delivery; approves technical gates (M3, M4, M5, M7); runs phase reviews."],
    ["Platform / Workflow Engineer", "Builds hardening, Temporal orchestration, LLM Brain, backups and CI; runs drills."],
    ["Console / Observability Engineer", "Builds console UI updates, logging, metrics, tracing, dashboards and alerts; supports evaluation and E2E."],
    ["QA &amp; DevOps (shared)", "Cross-organisation tests, acceptance scripts, load/restore/chaos execution, host and service configuration."],
    ["Operations Owner", "Receives alerts, owns on-call routing, reviews runbooks and confirms operational readiness."],
], widths=["28%", "72%"]))
S.append(SECTION("How We Keep You Updated"))
S.append(UL([
    "One short phase review per phase — you see the milestone evidence and approve it.",
    "The console and dashboards show live activity at any time; the ledger records what happened.",
    "A weekly written status note: done, next, blocked, risks, days used against estimate.",
    "Anything outside the agreed scope is raised and agreed before work starts.",
]))
S.append(SECTION("What Happens After This Plan"))
S.append(P("On approval of this plan, Phase 1 (Discovery &amp; Safety Baseline) starts immediately on Day 1. Delivery follows the nine gates in Part C, reaches production cutover on Day 20 (end of Week 4) with two engineers using AI-assisted development, and closes with Phase 9 — a two-week hypercare window (Days 21–30) — before handover to ongoing maintenance."))

# ===== PART E =====
S.append(PART("E", "Reference — Glossary, Roles &amp; Next Steps", "Plain-language reference so every term is clear.", newpage=True))
S.append(SECTION("Glossary of Terms"))
S.append(P("Every term is explained in plain language, so the plan is easy to read whatever your technical background."))
S.append(TABLE(["Term", "Meaning"], [
    ["HEALIX (Swarm)", "The self-healing AI swarm product; its code base is called <b>swarm</b>."],
    ["Incident", "One distinct production fault, fingerprinted and tracked from detection to resolution."],
    ["Level (L1–L4)", "Severity class: L1 Critical and L2 High need human approval for production promotion; L3 Medium and L4 Low may auto-promote after staging."],
    ["Confidence floor", "The minimum score (default 0.55 per project) a diagnosis must reach before a patch is attempted."],
    ["Cartographer", "The agent that maps a stack frame to a file, a symbol and the commit that last changed it."],
    ["Surgeon", "The agent that proposes the one-line patch: a stored recipe first, then the LLM Brain."],
    ["Recipe", "A stored, known fix for a known fault shape; faster, cheaper and safer than calling a model."],
    ["Warden", "The deterministic safety gate: forbidden paths, secret patterns, dependency edits, diff limits."],
    ["Verifier", "The clean-room test runner: fresh clone, apply patch, run the project's tests in 180 seconds."],
    ["Herald", "The deploy and rehearsal engine: staging deploy, health gate, canary replay, rollback, promotion."],
    ["PR (Pull Request)", "A proposed change on its own GitHub branch; HEALIX never merges it and never writes to the base branch."],
    ["Rehearsal / Staging", "A deployment on the staging target that must pass a health gate and canary checks before promotion."],
    ["Approval / SLA", "A durable human decision on a production promotion; an SLA timer escalates if it waits too long."],
    ["Temporal", "The durable workflow engine (MIT open source) that runs every long repair step and remembers its state."],
    ["Workflow / Activity", "A workflow is the durable plan for one incident or task; an activity is one side-effecting step inside it."],
    ["Signal / Query", "A durable command sent into a running workflow (approve, kill switch) / a question answered from workflow state."],
    ["Schedule", "Temporal's durable timer, replacing in-process intervals: probes, log scan, reindex, autopilot."],
    ["LLM Brain", "The one in-repo gateway every agent uses for every model call: tiers, budgets, retries, validation, redaction, audit."],
    ["OpenCode Go", "The production model provider subscription (OpenAI-compatible gateway with 5-hour, weekly and monthly usage limits)."],
    ["Ollama", "The local model runner used on the development laptop (for example gemma4:12b)."],
    ["Budget", "A hard cap on model usage per incident, per task, per organisation/day and per provider window."],
    ["Redaction / Retention", "Removing keys, tokens and personal data before storing/sending, and deleting stored prompts after the retention window (default 30 days)."],
    ["Kill switch", "One central switch that makes every write, deploy, promote and tool action stop."],
    ["Ledger", "The PostgreSQL record (26 tables) of every incident step, prompt, run, deployment, approval and agent."],
    ["Outbox", "A table of messages written with a state change and delivered later, exactly once."],
    ["PITR / RTO / RPO", "Point-in-time recovery / how fast service is restored / how much data may be lost, measured in drills."],
    ["Prometheus / Grafana / OTel / Tempo", "Self-hosted metrics, dashboards, tracing standard and trace store on the same host."],
    ["T0 / T1 / T2", "Agent trust tiers: probation, trusted, autonomous-within-gates; earned by measured accuracy."],
    ["Skill", "A reusable runbook that moves from draft to tested to active, with assertions and a rollback plan."],
    ["Milestone", "A gate at the end of each phase: a short list that must be true before the next phase starts."],
], widths=["22%", "78%"]))
S.append(SECTION("Working Rhythm"))
S.append(TABLE(["Activity", "Frequency", "Purpose"], [
    ["Probe and log scan", "Every 60 s / per schedule", "Detect health failures and log bursts continuously."],
    ["Approval review", "When an approval waits; SLA alert on breach", "Human decision on production promotion."],
    ["Incident room review", "Daily during the pilot; weekly afterwards", "Read evidence, patch and rehearsal before approving."],
    ["Stability report", "End of each hypercare week", "Confirm the system is healthy, within limits and within budget."],
    ["Evaluation pass", "On every prompt, model, recipe or workflow change", "Prove a change did not reduce quality before it ships."],
    ["Chaos / soak / restore drill", "Monthly and on release", "Prove recovery and rollback still work."],
], widths=["25%", "28%", "47%"]))
S.append(SECTION("Data and Security Highlights"))
S.append(P("Code, logs, prompts and approvals are handled carefully. The key protections built into the plan are:"))
S.append(UL([
    "Secrets — model keys, GitHub tokens and database credentials — live only in environment or secret files and are masked everywhere in the console; they are never written to the ledger.",
    "Access is role- and organisation-based: each key has a scope (read/write/admin) and each organisation sees only its own data.",
    "The AI is advisory: forbidden paths and secret patterns are blocked by plain code; the model cannot waive a gate or promote production.",
    "Production promotion for L1/L2 incidents always requires a person; all decisions are recorded with actor and time.",
    "Code changes go out only as pull requests on a separate branch; HEALIX never merges and never writes to the base branch.",
    "Prompts and logs are redacted before being sent to a model or stored, and stored prompts are deleted after the configured retention window (30 days default).",
    "Backups are encrypted, copied off-host and proven by a restore drill; the kill switch stops all writes immediately.",
]))
S.append(NOTE("A full security and data review is part of Phase 8 and must be clear before go-live. The trust boundaries and threats are documented in the architecture design records."))
S.append(SECTION("Risks We Manage — in Plain Words"))
S.append(P("Every build has a few real risks. This table names them plainly and what we do about each."))
S.append(TABLE(["Risk", "What we do about it"], [
    ["Model provider limits or outage blocks the repair loop", "Recipes first; retries with backoff and circuit breaker; deterministic fallback; spend alerts; second provider only if data shows the need."],
    ["A confident wrong diagnosis costs trust", "Evidence and confidence on every hypothesis; per-project floor moved only on evidence; tests and clean-room verification; human approval for L1/L2 production."],
    ["A safety gate is bypassed by a new code path", "One central write check; Warden/Verifier never import the model; CI enforces the single LLM gateway; tests for every gate."],
    ["The small Temporal deployment has no HA", "Restart loses nothing; both Temporal databases are backed up; HA is a documented upgrade when an availability target exists."],
    ["A connected project has no reliable tests", "Verifier requires a test command; no tests means no pass and the incident goes to a person."],
    ["Native installs drift without containers", "Versioned install script and checked-in systemd unit files; host checked from the repository; Ansible when a second host appears."],
    ["Secrets or customer text leak into prompts or logs", "Env/secret files only; redaction before send and store; retention job; no prompt logging in production."],
    ["Tenant isolation is incomplete today", "Organisation predicate on every query; cross-organisation test suite; namespaces or row-level security only when external multi-tenancy needs them."],
    ["Console or UI regressions slow approvals", "Playwright smoke over all 15 pages in CI; loading/error states; approvals with SLA visibility and alerts."],
    ["Operator capacity for approvals and alerts", "Agreed approval owner and SLA; escalation routing; weekly rhythm agreed in Phase 1."],
], widths=["32%", "68%"]))
S.append(SECTION("What We Need From You"))
S.append(TABLE(["Item", "Provided by", "Needed by"], [
    ["Connected-project register: health URLs, repositories, test commands, deploy manifests", "Nelabs project owners", "Phase 1"],
    ["GitHub credentials (branch + PR permission) and repository access", "Nelabs Engineering", "Phase 1"],
    ["Linux host (SSH), domain/TLS endpoint and PostgreSQL 19 instance", "Nelabs Infrastructure", "Phase 1 (ready by Phase 4)"],
    ["OpenCode Go subscription, API key, production model tier choices and monthly cap", "Nelabs", "Phase 5"],
    ["Backup destination and retention decision", "Nelabs Operations", "Phase 3"],
    ["Approver names, on-call channel and alert routing", "Nelabs Operations", "Phase 1 (live by Phase 7)"],
    ["Approval at each milestone and availability for phase reviews", "Sponsor", "Every gate"],
], widths=["50%", "25%", "25%"]))
S.append(SECTION("Next Steps"))
S.append(P("1.&nbsp; You review this plan and confirm it covers the agreed scope.<br>2.&nbsp; You approve the plan.<br>3.&nbsp; The Engineering Lead schedules the Phase 1 workshop (Day 1).<br>4.&nbsp; Project owners provide the connected-project register, test commands and access.<br>5.&nbsp; Delivery follows the nine gates in Part C, through go-live on Day 20 to the two-week hypercare window and handover."))
S.append(P("On approval, the build runs to the roadmap in Part C and closes with Phase 9 (support, evaluation and optimization) and handover to maintenance."))

# ===== PART F =====
S.append(PART("F", "Common Questions", "Straight answers to the things reviewers and operators usually ask.", newpage=True))
qa = [
    ("Can HEALIX change production on its own?",
     "No. HEALIX can detect, diagnose, patch, test, open a pull request and rehearse a staging deployment by itself within the safety limits. A production promotion for a critical or high-level incident (L1/L2) is written as an approval and waits durably for a person. Even for L3/L4, promotion happens only after staging succeeds, through gates in plain code, and never by merging to the base branch. A person can also stop every write action with one kill switch."),
    ("What if the language model gets the diagnosis or patch wrong?",
     "Wrong answers are expected sometimes, which is why the design never trusts a model alone. Every hypothesis carries evidence (file, symbol, commit) and a confidence score with a per-project floor. Warden refuses forbidden paths, secret patterns, dependency edits and large diffs before anything is tested. Verifier proves the change in a clean clone with the project's own tests. A wrong patch either fails a gate, fails the tests, or reaches a human in the incident room — where a rejection closes the incident cleanly. Known fault shapes use stored recipes first and need no model."),
    ("What happens if the model provider is slow, down or over its quota?",
     "Every call goes through the LLM Brain, which enforces timeouts, retries with backoff on 429/5xx, and a circuit breaker. When the provider fails or a budget cap is reached, the purpose falls back to a deterministic path: a recipe for patches, rule-based replies for chat, no summary for log classification. A provider problem cannot stall an incident. A second provider is added only if the pilot shows it is needed."),
    ("Does HEALIX replace our tests?",
     "No — it depends on them. Verifier runs the connected project's own test command in a fresh clone; without a test command there is no pass, and the incident goes to a person. The plan also adds tests for HEALIX itself: unit tests, acceptance scripts, Temporal workflow tests, a golden-incident evaluation harness, console smoke tests and chaos/restore drills."),
    ("Where does our code and data go?",
     "Code stays in your GitHub repositories; HEALIX creates branches and pull requests there. Logs, incident evidence, prompts and decisions live in your PostgreSQL ledger on your host. Logs and prompts are redacted before being sent to a model or stored, and stored prompts are deleted after the retention window (30 days by default). The production model provider is accessed through your OpenCode Go subscription; local development can run entirely against Ollama."),
    ("Can we stop everything in an emergency?",
     "Yes. One kill switch in the console (and API) makes every write, deploy, promote and tool action stop — checked by a single function that every path calls. Phase 3 adds it, Phase 6 puts a guarded control on screen, and Phase 8 drills tripping it mid-incident. Existing approvals remain pending until the switch is turned back on."),
    ("Do we need Docker, Kubernetes or a message broker?",
     "No — and this plan deliberately does not use them. HEALIX runs natively on one Linux host: Node.js 24 LTS API and worker under systemd, PostgreSQL 19, Temporal's small deployment, and the monitoring stack. CI runs the tests; deployment is a pull of a tagged commit, npm ci and a systemd restart. Kubernetes, containers, brokers, pgvector and high availability are deferred until a named trigger (for example a second host or a written availability target) justifies them."),
    ("How long will it take and how many people are needed?",
     "About 4 weeks to go-live with two engineers using AI-assisted development, then a two-week hypercare window in Phase 9 — about 42 engineer-days in total (36 to go-live and 6 in hypercare), roughly 37% less effort than the traditional 66.5-day estimate. With one engineer the same order takes about 7–8 weeks to go-live and 9–10 weeks in total. Estimates assume familiarity with the codebase and AI coding assistants used on every workstream, and carry ±40%. The nine milestones keep progress visible and stop work moving on before a gate is genuinely met."),
    ("What is needed from us to start?",
     "A short Phase 1 workshop to agree the connected projects and safety baseline, GitHub access for those projects, a Linux host with PostgreSQL, an active OpenCode Go subscription with a chosen monthly cap, a backup destination, and named people for approvals and the on-call channel. The full list is in Part E, with the phase by which each is needed."),
    ("What happens after go-live?",
     "Phase 9 covers the two-week hypercare window: daily monitoring and support, stability reports, the evaluation harness and prompt-regression gate, provider failover and spend alerts, API documentation, console end-to-end tests, performance tuning and automated chaos/soak drills. It closes with an end-of-hypercare summary and handover to a named maintenance owner, so HEALIX keeps improving without a black box."),
]
for q, a in qa:
    S.append(f'<h3 class="stage">{h(q)}</h3>')
    S.append(P(a))

# --------------------------------------------------------------------------- HTML template

HTML_DOC = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>HEALIX — Development &amp; Implementation Plan</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Carlito:ital,wght@0,400;0,700;1,400;1,700&display=swap" rel="stylesheet">
<style>{CSS}</style>
</head><body>
{''.join(S)}
</body></html>
"""


def build():
    HTML.write_text(HTML_DOC, encoding="utf-8")
    print("html", HTML.name, HTML.stat().st_size)
    chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    subprocess.run([
        chrome, "--headless=new", "--disable-gpu", "--hide-scrollbars",
        "--no-pdf-header-footer", f"--print-to-pdf={PDF}", f"file://{HTML}",
    ], check=True, stderr=subprocess.DEVNULL)
    print("pdf", PDF.name, PDF.stat().st_size)
    stamp()


def stamp():
    doc = fitz.open(PDF)
    n = doc.page_count
    muted = (0.392, 0.455, 0.545)  # #64748b
    for i, page in enumerate(doc):
        w = page.rect.width
        # running header right-aligned, italic
        hw = fitz.get_text_length(HEADER_TEXT, fontname="heit", fontsize=8.4)
        page.insert_text((w - 70.9 - hw, 30), HEADER_TEXT, fontname="heit", fontsize=8.4, color=muted)
        # footer centred
        ftext = FOOTER_CENTER.format(n=i + 1)
        fw = fitz.get_text_length(ftext, fontname="helv", fontsize=8.4)
        page.insert_text(((w - fw) / 2, page.rect.height - 30), ftext, fontname="helv", fontsize=8.4, color=muted)
    doc.set_metadata({
        "title": "HEALIX — Self-Healing AI Swarm: Development & Implementation Plan",
        "author": "Nelabs Engineering — HEALIX delivery team",
        "subject": "HEALIX development and implementation plan (NLB/HLX/SWARM/IMP-PLAN-01)",
        "keywords": "HEALIX, development plan, Temporal, LLM Brain, PostgreSQL, milestones",
        "creator": "HEALIX plan builder",
    })
    tmp = PDF.with_suffix(".stamped.pdf")
    doc.save(tmp, garbage=3, deflate=True)
    doc.close()
    tmp.replace(PDF)
    print("stamped pages", n)


if __name__ == "__main__":
    build()
