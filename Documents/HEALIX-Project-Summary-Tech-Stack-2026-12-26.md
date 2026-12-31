# HEALIX – Self-Healing AI Swarm: Project Summary and Technology Stack

A complete summary of the project, followed by an introduction to the technology stack, including the final agent, model, database and deployment choices. Version 1, December 2026.

## Part 1 – Project summary

### 1. What the project is

HEALIX is a self-healing operations system. It watches the web services a team runs, notices failures and slowdowns, finds the likely cause in the source code, writes the smallest possible fix, proves that fix with the project's own tests, opens a pull request, rehearses the change on staging and — only after a person approves — promotes it to production. Every step, refusal and model call is written to an auditable ledger.

**Who it is for.** Engineering teams that operate Node.js services on PostgreSQL and do not have a 24/7 incident team — small product teams, agencies and internal platform groups. It is built around the languages and data store those teams already have: JavaScript on Node.js and one PostgreSQL database. Three real projects are connected today: the Orilee workspace, the OpenConnector gateway and HEALIX itself.

**The test every feature must pass.** A production service breaks at 2 a.m. By the time the team starts work, the cause is identified with evidence, the smallest fix is sitting in a pull request with a passing test run, a staging rehearsal has been measured, and one human decision is all that remains. If a feature does not move that sentence closer, it waits.

### 2. How it works

1. **Watch.** Sentinel probes every connected project's health endpoint and latency — every 60 seconds, with checks evaluated in a fixed order: status code, then expected text marker, then latency budget. SLO samples accumulate for the error-budget view. Where projects run on Linux, logs are scanned from the system journal with a saved cursor.
2. **Open one incident per problem.** A failure becomes an incident with a fingerprint (project id, fault kind, title). Repeated failures bump an occurrence count instead of creating new rows. Health faults are high severity (health failure → L1, latency → L2); log bursts are medium → L3; everything else is L4.
3. **Diagnose with evidence.** Cartographer maps the stack frame to a file, symbol and the commit that last changed it, and reports a confidence between 0.05 and 0.95. Low confidence is capped and ends as "needs human" rather than a guess.
4. **Propose the smallest fix.** Surgeon first tries a known-good recipe for the fault shape. Only if none exists does it ask the language model, which must answer with one exact line to find and one line to replace, validated against a fixed schema. No fix is invented without evidence.
5. **Gate it before anyone runs it.** Warden applies four blocking checks to every proposal: forbidden paths (sign-in, billing, migrations, secrets, tenancy and similar), secret patterns in added lines, dependency or lockfile edits, and a size limit of 40 changed lines in at most 3 files. It fails closed.
6. **Prove it.** Verifier clones the repository fresh, applies the one-line patch and runs the project's own test commands, each with a time limit. A project with no test command cannot get a pass.
7. **Open a pull request.** The GitHub client pushes a branch named for the incident and opens a pull request. Writing to the base branch is refused by an assertion, and the product has no merge capability at all.
8. **Rehearse on staging.** Herald copies the new build to the staging target after checking memory headroom, swaps it in, keeps the previous build, restarts the service through the project's own restart command (local supervisor or systemd), waits for a health gate of up to 25 seconds, replays a canary check, and rolls back to the previous build automatically if any step fails.
9. **Ask a person.** Production promotions for L1 and L2 incidents wait in the console for a named operator's approval. Lower-risk L3/L4 promotions may proceed automatically only when the project has explicitly opted in. With the orchestration update, approvals pause the workflow durably — for hours or days — and an approval that sits past its SLA escalates.
10. **Promote or roll back.** Promotion runs the same gates against the production target. A failure restores the previous build automatically, and the deployment row records exactly what happened.
11. **Remember everything.** Every action, refusal, prompt, response, token count, cost, deployment and outcome is a row in PostgreSQL — visible in the incident room and activity pages. Agents learn runbooks (skills) from solved cases, and the Agent Factory promotes or retires agents on measured accuracy.
12. **Stay in control.** One kill switch stops every write, deploy and tool action. Keys are scoped, tenant data is isolated, and the console shows each agent's work. A chat interface lets operators ask what is wrong and assign tasks; no model can bypass a gate.

### 3. Main capabilities

| Capability | What it gives the team |
|---|---|
| Continuous health and latency monitoring | Every connected project probed every 60 s; failures and slow checks open incidents, healthy checks close them |
| Log anomaly detection | Repeated log signatures from Linux journald become one deduplicated incident |
| Evidence-backed diagnosis | File, function, line and last-changed commit, with an honest confidence score |
| Smallest-possible fix proposals | One changed line in one file; recipe first, model second; schema-validated |
| Four blocking safety gates | Forbidden paths, secret patterns, dependency edits and size limits, all fail-closed |
| Independent verification | Fresh clone, patch applied, the project's own tests run; no tests means no pass |
| Pull-request automation | A reviewable branch and PR per incident; base branch refused; the system never merges |
| Staging rehearsal | Memory headroom check, previous-build swap, health gate, canary replay, automatic rollback |
| Human approvals and escalation | L1/L2 production changes wait for a person; durable waits and SLA escalation after the orchestration update |
| Learned runbooks and agent tiers | Skills move draft → tested → active; agents are promoted on measured accuracy and retired when they fall short |
| Complete audit ledger | Steps, refusals, prompts, tokens, cost, deployments and deliveries in one queryable place |
| Operator console and chat | 15 pages for incidents, approvals, tasks, staging, settings and activity; chat with five allowed actions |
| Scoped access and isolation | Hashed API keys with read/write/admin scopes, optional Basic auth, organisation-scoped data |
| Global kill switch | One setting halts all writes, deployments and agent tool actions |

