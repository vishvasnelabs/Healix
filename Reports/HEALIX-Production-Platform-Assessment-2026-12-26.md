# HEALIX — Production Platform Assessment

### Components, stack and phased roadmap for a scalable, production-ready multi-agent swarm platform

Prepared 2026-12-26 · Status: technical assessment only — no code modified · Companions: `HEALIX-Orchestration-Platform-Evaluation-2026-12-26.pdf` (full platform evaluation) · `HEALIX-Orchestration-Three-Options-Comparison-2026-12-26.pdf` (Temporal / LangGraph.js / DBOS comparison)

## 1. Executive summary

HEALIX today is a zero-build **Node.js 24 modular monolith** (28 ESM modules, one npm dependency `pg`, a ~1,140-line `server.mjs`) on **PostgreSQL 19**. It already has its own agent layer: nine seeded agents as database rows, an Orchestrator, a data-driven state machine with guards, an Agent Factory with promotion/retirement, learned skills, a patching pipeline behind Warden/Verifier gates, an approval table, a kill switch and a complete audit ledger (`incident_steps`, `runs`, `llm_calls`). The detect → diagnose → patch → verify → PR → stage loop works and is tested by seven acceptance scripts and a set of drills.

It is **not yet a production-ready swarm platform**. The gaps found in code: timers run in process memory with no overlap guard; a crash loses in-flight pipeline work and a stale task re-runs from step 1; there is one global worker pool and one global agent roster; org isolation is uneven; the LLM key is stored in the `settings` table; there is no Dockerfile, CI workflow, container image, metrics/tracing stack, structured logging, unit-test runner, retention/redaction code (despite the threat model claiming it), or scheduled backups.

**Recommendation in one sentence:** keep the monolith and the HEALIX agent layer, add a deliberately **small** set of infrastructure — **Temporal OSS** for durable orchestration, **PostgreSQL** for everything persistent, a **thin in-repo LLM adapter** (opencode.ai as the current provider), **Docker + GitHub Actions** for delivery, **OpenTelemetry + Prometheus + Grafana** for visibility, and a **test pyramid with an agent-evaluation harness** — and defer Kubernetes, brokers, Redis, vector databases and external agent frameworks until a named trigger fires.

### 1.1 The recommended stack at a glance

| Layer | Now (weeks 0–6) | Next (weeks 6–16) | Later (only on a named trigger) |
|---|---|---|---|
| Runtime & backend | Node.js 24 LTS ESM; modular monolith split into `api` and `worker` entry points | Request validation (zod), rate limiting, OpenAPI contract | TypeScript/JSDoc hardening if the team wants it |
| Agent orchestration | HEALIX Orchestrator, state machine, factory and skills stay (domain policy) | **Temporal OSS** small deployment: workflows, activities, Schedules, signals, queries | Multi-swarm coordinators, namespace per tenant, HA cluster |
| Agent development | Existing nine agents + modules | Typed tool/activity contracts, prompt registry, eval harness | Optional leaf agent SDK, MCP/A2A adapters |
| LLM infrastructure | In-repo OpenAI-compatible adapter; opencode.ai gateway as today; deterministic recipe fallback kept | Model tiers (strong for diagnosis, small for chat/workers), schema validation, second-provider fallback | LiteLLM-type gateway only if >2 providers or per-tenant budgets |
| Database & storage | PostgreSQL 19; migration runner; scheduled backups | Same cluster hosts Temporal databases; retention jobs | pgvector (semantic memory), S3-compatible artifact store |
| Communication | Postgres tables (`agent_messages`, `tasks`, `notifications`) as records | Temporal signals/updates/queries + task queues; outbox for webhooks | External A2A agents only |
| Infrastructure | Dockerfile, Compose, TLS reverse proxy, one Linux host, GitHub Actions CI | Staging + production separation, private Temporal UI | Kubernetes, IaC (Terraform/Ansible), multi-node |
| Monitoring | Structured JSON logs; Prometheus `/metrics`; uptime probe; Temporal Web UI | OpenTelemetry traces (HTTP, `pg`, Temporal interceptors), Grafana dashboards, Alertmanager, Tempo | Loki log store, long-term retention |
| Security | Mandatory auth; secrets out of the DB (env/SOPS); org filters + tests; one central kill switch | Prompt redaction + retention; supply-chain scanning; rate limits | Vault-style secret manager, RLS, WAF |
| Reliability | Retries/backoff/attempt caps; idempotency keys; backups + restore drill | Temporal workflows, approval SLA timers, DLQ view | HA Temporal + HA Postgres |
| Testing | `node:test` unit tests + existing acceptance scripts in CI | Temporal workflow tests, mocked-LLM integration tests, agent evaluation harness | Load/chaos testing at scale |

### 1.2 Five decisions that shape everything else

1. **Temporal is the only orchestration engine.** The existing Orchestrator/state machine become the domain logic that Temporal workflows call; no second orchestrator and no Python agent framework in the critical path.
2. **PostgreSQL is the only datastore.** Ledger, Temporal state, queues-after-checkpoint, memory and (later) vectors all live in the same Postgres family. No Redis, Kafka or vector database until a measured trigger.
3. **All LLM access goes through one adapter module**; the provider key moves out of the settings table into the environment/secret store, and model choice is configuration per purpose, not a hard-coded default.
4. **One host, containers, a TLS proxy and GitHub Actions** is the production platform for now. Kubernetes is a scale-out decision with a trigger, not a starting point.
5. **"Production-ready" is proven by tests and drills**, not by a deployment: unit tests for policy, workflow tests for orchestration, acceptance tests for behaviour, an eval harness for agents, and a practised restore.

## 2. How this assessment was made

- **Evidence base:** the HEALIX snapshot (`Code/swarm`) inspected directly — module inventory, `package.json`, `server.mjs` (auth order, `/api/metrics`, LLM call sites, SIGTERM handler), `surgeon.mjs` and `worker.mjs` LLM calls, environment variables, schema/migrations (13, no `schema_migrations` table), `docs/THREAT-MODEL.md`, `scripts/acceptance-*.mjs`. Facts are listed in Appendix A. Official documentation and package registries were checked on 2026-12-26 (Appendix B).
- **"When" scale:** **Now** = Phase 0, before calling anything production-ready (≈ weeks 0–2); **Next** = Phases 1–2, during orchestration migration and hardening (≈ weeks 2–10); **Later** = Phase 3 or only when a named trigger fires.
- **Rule applied:** a component is recommended only if it closes a named gap or satisfies a named requirement. "Popular" is not a reason. The final column of every table records whether HEALIX already provides the function, so nothing is bought twice.

