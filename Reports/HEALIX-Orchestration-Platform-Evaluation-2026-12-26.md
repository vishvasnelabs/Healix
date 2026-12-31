# HEALIX — Open-Source Orchestration Platform Evaluation

**Date:** 2026-12-26 · **Status:** research & architecture decision input — no code changed · **Scope:** HEALIX (code name `swarm`) orchestration runtime selection

**Question:** which open-source orchestration platform should HEALIX adopt for multi-agent orchestration, swarm coordination, workflow execution, state, persistence, checkpointing, parallel execution, fault tolerance, human-in-the-loop approvals, scale, observability, security and extensibility — or should we keep improving our own?

---

## 0. Recommendation — executive summary

**Retain HEALIX's domain core and adopt Temporal (open-source, MIT, TypeScript SDK) as the durable orchestration substrate underneath it.**

- **Keep**: the PostgreSQL ledger (`incidents`, `incident_steps`, `runs`, `llm_calls`, `approvals`, `tasks`, `agents`, `skills`), the state machine and its guards, Warden/Verifier gates, `pipeline.mjs` business logic, the Agent Factory, Skills, approvals, kill switch and the console. These encode HEALIX's domain and safety model and no framework provides them out of the box.
- **Adopt**: Temporal OSS as the only execution engine: workflows hold orchestration state and durable history; activities wrap existing HEALIX functions; task queues become worker pools; signals/updates carry approvals and the kill switch; child workflows represent independent swarms; Temporal Schedules replace the in-process timers.
- **Do not adopt** LangGraph, CrewAI, AutoGen/MAF, Agno or Mastra as the orchestration foundation. They are agent-logic frameworks (mostly Python), and LangGraph's production runtime (Agent Server, `langgraph-api`, Elastic-2.0, licence key required) is not open source even though the library is MIT.
- **Do not combine multiple orchestrators.** One coordination substrate (Temporal) plus the existing core; an agent-loop library may later be used inside a single activity, never as a second orchestrator.
- **Fallback if the team refuses to operate one more service:** DBOS Transact (MIT, TypeScript, Postgres-only library, no server). It scores almost as high on fit but lower on maturity and cluster-wide isolation/ops tooling (DBOS Conductor is proprietary).
- **Best non-open-source technical fit** (rejected only on licence): Restate (BSL 1.1, source-available, not OSI open source).

Weighted scores against HEALIX's requirements (1–5, weights in §5.3): **Temporal 4.46**, **DBOS 4.26**, *Restate 4.07 (ineligible — BSL)*, Mastra 3.74, HEALIX as-is 3.70, LangGraph.js 3.65, Trigger.dev 3.63. A lightweight hardening of the current runtime scores ≈ **4.04** — good enough as a stopgap, not as the target.

---

## 1. What HEALIX is today — the platform must fit this

Verified from `~/Desktop/HEALIX_2026-12-26/Code/swarm` (28 ESM modules, ~1,142-line `src/server.mjs`, zero build step, only npm dependency `pg`), and from the live local instance (PostgreSQL 19 at 127.0.0.1:5432, database `swarm_local`, 26 tables, 21 FK constraints, 9 seeded agents, 3 subjects).

### 1.1 Existing orchestration machinery

| HEALIX component | Where it lives | What it actually does today |
|---|---|---|
| HTTP server / bootstrap | `src/server.mjs` | `node:http` on 127.0.0.1:3300, ~60 API branches, 15 static pages, `/api/chat`, boots workers, timer, optional autopilot; restores `settings.writes` + `settings.llm` into process env |
| **Orchestrator** | `src/orchestrator.mjs` | `plan()` writes an ordered plan + budget onto the incident; `run()` enforces the 24-step ceiling (`SWARM_MAX_STEPS`), creates a specialist for unseen `log-<sig>` classes, applies a matching active skill, transitions through the state machine, calls `diagnose()` + `patchIncident()`; never executes tools itself |
| **State machine** | `src/state.mjs` | 8 states (`open → diagnosing → patching → verifying → staged/rolled_back/needs_human → resolved`), guards `has_budget`, `actionable`, `gate_cleared`, `tests_green`, `human_only`; illegal transitions/refusals are written to `incident_steps` |
| **Repair pipeline** | `src/pipeline.mjs` | Linear: diagnose → propose (Surgeon) → Warden → Verifier → branch+PR → auto-stage (Herald) → approval (L1/L2) or auto-promote (L3/L4); every step appends a ledger row |
| **Worker pool** | `src/worker.mjs` | `SWARM_WORKERS` (2) in-process loops; `claim()` uses `UPDATE tasks … FOR UPDATE SKIP LOCKED`, up to 8 LLM steps per task (`think()`), delegate/report via `agent_messages`; heartbeat `last_beat`; stale re-queue after 10 min resets the task to `open` and reruns from step 1 |
| **Agent Factory** | `src/factory.mjs` | Agents are rows: T0 probation 10 runs → T1 at ≥70% accuracy with ≥10 correct → retired at ≥20 runs below 70%; spawn depth ≤ 2; `ensureSpecialist()` per log fault class; `recordOutcome()` writes accuracy + an outcome step |
| **Skills** | `src/skills.mjs` | Runbooks with steps/assertions/rollback; `draft → tested → active`; forbidden tools (deploy, merge, release, rotate-key, delete-data) rejected at test time |
| **Autopilot** | `src/autopilot.mjs` | Opt-in timer (`SWARM_AUTOPILOT=1`), first run 45 s then every 15 min, max 2 open incidents, skip confidence < 0.55, writes allowed only when `SWARM_WRITES=1` |
| **Sentinel loop** | `src/sentinel.mjs` + timer in `server.mjs` | `setTimeout(3 s)` + `setInterval(60 s)`: `probeAll()` → `scanLogs()` → `settleLogIncidents()` → reindex subjects stale > 10 min |
| **Approvals (HITL)** | `approvals` table + `server.mjs` handlers | Pending row created by pipeline when `deploy.prod.auto === true` and level ≤ 2; `POST /api/approvals/:id/approve` runs `promote(deploymentId)`, reject closes it; no timeout/escalation |
| **Kill switch** | `settings.writes` + `SWARM_WRITES` | Checked in `orchestrator.run()` and autopilot tick; `pipeline.patchIncident()` itself does not check it (the direct `POST /api/incidents/:id/patch` route is protected only by `auth(req)`) |
| **Ledger / audit** | `incident_steps`, `runs`, `llm_calls`, `notifications`, `webhook_deliveries` | Complete record of actions, refusals, tokens, latency, verbatim prompts/responses; the incident room/activity pages read from these |
| **Console / tenancy** | `public/*.html`, `tenancy.mjs` | 15 static pages; `swk_` API keys sha256-hashed + scopes; optional Basic auth; org filters present on main endpoints but not all (§1.3) |

There is **no message broker, no queue service, no Redis, no Docker requirement and no second process**: the loops, the web server and all "agents" share one Node.js event loop and one PostgreSQL database. Agents are rows + ESM functions; "swarm" is the name of the whole system, not a per-tenant runtime object.

### 1.2 Actual gaps the platform decision must close

| # | Gap in the current runtime | Consequence | Requirement |
|---|---|---|---|
| G1 | No durable per-step execution: a crash mid-pipeline loses the in-flight run; only final rows persist | Work restarts manually or not at all; duplicate LLM spend on retries | R3 |
| G2 | Worker steps have no checkpoint/memoization: a 10-min stale requeue reruns from step 1; `attempts` is counted but never bounds retries | Wasted tokens, unpredictable task completion | R3 |
| G3 | Timers live in process memory (`setInterval`); `tick()` is async under `setInterval` with no overlap guard | Missed/overlapping ticks; restart gaps; no schedule history | R3, R8 |
| G4 | No first-class multi-swarm model: one global orchestrator, agents global, no `swarm_id`, no per-swarm queue/concurrency/isolation | Cannot run independent swarms with a master orchestrator, delegation, shared context and isolation | R5 |
| G5 | Communication is direct function calls + `agent_messages` rows; no durable command/ack channel between orchestrators | No delivery guarantees, no reply, no cancellation, no waiting for external decisions | R4, R5 |
| G6 | HITL approval is a row looked at by an HTTP handler, not a paused workflow of record | No durable wait, no escalation timer, no single place where the run is "paused"; promotion only happens if someone calls the API | R6 |
| G7 | No observability beyond the ledger: no traces, spans, workflow history, retry/backoff metrics, queue gauges | Hard to debug stuck runs or prove completion; acceptance scripts are the only regression net | R8 |
| G8 | Kill switch and write-gating are enforced at some call sites only (`orchestrator`, autopilot) — `patchIncident()` / `/api/incidents/:id/patch` bypasses the check | Safety control has a hole | R7 |
| G9 | Org isolation is partial (`/api/runs`, `/api/chats`, `/api/updates`, `/api/thread` etc. are not org-filtered); THREAT-MODEL already lists this | Multi-tenant swarms cannot be isolated as-is | R5, R7 |
| G10 | The detection→repair loop is not closed by default: Sentinel opens incidents but nothing starts the pipeline unless autopilot is enabled or a human posts to `/api/orchestrate` | "Autonomous" only when an opt-in flag is on | R4, R6 |