### 4. What is in version 1 — and what waits for a need

| In version 1 | Later, when a named need appears |
|---|---|
| Single control plane on one Linux host: Node.js API, Temporal workers and PostgreSQL 19 | High availability: multi-node Temporal and a failover PostgreSQL, only when an SLA demands it |
| Durable orchestration on self-hosted Temporal: server, Web UI, two databases, schedules, signals and queries | Namespace-per-tenant isolation and larger Temporal clusters |
| One global worker pool, upgraded to Temporal task queues and per-swarm queues | Multiple independent swarms under a master orchestrator with quotas and per-swarm pause/kill |
| LLM Brain: one gateway for every agent, OpenCode Go subscription as the primary provider, Ollama for local development | A second paid model provider, and evaluation-driven prompt tuning |
| PostgreSQL ledger and code map as the only memory; search by SQL and symbols | Semantic memory with pgvector, only if recall beats SQL search |
| Nine seeded agents plus factory-created specialists, using recipes and one model gateway | External tool/agent protocols (MCP, A2A) and an optional agent SDK inside one activity |
| Structured logs, Prometheus metrics, OpenTelemetry traces, Grafana, Tempo, Temporal Web UI | A long-term log store (Loki) when log volume or compliance requires it |
| Pull request, staging rehearsal, approval and promotion pipeline with rollback | — |
| Console with login, sessions, API keys, SLA approvals, kill-switch control and accessibility | Single sign-on (OIDC), if more than two operators use the console |
| Native systemd deployment, GitHub Actions CI, runbooks, backups and restore drills | Kubernetes, infrastructure as code and object storage on a measured trigger |
| Warden, Verifier, approval gates, redaction, retention and audit ledger | Row-level database security and a dynamic secrets manager for regulated workloads |

### 5. Principles

- **People stay in control.** The system never merges a pull request and never promotes an L1 or L2 change to production without a person's approval. One kill switch stops every write path.
- **Deterministic gates, advisory AI.** Warden, the state machine, approvals and the kill switch are ordinary code with tests. A model may only propose inside a strict schema and limits; it never holds credentials and never makes the final decision.
- **Evidence for every claim.** A diagnosis with no stack frame, symbol or commit is not shown as fact. When the system is unsure, confidence is capped and the incident is escalated instead of guessed.
- **Original evidence is sacred.** Code and inputs are read-only truth. The fix is the smallest possible change, rebuilt from a clean tree. The ledger is append-only, and every model call is recorded with model, tokens and cost.
- **Private by default.** Provider keys and credentials live in environment or secret files, never in the database. Prompts are redacted before sending and stored, and retained for a fixed window. Models run through the one approved gateway (OpenCode Go) or locally with Ollama — nothing else.
- **Measured, not assumed.** Accuracy, cost and time-to-fix are scored on fixture incidents and acceptance tests. An agent earns a higher tier only on measured outcomes.
- **One path out.** Every fix leaves through the same workflow: Warden → Verifier → pull request → staging → approval → promotion → ledger. No script, timer or chat action can bypass it.
- **Nothing silent.** A failed step, refused transition, stopped budget, failed fetch or stuck workflow is visible with a next step. Unfinished work reaches a human through the `needs_human` state.
- **Boring infrastructure.** One language, one database, one orchestration engine, native systemd deployment. No container platform, message broker or agent framework unless a measured trigger appears.

### 6. Delivery plan

The plan is organised as 12 upgrade areas (36 updates) sized at about 66.5 engineer-days in total. It assumes one engineer familiar with the code, plus a second engineer for parallel streams during Phases 0–2. If a phase runs more than 50% over, the team stops and reviews.

| Phase | Weeks (two engineers) | Effort | Goal |
|---|---|---|---|
| 0. Harden and prepare | 0–2 | 11.5 days | Authentication enforced, secrets out of the database, one kill switch, migrations tracked, backups restoring, CI gates, logs and metrics live |
| 1. Durable orchestration and AI gateway | 2–6 | 29 days | HEALIX runs on Temporal in shadow mode, all agents use the LLM Brain, console login and API-key screens are live, parity proven |
| 2. Production cutover and operations | 6–10 | 26 days | Native production host live with runbooks, dashboards and alerts, evaluation harness in CI, load and chaos drills passed |
| 3. Multi-swarm scale | Quarter 2 onward, on trigger | — | Master and swarm coordinators, per-swarm queues, tenant namespaces or HA only when a written need exists |