## 3. Baseline: what HEALIX has, what it lacks

| Area | What exists today (code evidence) | Gap that matters |
|---|---|---|
| Orchestration | `orchestrator.mjs` plan/run with a 24-step ceiling; `state.mjs` 8 states + guards; `autopilot.mjs` opt-in timer | Timers and in-flight steps are not durable; one global run loop; no master/swarm coordination |
| Agent development | 9 agents as rows; tiers T0→T1→retired; `skills.mjs` runbooks; factory spawn depth ≤2 | No typed tool contracts, no prompt versioning, no evaluation harness |
| LLM | Direct `fetch` to an OpenAI-compatible `/chat/completions` in four places (`surgeon.mjs`, `worker.mjs`, chat, settings test); `x-opencode-session` header when the URL is opencode.ai; default model `hy4-flash-free` | Duplicated logic; no retries/fallback/schema validation/cost cap; key persisted in `settings` table |
| Backend | `server.mjs` on `node:http`, 46 literal + 13 regex branches, 15 static pages; SIGTERM closes server + pool | No validation library, rate limits, security headers; workers and timers share the API process; `/api/health` does not check dependencies |
| Database | PostgreSQL 19, 26 tables, 13 SQL migrations, pool max 4, 5 s statement timeout | Migrations untracked (no `schema_migrations`); no in-repo scheduled backups/retention; no vector capability (not yet needed) |
| Communication | `tasks` claimed with `FOR UPDATE SKIP LOCKED`; `agent_messages`; `notifications`; HMAC webhooks with 1 retry | No durable signal/command channel; webhook delivery is not transactional (no outbox) |
| Infrastructure | `Code/start-healix.sh` launcher (Postgres + Node); no Dockerfile, no Compose, no CI workflow, no registry | Environment reproduction relies on a host script; no automated build/test/deploy |
| Monitoring | `/api/metrics` returns JSON SLO/error-budget data; ledger tables + console incident/activity pages | No Prometheus metrics, no traces, no structured logs with correlation IDs, no alerting |
| Security | Optional HTTP Basic; `swk_` keys sha256-hashed with read/write/admin scopes; optional `SWARM_REQUIRE_AUTH`; Warden gates; HMAC webhooks; kill switch; partial `org_id` filters | Console open when creds unset; uneven tenant filters; no rate limit/sessions; key in DB; no redaction/retention implementation |
| Reliability | Fingerprinted incidents with occurrence counts; stale task requeue after 10 min; `needs_human` state; approvals table | No per-step checkpointing, attempt caps or backoff; kill switch bypassed by `patchIncident()`/direct patch route; small Temporal deployment has no HA |
| Testing | 7 acceptance scripts + `src/drills.mjs` scenarios; manual browser QA | No unit-test runner, no workflow tests, no CI gate, no agent evaluation set, no load tests |

## 4. Component assessment by area

Each row answers the five requested questions: **what it does → why HEALIX needs it → how it integrates → essential now or later → whether HEALIX already provides it.**

### A. Agent orchestration

| Component | What it does | Why HEALIX needs it | How it integrates | When | Already in HEALIX? |
|---|---|---|---|---|---|
| **Temporal OSS** (server + Web UI, small deployment: 1 server process, PostgreSQL 12+ with `temporal` + `temporal_visibility`, UI) | Durable workflow engine: records every decision and activity; replays after crashes; retries; timers | Closes crash recovery, durable approvals, schedules and multi-swarm coordination; MIT end to end | Separate service on the same host; two extra databases; API and workers reach it as a client | **Now** | Partial — Orchestrator + state machine + timer loops (in-memory, single process) |
| **Temporal TypeScript SDK** (`@temporalio/*`, 1.28.0) | Workflows, activities, workers, client in TypeScript | Keeps HEALIX in Node/TS; no second language runtime | Worker entry point imports existing modules and wraps them as activities | **Now** | Partial — existing pipeline functions become activities |
| **Temporal Schedules** | Cron/interval triggers with durable history | Replaces `setInterval` probes, log scans, settle and autopilot ticks | One schedule per job; calls a workflow that runs the existing function as an activity | **Now** (Phase 1) | Partial — `SWARM_EVERY_MS` timers in `server.mjs` |
| **Signals, updates, queries** | Durable messages into and out of running workflows | Approval decisions, kill switch, live status for the console | Approval API and kill-switch endpoint send signals/updates; console queries status | **Now** (Phase 1) | Partial — approvals row + polling; no paused run |
| **HEALIX Orchestrator + State machine** (retain) | Plans steps, enforces budget and guards, records refusals | Encodes HEALIX-specific policy that no framework provides | Pure domain module called by workflow code; states and guards stay in `state.mjs` | **Now** (keep) | **Yes** |
| **Agent frameworks** (LangGraph.js, CrewAI, Microsoft Agent Framework, OpenAI Agents SDK) | Agent-graph abstractions, tool loops, memory | Only if HEALIX lacked an agent layer — it does not | Would duplicate the state machine and ledger; at most a library inside one activity later | Later (optional leaf only) | Partial — HEALIX already has its own agent model |
| **DBOS Transact** | MIT TypeScript library; Postgres checkpoints; no server | Fallback engine if policy forbids running a new service | Would run inside the same process instead of Temporal | Only as fallback (not together) | No |

### B. Agent development

