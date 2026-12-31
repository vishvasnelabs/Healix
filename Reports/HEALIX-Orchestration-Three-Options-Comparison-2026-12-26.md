# HEALIX — Orchestration Platform Comparison

**Temporal OSS · LangGraph.js · DBOS Transact**

Prepared 2026-12-26 · Audience: leadership + engineering · Status: decision input — no code changed · Companion: full evaluation `HEALIX-Orchestration-Platform-Evaluation-2026-12-26.pdf`

## 0. Bottom line

**Recommendation: Temporal OSS.** It is the only one of the three that is both fully open-source (MIT, no licence key) and a complete durable execution platform in that open-source form. It directly fills what HEALIX lacks today — crash-safe workflow history, real isolation between independent swarms, durable human approvals, retries and operational visibility — while HEALIX keeps its own state machine, safety gates, agents and PostgreSQL ledger.

**Fallback: DBOS Transact.** If the team decides it will not operate an additional service, DBOS is the closest fit: a TypeScript library that uses the existing PostgreSQL and adds no server. Its trade-offs are a younger, smaller project and a paid control plane for cluster-wide operations.

**LangGraph.js is not recommended as the platform.** It is an excellent library for modelling AI agent flows, but in its open-source form it is not a complete orchestration system (we would build the scheduler, worker queue and isolation ourselves), and its production server is not open source.

## 1. The choice in plain terms

HEALIX already has the "thinking" layer: an Orchestrator, a state machine with safety gates, a worker pool, an agent factory and a detailed audit ledger. What it does **not** have is a reliable engine underneath that remembers every step of a long-running repair, resumes after a crash, pauses for human approval, and coordinates many independent swarms.

The three options represent three different ways to get that engine:

| Option | In one sentence | Analogy |
|---|---|---|
| **Temporal OSS** | A dedicated durable-execution platform: a separate server records every step; our Node.js workers perform the work. | A flight control tower with a flight recorder for every repair job. |
| **LangGraph.js** | A TypeScript library for describing agent steps as a graph; a checkpointer saves state between steps. | A flowchart tool that can bookmark its place — but we build the factory around it. |
| **DBOS Transact** | A TypeScript library that makes our own functions durable by writing a checkpoint to PostgreSQL after each step. | A notebook in our own database that lets us resume from the last completed line. |

## 2. The three platforms at a glance

### 2.1 Temporal OSS — dedicated durable execution (MIT)

Workflows are ordinary TypeScript functions, but the runtime guarantees they run to completion: the Temporal Server stores an event history of every decision and every activity call. Workers poll a task queue and run the "activities" — our existing functions such as diagnose, Warden checks, verification, deployment and promotion. If a worker or host dies, the workflow is replayed from history and unfinished activities retry; timers can last months; workflows can wait for signals (for example an approval) and answer queries (for example "what is this swarm doing?"). Isolation comes from namespaces (per environment or tenant) and task queues (per swarm or agent role).

Operations are smaller than its reputation: Temporal documents a *small self-hosted deployment* — one server process, one PostgreSQL instance hosting two databases (`temporal` and `temporal_visibility`), and the Web UI. That configuration has no high availability (workflows pause, nothing is lost, if the server restarts), which fits a small team and a modest, predictable workload; a documented path leads to larger HA deployments.

- **Best at:** durable recovery, multi-swarm isolation and messaging, approvals that wait for days, auditing and visibility.
- **Costs:** a new service to run and upgrade; a learning curve; workflow code must be deterministic (all I/O in activities).

### 2.2 LangGraph.js — agent-graph library (MIT; production server Elastic-2.0)

LangGraph models an agent flow as a graph of nodes and conditional edges with a shared state. Checkpointers persist that state after each "super-step" (PostgreSQL is supported), `interrupt()` pauses a run for human review and a resume command continues it, and subgraphs compose agents. Its persistence concepts are clean: thread-scoped checkpoints for short-term memory plus a store for long-term memory.