Recomputed honestly: about 66.5 engineer-days in total — 54.5 days to production go-live and 12 days of operations completion after it. With two engineers that is roughly 8–10 working weeks to production cutover; with one engineer it is about 11 weeks to go-live and 13–14 weeks to finish the operations phase. There is no phase for multi-swarm coordination, semantic memory, Kubernetes or high availability: each needs a named need first.

### 7. Main risks and open items

| Risk or open item | Response |
|---|---|
| A confident but wrong diagnosis | Confidence floor per project; refuse when unsure; `needs_human` escalation; evidence ledger; evaluation harness before prompt or model changes |
| LLM provider outage or the OpenCode Go usage caps (5-hour, weekly, monthly) | Retries with backoff, circuit breaker, model tiers, deterministic recipe fallback, budget caps and a second provider as an option |
| Malformed or manipulated model output | Schema validation with one repair retry; recipes first; forbidden paths; no model in Warden, Verifier, approvals or the kill switch |
| Temporal small deployment has no high availability | Single host, alerting, backups of both Temporal databases and the ledger, restore drills; HA only when an SLA exists |
| One PostgreSQL server is a single point of failure | Managed PostgreSQL with point-in-time recovery or scheduled dumps plus write-ahead archiving; quarterly restore drill |
| Cross-tenant data leak | Mandatory authentication, a shared organisation-scoped query helper and cross-organisation tests on every route |
| Runaway model or API cost | Per-incident, per-task and per-day budgets, concurrency limit, circuit breaker, spend alerts from the ledger |
| An agent writes something it should not | Warden's four gates, diff size limit, no dependency edits, never merge, approvals and a single central kill switch |
| Native install drift between hosts | Versioned provisioning script and checked-in systemd unit files; infrastructure as code when a second host appears |
| Secrets leaking into prompts or logs | Redaction before send and storage, retention job, keys only in environment or secret files, debug logging off in production |
| Scope grows back into a giant platform | A trigger and a named need for every later feature; no feature starts because it is popular |

**Still open:** the production hosting target (recommended: one Linux host with managed PostgreSQL), the console authentication model (sessions now, OIDC later), the production model tiers and monthly budget from the OpenCode Go catalogue, whether a secondary provider is needed from day one, the availability target (SLA, RTO, RPO), when the first multiple-swarm requirement appears, and whether semantic memory ever justifies pgvector.

## Part 2 – Technology stack

### 8. Introduction to the stack

For this project the stack has to do something unusual: watch other people's production services, reason about a failure inside code it can read but never run, change exactly one line, prove the change with the owner's own tests, and then stop and ask a person before it goes anywhere near production. It also has to keep a complete, auditable record of every thought, gate and action — while running on one modest Linux host and one PostgreSQL database, with no container platform.

Nine goals shaped every choice:

1. **One language and one database.** Node.js 24 LTS with ES modules on the server, PostgreSQL 19 for records and workflow state. No second runtime, no second store.
2. **Deterministic by default.** Gates, the state machine, budgets, approvals and the kill switch are code and tests. AI proposes; code decides.
3. **Durable by default.** Temporal records every workflow step; a crashed worker resumes from history; timers last days; approvals wait durably.
4. **One door per dependency.** One LLM gateway, one GitHub client, one deployment module, one ledger. No feature calls a provider directly.
5. **Private and minimal secrets.** Keys live in environment or secret files, never in the database; prompts are redacted and retained briefly.
6. **Self-hosted without containers.** Native binaries under systemd on one Linux host; no Docker and no Compose.
7. **Observable.** Every incident is traceable by one id across logs, metrics and traces, with the ledger as the business truth.
8. **Measured, not assumed.** Unit, workflow, acceptance, evaluation, load and chaos tests gate changes in CI.
9. **Small numbers of moving parts.** No message broker, no Redis, no vector database, no agent framework, no microservices.

The stack is easiest to understand as nine layers.

| Layer | Job | Main technology |
|---|---|---|
| 1. Experience | What operators see and touch | Static console (15 HTML pages, vanilla JavaScript and CSS), REST API clients, chat console |
| 2. Signal intake | Bring failures in safely | Health probes and latency samples (Sentinel), journald log scan (Tracer), code indexer, incident fingerprints |
| 3. Application and orchestration | Decide what happens next | Node.js 24 ESM modular monolith (`server.mjs`); Temporal OSS with workflows, activities, schedules and workers; state machine |
| 4. AI model layer | Propose the smallest fix | LLM Brain adapter (OpenAI-compatible); OpenCode Go subscription as primary; Ollama local development; recipe library; schema validation |
| 5. Data and storage | Remember and prove | PostgreSQL 19 — product database `swarm_local` plus Temporal's `temporal` and `temporal_visibility`; migrations; backups |
| 6. Trust and operations | Keep it safe and honest | Scoped keys, tenant isolation, Warden gates, approvals, kill switch, append-only ledger, redaction, CI and evaluation, observability |
| 7. Pull requests | Turn a proposal into a reviewable change | GitHub API: branch, commit, pull request; base branch refused; never merged by the system |
| 8. Staging and production | Rehearse, roll back, promote | Herald deployer: build swap, restart, 25-second health gate, canary replay, automatic rollback, gated promotion |
| 9. Notifications and integrations | Tell people and reach other systems | Signed webhooks with a transactional outbox; notifications; connected projects' endpoints; alert channel |