| Component | What it does | Why HEALIX needs it | How it integrates | When | Already in HEALIX? |
|---|---|---|---|---|---|
| **HEALIX agent model** (agents rows, tiers, factory, skills) — retain | Defines specialists, probation/promotion/retirement, runbooks | This is the product's domain model; keep it | Activities read `agents`/`skills`; factory logic becomes an activity | **Now** (keep) | **Yes** |
| **Typed tool/activity contracts** (zod schemas per tool input/output) | Validates agent tool calls and activity payloads at runtime | LLM JSON is untrusted; malformed arguments cause silent wrong actions | A contract table/module per activity; workflows and handlers validate at boundaries | **Now** (with Phase 1) | Partial — ad hoc parsing, one `validate()` helper |
| **Prompt + agent-spec registry** | Versioned prompt templates and agent instructions | Today prompts are inline strings; no way to compare versions or roll back | Templates live in repo/database; `llm_calls` records the version used | Next | Partial — prompts inline; `llm_calls` stores verbatim text |
| **Agent evaluation harness** | Golden incidents → expected diagnosis/patch/outcome, scored automatically | Needed to change prompts/models/agents safely | Fixture repos + recorded LLM responses; runs in CI; scores in a report table | Next | Partial — acceptance scripts only |
| **MCP / A2A adapters** | Standard protocols for external tools and external agents | Only when HEALIX must call third-party tools or collaborate with external agents | A thin adapter layer called by activities | Later (only on a concrete requirement) | No |
| **OpenAI Agents SDK (TS)** | Handoffs, guardrails, sessions, agent loop | Optional ergonomics for a future agent loop inside one activity | Loaded only inside a single Temporal activity | Later | No — own agent loop exists |

### C. LLM infrastructure

| Component | What it does | Why HEALIX needs it | How it integrates | When | Already in HEALIX? |
|---|---|---|---|---|---|
| **In-repo LLM adapter** (one module) | Single client for chat/completions: URL, key, model, timeouts, retries, token accounting, JSON validation | Four duplicated `fetch` call sites today; inconsistent behaviour and no cost control | `surgeon.mjs`, `worker.mjs`, chat and settings-test call the adapter; records every call in `llm_calls` | **Now** | Partial — direct fetch in 4 places |
| **opencode.ai gateway** (current provider) | OpenAI-compatible inference gateway (`/chat/completions`); routes sessions via `x-opencode-session` | Already HEALIX's provider; free default model makes development cheap | Adapter keeps the session header only when the host contains `opencode.ai`; key from env | **Now** (keep, abstract) | **Yes** — code already sends the header |
| **Model tiering / routing** | Strong model for diagnosis/patch proposals; small/cheap model for chat and worker steps; recipes as the deterministic first choice | Controls cost and latency; diagnosis quality matters more than chat | Per-purpose model settings (`diagnosis`, `chat`, `worker`) in config, not a single global default | **Now** (Phase 1) | Partial — one `SWARM_LLM_MODEL`, default `hy4-flash-free` |
| **Structured-output validation** | Rejects/repairs non-conforming LLM JSON before use | A malformed patch or chat action must never reach a tool | Adapter validates against zod schema; one repair retry, then fail the step | **Now** | Partial — parsing code per call site |
| **Deterministic recipe fallback** (retain) | Known fault shapes map to safe recipes without a model | Works with no LLM configured; first line of safety | `surgeon.mjs` tries recipes before the model | **Now** (keep) | **Yes** |
| **Second-provider fallback / circuit breaker** | Fails over to another OpenAI-compatible endpoint when the primary errors or times out | Removes single-provider dependency for a 24/7 repair loop | Adapter config; circuit opens after N failures; incident step records the provider | Next | No |
| **LiteLLM-type gateway appliance** | Central proxy with budgets, keys, routing across many providers | Only worth it beyond two providers or per-tenant budgets | Would sit in front of the adapter endpoint | Later (only on trigger) | No |
| **OpenCode coding agent (CLI/desktop)** | Open-source AI coding agent (by Anomaly) for developers | Useful for development; **not** a runtime dependency | Developer workstation tool only; never part of the production stack | Not in production | No — only the opencode.ai inference endpoint is used |
| **Embeddings + pgvector** | Vector similarity inside PostgreSQL (`pgvector` 1.0, PG 15–19) | Only when semantic recall (skills, past incidents) beats existing SQL/symbol search | Same Postgres, a migration + embedding column | Later (only on trigger) | No — no embedding/vector code exists |

### D. Backend and service architecture

| Component | What it does | Why HEALIX needs it | How it integrates | When | Already in HEALIX? |
|---|---|---|---|---|---|
| **Node.js 24 LTS runtime** (ESM, no build) | Runs API, console and workers | Current, supported to April 2028; zero build step is a strength | Keep; Node 26 LTS is available when dependencies are ready | **Now** (keep) | **Yes** |
| **Two entry points: `api` + `worker`** | Separates request handling from long-running workflow execution | Today one process runs HTTP, timers, workers and autopilot; a restart kills everything | `server.mjs` keeps API/console + Temporal client; a new worker script registers workflows/activities | **Now** (Phase 1) | Partial — single process boots all loops |
| **Request validation (zod 4)** | Schema-validates API bodies and params | One `validate()` helper today; malformed input reaches SQL | Wrap route handlers; one error envelope | **Now** | Partial |
| **Rate limiting + security headers** | Caps abuse and protects the console/API | No rate limiting or security headers exist | Small middleware in `server.mjs`; proxy adds TLS/HSTS | **Now** | No |
| **Graceful shutdown + dependency health** | Drains in-flight requests, closes pool; `/api/health` also checks DB/Temporal | SIGTERM handler exists but only closes server/pool; health is static | Extend SIGTERM; add `/ready` with checks | **Now** | Partial |
| **OpenAPI/interface contract** | Documents the ~60 API branches for clients and tests | 15 pages + scripts depend on it; changes are risky | Generated/hand-written spec checked in CI | Next | Partial — README list |
| **Reverse proxy (Caddy or Nginx) + TLS** | Terminates HTTPS, sets headers, fronts API and (private) Temporal UI | Console binds loopback today; production needs 443 | One proxy service in Compose; Temporal UI restricted to private network/VPN | **Now** | No |
| **Prompt/response logging policy** | Redacts secrets/PII before LLM calls and retains logs for a fixed window | Threat model claims it; code has none; prompts are stored verbatim | Redaction inside LLM adapter; retention job on `llm_calls`/`incident_steps` | **Now** (redaction) / Next (retention) | No |
| **Microservices, GraphQL, service mesh** | Alternative architecture styles | Not needed at HEALIX's scale; add complexity | — | Not recommended | — |

### E. Database and storage