The important distinction for HEALIX: those are **framework features**, not a managed execution platform. In the open-source library there is no built-in task queue, scheduler, worker leasing, namespace isolation or cluster recovery coordination — a production system needs a runner we would write and operate. The **Agent Server** (formerly LangGraph Platform; task queue, runs, crons, persistence) is a LangSmith product; its Python package metadata declares the **Elastic License 2.0**, self-hosted production/hybrid hosting sits in LangSmith's paid Enterprise tiers, and the development server is explicitly not for production. The TypeScript community is also much smaller than Python's (3.5k vs 46.8k GitHub stars).

- **Best at:** expressing agent reasoning loops, tool use, supervisor/sub-agent patterns and human interrupts in code.
- **Costs for HEALIX:** not a complete open-source runtime; would duplicate the state machine and ledger in a second state model; the production server is not open source.

### 2.3 DBOS Transact — durable execution inside our own process (MIT; Conductor proprietary)

DBOS is a library, not a service. Workflows and steps are registered functions; as the app runs, DBOS checkpoints each step's result to PostgreSQL, and after a crash or restart it resumes workflows from the last completed step. The database is the orchestration engine: it holds workflow checkpoints, step outputs, queue state and schedules. It also offers durable queues (concurrency and rate limits), `send`/`recv` messaging for human decisions, schedules and workflow versioning — all in TypeScript with the same PostgreSQL.

Limits to note honestly: the open-source library is production-ready on its own, per DBOS's documentation, but distributed deployments "should also connect to DBOS Conductor" — their commercial control plane — for cluster-wide recovery coordination, admin UI/dashboards, observability integrations and retention policies; advanced scalability features sit in Enterprise Extensions. There is no namespace-style isolation (one database, logical separation) and the TypeScript community is the smallest of the three (~1.5k GitHub stars).

- **Best at:** minimal change, minimal infrastructure — same process model, same database.
- **Costs:** younger project; isolation and cluster operations are weaker than Temporal; paid control plane for operational tooling.

## 3. Side-by-side comparison