### 9. Layer 1: the console and API experience

Operators work in a static console served by the same Node.js server as the API: 15 HTML pages with one stylesheet (`shell.css`) and one shared script (`app.js`), no single-page framework and no build step. Scripts and other tools use the REST API with scoped keys.

| Area | Technology | Notes |
|---|---|---|
| Console pages | Static HTML, CSS and vanilla JavaScript (15 pages) | Home, Projects, Project, Connect, Chats, Problems, Incidents, Incident room, Approvals, Tasks, Task, Activity, Staging, Settings, Agents |
| API | `node:http` JSON API, 46 literal and 13 regular-expression branches | Same server as the console; requests are authenticated before any handler runs |
| Authentication | Scoped `swk_` API keys (SHA-256 hashed, shown once) with read/write/admin scopes; optional HTTP Basic | Production update: fail-closed auth, console login and logout with HttpOnly session cookie, CSRF tokens, session expiry |
| API-key screens | Console settings area | Production update: create with scope picker, show value once, list prefixes, revoke, masked secret fields |
| Approvals and workflow views | Console approvals and incident pages | Production update: SLA countdown and escalation state, workflow phase, waiting-for-approval marker, kill-switch banner |
| Chat | Chat page against `/api/chat` | Any agent's persona can answer; five allowed actions: check everything, list problems, diagnose incident, assign task, create agent |
| Page behaviour | Shared `app.js` fetch helpers | Production update: honest loading, empty and error states on every page; responsive navigation; accessibility pass |
| Security | No secret ever reaches the browser | No provider key, GitHub token or database credential is present in any page or script; the server acts for the user and enforces scopes |

The console is deliberately plain: static pages load quickly and can be inspected by a person, and the same API is used by every page and by scripts. An operator can open the incident room and see exactly what an agent saw, what the model proposed, which gate blocked or allowed it, and what was deployed.

### 10. Layer 2: signal intake

Failures enter through three ordinary signals — a health check, a log stream, or a manual trigger — and become incidents with stable fingerprints.

| Source | Technology | Notes |
|---|---|---|
| Health and latency checks | Sentinel periodic probe; one HTTP request per check with an abort timeout (60 s cycle by default) | Checks are evaluated in order: status, then expected text marker, then latency budget; a failed probe is high severity |
| Latency samples and SLO | `slo_samples` table; SLO target setting (default 0.999) | Powers the error-budget JSON endpoint and latency incident levels |
| Logs | `journalctl` on Linux hosts with a saved cursor in `logs_cursor` | Tracer normalises volatile values, hashes a signature, and opens one L3 incident when the same signature repeats at least five times |
| Code index | Indexer walks the project checkout into `repo_files` and `symbols` | Re-indexed when stale (10-minute cadence); gives Cartographer the file, symbol and route map |
| Incident fingerprint | `sha1(project or slug, fault kind, title)`, unique per project | Repeats bump `occurrences`; one fault is one incident, never many |
| Triggers | Manual probe, log scan, index, diagnose, orchestrate and patch endpoints; opt-in autopilot | Production update moves probe, log scan, settle, reindex and autopilot to Temporal Schedules |

An incident is a contract: it has a level, a status, an occurrence count and an immutable step log from the first moment. Signals that cannot be fingerprinted or checked are not treated as facts.

### 11. Layer 3: application and orchestration

| Part | Technology | Job |
|---|---|---|
| Runtime | Node.js 24 LTS, ES modules, zero build step | Today one npm dependency (`pg`); the production update adds the official Temporal TypeScript SDK, `prom-client`, `pino`, `zod` and the OpenTelemetry SDK |
| API server | `src/server.mjs` (about 1,140 lines) | Serves the REST API and console on loopback; one file holds every route; 15 static pages |
| Orchestrator and state machine | `src/orchestrator.mjs`, `src/state.mjs` | Plans steps inside a 24-step ceiling; 8 states with guards (budget, actionable, gate cleared, tests green, human only); every refusal recorded |
| Repair pipeline | `src/pipeline.mjs` with `cartographer`, `surgeon`, `warden`, `verifier`, `github`, `herald` | Linear repair path from diagnosis to promotion; every step appends a ledger row |
| Worker pool | `src/worker.mjs` — `FOR UPDATE SKIP LOCKED` claim, 8 steps per task, heartbeat, 10-minute stale requeue | Runs agent tasks and delegation; production update replaces polling with Temporal `TaskWorkflow` and task queues |
| Temporal OSS | MIT licence; TypeScript SDK 1.28; small deployment: one server process, PostgreSQL (`temporal` + `temporal_visibility`), Web UI, schema tool | Durable workflow execution: history, replay after crash, retries, timers, signals, schedules and visibility; no high availability in the small mode |
| Workflows | `MasterOrchestratorWorkflow`, `SwarmCoordinatorWorkflow`, `IncidentWorkflow`, `TaskWorkflow` | One incident per workflow; approvals, cancellation and kill switch arrive as signals; console status comes from queries |
| Schedules | Temporal Schedules replace in-process timers | Probe every 60 s; log scan; settle after 15 quiet minutes; reindex every 10 min; autopilot every 15 min |
| Agent factory and skills | `src/factory.mjs`, `src/skills.mjs` | T0 probation → T1 at 70% accuracy with at least 10 correct → retired after 20 runs below 70%; spawn depth ≤ 2; skills draft → tested → active with rollback |
| Deployment shape | Native install under systemd on one Linux host: Node, PostgreSQL 19, Temporal binaries, monitoring; TLS reverse proxy in front | No containers; CI deploys by pulling the tagged commit, `npm ci --omit=dev`, and restarting units |