| Component | What it does | Why HEALIX needs it | How it integrates | When | Already in HEALIX? |
|---|---|---|---|---|---|
| **PostgreSQL 19** (keep) | System of record + Temporal persistence | Single store class = one backup/restore story, one skill set | `swarm_local` for product data; `temporal` + `temporal_visibility` for Temporal, same cluster (separate roles) | **Now** | **Yes** |
| **Migration runner + `schema_migrations` table** | Tracks and applies numbered SQL migrations | 13 migrations applied by hand; no record of what ran | A small script + SQL table; CI applies to a fresh database on every build | **Now** | Partial — SQL files exist, tracking does not |
| **Backups, PITR and restore drill** | Scheduled dumps + WAL archiving; tested restore | Ledger loss or corruption would erase the audit history | Nightly dump + continuous archiving (pgBackRest or managed Postgres); documented restore runbook; quarterly drill | **Now** | Partial — only a drill script, no scheduled job |
| **Retention and partitioning** | Bounds growth of `slo_samples`, `llm_calls`, `incident_steps`, `runs` | Unbounded ledgers slow queries and backups; compliance wants a retention rule | Scheduled delete/partition job in the worker; configurable windows | Next | No |
| **pgvector 1.0 (semantic memory)** | Vector similarity search inside Postgres | Only if skills/past incidents need semantic recall beyond SQL and symbol search | Same database, an embedding column; one migration | Later (only on trigger) | No — no vector use today |
| **Object storage (S3-compatible)** | Stores large artifacts (logs, patch bundles, evidence) | Local disk is fine now; artifacts outgrow the host later | Activity writes to bucket; DB keeps references | Later (only on trigger) | No |
| **Redis** | Cache, ephemeral queue, session store | Not needed: Temporal removes the queue; Postgres handles sessions/limits at this scale | — | Not recommended now | No |
| **Separate vector DB / warehouse (Qdrant, ClickHouse, etc.)** | Specialised search or analytics stores | Premature for HEALIX's volume | — | Not recommended now | No |

### F. Communication and events

| Component | What it does | Why HEALIX needs it | How it integrates | When | Already in HEALIX? |
|---|---|---|---|---|---|
| **Temporal signals, updates and queries** | Durable agent-to-agent and human-to-workflow messaging | Approval decisions must not be lost; tasks need cancel/status | Approval endpoints signal `IncidentWorkflow`; worker/task workflows use child workflows | **Now** (Phase 1) | Partial — rows and direct function calls |
| **Temporal task queues** | Durable work distribution with concurrency limits | Replaces single in-process worker claim loop | Worker processes poll queues; per-role and per-swarm queues later | **Now** (Phase 1) | Partial — `worker.mjs` claim loop |
| **Existing tables as record** (`agent_messages`, `tasks`, `task_steps`, `notifications`) | Audit and UI history of delegation | Console pages read them; audits expect them | Workers keep writing rows inside activities | **Now** (keep) | **Yes** |
| **Transactional outbox for webhooks** | Writes delivery row in same DB transaction as the event; a worker delivers with retries | Today a crash between DB write and HTTP POST loses the webhook | Outbox table + delivery activity with idempotency key and HMAC signature | Next (Phase 2) | Partial — `webhooks.mjs` + 1 retry |
| **Broker (Kafka, RabbitMQ, NATS)** | Event streaming between services/teams | No cross-service event fan-out exists at this scale | — | Not recommended now | No |
| **A2A / MCP** | External agent and tool interoperability protocols | Only when third-party agents/tools join | Adapter activities | Later (only on trigger) | No |

### G. Infrastructure and deployment

| Component | What it does | Why HEALIX needs it | How it integrates | When | Already in HEALIX? |
|---|---|---|---|---|---|
| **Dockerfile for HEALIX** (non-root, pinned base, one image for API + worker entry points) | Reproducible runtime image | Today the app depends on a Mac-hosted cluster and a local shell script | Multi-stage image; `docker compose` runs Postgres + app + worker; same image, different command | **Now** | No |
| **Docker Compose** (dev/staging/prod single host) | Declarative multi-container runtime | Gives a single documented way to run API, worker, Postgres, Temporal, proxy | `compose.yml` per environment; volumes for Postgres; healthchecks | **Now** | Partial — `start-healix.sh` |
| **GitHub Actions CI/CD + GHCR** | Lint, unit tests, acceptance tests, build image, run migrations, deploy | No CI exists; every change is manual and unverified | Workflow triggers on PR; ephemeral Postgres service container; tags image; deploy job via SSH/systemd | **Now** | No |
| **Single Linux host + systemd** | Runs Compose stack, restarts services, boots on reboot | Matches team size and the documented canonical host pattern; simplest production | `docker compose up -d` unit; proxy and firewall; off-box backups | **Now** | Partial — existing host + `start-healix.sh` |
| **Separate environments (dev/staging/prod)** | Isolated DBs, Temporal namespaces and API keys | Prevents staging patches from touching production data | One namespace per env; config by env file | **Now** (Phase 1) | No |
| **Kubernetes** | Container orchestration, autoscaling, HA scheduling | Only justified with multi-node requirements, autoscaling, or a platform team | Would wrap the same images later; not now | Later (trigger: >1 app node, HA requirement, or K8s already operated) | No |
| **Terraform / Ansible (IaC)** | Reproducible host and network definition | Valuable once the host shape settles (Phase 2–3) | Small Ansible playbook is enough first | Later | No |

### H. Monitoring and observability