### 1.3 What must be preserved, whatever platform is chosen

- PostgreSQL as the **system of record and audit ledger** (26 tables; the incident room, activity, chats, approvals and cost/SLA reports all read it).
- The **state machine + guards** and **Warden/Verifier gates** as code, because they encode HEALIX-specific policy (forbidden paths, secrets, diff size, base-branch refusal, never-merge, test evidence).
- **One incident = one traceable history**: steps, refusals, tokens, prompts, deployments, approvals, outcomes.
- **Low operational footprint**: today a small team runs one Node process and one Postgres; any new platform must earn its infrastructure.
- **Open-source licence** that permits self-hosting and modification without a mandatory commercial key.

---

## 2. Requirements and evaluation model

Derived from the codebase above and the brief (multiple independent swarms + master orchestrator, reliable communication, delegation, shared context, isolation, recovery, HITL, observability, security, extensibility).

| ID | Requirement | Kind | Weight |
|---|---|---|---|
| **R1** | Node.js/TypeScript-native execution — HEALIX is ESM on Node 20+, no Python runtime | Hard | 15 |
| **R2** | PostgreSQL-friendly persistence (prefer same Postgres; no new datastore class if avoidable) | Strong preference | — |
| **R3** | Durable execution: step checkpointing, crash recovery, idempotent retries, timers/durable sleeps | Hard | 15 |
| **R4** | Workflow semantics: deterministic state machine, budgets, branching, parallel/fan-out, cancellation | Hard | 10 |
| **R5** | Multi-swarm: master orchestrator + independent swarms, isolation, delegation, shared context, reliable messaging, per-swarm recovery | Hard | 15 |
| **R6** | HITL: durable approvals that pause the run for hours/days, reject/revise, escalation timers | Hard | 10 |
| **R7** | Safety/security: gates, kill switch at every boundary, scoped keys/tenancy, no new exposed surface | Hard | 2 |
| **R8** | Observability: execution history, retry/error visibility, status queries, metrics/traces | Strong | 4 |
| **R9** | Incremental migration fit: wrap existing modules; keep the ledger and safety logic | Strong | 10 |
| **R10** | OSI open-source licence, self-hostable, no mandatory commercial runtime licence | Hard gate | 2 |
| **R11** | Low ops overhead (small team, single host/DB class; no heavy cluster) | Strong | 10 |
| **R12** | Maturity: production record, community, maintained SDKs, documentation | Strong | 7 |
| — | Extensibility (new agents, tools, LLM providers, versioning) | Strong | assessed inside R4/R9 |

**Screening rule:** Python/.NET/Go-only runtimes fail R1 (would force a sidecar service and split the codebase). Licences that are not OSI-approved (BSL, SSPL, Elastic-2.0 for the served runtime) fail R10 for a platform we would self-host in the critical path.

---

## 3. Landscape and screening

Three distinct categories are often conflated:

1. **Agent frameworks** — abstractions for LLM agents (graphs, roles, handoffs, tools). They do not provide durability, queues, HA or a control plane in their open-source form.
2. **Durable execution engines** — workflow-as-code runtimes that persist every step, replay after crashes, expose timers/signals/queries and scale workers. They are what HEALIX's G1–G6 actually need.
3. **Managed/agent server platforms** — production runtimes (LangGraph/LangSmith Agent Server, CrewAI AMP, Trigger.dev Cloud, Inngest Cloud, DBOS Conductor). Strong operationally, usually commercial or separately licensed.

HEALIX already has a well-defined agent layer (Orchestrator, State machine, Factory, Skills, specialist modules, pipeline). The genuine vacuum is **category 2**.

### 3.1 Screened candidates (facts as of 2026-12-26)

| Platform | Category | Language | Licence | Repo stars* | Verdict |
|---|---|---|---|---|---|
| **Temporal OSS** | Durable workflow engine (server) + SDKs | Go server; TS/Py/Java/Go/.NET/PHP/Ruby SDKs | **MIT** (server, UI, SDK) | 25,277 (server) · 963 (TS SDK) | **Shortlist — primary** |
| **DBOS Transact** | Durable execution library on Postgres | TS, Py, Go, Java, Kotlin, Rust | **MIT** (Conductor commercial) | 1,483 (TS) | **Shortlist — alternative** |
| **LangGraph / LangGraph.js** | Agent graph framework + Agent Server | Python + TypeScript | Library **MIT**; **Agent Server `langgraph-api` = Elastic-2.0**, self-hosted prod needs licence key | 46,816 (Py) · 3,485 (JS) | **Shortlist as library only; not as platform** |
| **Mastra** | TS agent + workflow framework | TypeScript | Core **Apache-2.0**, `ee/` directories source-available proprietary | 30,383 | **Shortlist — evaluate** |
| **Trigger.dev** | Durable background-task platform (TS) | TypeScript | **Apache-2.0** (SDK MIT) | 17,015 | Considered — heavy self-host |
| **Restate** | Durable execution server (objects/workflows) | Rust server; TS/Py/Java/Go SDKs | **BSL 1.1 → Apache 2.0 after 4 years** — source-available, not OSI | 4,875 | **Excluded on licence** (technically strong) |
| **Inngest** | Event-driven durable functions | Go server; TS SDK | Server **SSPL-1.0** (+Apache future licence) | 6,151 | Excluded on licence |
| **OpenAI Agents SDK** | Agent loop SDK (handoffs, tools, approvals) | Python + TypeScript | MIT | 31,576 (Py) · 4,166 (JS) | Agent layer only; no durability |
| **Microsoft Agent Framework** (AutoGen successor) | Agent + workflow framework | Python, .NET, Go — **no JS/TS** | MIT | 504 (repo) | Excluded — runtime mismatch; AutoGen repo archived (CC-BY-4.0) |
| **CrewAI** | Crews + Flows | Python | MIT | 62,261 | Excluded — Python; SQLite-first persistence |
| **Google ADK** | Agent framework | Python (Java) | Apache-2.0 | 22,830 | Excluded — Python/Java |
| **Agno** | Agent platform | Python | Apache-2.0 | 43,625 | Excluded — Python |
| **PydanticAI** | Typed agent framework (+ durable integrations) | Python | MIT | 21,951 | Excluded — Python |
| **LlamaIndex Workflows** | Event-driven agent workflows | Python | MIT | 53,386 | Excluded — Python |
| **AgentScope / Swarms / Semantic Kernel** | Multi-agent frameworks | Python / C# | Apache-2.0 / MIT | 38,035 / 7,487 | Excluded — runtime, mostly research/others |
| **Airflow · Prefect** | Data workflow schedulers | Python | Apache-2.0 | 48,075 / 24,384 | Excluded — batch-oriented, agent/HITL poor fit |
| **Camunda / n8n / Dify / Flowise** | BPM / low-code builders | Java / TS / Py | mixed (Camunda open-core, n8n fair-code, Dify licence restrictions) | — | Excluded — not a code-first embedded runtime; licence/heaviness |

†GitHub API star counts read 2026-12-26; npm latest versions: `@langchain/langgraph` 1.8.2, `@langchain/langgraph-checkpoint-postgres` 1.2.0, `@dbos-inc/dbos-sdk` 5.9.0, `@temporalio/workflow` 1.28.0, `mastra` 1.44.1, `@trigger.dev/sdk` 4.9.10, `inngest` 4.28.1.

**Licence findings that change the decision:**