Each workflow step is an activity wrapping one existing module function (diagnose, propose, Warden, verify, open pull request, deploy staging, promote, rollback). If an activity fails it retries under its own policy; the workflow history shows exactly where the incident stopped and what runs next. The existing loops and timers stay behind an engine flag until shadow-mode parity is proven.

### 12. Layer 4: the AI model layer

The model layer is small on purpose: models propose text inside strict schemas; they never hold keys, never merge and never approve. Every model call passes through one gateway — the LLM Brain — which applies policy, validation, budgets and audit.

| Job | Model | Runtime | Notes |
|---|---|---|---|
| Patch proposal (`diagnosis.patch`) | Strong coding model from the OpenCode Go catalogue (for example Kimi K3.1 Pro, DeepSeek V4.1 Flash, Qwen3.8 Max, GLM-5.3) | OpenAI-compatible `/chat/completions` at opencode.ai | Temperature 0, max 1500 tokens, 60 s timeout; schema `patchProposal` (find / replace / explanation); recipe tried first |
| Worker step (`worker.think`) | Standard tier Go model | opencode.ai gateway | JSON action — delegate, report or none; max 700 tokens, 45 s timeout; 8 steps per task |
| Chat reply (`chat.reply`) | Fast tier Go model | opencode.ai gateway | 900 tokens, 20 s timeout; 5 allowed actions; history of last 14 messages |
| Classify and summarise (`log.classify`, `summary`) | Fast tier Go model (optional) | opencode.ai gateway | 300–400 tokens, 15–20 s; deterministic rules remain the fallback |
| Local development | Gemma 4 12B (`gemma4:12b`), with Qwen 3.5 9B as a lighter option | Ollama on the developer's Mac (M5, 16 GB) | Same OpenAI-compatible API; offline, no cost; never the production path |
| Known-shape fixes | Deterministic recipe library — no model | Code and database | First choice for every known fault; no tokens, no latency |
| Semantic memory (later) | pgvector 1.0 on PostgreSQL | Not in version 1 | Only if a measured recall need beats SQL and symbol search |

**One LLM Brain for every agent.** The Brain is one module with one call: `llm.ask({ purpose, agent, orgId, incidentId, messages, schema })`. Inside it: choose the tier from the purpose, redact and cap the prompt, check the budget, send with a per-purpose timeout, retry only 429/5xx/timeout with jittered backoff (two retries, honouring `Retry-After`), open a circuit breaker after five failures in 30 s, validate the reply against a schema and allow one repair retry, then write one `llm_calls` row and a trace span. Family of failures comes back typed: rate-limited, unavailable, timeout, invalid output, budget exceeded. The caller always has a deterministic fallback.

| Purpose | Used by | Tier | Deterministic fallback |
|---|---|---|---|
| `diagnosis.patch` | Surgeon | Strong | Recipe library, else `needs_human` |
| `worker.think` | Task workers and factory specialists | Standard | Rule-based step, no action |
| `chat.reply` | Chat personas | Fast | Rule-based intents |
| `log.classify` / `summary` | Tracer, Cartographer, Herald, Archivist (optional) | Fast | Existing rule functions |

**The agents.** Nine agents are seeded as rows with a role, a tier and a purpose; factory-created specialists inherit the same contract.

| Agent | Role | Tier | Job |
|---|---|---|---|
| Orchestrator | Lead | T2 | Plans steps, enforces the step budget and decides what runs next |
| Sentinel | Watchdog | T2 | Probes every project, opens and resolves incidents |
| Tracer | Forensics | T1 | Normalises logs, groups repeated signatures |
| Cartographer | Mapper | T1 | Maps a failure to file, function, line and commit |
| Surgeon | Fixer | T1 | Proposes the one-line patch (recipe or model) |
| Warden | Security | T1 | Applies the four blocking gates before verification |
| Verifier | Prover | T1 | Clones clean, applies the patch, runs the project's tests |
| Herald | Release | T1 | Deploys to staging, checks health, canary, rolls back, promotes |
| Archivist | Memory | T2 | Keeps the incident ledger (row only today, no separate module) |