| Component | What it does | Why HEALIX needs it | How it integrates | When | Already in HEALIX? |
|---|---|---|---|---|---|
| **Structured JSON logs** (pino or equivalent) with `request_id`, `incident_id`, `workflow_id`, `org_id` | Machine-readable logs that correlate across API, worker and Temporal | Today only `console.log`/`console.error` strings; incidents span processes | One logger module used by server and workers; OTel log correlation | **Now** | Partial — free-text logs |
| **Prometheus metrics endpoint** (`prom-client`, 15.x) | Exposes counters/histograms: HTTP latency, workflow outcomes, queue depth, LLM latency/tokens/cost, incident MTTR | `/api/metrics` returns JSON SLO data; no time series or alerts | New `/metrics` endpoint in API + SDK metrics from workers | **Now** (basic) / Next (full) | Partial — JSON SLO endpoint only |
| **OpenTelemetry SDK 3.x + auto-instrumentation** | Distributed traces for HTTP, SQL (`pg`), fetch and activities | Incidents cross processes (API → workflow → worker → LLM → GitHub → deploy); debugging needs a trace | `instrumentation.mjs` loaded first in both entry points; OTLP export | Next (Phase 1–2) | No — ledger rows only |
| **Temporal OTel interceptors** (`@temporalio/interceptors-opentelemetry-v2`) + SDK metrics | Traces and metrics for workflow and activity execution | Connects Temporal execution history to application traces | Registered on the Temporal client/worker | Next | No |
| **Prometheus + Grafana + Alertmanager** | Metrics store, dashboards, alert routing | Operators need one screen: healthy? incidents? queue? cost? | One instance each in Compose; dashboards as code; alert to the existing notification channel | Next (Phase 2) | No |
| **Trace store: Tempo (or Jaeger)** | Stores and searches traces | Needed to see a slow or failed incident end-to-end | OTLP receiver next to OTel Collector | Next (Phase 2) | No |
| **Log store: Loki** | Indexed log search and retention | Useful once multiple hosts/processes; journald + files may suffice on one host | Grafana datasource; OTel Collector log pipeline | Later | No |
| **External uptime probe** on `/api/health` | Detects downtime from outside the host | A dead host cannot alert itself | Uptime service or second host; fires to alert channel | **Now** | Partial — health endpoint exists |
| **Existing ledger + Temporal Web UI** (retain) | Business audit trail and execution history UI | Incident room and activity pages are already the business view; Temporal UI shows stuck workflows | Temporal UI bound to private network; ledger unchanged | **Now** (keep) | **Yes** — ledger; Temporal UI comes with Temporal |
| **SaaS observability (Datadog, New Relic, ELK, Splunk)** | Hosted agents/metrics/logs | Cost and data-egress complexity exceed need at this scale | — | Not recommended now | No |

### I. Security

| Component | What it does | Why HEALIX needs it | How it integrates | When | Already in HEALIX? |
|---|---|---|---|---|---|
| **Mandatory authentication in production** (`SWARM_REQUIRE_AUTH=1`, real API keys or sessions over TLS) | Prevents unauthenticated console/API use | Today console is open when `SWARM_UI_USER/PASS` are unset | Env flag enforced at boot in production; rotate keys; session cookie or Basic over TLS | **Now** | Partial — optional Basic + API key scopes |
| **Secrets management** (env files with restricted perms → SOPS+age in the repo) | Keeps LLM, GitHub and DB credentials out of the database and logs | LLM key is currently saved into `settings`; GitHub token/PAT in env | Move to env/secret file; settings UI only stores masked reference; rotation runbook | **Now** | Partial — env vars exist, settings stores key |
| **Private networking + TLS** | Only the proxy is public; Temporal UI, Postgres and workers stay private | Temporal adds an admin UI and a second database; must not be exposed | Compose networks + firewall; Caddy/Nginx TLS; mTLS optional later | **Now** | Partial — loopback bind |
| **Tenant isolation (org filters everywhere + tests)** | Every query is org-scoped; tests prove no cross-org read | Threat model lists uneven org filters as residual risk | Shared `q()` helper enforces org context; contract tests per endpoint | **Now** | Partial — filters on main endpoints |
| **Agent permission model** (Warden gates, tool allow-lists, per-activity capability checks, spawn depth) | Limits what an agent can do or call | LLM output is untrusted; agents can trigger PRs and deploys indirectly | Keep Warden/Verifier as activity gates; each activity declares read/write capability | **Now** (keep + extend) | Partial — Warden, skills, factory depth |
| **Central kill switch (`assertWrites`)** | One check that halts all writes and side effects | Pipeline's direct patch route bypasses today's check | Called in workflow gates and first line of every side-effecting activity | **Now** | Partial — orchestrator + autopilot only |
| **Prompt/response redaction + retention** | Masks secrets/PII before LLM calls; deletes old `llm_calls` | Threat model claims it; code has none | Adapter redaction; retention job | **Now** / Next | No |
| **Rate limiting and abuse controls** | Caps requests per key/IP, body size, login attempts | No rate limiting exists; keys are bearer tokens | Middleware in API + proxy limits | **Now** | No |
| **Supply-chain hygiene** (lockfile audit, Dependabot/Renovate, pinned base images, non-root container, `npm audit` in CI) | Prevents vulnerable dependencies and container escapes | Zero build has one dependency — easy to keep clean; container adds surface | CI steps; image build flags | **Now** | No |
| **Immutable audit log** | Append-only ledger (revoke UPDATE/DELETE via role privileges) | Audit trail must be trustworthy | Dedicated DB role for the app (INSERT/SELECT on ledger tables); nightly export | Next | Partial — `incident_steps` rows |
| **Vault, RLS, WAF** | Enterprise secret store, row-level security, web firewall | Beyond current need and team size | Revisit with multi-tenant customers | Later (only on trigger) | No |

### J. Reliability

| Component | What it does | Why HEALIX needs it | How it integrates | When | Already in HEALIX? |
|---|---|---|---|---|---|
| **Temporal retries, timeouts, heartbeats** | Per-activity retry policies, start-to-close timeouts, heartbeat for long calls | Today stale task requeue restarts from step 1; no backoff/attempt cap | Retry policy on each activity wrapper; heartbeat in verify/deploy/LLM calls | **Now** (Phase 1) | Partial — requeue after 10 min, `attempts` not enforced |
| **Idempotency keys for side effects** | Deduplicates PR creation, deploy, rollback, promote, webhook, LLM step | Retries must be safe; Temporal is at-least-once | Key stored in ledger per step; activity checks before acting | **Now** (Phase 1) | Partial — incident fingerprint only |
| **Durable approvals with SLA timers** | Pauses workflow for hours/days; escalates on timeout | Approvals are rows today; nothing waits or escalates | `approvalDecision` signal + durable timer; `approvals` table stays the record | **Now** (Phase 1) | Partial — approvals table/API |
| **Budget and cost guardrails** | Per-incident step ceiling, token/cost caps, LLM circuit breaker | Runaway LLM spend and infinite loops are real risks | Workflow budget check + adapter counters; alert on daily spend | **Now** (Phase 1) | Partial — 24-step ceiling, 5 s DB timeout |
| **Backups, PITR, restore drills** | Recovers ledger and Temporal state | Small Temporal deployment has no HA; single Postgres is a single point of failure | Scheduled dump + archiving; documented RPO/RTO; quarterly restore drill | **Now** | Partial — drill script only |
| **Health and readiness checks** | Detects DB/Temporal/worker outages | `/api/health` is static today | `/ready` checks pool + Temporal; Docker healthchecks; alert on failure | **Now** | Partial |
| **Dead-letter / human queue** | Surfaces stuck or exhausted work | Failed workflows and `needs_human` incidents must reach a person | Temporal failed-workflow visibility + `needs_human` incidents + alert | Next | Partial — `needs_human` state |
| **High availability** | Keeps orchestration alive through host loss | Small Temporal deployment is single-process; Postgres single instance | Second server node or managed Postgres; Temporal larger deployment | Later (trigger: SLA or uptime requirement) | No |
| **Chaos drills** | Kills workers/server/DB mid-run and proves recovery | Confidence in durability must be demonstrated, not asserted | Reuse `src/drills.mjs` scenarios in staging; scheduled | Next (Phase 2) | Partial — drill framework exists |

