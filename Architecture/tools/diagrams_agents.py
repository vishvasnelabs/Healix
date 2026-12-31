"""02 · AI agent architecture."""
from __future__ import annotations
from svgkit import SVG, MUTED, DIM, wrap


def d02():
    s = SVG("d02", 1600, 980, "HEALIX AI agent architecture")
    s.text(34, 36, "02 · AI AGENT ARCHITECTURE", size=11, color="#60a5fa", weight=700, spacing="0.1em")
    s.text(34, 56, "Nine seeded agents, one coordinator, a factory that creates and retires specialists",
           size=9.4, color=MUTED)

    # ---------------- coordination layer ----------------
    s.zone(30, 76, 1540, 150, "Coordination layer", "agent", sub="Orchestrator is the only component that decides; every step is written before it happens")
    s.box(48, 112, 420, 100, "Orchestrator", None, kind="agent", tag="Lead · T2", title_size=12.4)
    s.text(69, 150, "plan() → ordered steps + budget · run() enforces the 24-step ceiling", size=8.4, color="#cbd5e1")
    s.text(69, 164, "transitions via state.mjs · applies the first matching active skill", size=8.4, color="#cbd5e1")
    s.text(69, 178, "never calls a tool itself: each action is a named step handed to a specialist", size=8.4, color="#cbd5e1")
    s.text(69, 192, "on refusal writes a 'refused' step; escalates to needs_human", size=8.4, color="#cbd5e1")

    s.box(488, 112, 290, 100, "State machine · state.mjs", None, kind="backend", tag="8 states", title_size=11.2)
    s.text(509, 150, "open → diagnosing → patching → verifying", size=8.2, color="#cbd5e1")
    s.text(509, 164, "→ staged → released(human only) · rolled_back", size=8.2, color="#cbd5e1")
    s.text(509, 178, "guard: has_budget · actionable · gate_cleared", size=8.2, color="#cbd5e1")
    s.text(509, 192, "illegal edges are refused and recorded", size=8.2, color="#cbd5e1")

    s.box(798, 112, 300, 100, "Autopilot (opt-in timer)", None, kind="backend", tag="15 min", title_size=11.2)
    s.text(819, 150, "SWARM_AUTOPILOT=1 · limit 2 incidents", size=8.2, color="#cbd5e1")
    s.text(819, 164, "diagnose → skip below 0.55 confidence", size=8.2, color="#cbd5e1")
    s.text(819, 178, "patch only when SWARM_WRITES=1", size=8.2, color="#cbd5e1")
    s.text(819, 192, "calls cartographer + pipeline directly", size=8.2, color="#cbd5e1")

    s.box(1118, 112, 434, 100, "Auto-specialists · factory.mjs", None, kind="agent", tag="T0 probation", title_size=11.2)
    s.text(1139, 150, "ensureSpecialist({faultClass}) for unseen log-<sig> classes", size=8.2, color="#cbd5e1")
    s.text(1139, 164, "one agent row per fault class · parent null · depth 0", size=8.2, color="#cbd5e1")
    s.text(1139, 178, "runs in-process; the Orchestrator executes its turns", size=8.2, color="#cbd5e1")
    s.text(1139, 192, "no autonomous process — no per-agent container", size=8.2, color="#cbd5e1")

    # Orchestrator -> state machine (gap arrow) and -> specialists path (under boxes)
    s.arrow([(468, 152), (488, 152)], color="#60a5fa", width=1.5)
    s.arrow([(470, 202), (480, 202), (480, 226), (1335, 226), (1335, 212)], color="#60a5fa", width=1.3, dash="4 3")
    s.text(900, 240, "ensureSpecialist() · applySkill() · roster()", size=7.8, color="#60a5fa", anchor="middle")

    # ---------------- pipeline agents ----------------
    s.zone(30, 246, 1000, 400, "Pipeline agents · 7 of 9", "agent", sub="in-process ESM modules · no agent-to-agent network calls")
    row1 = [
        ("Sentinel", "Watchdog · T2", ["sentinel.mjs · 60 s probes", "opens / dedupes incidents", "writes slo_samples, steps"]),
        ("Cartographer", "Mapper · T1", ["frame → file → symbol → blame", "confidence 0.05–0.95 · floor 0.55", "writes hypothesis, steps, runs"]),
        ("Surgeon", "Fixer · T1", ["recipe or LLM one-line replace", "find must match exactly once", "writes llm_calls, patch, steps"]),
        ("Warden", "Security · T1", ["forbidden paths · secrets · deps", "diff ≤ 40 lines / ≤ 3 files", "pure function · blocks fail-closed"]),
    ]
    row2 = [
        ("Tracer", "Forensics · T1", ["normalise + sha1 signature", "classifies journald lines", "writes log_signatures, titles"]),
        ("Verifier", "Prover · T1", ["fresh clone + apply patch", "runs subject test_cmds", "writes runs, steps"]),
        ("GitHub client", "helper · NOT an agent", ["api.github.com REST calls", "branch · file · PR · tarball", "assertNotBase · never merges"]),
        ("Herald", "Release · T1", ["deploy → health → canary", "rollback to .prev on failure", "promote() via deploy.prod"]),
    ]
    xs = [46, 302, 558, 814]
    for i, (t, tag, sub) in enumerate(row1):
        s.box(xs[i], 288, 200, 100, t, sub, kind="agent", tag=tag, title_size=11.4, sub_size=8.0)
    for i, (t, tag, sub) in enumerate(row2):
        kind = "backend" if t == "GitHub client" else "agent"
        s.box(xs[i], 440, 200, 100, t, sub, kind=kind, tag=tag, title_size=11.4, sub_size=8.0)

    # arrows row1
    for i, lab in enumerate(["incident", "hypothesis", "diff"]):
        x0 = xs[i] + 200
        s.arrow([(x0, 338), (xs[i + 1], 338)], color="#60a5fa", width=1.6)
        s.text(x0 + 28, 330, lab, size=7.2, color="#93c5fd", anchor="middle")
    # Sentinel -> Tracer (straight down)
    s.arrow([(146, 388), (146, 440)], color="#60a5fa", width=1.5)
    s.text(152, 418, "log lines", size=7.6, color="#93c5fd")
    # Warden -> Verifier (route in the channel between rows)
    s.arrow([(914, 388), (914, 412), (402, 412), (402, 440)], color="#60a5fa", width=1.6)
    s.text(658, 406, "cleared diff", size=7.6, color="#93c5fd", anchor="middle")
    # Verifier -> GitHub -> Herald
    s.arrow([(502, 490), (558, 490)], color="#60a5fa", width=1.6)
    s.text(530, 482, "PR", size=7.2, color="#93c5fd", anchor="middle")
    s.arrow([(758, 490), (814, 490)], color="#60a5fa", width=1.6)
    s.text(786, 482, "sha/PR", size=7.2, color="#93c5fd", anchor="middle")
    # note line
    note = ("All seven are plain ESM modules imported into the server process and called by Orchestrator / pipeline.mjs. "
            "The GitHub client is a helper module, not an agent. Archivist (seeded agent, T2, Memory) has no dedicated module: "
            "the ledger it describes is incident_steps + runs + llm_calls. The only real agent hand-off is task delegation "
            "via agent_messages (worker pool, see below).")
    for i, ln in enumerate(wrap(note, 7.8, 950)):
        s.text(46, 562 + i * 12.6, ln, size=7.8, color="#94a3b8")

    # Orchestrator calls the pipeline
    s.arrow([(258, 212), (258, 246)], color="#60a5fa", width=1.5)
    s.text(266, 233, "calls Cartographer.diagnose() + pipeline.patchIncident()", size=7.7, color="#93c5fd")

    # ---------------- factory & skills ----------------
    s.zone(1050, 246, 520, 400, "Agent factory, skills & task pool", "agent", sub="agents are database rows")
    s.box(1066, 288, 488, 74, "agents table (roster)", ["9 seeded rows: Orchestrator, Sentinel, Tracer, Cartographer,", "Surgeon, Warden, Verifier, Herald, Archivist · persona · tools",
                                                         "tier · probation · accuracy · skills_md · fault_class"], kind="db", title_size=11.0, sub_size=8.0)
    s.box(1066, 372, 488, 66, "createAgent()", ["new agent → T0 · probation 10 runs · spawn_depth = parent + 1 (max 2)",
                                               "sources: POST /api/agents · /api/swarm/staff · chat create_agent"], kind="backend", title_size=11.0, sub_size=8.0)
    s.box(1066, 448, 488, 62, "recordOutcome()", ["accuracy = correct / runs · ≥10 correct & ≥70% → T1 active",
                                                 "≥20 runs below 70% → retired · outcome step written on incident"], kind="backend", title_size=11.0, sub_size=8.0)
    s.box(1066, 520, 488, 82, "skills (learned runbooks)", ["draft → tested → active · needs steps, assertions, rollback",
                                                           "forbidden tools: deploy, merge, release, rotate-key, delete-data",
                                                           "matchSkill(trigger kind/contains) · applySkill logs skill_runs"], kind="backend", title_size=11.0, sub_size=8.0)

    # ---------------- shared state ----------------
    s.zone(30, 666, 1540, 242, "Shared state & audit — how agents actually communicate", "db", sub="direct function calls + PostgreSQL rows · no message bus")
    s.text(48, 714, "Agents do not exchange RPCs. Orchestrator / pipeline call module functions in-process, and every action, refusal, token and decision is persisted as a row. The worker pool runs delegated tasks (tasks → task_steps) and passes",
           size=8.1, color="#94a3b8")
    s.text(48, 728, "hand-offs between agents as agent_messages rows. This ledger is what the console's incident room, activity and transcripts pages read.",
           size=8.1, color="#94a3b8")

    chips1 = [("incident_steps", ["every action + refusal"]), ("runs", ["tokens · ms · ok"]),
              ("llm_calls", ["verbatim prompt + response"]), ("incidents", ["state · hypothesis · patch"]),
              ("deployments · approvals", ["staging + production gates"])]
    chips2 = [("agents", ["roster · tier · accuracy"]), ("skills · skill_runs", ["runbook executions"]),
              ("tasks · task_steps", ["claimed by SWARM_WORKERS"]), ("agent_messages", ["delegate / report notes"]),
              ("chats", ["per-project conversation"])]
    for ci, (t, sub) in enumerate(chips1):
        x = 48 + ci * 302
        s.box(x, 746, 292, 48, t, sub, kind="db", title_size=9.8, sub_size=7.9)
    for ci, (t, sub) in enumerate(chips2):
        x = 48 + ci * 302
        s.box(x, 804, 292, 48, t, sub, kind="db", title_size=9.8, sub_size=7.9)
    s.text(48, 876, "Archivist = seeded agent row (T2, Memory) with no active module wiring; its role is fulfilled by the ledger tables above.",
           size=8.0, color="#fda4af")
    s.text(48, 892, "Other seeded rows that are labels rather than running loops: Tracer is called inside Sentinel, Warden/Verifier/Herald are called by pipeline.mjs.",
           size=8.0, color="#94a3b8")

    # arrows into shared state
    s.arrow([(500, 646), (500, 666)], color="#a78bfa", width=1.5)
    s.text(508, 660, "writes", size=7.6, color="#a78bfa")

    # legend
    s.legend(34, 936, [("agent", "AI agent (seeded row + module)"), ("backend", "support module / helper"),
                       ("db", "PostgreSQL table group"), ("external", "external call (Surgeon→LLM)")], size=9.0)
    s.text(1566, 946, "arrows = call / data flow along the pipeline", size=8.6, color=DIM, anchor="end")
    return dict(slug="02-agent-architecture", title="AI agent architecture",
                subtitle="Nine agents, the Orchestrator as sole coordinator, the factory and the shared audit ledger",
                svg=s.render())