**No model where code is safer.** Warden's gates, Verifier's pass/fail, approval decisions, the kill switch and the state machine never call the model. The Orchestrator's plan is deterministic; a model may only advise behind a flag. The chat interface may request five actions and nothing else; every action still runs through the same gates.

### 13. Layer 5: data and storage

| Store | Technology | Holds |
|---|---|---|
| Product records | PostgreSQL 19, database `swarm_local`, 26 tables | Projects, incidents, steps, approvals, agents, skills, runs, model calls, chats, tasks, deployments, keys, webhooks, settings |
| Workflow persistence | PostgreSQL databases `temporal` and `temporal_visibility` on the same cluster, separate roles | Workflow histories, timers, task queues, visibility records |
| Work queues and schedules | Temporal task queues and Schedules (legacy `tasks` table during transition) | Work distribution, retries, schedules; no Redis or broker needed |
| Code map and search | `repo_files`, `symbols`, `index_runs`; SQL search | File and symbol map, routes, subject-scoped lookups; keyword search only |
| Migrations | Numbered SQL files 001–013 plus a tracked `schema_migrations` runner | Repeatable schema installs in CI and production |
| Backups and recovery | Nightly dump plus write-ahead archiving or managed point-in-time recovery; off-host copy | Every database — product and both Temporal ones — with a tested restore drill |
| Audit and transcript | `incident_steps`, `runs`, `llm_calls`, `notifications`, `webhook_deliveries` | Every action, refusal, prompt, response, token, cost and delivery |
| Artifacts (later) | S3-compatible object storage, only on a trigger | Large files and evidence; not in version 1 |
| Vector memory (later) | pgvector 1.0 in the same database | Embeddings for skills and past incidents, only if needed |

The 26 product tables fall into six groups: tenancy and settings (orgs, api_keys, webhooks, webhook_deliveries, settings); projects and telemetry (subjects, slo_samples, log_signatures, logs_cursor, notifications); code map (repo_files, symbols, index_runs); incidents and delivery (incidents, incident_steps, deployments, approvals); agents and skills (agents, skills, skill_runs); work, runs and transcripts (runs, llm_calls, chats, tasks, task_steps, agent_messages).

One database for everything durable is a deliberate decision: the ledger, the workflow state and the operational records share one backup, one restore drill and one skill set. The ledger is the business truth; Temporal holds execution state; neither is allowed to be the only record of a business fact.

### 14. Layer 6: trust, operations and observability

**Access and isolation.** Scoped `swk_` API keys (SHA-256 hashed, shown once, read/write/admin scopes) authenticate scripts and the console; production runs fail-closed with a login/session flow and CSRF protection. Every query for tenant data goes through one organisation-scoped helper, and cross-organisation tests prove that one tenant cannot read another. Provider keys, the GitHub token and database credentials live in environment or secret files (SOPS-encrypted if stored in the repository), never in the `settings` table.

**Warden's four gates** (applied to every proposed patch, fail-closed):

| Gate | What it blocks |
|---|---|
| Forbidden paths | Sign-in, billing, migrations, secrets, permissions, tenancy and similar safety-critical files |
| Secret patterns | Tokens, keys, credentials or private material in added lines |
| Dependency and lockfile edits | Any change to package manifests or lockfiles |
| Size limit | More than 40 changed lines, or more than 3 files |

Plus two structural rules enforced in code: a patch may never target the base branch, and the product has no merge capability at all.

**Human control.** L1/L2 production promotion requires an approval row in PostgreSQL; the orchestration update makes that approval a durable signal to the waiting workflow, with an SLA timer that escalates. One kill switch (`settings.writes` and `SWARM_WRITES`) is checked at workflow gates and at the top of every side-effecting activity. Autopilot runs at most every 15 minutes, on at most 2 incidents, and only above the confidence floor.

**Audit, privacy and retention.** Every model call, step, refusal, deployment and webhook delivery is recorded in the ledger. Prompts are redacted before sending and before storage; a scheduled retention job removes rows past the window (default 30 days of log excerpts). The audit log is append-only through least-privilege database roles.

**Observability.** Structured JSON logs carry `request_id`, `org_id`, `incident_id` and `workflow_id`. Prometheus metrics (HTTP latency, incident counts, task-queue depth, model latency, tokens and cost) are exposed at `/metrics`; readiness checks verify the database; an external probe watches `/api/health`. OpenTelemetry traces span HTTP, PostgreSQL, and Temporal workflow/activity interceptors and land in Tempo. Grafana dashboards show API health, workflow outcomes, queue depth, model spend and incident time-to-repair; Alertmanager routes alerts (failed workflow, backlog, approval SLA breach, missed schedule, server or database down) to a named channel. The Temporal Web UI, reachable only on the private network, shows each workflow's history. The console incident room remains the business view.

**Quality.** Unit tests (`node:test`) cover every state transition, guard and Warden gate; the 7 acceptance scripts run in CI against a fresh database; Temporal workflow tests cover retries, approvals and the kill switch; a golden-incident evaluation harness scores diagnosis accuracy, gate precision, cost and time-to-repair; `k6` load tests and chaos drills (kill a worker, restart the server, restore the database) run on a schedule.