### K. Testing and evaluation

| Component | What it does | Why HEALIX needs it | How it integrates | When | Already in HEALIX? |
|---|---|---|---|---|---|
| **Unit tests with `node:test`** | Tests state guards, Warden rules, fingerprints, factory thresholds, parser functions | Policy code changes must be provably safe; no unit tests exist | `node --test` in CI; zero new framework needed | **Now** | Partial — acceptance scripts only |
| **Existing acceptance scripts in CI** (7 scripts) | End-to-end product behaviour on a real database | They are good tests already but run manually | CI job with ephemeral Postgres; runs migrations + seed then scripts | **Now** | **Yes** — just not automated |
| **Temporal workflow tests** (`@temporalio/testing` `TestWorkflowEnvironment`) | Tests workflows/activities deterministically, incl. time-skipping | Orchestration logic needs fast repeatable tests without real timers | Worker bundle in test; mocked activities for LLM/GitHub/deploy | **Now** (Phase 1) | No |
| **Integration tests with mocked LLM + fixture repo** | API → workflow → activity → DB with a fake OpenAI-compatible server and local git repo | LLM variance makes tests flaky; fixtures give determinism | A test HTTP server; a fixture repository directory for patch tests | Next | Partial — fixture repo exists in docs |
| **Agent evaluation harness** | Scores diagnosis accuracy, patch acceptance, gate precision, cost and time per incident | Changing models/prompts requires measured evidence | Golden incident set + fixture responses; metrics table per run; gate on regression | Next (Phase 2) | Partial — good acceptance data |
| **Prompt regression suite** | Checks prompt versions against fixed cases and expected outputs | Prompts are code; unversioned prompts drift | Registry + snapshot tests; runs before release | Next | No |
| **Load/performance tests** (k6 or autocannon) | Measures API throughput, workflow throughput, DB slow queries | Validates the "small deployment" headroom before real load | CI or staging job; targets p95 latency and incidents/hour | Next (Phase 2–3) | No |
| **Browser smoke tests** (Playwright, optional) | Checks 15 console pages render and key flows work | Pages are static HTML; manual checks are the current norm | Tiny smoke suite in CI | Later | No — manual QA done |
| **Coverage and quality gate** | Prevents regressions merging | None exists | CI threshold on changed modules; keep pragmatic | Next | No |

## 5. What not to adopt (and why)

| Technology | Why not now | Revisit only when |
|---|---|---|
| **Kubernetes** | One host, one team, few services; Compose + systemd is simpler and fully capable | You operate >1 app node, need autoscaling/HA scheduling, or already run a cluster |
| **Kafka / RabbitMQ / NATS** | Temporal + Postgres cover task distribution, signals and events at this volume | Cross-service event streaming or thousands of events/second appears |
| **Redis** | Temporal removes the queue need; Postgres can hold sessions/limits | Cache latency or WebSocket fan-out becomes a measured bottleneck |
| **Separate vector database (Qdrant, Weaviate, Pinecone)** | No semantic-search requirement exists; pgvector can serve it if it appears | You need vector search at scale beyond pgvector, or multi-modal retrieval |
| **pgvector today** | Nothing to embed yet; avoids dead index maintenance | A concrete semantic recall use case is specified and measured |
| **LangGraph.js / CrewAI / AutoGen / Microsoft Agent Framework** | Duplicate the state machine and ledger; mostly Python; LangGraph's production server is not open source | You add exploratory agent graphs — then only as a leaf library inside one activity |
| **DBOS alongside Temporal** | Two orchestrators = two sources of execution truth | Never together; DBOS is only the named fallback |
| **Microservices / GraphQL / service mesh (Istio)** | Modular monolith is the right shape at HEALIX's team size; microservices add network failures | Independent team ownership or differing scaling needs forces a split |
| **Temporal Cloud (or any managed orchestration)** | Self-hosted small deployment is documented and fits one host; avoids a subscription and data-egress decision | You lack ops capacity or need multi-region/HA and are willing to pay |
| **External agent SaaS / low-code builders (n8n, Dify, Flowise)** | Not code-first; licensing and data-boundary issues | Never for the core loop; maybe a prototype tool outside production |
| **Elasticsearch / ELK / Datadog / Splunk** | Cost and operational weight far above need; Prometheus/Grafana/Tempo cover it | Log/trace volume or compliance forces a managed platform |
| **OpenCode coding agent in production** | It is a developer tool; production only needs an OpenAI-compatible endpoint | Never as a runtime component |
| **Kong/Apigee gateway, service mesh** | Overkill in front of one Node API | Multiple upstream services or an API programme appears |
| **HashiCorp Vault** | Team size and blast radius don't justify it yet; env + SOPS covers rotation basics | Regulated workloads or dozens of secrets require central dynamic credentials |
| **Airflow / Prefect / Dagster** | Batch data orchestration does not match interactive incident workflows | You add a data warehouse/analytics pipeline |
| **Multi-region / active-active** | No current availability requirement justifies the cost | Written SLA or geo-distributed customers appear |

## 6. Recommended target architecture