| Decision factor | Why it matters for HEALIX | Temporal OSS | LangGraph.js | DBOS Transact |
|---|---|---|---|---|
| **Primary purpose and architecture** | HEALIX has agents and rules; it needs a reliable engine underneath | Dedicated durable-workflow platform: separate Go server records history; TypeScript workers run workflows and activities | TypeScript library for agent graphs with checkpointed state; production runtime (Agent Server) is a separate, non-open-source product | TypeScript library that makes our own functions durable; checkpoints live in PostgreSQL; no separate server |
| **Multi-agent and multi-swarm coordination** | A master orchestrator must run independent swarms with isolation, delegation and recovery | Native: child workflows per incident or swarm; namespaces isolate tenants/environments; task queues isolate worker pools; durable signals, queries and updates | Graph and subgraph patterns (supervisor, sub-agents); isolation is logical only — shared process and database; no namespaces or queues | Child workflows and per-queue concurrency limits; send/recv and events for messaging; isolation is logical only; cluster coordination via commercial Conductor |
| **Workflow orchestration** | The 8-state incident lifecycle plus retries, timers and parallel checks | Full workflow-as-code: branches, loops, parallel activities, month-long timers, schedules, cancellation and versioning | Graph execution: conditional edges, fan-out (Send), interrupts and resume; scheduling/cron only via the paid server | Workflow and step functions: branches, loops, parallelism, queued and scheduled workflows |
| **Task distribution and concurrency** | Replaces our in-process worker pool (`FOR UPDATE SKIP LOCKED`, 2 workers) | Task queues with per-worker concurrency limits, retries and heartbeats; workers scale horizontally | None in the OSS library — we build the worker loop, leasing and concurrency control | Durable queues with concurrency, rate limits and priorities; worker processes poll PostgreSQL |
| **State management and persistence** | Business truth must stay in our PostgreSQL ledger | Execution state and history in Temporal's own Postgres databases; business tables remain in `swarm_local` | Checkpoints in Postgres via a checkpointer — a second state model beside our incidents/tasks tables | Checkpoints in PostgreSQL, in the same database as our application |
| **Crash recovery and retry handling** | Today a crash loses the in-flight repair; a stuck task re-runs from step 1 | Automatic replay from recorded history; per-activity retry policy and heartbeats; timers survive restarts; failures visible in the UI | Resumes from the last checkpoint if our runner re-invokes the thread; retries and at-least-once side-effect handling are ours | Recovers from the last completed step on restart; retries per step; multi-worker failover and cluster recovery need commercial Conductor |
| **Human-in-the-loop approvals** | L1/L2 production promotion must pause until a person approves — possibly a day later | Approval is a signal or update to the paused workflow; durable timer for escalation; also written to our `approvals` table | `interrupt()` pauses the graph and a resume command continues it; state kept in the checkpointer; no built-in SLA timers | Workflow waits in `DBOS.recv()` for a message from the approval API; optional timeout |
| **Scalability and reliability** | Multiple swarms and more workers later, without redesign | Proven at scale; small single-server setup has no HA (workflows pause, nothing is lost); documented path to HA/multi-node | Scales only as far as the runner we write; production reliability depends on the paid Agent Server or our own build | Scales by adding worker processes on PostgreSQL — enough for HEALIX's size; HA control plane and advanced features are paid |
| **Node.js and PostgreSQL integration** | HEALIX is Node.js ESM with PostgreSQL only | Official TypeScript SDK (npm 1.28.0); PostgreSQL 12+ supported — two databases in the small deployment | TypeScript port (smaller than Python's); Postgres checkpointer package available | TypeScript-first SDK (npm 5.9.0); PostgreSQL is the only store — the most native match |
| **Open-source licensing** | Platform must be self-hostable without a commercial licence | MIT for server, UI, CLI and SDKs — no licence key | Library MIT; Agent Server is Elastic-2.0 (self-hosted production needs a licence key); LangSmith tracing is paid | Library MIT; Conductor and Enterprise Extensions proprietary and paid for cluster operations |
| **Infrastructure and operational complexity** | Small team; one Node process and one Postgres today | Medium: one server process + two Postgres databases + Web UI; backups, schema upgrades, monitoring | Low to medium: npm packages only, but we operate the worker, scheduler and retry machinery ourselves (or pay for Agent Server) | Lowest: library only, on the existing PostgreSQL; admin UI and cluster management need Conductor |
| **Integration with our existing HEALIX architecture** | Use existing modules, state machine, gates, ledger — not a rewrite | New service alongside; activities wrap existing functions (diagnose, Warden, Verifier, Herald, promote); ledger, gates and console stay | Would re-express pipeline and state machine as a graph; state duplicated in checkpoints; HEALIX modules become nodes | Least change: wrap existing functions as steps in the same process, same database — closest to how we work today |
| **Main advantages** | — | Most complete: real isolation, durable timers and signals, recovery, visibility; all MIT | Best ergonomics for agent reasoning graphs and human interrupts; very large Python community; MIT library | Simplest and cheapest; no new servers; incremental adoption; MIT; excellent Node + PostgreSQL fit |
| **Main limitations and risks** | — | Extra service to operate; small deployment has no HA; workflow determinism rules | Not an open-source platform by itself; no namespaces or queues; production server not OSS; smaller JS ecosystem | Younger, smaller project (~1.5k TS stars); logical isolation only; cluster recovery, UI and retention via proprietary Conductor |
| **Verdict for HEALIX** | — | **Recommended engine** | Optional leaf library inside one activity only — not the orchestrator | **Fallback engine** if no new service may be operated |

## 4. Scorecard

| Factor | Temporal OSS | LangGraph.js | DBOS Transact |
|---|---|---|---|
| Fit with HEALIX's Node.js + PostgreSQL stack | 4 | 4.5 | 5 |
| Durability, crash recovery and retries | 5 | 3 | 4.5 |
| Multi-swarm coordination and isolation | 5 | 3 | 3.5 |
| Human-in-the-loop approvals | 5 | 4.5 | 4.5 |
| Integration with the existing architecture | 3.5 | 3 | 4.5 |
| Operational simplicity | 3 | 3.5 | 5 |
| Licence and maturity | 5 | 4 | 4 |
| **Overall weighted score** | **4.46** | **3.65** | **4.26** |

**How to read it:** Scores are 1–5 (5 = best fit); the overall row is the weighted result of the full 11-criterion evaluation in the companion report. DBOS wins on "how little changes" and "fewest moving parts"; Temporal wins on everything HEALIX has identified as a gap (recovery, isolation, approvals, observability) and on being open-source end to end; LangGraph.js wins on agent-graph ergonomics but loses on being a complete runtime. Temporal's weighted lead survives because the gaps carry the most weight for HEALIX.

## 5. Recommendation

**Adopt Temporal OSS as HEALIX's durable orchestration engine and keep the existing domain core.** Specifically:

1. **Keep in HEALIX:** PostgreSQL ledger as the source of truth for incidents, steps, runs, approvals and deployments; the state machine and guards; Warden/Verifier gates; Agent Factory; Skills; the kill switch; the console and API.
2. **Move under Temporal:** timers (probe, log scan, autopilot), long-running incident workflows, worker/task execution, approvals that pause for days, retries and scheduling.
3. **Why not LangGraph.js as the platform:** its open-source form is not a complete orchestration system (no task queue, scheduler, worker leasing, namespaces or cluster recovery), and the production runtime is commercially licensed. It duplicates the state machine and ledger we already rely on. If a future use case needs agent-graph experiments, it can be used as a library inside one Temporal activity — never as a second orchestrator.
4. **When DBOS would be the right answer instead:** if the constraint is "no new service may be operated". In that case DBOS's MIT TypeScript library on the existing PostgreSQL is the cheapest credible path; accept a younger project, logical-only isolation and paid tooling for cluster operations.

**What it costs, honestly:** one additional service (small deployment: one server process, two PostgreSQL databases, one Web UI). In that small mode there is no high availability — if the server restarts, workflows pause and resume with nothing lost. The team learns a few new concepts (workflow vs activity, signals, retry policies). These are manageable and bounded by a phased, flag-controlled migration with a shadow-mode pilot, a parity check against current behaviour, and a rollback that is a configuration flip. The full phased plan, workflow catalogue and risk table are in the companion evaluation report.

**Decision asked of leadership:** approve the direction (Temporal OSS + retained core) and the next step — a short discovery phase (safety fixes, staging deployment, shadow pilot), with DBOS held as the approved fallback if the operating-model constraint changes.

## 6. Evidence and sources (checked 2026-12-26)

- **Temporal** — official docs, *Run a small self-hosted Temporal Service*: one Temporal Server process (Frontend, History, Matching and Worker services together), one PostgreSQL 12+ instance holding `temporal` and `temporal_visibility`, Web UI, schema tool; no HA in that setup, workflows pause if the server stops, SQLite/dev server not for production. https://docs.temporal.io/self-hosted-guide/small-deployment · Server and CLI MIT (`temporalio/temporal`), TypeScript SDK MIT (`temporalio/sdk-typescript`, npm `@temporalio/workflow` 1.28.0).
- **LangGraph** — official docs, JavaScript persistence: checkpointers persist thread state as checkpoints, stores hold long-term memory, checkpoints support human-in-the-loop, time travel and fault tolerance. https://docs.langchain.com/oss/javascript/langgraph/durable-execution · LangSmith Agent Server docs: workflow orchestration runtime with persistence, task queue, crons, human review and webhooks. https://docs.langchain.com/langsmith/agent-server · Licence: GitHub repo `langchain-ai/langgraphjs` MIT; PyPI `langgraph-api` 0.20.7 metadata licence **Elastic-2.0**; LangSmith pricing lists Agent Server and self-hosted/hybrid options under Enterprise. npm `@langchain/langgraph` 1.8.2, `@langchain/langgraph-checkpoint-postgres` 1.2.0.
- **DBOS** — official docs, Architecture: open-source library checkpoints workflows and steps to PostgreSQL, no separate orchestration server or infrastructure beyond Postgres, "production-ready on its own"; distributed apps should connect to DBOS Conductor for cluster-wide observability and automatic recovery; Enterprise Extensions add advanced features. https://docs.dbos.dev/architecture · GitHub `dbos-inc/dbos-transact-ts` MIT (~1.5k stars), npm `@dbos-inc/dbos-sdk` 5.9.0.
- GitHub star counts and package metadata read from the GitHub API, npm registry and PyPI on 2026-12-26; they change over time.

*Full analysis, 20-platform screening, capability matrix, target architecture and phased migration strategy:* `~/Desktop/HEALIX_2026-12-26/Reports/HEALIX-Orchestration-Platform-Evaluation-2026-12-26.pdf`