### 15. Layer 7: pull requests

| Part | Technology | Job |
|---|---|---|
| Repository access | GitHub REST API (`api.github.com`) with a scoped personal token or a GitHub App installation token | Reads the tree, creates refs, commits one file, opens a pull request |
| Branch | `swarm/incident-<first 8 chars of incident id>` | One branch per incident; deterministic and traceable |
| Change | One file, one line replaced by one line | Produced by Surgeon and already checked by Warden and Verifier in a clean clone |
| Base-branch safety | `assertNotBase` check before any commit | Writing to the default branch is refused in code |
| Merge policy | No merge API is called anywhere | The system stops at a reviewable pull request; a person merges |
| Record | Branch, commit and pull-request URL on the incident row | The incident room links straight to the review |

Pull requests are the blast-radius boundary. Even when every gate passes, the worst outcome of a mistaken proposal is a pull request a person can decline — not a change in production.

### 16. Layer 8: staging and production

| Part | Technology | Job |
|---|---|---|
| Deployer | Herald (`src/herald.mjs`) with a local supervisor (`supervisor.mjs`) or `systemctl` | Copies the build, checks headroom (`free -m`), swaps directories, restarts, verifies and rolls back |
| Build swap | New build in `.new`, previous kept in `.prev`, failures moved to `.failed` | Always keeps the previous version ready to restore |
| Restart | Local supervisor spawn or `sudo systemctl restart <unit>` | Runs the project's own start command; no custom container runtime |
| Health gate | Up to 25-second wait for the health endpoint | A build that does not become healthy is rolled back immediately |
| Canary replay | Replays the captured checks against the new deployment | Catches regressions the health endpoint misses |
| Rollback | Restores `.prev`, restarts, records `rolled_back` | Automatic on any failure, manual via the same path |
| Staging trigger | Subject `deploy` manifest plus environment toggle (`SWARM_AUTO_STAGE`) | Staging is automatic only when a project has configured a target |
| Production promotion | `promote()` requires staging status `deployed`, then runs the same gates against the production target | L1/L2 need an approval row; L3/L4 may auto-promote only when the project opts in |
| Record | `deployments` table — status, canary result, health time, error, environment | Every deployment is auditable and visible on the Staging page |

The rules that keep deployments from going wrong: the previous build is always kept and restored on failure; nothing is promoted unless staging reports `deployed`; L1/L2 promotions wait for a person; and the health gate and canary run on both staging and production.

### 17. Layer 9: notifications and integrations

| Part | Technology | Job |
|---|---|---|
| Webhooks | Signed HTTP POST (`x-swarm-signature: sha256=…`, HMAC over the raw body) with one retry and a `webhook_deliveries` log | External systems hear about incidents, patches and deployments; forged calls are rejected |
| Transactional outbox | `outbox` table written in the same transaction as the event; a worker delivers with retries and an idempotency key | A crash between the database write and the HTTP call cannot lose or duplicate a notification |
| Notifications | `notifications` table; one notification per fingerprint per 30 minutes | Operators are told without being spammed |
| Connected projects | HTTP health endpoints and, on Linux hosts, journald log access | The two inputs every incident starts from |
| Alert channel | Alertmanager webhook into the same notification path | Failed workflows, queues, schedules and approval SLA breaches reach a named channel |
| External agents and tools (later) | MCP and A2A adapters, only on a named need | Third-party tool servers or agents can be called through the Brain and workflow gates |

Every outbound message is signed, retried safely and recorded. A provider error is visible with a next step; nothing reports itself as delivered when it was not.

### 18. How the layers connect

```
Operator browser / API client / chat
   |  HTTPS (reverse proxy), login or scoped key
   v
API server (server.mjs)  <-->  PostgreSQL swarm_local (ledger, config, approvals)
   |  start / signal / query
   v
Temporal Service (small: 1 process + temporal + temporal_visibility + Web UI)
   |  Schedules: probe 60 s, log scan, reindex 10 m, autopilot 15 m
   v
Workers: workflows (MasterOrchestrator, SwarmCoordinator, Incident, Task)
   |
   v
Activities: Sentinel probe / Tracer logs -> Cartographer (code map + blame)
            -> Surgeon (recipe first, else LLM Brain -> OpenCode Go)
            -> Warden gates -> Verifier (clone + tests)
            -> GitHub branch + PR -> Herald staging (swap, health 25 s, canary, rollback)
            -> approval signal -> promote() -> production (systemd)
   |
   v
Ledger: incident_steps, runs, llm_calls, deployments, approvals (PostgreSQL)
   |
   v
Observability: JSON logs + Prometheus/Grafana + OTel traces (Tempo); Temporal Web UI
   |
   v
Alerts -> Alertmanager -> notification channel; webhooks -> outbox -> subscribers
```

### 19. Why this stack