```
Operators / API clients / console
   │ HTTPS (only public entry)
   ▼
Reverse proxy (TLS)
   │
   ▼
API process — server.mjs (console + REST + Temporal client)
   ├── SQL queries ────────────► PostgreSQL 19 (one cluster, separate roles)
   │                               ├── swarm_local          product ledger = system of record
   │                               ├── temporal             Temporal workflow state
   │                               └── temporal_visibility  Temporal visibility
   └── start / signal / query ──► Temporal Service — small deployment (1 server process + Web UI, private network)
                                      ├── Schedules: probe (60 s) · log scan · settle · reindex (10 m) · autopilot (15 m)
                                      ├── Worker A — workflows: MasterOrchestrator, SwarmCoordinator, IncidentWorkflow, TaskWorkflow
                                      └── Workers B..N — activities: sentinel, tracer, indexer, cartographer, surgeon, warden,
                                            verifier, github, herald, factory, skills, approvals, notifications
                                                │
                                                ├── LLM adapter ──► opencode.ai (or any OpenAI-compatible provider)
                                                ├── GitHub API · target hosts (ssh/systemctl) · webhook outbox
                                                └── every action appended to incident_steps / runs / llm_calls

Observability: structured logs + OTel SDK (HTTP, pg, Temporal interceptors) → Collector →
               Prometheus + Grafana + Alertmanager (metrics) · Tempo (traces) · ledger = business audit
Delivery:      GitHub Actions → tests → image → GHCR → one Linux host (Compose + systemd)
```

### 6.1 What stays, what moves

| Existing HEALIX module | Destination in the target |
|---|---|
| `state.mjs` (states + guards) | **Stays** — pure domain module used by workflow code and tests |
| `orchestrator.mjs` (plan/run/budget) | Becomes the workflow definition (`IncidentWorkflow` logic) plus helper activities |
| `pipeline.mjs` (diagnose → PR → stage → promote) | Becomes the activity chain invoked by `IncidentWorkflow` (same business rules) |
| `sentinel.mjs`, `tracer.mjs`, `indexer.mjs`, `worker.mjs` | Stay as functions, invoked as activities; timers replaced by Temporal Schedules; polling loop replaced by task queues |
| `factory.mjs`, `skills.mjs`, `warden.mjs`, `verifier.mjs`, `herald.mjs`, `github.mjs` | Stay as activities/domain functions |
| `approvals` API + table | Table stays the record; API also signals the waiting workflow |
| `server.mjs` | Stays the API + console entry point; gains Temporal client, `/metrics`, validation, auth hardening; workers move to a second entry point |
| `incident_steps`, `runs`, `llm_calls`, `agents`, `skills`, `subjects`, `tasks`, `deployments` | **Unchanged** — ledger remains the system of record |
| `webhooks.mjs` | Wrapped by the outbox delivery activity |

## 7. Phased adoption roadmap

Indicative effort for **one engineer familiar with the code**, excluding ongoing operations; treat as order-of-magnitude, not a commitment.

| Phase | Window | Components introduced | Why this order | Exit criteria |
|---|---|---|---|---|
| **0 — Harden & box it** | Weeks 0–2 | Mandatory auth; secrets out of `settings` into env/SOPS; central `assertWrites`; tick overlap guard; task attempt caps + backoff; migration runner; structured logs; `/metrics` (prom-client) + uptime probe; Dockerfile + Compose (dev); GitHub Actions CI (unit + acceptance); scheduled backups + restore script | Makes the current system safe and reproducible before adding moving parts; every later phase depends on it | Production config refuses to start without auth; CI green on every PR; restore from dump verified; image runs the API + workers in containers |
| **1 — Durable orchestration pilot** | Weeks 2–5 | Temporal small deployment (staging; 1 server process, `temporal` + `temporal_visibility` DBs, Web UI private); split `api` and `worker` entry points; `IncidentWorkflow` + activities wrapping existing functions; Schedules for probe/log/settle/reindex/autopilot; signal for approval; kill-switch signal; `@temporalio/testing` workflow tests; OTel traces with Temporal interceptors; **shadow mode** parity on one subject | Delivers the core reliability gap with least disruptive sequencing; parity before cutover | Parity report: same diagnosis, gate outcome, patch, refusals as today; kill-switch signal halts a run; worker-kill drill retries on another worker; Temporal UI shows complete history |
| **2 — Production cutover & operations** | Weeks 5–10 | Production Compose stack on the single Linux host; Grafana dashboards + Alertmanager; approval SLA timers; transactional outbox for webhooks; rate limiting + security headers; prompt/response redaction + retention job; agent evaluation harness in CI; mocked-LLM integration tests; load test baseline; chaos drill (worker, server, DB restore); runbooks | Only pause approvals and go to production after visibility, alerting and rollback paths exist | Prod on Temporal mode with feature flag; alerts fire on failed workflow/task queue/approval SLA; eval scores recorded per release; restore drill passes; flag rollback tested |
| **3 — Multi-swarm scale** | Quarter 2 | `swarms` table + `swarm_id`; `MasterOrchestratorWorkflow` + `SwarmCoordinatorWorkflow` + per-swarm task queues; namespace per tenant if required; HA plan (second server node or managed Postgres); revisit Kubernetes / pgvector / object storage / IaC / Loki on measured triggers | Scale-out needs real load evidence; avoid paying complexity before multi-swarm demand is real | Two independent swarms run in parallel with isolated queues; per-swarm pause/kill works; HA/backup plan documented and tested |

**Definition of production-ready for HEALIX (after Phase 2):** an incident survives worker, API or server restart without losing progress or duplicating a PR/deploy/webhook; all approvals wait durably and escalate on time; no cross-org read exists in tests; `SWARM_WRITES=0` stops every side effect; every action is traceable by `incident_id` in the ledger and traces; backups restore within the documented RTO; alerts reach a named channel; CI gates every change on unit + workflow + acceptance + agent-eval tests.

## 8. Risks and trade-offs

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Temporal adds a service to operate; small deployment has no HA | Medium | Medium | Private binding, backups of both Temporal DBs, alerting on server/schedules/task-queue lag, runbook; plan HA at Phase 3 |
| Migration window creates dual state (Temporal history + ledger) | Medium | High | Ledger remains business truth; every activity writes its ledger row; parity harness in shadow mode; feature flag per environment |
| LLM provider outage, rate limit or cost spike | Medium | High | Adapter retries/backoff, deterministic recipe fallback, circuit breaker + daily cost cap, second-provider option in Phase 2 |
| Secrets exposure (key currently stored in settings) | High if untouched | High | Phase 0 moves keys to env/SOPS; masked UI; rotation runbook; audit of who read settings |
| Test debt slows every change | High today | Medium | Phase 0 CI with acceptance + unit tests; workflow tests in Phase 1; eval harness before model changes |
| Over-engineering (adopting K8s/vector DB/brokers early) | Medium | Medium | The §5 "not now" list with explicit revisit triggers; one new component per phase at most |
| Single Postgres / single host failure | Medium | High | Backups + PITR + restore drills now; HA option in Phase 3 when SLA demands |