- **LangGraph's production runtime is not open source.** The library is MIT; the Agent Server runtime (threads, runs, task queue, crons, streaming; PyPI `langgraph-api` 0.20.7) is **Elastic License 2.0** and self-hosting it in production requires a licence key (LangSmith Enterprise). `langgraph dev` is explicitly development-only; the open-source library leaves you to build the worker loop, scheduling, concurrency and operational tooling yourself.
- **Restate** is **Business Source License 1.1**: the Additional Use Grant permits your own production use, but it is not OSI open source; Change Date is 4 years after release, Change Licence Apache-2.0.
- **Inngest** server is **SSPL-1.0** (with an Apache-2.0 future licence).
- **Mastra** is open-core: content outside `ee/` is Apache-2.0; `ee/` (Enterprise Features) is "source-available" and "not open source".
- **DBOS** OSS library is MIT and production-claiming on its own; **Conductor** (control plane: admin UI, dashboards, distributed recovery coordination, retention policies) and Enterprise Extensions are **proprietary, licence-key commercial**.
- **Temporal** server, UI, CLI and SDKs are all MIT; there is no licence key for self-hosting.

---

## 4. Shortlist deep dive

### 4.1 Temporal (OSS) — recommended platform

**What it is.** A durable execution engine. You write ordinary TypeScript/JS code as **Workflows** (deterministic orchestration functions) that call **Activities** (the side-effecting steps: HTTP, DB writes, LLM calls). The Temporal Server records an event-sourced history of every decision and activity; Workers execute your code, polling **Task Queues**. If a worker, host or server dies, workflows resume from history and activities are retried under explicit policies; timers can last months; **Signals/Updates/Queries** are durable messages and synchronous requests into running workflows.

**Self-hosting at HEALIX scale.** Temporal now documents a *small self-hosted deployment*: **one Temporal Server process** (Frontend + History + Matching + Worker services together), **one PostgreSQL 12+ instance** holding two databases (`temporal` and `temporal_visibility`), the **Web UI**, and a one-off schema job (`admin-tools`). No Elasticsearch, no Cassandra, no Redis required. `NUM_HISTORY_SHARDS=512` is fixed at first start. The trade-off: this small deployment has **no HA** (server down = workflows pause, no data loss) and is aimed at "a small team with a modest, predictable workload that can accept brief planned downtime" — an exact description of HEALIX today, with a documented path to a larger deployment (multiple server nodes, separate visibility store, multi-cluster replication) later.

**Against HEALIX requirements.**

- *Node/TS*: first-class official TypeScript SDK (`@temporalio/*`, npm 1.28); Node workers in the same ESM repository, no new language. TypeScript SDK community is smaller than Python/Go but official, maintained, and complete for workflows/activities/signals/queries/updates/schedules/worker versioning.
- *Postgres*: supported for both workflow state and visibility in the small setup; separate databases from `swarm_local` (operationally isolated, same DB technology and backup/restore tooling).
- *Multi-swarm / master orchestrator*: this is where Temporal is strongest of the shortlist:
  - a **MasterOrchestratorWorkflow** coordinates per-swarm **SwarmCoordinatorWorkflow**s; each incident runs as a child **IncidentWorkflow** with workflow ID `incident-<uuid>`;
  - **Namespaces** give hard isolation (per tenant/environment), while per-swarm **task queues** isolate worker pools and concurrency;
  - **Signals** carry commands (assign, cancel, approval decision, kill switch), **Queries** serve status for the console, **Updates** give validated synchronous decisions;
  - child workflows return results/failures reliably; `continueAsNew` bounds history for long-lived coordinators; **Schedules** handle cron/interval work;
  - failure of one swarm workflow never affects another; each has its own retry policy and history.
- *HITL*: approval = signal/update to the paused `IncidentWorkflow`; the workflow waits on a durable timer (hours/days) and can escalate on timeout. The `approvals` table remains the visible record; the approval API sends the signal.
- *Observability*: Web UI shows every workflow execution, history, pending activities, retries and failures; visibility supports search attributes (e.g., `incidentId`, `orgId`, `swarmId`, `level`); Prometheus metrics + OpenTelemetry tracing from SDK; no commercial dependency.
- *Security*: server and UI stay on a private network; mTLS + Authorizer for production; namespaces; payload codecs encrypt/redact sensitive data; Temporal never calls external systems itself — workers do, with existing HEALIX credentials; least-privilege worker identities.
- *Extensibility*: new agents = new activities or child workflows; existing functions are wrapped, not rewritten; versioning via `patched()`/worker versioning; multi-language workers possible later (e.g., a Python ML step) without changing orchestration.
- *Licence/community*: MIT throughout; 25k★ server repo, large production adoption (Temporal Cloud as the commercial option, not required); the OSS path is fully supported.
- *Optional ecosystem*: Temporal publishes official integrations for the **OpenAI Agents SDK in TypeScript and Python** (`@temporalio/openai-agents`: model calls as activities, agent loop inside a workflow). That is a later option for individual agent loops; it does not replace HEALIX's orchestrator.

**Strengths:** strongest durability/recovery and multi-swarm primitives; MIT; independent of any LLM vendor; mature production record; UI and operational model; a documented small deployment that fits one host + Postgres; scales without redesign.

**Limitations / risks:** (1) a second service to operate — a Go server, its two Postgres DBs, schema tooling, UI, upgrades; small deployment has no HA; (2) workflow code must be deterministic — no direct I/O or `Date.now()`/random in workflows, side effects go in activities (a discipline HEALIX can follow: thin workflows, fat activities); (3) new mental model and SDK concepts (signals, updates, versioning, retry policies, heartbeats); (4) TypeScript SDK community is smaller than Python; (5) duplicated storage of execution state (Temporal history) vs business state (Healix ledger) must be kept clearly separated — ledger stays the source of truth for audit.

**Fit verdict:** best overall. It directly closes G1–G6 and G8 and materially improves G7, with the least semantic compromise and an acceptable operational step up.

---

### 4.2 DBOS Transact — strongest low-infrastructure alternative

**What it is.** A TypeScript library (`@dbos-inc/dbos-sdk`, MIT) that makes workflows durable by checkpointing every step in a PostgreSQL **system database** — no orchestration server, no message broker, no new datastore. Workflows and steps are decorated/registered functions; `DBOS.runStep`, `DBOS.startWorkflow`, workflows recover from the last completed step on restart. It provides **durable queues** (concurrency, rate limits, priorities, timeouts), `DBOS.send` / `DBOS.recv` / events / streams for durable messaging, `DBOS.sleep` timers, schedules, workflow forking and versioning. Ecosystem integrations exist for OpenAI Agents SDK, Google ADK, PydanticAI and LlamaIndex.

**Against HEALIX requirements.**
- *Node/Postgres fit*: perfect in principle — same process model as HEALIX, same Postgres (separate system schema/database), no servers. Migration is incremental: wrap `diagnose`, `propose`, `checkPatch`, `verify`, `deploy`, `promote`, `workTask` as steps inside workflows.
- *Durability/recovery*: Postgres checkpoint per step; restart recovers; step outputs memoized; that closes G1/G2/G3 well.
- *HITL*: `DBOS.recv(topic, {timeout})` / sending a message to a workflow ID → approvals pause a workflow for days; events for escalation. Good equivalent to signals.
- *Multi-swarm*: workflows can start child workflows and enqueue onto named queues; queue concurrency limits per swarm can be approximated (`registerQueue` with limits). What is missing compared with Temporal: **no first-class namespaces/isolation boundary** (one Postgres database, logical isolation in your own schema), no UI/visibility store, no built-in queryable execution history, and **cluster-wide recovery coordination + dashboards + retention are in DBOS Conductor, a proprietary control plane requiring a licence key** (free 30-day trial). The vendor states the OSS library is production-ready on its own and that distributed deployments "should also connect to DBOS Conductor" for cluster-wide observability and automatic recovery of crashed workers. So the OSS-only HA story is thinner than Temporal's.
- *Community/maturity*: MIT; TS repo 1.5k★, Python 1.8k★; founded 2023 (DBOS Inc., MIT/Stanford origin); newer and smaller than LangGraph/Temporal/CrewAI; fewer third-party production references; commercial features are partitioned out of OSS.
- *Observability*: limited in OSS (DBOS Cloud/Conductor dashboards, own tables); OTel less mature than Temporal; you would build console views on the existing ledger anyway.