| Decision | Reason |
|---|---|
| Node.js 24 ESM modular monolith | One language, one process class, zero build step and one runtime dependency today; no framework churn |
| PostgreSQL 19 for records and workflow state | One store, one backup, one skill; a first-class Temporal persistence store |
| Temporal OSS (MIT) for durable orchestration | Crash-safe replay, schedules, signals, task queues and approvals; the small deployment fits one host and the licence has no key |
| Deterministic gates plus advisory AI | Safety must be provable and testable; a model cannot be the last line of defence |
| One LLM Brain, one adapter | One policy for model tiers, budgets, retries, validation and audit; callers cannot drift |
| Recipe library before the model | Fast, free and testable for known fault shapes; the model earns its cost only on unseen shapes |
| OpenCode Go subscription for production, Ollama for development | A flat monthly subscription covers a catalogue of strong coding models with no per-token accounting surprises; local Gemma 4 makes development free and offline on the same API |
| No agent framework | HEALIX already has its agent model (rows, factory, skills); LangGraph, CrewAI, AutoGen and Mastra would duplicate the state machine and ledger, and some are Python-only |
| No containers | Native binaries under systemd on one Linux host are simpler and sufficient; containers were removed from the plan because they added an image pipeline with no current benefit |
| No message broker or Redis | Temporal is the queue, scheduler and message channel; PostgreSQL tables serve the console |
| Signed webhooks through an outbox | Reliable, tamper-evident delivery without another service |
| Pull requests only, never merge | The blast radius stops at a reviewable change a person accepts |
| Staging rehearsal with health gate, canary and rollback | A bad patch cannot reach production silently |
| Approvals for L1/L2 promotion | People make production decisions; the product automates the evidence, not the authority |
| Static console with no SPA framework | Fast, inspectable and long-lived; one small script and one stylesheet cover all 15 pages |
| pgvector only later | No semantic recall need is proven yet; SQL and symbol search cover today's jobs |

**Considered and set aside.** LangGraph.js and its Agent Server (MIT library, but the production server is Elastic-2.0 and needs a licence key; it is not a durable multi-swarm runtime); CrewAI, AutoGen/Microsoft Agent Framework, Mastra and OpenAI Agents SDK as the platform (agent frameworks that duplicate the state machine; some are Python-only); DBOS Transact (strong Postgres-only fallback, kept as the named alternative if a new service is refused, but younger with commercial Conductor tooling); Restate (BSL 1.1 — not open source); Inngest (SSPL-1.0) and Trigger.dev (heavy self-host); Kubernetes, service mesh and infrastructure as code (single-host scale does not justify them yet); Kafka, RabbitMQ, NATS and Redis (no streaming or cache need beyond Temporal and PostgreSQL); dedicated vector databases such as Qdrant, Weaviate or Pinecone (pgvector covers any future need on the same database); Elasticsearch, Datadog and Splunk (cost far above need; Prometheus, Grafana and Tempo cover it); HashiCorp Vault (environment files plus SOPS are enough for a small team); Airflow, Prefect and Prefect-like schedulers (batch data orchestration, not incident workflows); Temporal Cloud (self-hosted small deployment is documented and fits); low-code tools such as n8n, Dify and Flowise (not code-first; data boundaries); multi-region or active-active deployments (no written SLA requires them).

**Local models considered.** Large local models that do not fit a 16 GB Mac — Hermes 4.3 36B, Qwen 3.8 27B, Qwen 3.5 35B-A3B, GPT-OSS-20B — were set aside for local development; older Qwen2.5-Coder models were rejected because they write tool calls as plain text; and running local inference on the CPU-only production host was rejected in favour of the OpenCode Go gateway. Ollama with Gemma 4 12B, with Qwen 3.5 9B as the light alternative, is the development choice.

### 20. Still to verify

- **OpenCode Go models and limits.** Confirm which Go-covered model fills the strong, standard and fast tiers, how the 5-hour, weekly and monthly caps behave under load, and that privacy defaults (training-data providers blocked, Europe and United States regions) match company policy.
- **Temporal OSS on the target host.** Confirm the current server release and PostgreSQL schema, set `NUM_HISTORY_SHARDS=512` before the first start, time a schema upgrade, back up and restore both Temporal databases, and measure worker concurrency on the real hardware.
- **Hosting and recovery.** Decide managed PostgreSQL with point-in-time recovery versus self-managed PostgreSQL with `pgBackRest` or equivalent; measure restore time against the stated RTO; choose Caddy or Nginx for TLS termination.
- **Console authentication.** Decide whether sessions alone are sufficient for the first release or whether single sign-on is required; confirm the number of operators.
- **Costs and budget.** Set the monthly model budget per organisation once the Go tiers are chosen, and decide whether a secondary paid provider is needed from day one or only when the Go caps bite.
- **Multiple swarms.** When a real customer requires more than one independent swarm, confirm the allocation rules (per organisation, per project or per agent group) before building coordinators.
- **Semantic memory.** Verify whether pgvector is needed at all; only a measured recall benchmark that beats SQL and symbol search justifies it.
- **Model versions, provider rates, licences and limits change quickly.** Verify them at the time of each decision and test every model, prompt and gate against HEALIX's own fixture incidents.