## 9. Open decisions

1. **Hosting target for production**: the existing documented Linux host (Compose + systemd) or a managed PostgreSQL first? (Recommend: single host + managed Postgres is the lowest-risk Phase 2 combination.)
2. **Auth model for the console**: keep HTTP Basic over TLS with a long-lived credential, or add sessions/OIDC? (Recommend: sessions or OIDC in Phase 2 if more than two operators; Basic over TLS acceptable for Phase 0–1.)
3. **LLM production model**: which paid model for diagnosis and which economy model for chat/workers, and a monthly budget per tenant? (Default `hy4-flash-free` is a development convenience, not a production SLA.)
4. **Which model-provider fallback** (second OpenAI-compatible endpoint) is approved, and is cross-vendor data processing acceptable?
5. **HA timing**: what availability does the product promise (RTO/RPO), which determines whether Phase 3 includes a second Temporal node / managed Postgres HA?

## Appendix A — Code-level evidence (checked 2026-12-26)

- Runtime: Node **v24.22.1** (`node -v`); `package.json` has `"type": "module"`, one dependency `pg ^8.13.1`, scripts `start` and `probe`; no `engines`, no dev dependencies. Node 26 is Active LTS since 2026-10-28; Node 24 LTS EOL 2028-04-30 (endoflife.date).
- 28 ESM modules under `src/`; `server.mjs` ≈1,142 lines; 15 console HTML pages under `public/`; 7 acceptance scripts under `scripts/`; 13 SQL migrations under `db/migrations/` (001–013); `db/schema.sql` + `db/seed.sql`; no `schema_migrations` table.
- No Dockerfile, no Compose file, no `.github/` workflow in the snapshot.
- LLM calls: `src/surgeon.mjs` (lines ~46–114), `src/worker.mjs` (`think()`), `server.mjs` chat handlers (~lines 669–742) and settings test/models (~lines 1016–1040); `x-opencode-session` header sent only when the URL includes `opencode.ai`; default model `hy4-flash-free`; `SWARM_LLM_MAX_TOKENS`; `SWARM_LLM_DEBUG=1` prints prompts to stderr.
- `/api/metrics` exists as a JSON SLO/error-budget response (uses `SWARM_SLO_TARGET`), not Prometheus format. No Prometheus client, OpenTelemetry or tracing code in `src/`.
- Auth: `basicOk()` bypasses when `SWARM_UI_USER`/`SWARM_UI_PASS` are unset; `/api/health` open; `SWARM_REQUIRE_AUTH=1` blocks keyless `/api/*`; `contextFor()` resolves `swk_` keys; `scope(need)` skips checks for keyless default org. No rate limiting, sessions, CSRF or security-header code.
- Settings: `settings` table stores the LLM config (including key) and `writes` on/off; restored into `process.env` at boot.
- Shutdown: `process.on('SIGTERM', …)` closes the HTTP server and pool; timers/workers have no drain logic.
- No embeddings, vector, pgvector or FTS code exists. Memory today = ledger tables, `skills_md`, `skills` runbooks, `agent_messages`, `chats`.
- Threat model (`docs/THREAT-MODEL.md`) claims redaction and 30-day retention of log excerpts; grep finds no redaction/retention implementation in `src/`, `scripts/` or `db/` (gap). It also records residual risks: shared rehearsal host, global (not per-tenant) agents, Basic auth as "a deadbolt", no sessions/rotation.
- Backup: `scripts/acceptance-hardening.mjs` contains a `pg_dump` step in a drill; no scheduled backup job exists in the repo.
- Host tooling: `start-healix.sh` starts Postgres.app-style cluster + Node server; logs to `~/.local/share/healix-pg/swarm.log`.

## Appendix B — Sources (official documentation and registries, accessed 2026-12-26)

- Temporal — *Run a small self-hosted Temporal Service*: one Temporal Server process, one PostgreSQL 12+ instance hosting `temporal` and `temporal_visibility`, Web UI, schema tool; no HA in that mode; SQLite/dev server not for production; `NUM_HISTORY_SHARDS=512` fixed at first start. <https://docs.temporal.io/self-hosted-guide/small-deployment> · TypeScript SDK observability metrics: <https://docs.temporal.io/develop/typescript/platform/observability> · npm `@temporalio/workflow`, `@temporalio/testing`, `@temporalio/interceptors-opentelemetry-v2` at 1.28.0.
- OpenTelemetry JavaScript SDK 3.0 announcement (2026-11-05): <https://opentelemetry.io/blog/2026/otel-js-sdk-3-0/> · npm `@opentelemetry/auto-instrumentations-node` 0.85.x, `prom-client` 15.1.3, `zod` 4.6.7.
- pgvector 1.0.0 changelog (2026-12-08; supports PostgreSQL 15–19): <https://github.com/pgvector/pgvector/blob/master/CHANGELOG.md>.
- OpenCode documentation: open-source coding agent (terminal/desktop/web) — <https://opencode.ai/docs/>; hosted inference endpoints per model at `https://opencode.ai/inference/...` — <https://opencode.ai/docs/zen/>. HEALIX uses the OpenAI-compatible inference endpoint, not the coding agent.
- Node.js release schedule (Node 26 LTS from 2026-10-28; Node 24 EOL 2028-04-30): <https://endoflife.date/nodejs>.
- Earlier companion research in this project: Temporal, LangGraph, DBOS licensing and capability evidence (see `HEALIX-Orchestration-Platform-Evaluation-2026-12-26.pdf`, sources in its Appendix A).
- HEALIX snapshot: `~/Desktop/HEALIX_2026-12-26/Code/swarm` — source, migrations, `docs/THREAT-MODEL.md`, `scripts/acceptance-*.mjs`, `package.json`.