**Strengths:** lowest ops overhead of any credible option (just Postgres); exact architectural match to HEALIX's "Postgres is the only shared state"; cheap to pilot; MIT.
**Risks:** young project; commercial control plane for the best ops; weaker isolation and visibility; you own more of the scale-out runbook.
**Verdict:** the right choice **if** the team decides no new service may be operated, or as a time-boxed evaluation against Temporal. Scores nearly equal but loses on maturity, isolation and observability.

---

### 4.3 LangGraph / LangGraph.js — best agent-graph library, not the platform HEALIX needs

**What it is.** A graph runtime for agent workflows: nodes/edges, conditional routing, state with reducers, **checkpointers** (Postgres saver available) persisting graph state per super-step, **interrupt()** + `Command(resume)` for human-in-the-loop, **subgraphs** (stateful subgraphs inherit the parent's checkpointer), `Send` fan-out, time travel, stores for cross-thread memory. Python is 46.8k★; **LangGraph.js is 3.5k★** and follows the Python API, with less community and feature parity lag.

**Against HEALIX requirements.**
- *Agent/graph ergonomics*: excellent for LLM-centred graphs, multi-agent supervisor/swarm patterns, approvals via interrupts, and subgraphs as a conceptual model for swarms.
- *Durability in OSS*: checkpointing yes, but the library does not include a scheduler, task queue, worker leasing or a durable server. Resuming after a failure requires your own runner; node execution is at-least-once (retried nodes rerun from start; side effects must be idempotent); default `durability: "async"`; checkpoint format is LangGraph-internal. At HEALIX's scale a custom runner is buildable, but it is exactly G1–G3 being rebuilt by hand.
- *Production runtime*: the **Agent Server** (`langgraph-api`: threads, runs, queue, crons, streaming) is **Elastic-2.0**, and self-hosted production requires a licence key via LangSmith Enterprise; management/monitoring is LangSmith (commercial). This fails the "open-source platform" requirement for the part that would actually replace our orchestrator.
- *Multi-swarm*: subgraphs + namespaced threads + checkpointers can model swarms, but four levels deep there is **no runtime isolation** (shared process/database, no per-swarm queues or quotas, no durable signals across independently deployed swarms). Multi-swarm coordination is another graph you'd build; scaling workers is another system you'd build.
- *Migration fit*: re-expressing HEALIX's state machine as a LangGraph graph duplicates state (incidents table vs checkpointer state), the pipeline's 8-state guards, budgets, kill switch and refusals must be rebuilt as nodes/edges; the ledger becomes secondary. The existing state machine is already better aligned with the audit requirement (every refusal recorded as a row). Additional dependencies: `@langchain/langgraph`, `@langchain/core`, checkpointer packages (npm licence MIT).
- *Observability*: LangSmith (paid SaaS / enterprise self-host) is where tracing is first-class; OSS has callbacks and checkpointer inspection.
- *Security*: in-process, Postgres checkpointer, application tenancy.

**Strengths:** MIT library; huge Python ecosystem and community; best-in-class interrupt/HITL graph ergonomics; subgraph composition; time travel.
**Risks:** the OSS library is not a production orchestration platform for a multi-tenant, multi-swarm system; the production server is Elastic-licenced; JS edition smaller; ecosystem churn (LangChain 1.0 reorganisations); temptation to rebuild durability around it.
**Verdict:** not recommended as HEALIX's orchestration platform. It is acceptable only as a *leaf* agent-graph library inside a Temporal activity for a specific future use case — and even then only if the team accepts a second framework.

---

### 4.4 Mastra — promising TS framework, too young to be the control plane

**What it is.** A TypeScript agent framework (30.4k★, Apache-2.0 core) with agents, tools, workflows with **snapshots**, **suspend/resume**, storage adapters (Postgres supported; tables like `mastra_workflow_snapshot`), observability via OpenTelemetry, dev Studio. 1.0 stable was announced **20 Jan 2026**; enterprise features live under `ee/` under a proprietary "Mastra Enterprise Edition License" (source-available, not open source). "Agent networks" were deprecated in favour of supervisor agents and sub-agents (`@mastra/core` 1.8.0) — a sign of fast API churn.

**Against HEALIX requirements.**
- Runtime fit excellent (TS, Postgres storage adapter, in-process).
- Workflow durability exists at the suspend/resume snapshot level but is younger and less exercised than Temporal/DBOS; no durable signal/query/namespace model, no worker task-queue server, no execution-history UI comparable to Temporal.
- Multi-swarm: agents + supervisor agents + workflows can express it, but isolation, fair scheduling, cross-swarm messaging and recovery are app-level. No proven multi-swarm deployments.
- HITL: suspend/resume is good for approvals.
- Licence: mixed; commercial ee features; backed by a startup.
- Maturity: production usage exists per vendor ("hundreds of teams" on 1.0), but < 2 years old and changing quickly.

**Verdict:** viable if HEALIX were greenfield and wanted an all-in-one TS agent framework. Migrating an existing, safety-critical 28-module core to it would substitute one bespoke model for another with less durability maturity. Not recommended for the orchestration substrate; could be revisited in 12 months.

---

### 4.5 Trigger.dev — good durable-task platform, heavy self-host, thin swarm semantics

TypeScript-native (17k★, Apache-2.0) durable background tasks: task runs checkpointed, retries, queues with concurrency, schedules, `wait.forToken`/waitpoints for approvals, dashboard/observability, run replay. Self-hosting is a **webapp stack (dashboard, Postgres, Redis) plus worker supervisor/runners**, delivered via Docker Compose/Helm; the vendor states self-hosting is unsupported for guarantees ("you assume all responsibility"). It is a task platform, not an agent orchestrator: no agents/handoffs/namespaces; multi-swarm must be modelled as tasks and queues; tenancy/isolation app-level. Self-host footprint is the heaviest of the shortlist for a small team, and the rich dashboard is the main attraction. **Verdict:** not recommended; interesting only if a feature-rich run dashboard for TypeScript jobs is valued more than minimal infrastructure.

### 4.6 Restate — technically excellent, licence fails the brief

Restate (4.9k★, Rust) is a durable execution platform with durable objects/workflows, journal-based recovery, `awakeables` for HITL, virtual-object state per swarm/agent, single-binary server and TS SDK — arguably the cleanest "durable actor per agent/swarm" model of the alternatives. But its server is **Business Source License 1.1** (Additional Use Grant allows own production use; not a managed platform business; Change Date 4 years → Apache-2.0). It is **not OSI open-source**, and the brief explicitly asks for open-source. **Verdict:** excluded on licence; if licence policy ever relaxes, re-evaluate first.

### 4.7 Agent-layer options not suitable as platform

- **OpenAI Agents SDK (TS)** — MIT; agents, handoffs, tools, guardrails, sessions, HITL via `interruptions`/`RunState` approvals, tracing to the OpenAI/Agents dashboard. No durable execution/scheduler/isolation. Useful as a *leaf* agent loop; Temporal publishes an official TS integration.
- **Microsoft Agent Framework** — MIT; strong workflow/checkpoint/HITL features; languages are Python, .NET and Go — **no Node/TypeScript**, so it would require a Python sidecar and split the system. AutoGen is archived (CC-BY-4.0); do not start there.
- **CrewAI** — MIT, 62k★; crews + event-driven Flows with `@human_feedback`; flow persistence defaults to SQLite (Postgres via SQLAlchemy persistence plugin). Python-only → full re-platforming of HEALIX.
- **Others (Google ADK, Agno, PydanticAI, LlamaIndex Workflows, AgentScope, Swarms, Semantic Kernel)** — all Python-first or research-heavy; none fits a Node monolith without a sidecar and none supplies the durable multi-swarm control plane in OSS.

---

## 5. Comparison

### 5.1 Capability matrix (● native/full · ◐ partial / build on top · ○ absent / must build)

| Capability | Temporal | DBOS | LangGraph.js | Mastra | Trigger.dev | Restate | OpenAI Agents SDK (TS) | HEALIX today |
|---|---|---|---|---|---|---|---|---|
| Agent abstractions (tools, handoffs, memory) | ○ (bring your own; OpenAI Agents SDK plugin) | ○ (integrations) | ● | ● | ◐ (tasks for AI) | ○ | ● | ● (own: agents/modules/skills) |
| Workflow execution (stateful, branching) | ● | ● | ● | ● | ● | ● | ◐ (agent loop only) | ● (linear pipeline + state machine) |
| Durable state / checkpointing | ● event-sourced history | ● per-step Postgres checkpoints | ● checkpointer per super-step | ● snapshots | ● run checkpoints | ● journal | ○ (sessions/run state only) | ◐ final rows only; no step checkpoint |
| Crash recovery / replay | ● automatic replay | ● resume from last step | ◐ resume via checkpointer + your runner | ◐ suspend/resume; durability younger | ● | ● | ○ | ◐ stale requeue after 10 min, restart from step 1 |
| Parallel / fan-out / timers / durable sleeps | ● | ● | ◐ (Send/fan-out; timers via checkpointer? build) | ◐ | ● | ● | ○ | ◐ no durable timers; Promise parallel inside process |
| Schedules (cron/interval) | ● Schedules | ● | ◐ (Agent Server crons only) | ◐ | ● | ◐ | ○ | ◐ in-process `setInterval` |
| Multi-swarm isolation (namespaces/queues/quotas) | ● namespaces + task queues | ◐ queues/child workflows; no namespaces | ◐ logical (threads/subgraphs) | ◐ logical | ◐ queues/env | ◐ keyed virtual objects | ○ | ○ single global pool |
| Durable messaging / signals / queries | ● signals, updates, queries | ● send/recv/events/streams | ◐ interrupt/resume | ◐ suspend/resume | ● wait tokens/events | ● awakeables/signals | ◐ approvals in RunState | ◐ DB rows only |
| HITL approvals (pause for days) | ● | ● | ● | ● | ● | ● | ◐ pause in memory/state, no durable runtime | ◐ approval row; no paused run |
| Observability (history, UI, metrics, traces) | ● Web UI, visibility, Prometheus/OTel | ◐ OSS DB + commercial Conductor for UI/cluster ops | ◐ LangSmith (commercial) | ◐ OTel/Studio | ● dashboard | ◐ CLI/own | ◐ OpenAI tracing | ◐ ledger only |
| Node/TypeScript support | ● official TS SDK | ● TS first-class | ● JS port (smaller than Python) | ● TS-native | ● TS-native | ● TS SDK | ● TS SDK | ● ESM |
| PostgreSQL fit | ● state + visibility in small setup (separate DBs) | ● same Postgres (system DB) | ● checkpointer (extra tables) | ● storage adapter | ◐ also needs Redis | ○ own log store | ◐ sessions via custom store | ● native |
| Open-source licence | ● MIT | ● MIT library (Conductor proprietary) | ◐ MIT lib; Agent Server Elastic-2.0 + licence key | ◐ Apache core + proprietary `ee/` | ● Apache-2.0 (self-host "no guarantees") | ✕ BSL 1.1 | ● MIT | ● own code |
| Self-host ops burden | Medium (1 server + PG + UI; no HA in small) | Low (library) | Low–Medium (DIY runner; paid server for prod) | Low | High–Medium (webapp+workers+PG+Redis) | Medium (binary, own store) | Low (SDK) | Lowest |

### 5.2 How each would express "master orchestrator + independent swarms"

| Platform | Master orchestrator | Independent swarm | Reliable comms & delegation | Isolation | Recovery |
|---|---|---|---|---|---|
| **Temporal** | `MasterOrchestratorWorkflow` (long-lived, `continueAsNew`) | `SwarmCoordinatorWorkflow(swarmId)` with per-swarm task queue and worker pool; incidents as child `IncidentWorkflow`s | signals/updates/queries; child-workflow results; activities retried per policy | Temporal Namespaces (tenant/env) + per-swarm task queues + worker concurrency limits; `org_id`/`swarm_id` in Postgres | replay from event history; activities re-executed on another worker; timers persist |
| **DBOS** | workflow that starts child workflows | per-swarm workflow + named queue with concurrency limits | `DBOS.send/recv`, events, streams, child workflows | logical only (one PG DB; queue concurrency; app-level tenancy) | Postgres checkpoint per step; Conductor (commercial) for cluster-wide recovery/ops |
| **LangGraph.js** | supervisor graph node(s) | subgraph per swarm + thread IDs/checkpoint namespaces | interrupts/Command; state passed via graph; your own messaging | logical only; shares process/database | checkpointer resume; you own worker loop, leases, scheduling, retries and at-least-once side-effect handling |
| **Mastra** | workflow/agent supervisor | sub-agents or workflow per swarm | suspend/resume, tool calls; own message channel | logical | snapshots; maturity unproven |
| **Trigger.dev** | parent task | child tasks / queues | wait tokens, events, batch | queues, env/project | run checkpoints by platform (self-host effort) |
| **Restate** | workflow/service | virtual object per swarm (keyed, single-writer concurrency) | durable calls/promises/awakeables | per-key concurrency; own cluster | journal replay |

### 5.3 Weighted scoring (1–5; 5 = best fit for HEALIX)

| Criterion (weight) | Temporal | DBOS | LangGraph.js | Mastra | Trigger.dev | Restate* | HEALIX as-is | HEALIX + hardening |
|---|---|---|---|---|---|---|---|---|
| Node/TS stack fit (15) | 4 | 5 | 4.5 | 4.5 | 4 | 4 | 5 | 5 |
| Durability / recovery (15) | 5 | 4.5 | 3 | 3.5 | 4.5 | 5 | 2.5 | 3.5 |
| Multi-swarm & isolation (15) | 5 | 3.5 | 3 | 3 | 2.5 | 4.5 | 2 | 3 |
| Workflow/state orchestration (10) | 5 | 4 | 4 | 4 | 3.5 | 4.5 | 4.5 | 4.5 |
| HITL approvals (10) | 5 | 4.5 | 4.5 | 4 | 4.5 | 4.5 | 4 | 4 |
| Migration fit (10) | 3.5 | 4.5 | 3 | 3 | 3 | 3 | 5 | 5 |
| Ops simplicity (10) | 3 | 5 | 3.5 | 4.5 | 2.5 | 3.5 | 5 | 4.5 |
| Maturity / community (7) | 5 | 3 | 4 | 3.5 | 4 | 3.5 | 2 | 3 |
| Observability (4) | 4.5 | 3 | 3.5 | 3.5 | 4.5 | 3.5 | 3 | 3.5 |
| Security / tenancy (2) | 4 | 4 | 3.5 | 3.5 | 3.5 | 4 | 3 | 3 |
| OSS licence (2) | 5 | 5 | 4 | 4 | 5 | 1.5 | 5 | 5 |
| **Weighted score** | **4.46** | **4.26** | **3.65** | **3.74** | **3.63** | **4.07** | **3.70** | **4.04** |

†Restate is **ineligible** despite the score: BSL 1.1 is not an OSI open-source licence.

**Sensitivity checks:**
- If "no new server may be operated" is a hard constraint → **DBOS** wins (5→ops, 5→TS) by ~0.2.
- If multi-tenant hard isolation or >5 concurrent swarms becomes a near-term requirement → Temporal's lead widens (namespaces/queues/visibility).
- If the team would consider a non-OSI licence → Restate enters contention (but adds a new store and a younger project).
- If agent-graph ergonomics were the dominant need → LangGraph.js would be considered as a *library*, never as the runtime of record.

### 5.4 Licence and maturity evidence (checked 2026-12-26)

| Item | Evidence |
|---|---|
| LangGraph library MIT; Agent Server runtime Elastic-2.0 | PyPI `langgraph-api` 0.20.7 metadata licence: `Elastic-2.0`; docs/third-party reviews confirm production self-host needs LangSmith Enterprise licence key; `langgraph dev` is dev-only |
| Temporal MIT | `temporalio/temporal` MIT; `temporalio/sdk-typescript` MIT; small self-host deployment: 1 server + PostgreSQL (`temporal`, `temporal_visibility`) + Web UI, no HA in that mode |
| DBOS MIT + proprietary Conductor | `dbos-inc/dbos-transact-ts` MIT; DBOS docs: OSS library production-ready alone; distributed apps "should also connect to DBOS Conductor"; Conductor licence is proprietary/commercial (30-day trial) |
| Mastra mixed licence | `mastra-ai/mastra/LICENSE.md`: core Apache-2.0; `ee/` under Mastra Enterprise Edition License ("not open source"); Mastra 1.0 stable 2026-01-20 |
| Restate BSL 1.1 | `restatedev/restate/LICENSE`: Business Source License 1.1; Change Date 4 years after release; Change Licence Apache-2.0; not a Public Restate Platform Service use grant |
| Inngest SSPL | `inngest/inngest/LICENSE.md`: Server Side Public License v1 + Apache 2.0 future licence; self-host 1.0, single-node mode labelled beta |
| Trigger.dev Apache-2.0 | Repo Apache-2.0; self-hosting = webapp (dashboard, Postgres, Redis) + worker runners; vendor gives no self-host guarantees |
| AutoGen archived; MAF | `microsoft/autogen` archived, CC-BY-4.0; `microsoft/agent-framework` MIT, Python/.NET/Go only |
| OpenAI Agents SDK | MIT, Python 31.6k★ / TS 4.2k★; JS HITL via `interruptions` + `RunState`; no durable runtime |
| Temporal × OpenAI Agents SDK | Official integration `@temporalio/openai-agents` (TS) / Python plugin: agent loop runs as a durable workflow, model calls as activities |

---

## 6. Adopt a platform, combine tools, or retain & improve?

| Option | What it means | Verdict |
|---|---|---|
| **A. Replace the core with an agent framework** (LangGraph / CrewAI / MAF / Mastra) | Re-express state machine, orchestrator, gates and approvals in the framework's model; move ledger state into checkpoints | **No.** Duplicates the working safety/audit model, Python runtime (most), and for LangGraph the production runtime is not OSS. High risk, low gain. |
| **B. Combine several tools** (e.g., LangGraph + Temporal + a broker) | Two orchestrators / two state stores | **No.** Split-brain, double audit story, two failure domains; only justified for a concrete unmet need. A single leaf agent library inside one activity is the maximum permitted. |
| **C. Retain the current architecture unchanged** | Keep `setInterval`, in-process workers, approvals as rows | **Not sufficient.** Scores 3.70; hits the ceiling at single-node/low-concurrency; no multi-swarm isolation, no recovery of in-flight work, weak observability. |
| **D. Retain the HEALIX core + adopt one durable-execution platform** | Keep domain/safety/ledger; replace the runtime (timers, workers, orchestration execution, messaging, HITL waits) with the platform | **Recommended — with Temporal OSS as the single platform.** |
| **D′. Same, with DBOS** | Same split, library-only on Postgres | **Fallback** if operating a Temporal service is rejected; revisit at first hard multi-tenant/isolation requirement. |

**Decisions (final):**

1. **Retain** HEALIX's domain modules, incident state machine and guards, Warden/Verifier gates, Agent Factory, Skills, approvals records, ledger tables and console as the **system of record and policy layer**. Do not rewrite them.
2. **Adopt Temporal OSS (MIT)** as the **only** durable orchestration runtime. Run the documented *small self-hosted deployment* (one server process + PostgreSQL databases + Web UI) on the private network on the same host class as `pa`; TypeScript SDK workers live in the HEALIX repo.
3. **Reject LangGraph, CrewAI, AutoGen/MAF, Mastra, Trigger.dev, Inngest, Restate as the platform.** LangGraph's library MIT licence is real, but its production server is Elastic-2.0/commercial and its OSS library is not a durable execution system for multi-swarm isolation; Python frameworks do not fit R1; Restate/Inngest fail licence; Trigger.dev's self-host footprint is disproportionate.
4. **No multi-tool orchestration stack.** Single coordination substrate + existing core. Optional leaf libraries (OpenAI Agents SDK TS or a LangGraph.js graph) are allowed only *inside a single Temporal activity* if a later use case needs agent graph patterns; the default is no extra framework.
5. **Harden regardless** (Phase 0 below), because these fixes are independent of the platform and reduce risk immediately: kill-switch check inside `patchIncident()`/write activities; overlap guards on the 60 s tick; attempt limits + visibility timeout on tasks; per-org filtering on the remaining read endpoints.

---

## 7. Proposed target architecture (Temporal + HEALIX core)

### 7.1 Principles

1. **Ledger = source of truth for business state & audit; Temporal = source of truth for execution state & history.** Postgres tables stay the system of record for incidents, steps, approvals, runs, llm_calls, deployments, agents, skills. Temporal workflow history is the execution timeline; every activity still appends to the ledger, so the console and audits do not depend on Temporal.
2. **Thin workflows, fat activities.** All I/O (SQL, fetch, git, systemctl, LLM, webhooks) lives in activities wrapping existing module functions; workflow code is deterministic (pure planning, guards, routing, budgets, waits).
3. **One workflow per unit of work.** `IncidentWorkflow` per incident, `TaskWorkflow` per task, `SwarmCoordinatorWorkflow` per swarm, one `MasterOrchestratorWorkflow`; short-lived child workflows preferred; long-lived ones `continueAsNew`.
4. **Idempotent activities.** Side effects carry idempotency keys (PR by incident+branch, deployment by incident+sha+env, webhook by event id, LLM call by step key), recorded in the ledger before/after so retries are safe.
5. **Safety gates stay code.** Warden, Verifier, `assertNotBase`, no-merge, approvals and kill switch remain functions used by the workflow and activities; Temporal provides durability, not permission.

### 7.2 Components

```
Console / API (server.mjs, unchanged surface)
        │ starts / signals / queries workflows (Temporal client)
        ▼
Temporal Service (small deployment: temporal-server ─ PostgreSQL: temporal + temporal_visibility ─ Web UI)
        │ task queues
        ├── healix-control  ── MasterOrchestratorWorkflow (registry, allocation, health, Schedules)
        ├── swarm-<id>      ── SwarmCoordinatorWorkflow(swarmId)  (shared context, quotas, delegation)
        │        └── child: IncidentWorkflow(incidentId)  [diagnose → propose → gate → verify → PR → stage → approval → promote]
        ├── healix-tasks    ── TaskWorkflow(taskId) [worker-pool replacement: LLM steps, delegate/report as children]
        ├── healix-detect   ── ProbeWorkflow (from Schedule every 60 s), LogScanWorkflow, SettleWorkflow, ReindexWorkflow
        └── healix-auto     ── AutopilotWorkflow (Schedule every 15 min, honours kill switch)
Workers (Node, same repo): register workflows + activities; concurrency = SWARM_WORKERS equivalent per queue
Activities: sentinel.probeAll/scanLogs; cartographer.diagnose; surgeon.propose; warden.checkPatch;
            verifier.verify; github.*; herald.deploy/rollback/promote; approvals; factory.recordOutcome;
            skills.applySkill; worker.think; webhooks.emit; notify; reindex
PostgreSQL swarm_local (unchanged ledger + proposed columns: swarms table, swarm_id, workflow_id/run_id refs)
```

### 7.3 Workflow catalogue

| Workflow / Schedule | Trigger | Replaces | Key signals / queries / timers | Ledger writes |
|---|---|---|---|---|
| `MasterOrchestratorWorkflow` (one per env) | Started at boot; `continueAsNew` periodically | (new) global coordination | Signals: `registerSwarm`, `swarmHeartbeat`, `incidentAssigned`, `writesChanged`; Queries: `status`, `swarms`; Timer: health sweep | `swarms` (new), optional audit rows |
| `SwarmCoordinatorWorkflow(swarmId)` | Started by master | (new) per-swarm control | Signals: `assignIncident`, `cancel`, `killSwitch`; Query: `state`; concurrency cap on child incidents | incident assignment, `swarm_id` |
| `IncidentWorkflow(incidentId)` | Pipeline entry / autopilot / master | `orchestrator.run()` + `pipeline.patchIncident()` | Signal/Update `approvalDecision`, `killSwitch`, `cancel`; Timer for approval SLA; `condition()` waits | `incidents.status/hypothesis/patch`, `incident_steps`, `runs`, `llm_calls`, `deployments`, `approvals` |
| `TaskWorkflow(taskId)` | Task created (`POST /api/tasks`) or delegated | `worker.workTask()` in-process loop | Child `TaskWorkflow` for delegation (replaces `parent_id` insert + message), signals for peer notes; heartbeat via activity | `tasks`, `task_steps`, `agent_messages` |
| `ProbeSchedule` → `ProbeWorkflow` | Temporal Schedule every 60 s | Sentinel `setInterval` | none | `slo_samples`, `incidents`, `incident_steps`, `notifications` |
| `LogScan/Settle/Reindex` workflows | Schedules (60 s / 60 s / 10 min) | tail of Sentinel tick | none | `log_signatures`, `logs_cursor`, `repo_files`, `symbols`, `index_runs` |
| `AutopilotWorkflow` | Temporal Schedule every 15 min | `autopilot.mjs` timer | Query `dryRun`; kill-switch signal | `incident_steps` (autopilot), runs |
| `PromoteWorkflow` or activity chain inside IncidentWorkflow | Approval received | `promote()` handler | Update returns validation; timeout for SLA escalation | `deployments`, `incidents.status='verifying'` |

Worker concurrency per queue replaces `SWARM_WORKERS` (`maxConcurrentActivityTaskExecutions`), `SWARM_MAX_STEPS` stays a workflow-side budget over ledger step count, `SWARM_WRITES` is checked at workflow gates **and** at the first line of every side-effecting activity (fixes G8).

### 7.4 Swarm model (master + independent swarms)

- **Swarm record (proposed):** `swarms(id, org_id, slug, name, project_ids[], coordinator_queue, max_concurrent_incidents, status, created_at)`; `swarm_id` added to `incidents`, `tasks`, `agents` (nullable; default swarm preserves current behaviour), plus optional `workflows.workflow_id` / `run_id` on incidents and tasks for deep links into Temporal UI.
- **Master orchestrator:** singleton workflow; reacts to heartbeats and new incidents; assigns incidents to swarms by project/org or load; enforces global kill switch; spawns/stops swarm coordinators; queries/updates registry.
- **Independent swarm:** a coordinator workflow plus a dedicated task queue `swarm-<id>` served by a worker pool of its own (or shared with routing); incidents run as child workflows; each swarm has its own concurrency budget, agent roster subset (`fault_class`, domains), skill selection and shared-context record in Postgres.
- **Communication:** signals/updates for commands (assign, cancel, approve, kill), queries for status, child results for completion; peer swarms never share mutable memory except explicit Postgres rows (`agent_messages`, shared context table) and child workflow results.
- **Isolation levels:** (a) dev/staging/prod each Temporal Namespace; (b) tenant isolation via namespace per org when multi-tenant is live, or logical `org_id` + task-queue per swarm until then; (c) per-swarm task queues and worker concurrency caps; (d) Postgres org scoping hardened (G9).
- **Recovery:** worker crash → activity retry on another worker (retry policy: initial 2 s, backoff 2, max attempts 5 + non-retryable list); server crash → workflows pause then replay; Postgres restore → Temporal `temporal` DB and ledger (`swarm_local`) restored from the same backup set; a swarm carries on from its last recorded workflow event and ledger rows.

### 7.5 Retry / error policy (defaults to set)

| Activity class | timeout | retries | non-retryable |
|---|---|---|---|
| Read-only / probe / diagnose planning | 30 s | 3 (backoff 2×) | — |
| LLM call (`Surgeon`, `worker.think`, chat) | 90–120 s, heartbeat 15 s | 3–4 | 4xx provider auth, schema-invalid after 1 retry |
| Verify (clone + tests) | up to 15 min, heartbeat | 1 (rerun once) | test failure is a *result*, not a retry |
| PR / deploy / promote / rollback | 5–20 min, heartbeat | 3 with idempotency key | base-branch refusal, missing manifest |
| Webhook / notify | 10 s | 3 | 4xx |
| Approval wait | signal + timer (e.g., 24 h then escalate/re-notify) | — | keep pending (do not auto-approve) |

Workflow failures are stored by Temporal; a top-level failure writes `needs_human` + `incident_steps` row so the existing console shows it.

### 7.6 Observability & security in the target

- Temporal Web UI (private) + Search Attributes (`incidentId`, `orgId`, `swarmId`, `level`, `status`) for saved views; Prometheus scrape of server + SDK workers; OTel spans per workflow/activity correlated to `incident_id`; existing console stays the business view; alerts: activity failure rate, retry storms, schedule missed, task queue backlog, approval wait > SLA, Temporal server down, `temporal` DB disk.
- Temporal server/UI bound to the private interface only; mTLS + Authorizer for prod; namespaces least privilege; payload codec to redact/encrypt LLM prompts and any secret; workers hold the same minimal credentials as today; ledger aux tables and API keys unchanged. Tenancy gaps G9 remain a separate (pre-existing) work item and move to the console/API layer, not the engine.

---

## 8. Migration strategy

Assumption: one engineer familiar with the HEALIX codebase; effort figures are order-of-magnitude, not a commitment. No cutover without parity evidence. A feature flag `ORCH_ENGINE=legacy|temporal` (per subject or env) governs everything so rollback is a config change.

### Phase 0 — Baseline hardening & decisions (1–3 days)

- Write an ADR recording this decision and the platform's role; freeze the schema for the migration window.
- Fix the platform-independent safety gaps: kill-switch check inside `patchIncident()` (and future write activities); overlap guard (`running` flag) on the sentinel tick; `attempts` cap + backoff on stale task requeue; org filter on the remaining read endpoints.
- Inventory side effects and give each an idempotency key (PR, deploy, rollback, promote, webhook, LLM step).
- Add one CI job running the existing acceptance scripts (`acceptance-signals`, `acceptance-product`) so parity has a baseline.
- **Exit:** ADR approved; baseline green; no behaviour change except the three safety fixes.

### Phase 1 — Temporal staging + IncidentWorkflow pilot (1–2 weeks)

- Deploy the small Temporal Service in staging: one server process, PostgreSQL databases `temporal` + `temporal_visibility`, schema job, Web UI; `NUM_HISTORY_SHARDS=512` set before first start; private binding; metrics endpoint; backup job for the two databases; namespace `healix-staging`.
- Add `src/temporal/` in the HEALIX repo: worker entrypoint (`worker.mjs`), activity wrappers (`diagnose`, `propose`, `checkPatch`, `verify`, `openPr`, `deployStaging`, `promote`, `rollback`, `recordOutcome`, `applySkill`, `step()`, `run()` writes, `emit()` webhooks), and `IncidentWorkflow` mirroring `orchestrator.run()` + `pipeline.patchIncident()` including the state machine, budget and gates.
- Add `approvalDecision` signal/update + `killSwitch` signal; approval API sends them to `incident-<id>` **and** keeps writing `approvals` rows; reject/approve flows behave identically.
- Shadow mode for one canary subject: Temporal workflow runs with a `dryRun` flag on all side-effecting activities (writes ledger steps only) while legacy pipeline handles real actions; compare decisions, refusal reasons, gate outcomes, step sequences (expect exact match), and run the acceptance suite.
- **Exit criteria:** parity report clean for N incidents; kill switch signal halts a workflow within seconds; approval resume works end-to-end; UI shows full history; stale/heartbeat/timeout drills pass (kill worker mid-activity → retried on another worker; kill server → restart, workflow resumes).

### Phase 2 — Move loops and multi-swarm (2–3 weeks)

- Introduce `swarms` table (+ `swarm_id`, `workflow_id`, `run_id` nullable columns) via a migration; backfill one default swarm per org; keep API/console behaviour unchanged.
- Implement `MasterOrchestratorWorkflow`, `SwarmCoordinatorWorkflow`, `TaskWorkflow` (with delegation as child workflows + `agent_messages`), and the Schedules (`ProbeSchedule` 60 s, `LogScan`, `Settle`, `Reindex` 10 min, `AutopilotSchedule` 15 min).
- Replace `worker.mjs` poll loop with Temporal task queues; `SWARM_WORKERS` maps to worker concurrency; `workerStatus` / `/api/queue` read `tasks` + workflow queries.
- Wire the console: `/api/queue`, incident room and activity pages can deep-link to Temporal UI; the ledger remains the primary display.
- Flag-flip staging to `ORCH_ENGINE=temporal`; legacy timers off; run a 7-day soak with chaos drills: worker kill, server restart, DB snapshot/restore, duplicate delivery, kill switch mid-incident, approval after a 24 h pause, parallel incidents across 2 swarms.
- **Exit:** all acceptance scripts pass on Temporal mode; `temporal` and `swarm_local` restore drill succeeds; no ledger divergence; runbooks written (server down, upgrade, schema tool, backup/restore, stuck workflow, retry storm).

### Phase 3 — Production cutover (3–5 days + bake)

- Deploy Temporal small deployment on the production host (private interface, TLS/mTLS, backups of `temporal` + `temporal_visibility`, monitoring and alerting, schema-upgrade procedure); namespace `healix-prod`.
- Deploy workers (systemd units alongside the existing `server.mjs` service); set `ORCH_ENGINE=temporal`; rollback is flipping the flag/env and restarting (legacy loops remain compiled for one or two releases).
- Enable autopilot and the closed detection→repair loop per subject only after a week of stable production evidence; retire the in-process timers and `worker.mjs` polling; remove `SWARM_PROBE` timers from `server.mjs`.
- Post-cutover: add HA option when needed (second server node / managed Postgres), then optional namespace-per-tenant as multi-swarm customers arrive.

**Indicative total:** ~4–7 working weeks for one experienced engineer, plus review time. Highest-effort items: Phase 1 workflow/activity design and parity harness (≈50%), Phase 2 multi-swarm and task-pool migration (≈35%), Phase 3 operations (≈15%).

**Rollback:** per-phase — Phase 1 nothing to roll back (shadow only); Phase 2 delete schedules and flip flag; Phase 3 flip flag, legacy loops still present until decommission. Temporal workflow state is additive; no ledger data is rewritten by migration.

**Test matrix additions:** workflow unit tests for state machine guards; integration tests with a real Temporal test environment (`TestWorkflowEnvironment` in TS SDK); idempotency duplicate-delivery tests; chaos: worker/process/server kill, DB restore; regression: existing `acceptance-signals` (expected 11/12 locally, journalctl-limited) and `acceptance-product` (14/14) plus new workflow acceptance.

---

## 9. Risks and mitigations

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| New service (Temporal) adds operational burden; small deployment has no HA | Medium | Medium | Private network, exportable metrics, alerting on server/schedule/task-queue, nightly `pg_dump` of both Temporal DBs, documented upgrade/schema procedure; plan HA (2nd node or managed Postgres) when SLA demands; workflows pause (not fail) if the server restarts |
| Workflow determinism mistakes (I/O in workflow, `Date.now()`/random, non-deterministic code) | Medium | High (replay errors) | Code review rule: workflows pure; enforce via lint/review checklist + workflow tests; use `workflow.now()`/side effects in activities only |
| Duplicate side effects on retry (double PR, double deploy, double charge-like webhook) | Medium | High | Idempotency keys stored in ledger; `assertNotBase`; check existing PR/deployment row before acting; retryable vs non-retryable error taxonomy |
| Dual state (Temporal history vs Postgres ledger) drifts | Medium | High | Ledger = business SOR; parity harness in Phase 1; every activity writes its ledger row as part of the same step; console never reads Temporal as truth |
| TypeScript SDK / server upgrade churn | Low–Medium | Medium | Pin versions; workflow versioning (`patched`, worker versioning); read upgrade notes; test environment upgrades before prod |
| Team learning curve for signals/updates/versioning | Medium | Medium | Two-day internal enablement; one reference workflow packaged with comments; pair on Phase 1 |
| Kill switch still bypassable via direct APIs | Medium | High | Move write-gate into a single `assertWrites` used by every workflow gate and activity; remove/guard direct `/api/incidents/:id/patch` write path |
| Temporal UI exposes workflow data | Low | Medium | Bind loopback/private; mTLS + authorizer; payload codec encryption; no public ingress |
| Multi-tenant isolation later needs namespaces | Low today | Medium | Model namespace-per-org as a later step; keep `org_id` first-class; per-swarm queues already isolate scheduling |
| DBOS chosen instead and Conductor costs become binding for cluster ops | Low (fallback only) | Medium | Budget for Conductor or accept single-worker ops; re-evaluate after Phase 1 pilots |

---

## 10. Open decisions for the team

1. **Accept the new service?** Temporal's small deployment adds one binary, two Postgres databases and a UI. If the answer is no, select **DBOS** and rerun §7 with the same core split.
2. **When do swarms become objects?** Phase 2 assumes one swarm per org initially; multi-swarm allocation rules (by project, by level, by agent specialty) need product input.
3. **Multi-tenant timing:** namespace-per-tenant vs logical isolation — affects Phase 2–3 scope and the existing tenancy-gap fixes.
4. **Observability stack:** Prometheus/OTel endpoints available on the PA host? If not, minimum = Temporal UI + Postgres + log files.
5. **Autopilot open-loop policy:** should detection auto-start `IncidentWorkflow` by default once durable execution exists (closes G10), or stay opt-in per subject?

---

## Appendix A — Sources (accessed 2026-12-26)

- HEALIX source snapshot: `~/Desktop/HEALIX_2026-12-26/Code/swarm` (src/*.mjs, db/schema.sql, migrations 001–013, docs/), live `swarm_local` schema (26 tables, 21 FKs), architecture book `~/Desktop/HEALIX_2026-12-26/Architecture/HEALIX-Architecture-2026-12-26.html`.
- GitHub REST API (repo metadata, stars, licences, archived flags): langchain-ai/langgraph 46,816 MIT; langchain-ai/langgraphjs 3,485 MIT; temporalio/temporal 25,277 MIT; temporalio/sdk-typescript 963 MIT; dbos-inc/dbos-transact-ts 1,483 MIT; restatedev/restate 4,875 (BSL); mastra-ai/mastra 30,383 (mixed); triggerdotdev/trigger.dev 17,015 Apache-2.0; inngest/inngest 6,151 (SSPL); crewAIInc/crewAI 62,261 MIT; microsoft/autogen archived 62,037 CC-BY-4.0; microsoft/agent-framework 504 MIT; openai/openai-agents-python 31,576 MIT; openai/openai-agents-js 4,166 MIT; google/adk-python 22,830 Apache-2.0; agno-agi/agno 43,625; pydantic/pydantic-ai 21,951; run-llama/llama_index 53,386; agentscope-ai/agentscope 38,035; kyegomez/swarms 7,487; PrefectHQ/prefect 24,384; apache/airflow 48,075.
- PyPI `langgraph-api` 0.20.7 licence Elastic-2.0; npm registry: @langchain/langgraph 1.8.2, @langchain/langgraph-checkpoint-postgres 1.2.0, @dbos-inc/dbos-sdk 5.9.0, @temporalio/workflow 1.28.0, mastra 1.44.1, @trigger.dev/sdk 4.9.10, inngest 4.28.1.
- LangGraph docs: checkpointers, interrupts, subgraphs, persistence/durable execution (docs.langchain.com/oss/javascript/langgraph/…); LangSmith Agent Server docs; LangChain pricing page; third-party licence confirmations (langgraph-api Elastic-2.0, licence key for production).
- Temporal docs: Self-hosted guide; Run a small self-hosted Temporal Service (one server process + PostgreSQL 12+ with temporal + temporal_visibility + Web UI, no HA in that mode, NUM_HISTORY_SHARDS=512 immutable); Temporal × OpenAI Agents SDK integrations (TypeScript and Python).
- DBOS docs: Why DBOS; Architecture ("no separate orchestration server", Postgres system DB, Conductor control plane); TypeScript programming guide; DBOS Conductor licence (proprietary) and pricing.
- Mastra: LICENSE.md and ee/LICENSE; 1.0 release blog (2026-01-20); workflows snapshots/suspend-resume docs; agent networks deprecation note.
- Trigger.dev self-hosting overview/architecture docs (webapp + worker; PostgreSQL, Redis; no guarantees) and licence (Apache-2.0).
- Inngest self-host docs (Postgres + Redis; single-node mode beta; manual retention) and LICENSE.md (SSPL-1.0 + Apache 2.0 future licence).
- Restate LICENSE (Business Source License 1.1, Change Date 4 years, Change Licence Apache-2.0) and docs.
- CrewAI Flows docs (`@human_feedback`; SQLite default persistence; SQLAlchemy/Postgres persistence plugin); Microsoft Agent Framework README (Python/.NET/Go); OpenAI Agents SDK JS human-in-the-loop docs (interruptions/RunState).

## Appendix B — Scoring notes

- Criteria were weighted before comparing outcomes; weights reflect HEALIX's stated constraints (Node + Postgres + small team + safety/HITL) rather than generic "AI framework popularity".
- Scores are fit judgments from the documented behaviour above, not benchmarks. A 5 means native, documented, production-grade support; 3 means workable with custom build; 1 means absent or blocking.
- The two results most sensitive to assumptions: (a) if ops weight is raised and "no new service" is absolute, DBOS leads (4.26 → above Temporal); (b) if BSL were acceptable, Restate (4.07) would join the shortlist ahead of LangGraph.js/Mastra/Trigger.dev.
- Licence is treated as a hard gate, not only a score: Restate (BSL), Inngest (SSPL) and LangGraph Agent Server (Elastic-2.0) cannot serve as the self-hosted critical-path runtime under the brief.
