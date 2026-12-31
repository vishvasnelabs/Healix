# HEALIX – Self-Healing AI Swarm: Project Summary and Technology Stack

*A complete summary of the project, followed by the technology stack behind it: the Node.js service, the durable workflow engine, the agents and their model gateway, and the console people approve from. Version 1, December 2026.*

## Part 1 – Project summary

### 1. What the project is

HEALIX turns production faults in connected software projects into verified, reviewable repairs. It watches a project's health and logs, opens one incident per distinct fault, gathers evidence, proposes the smallest plausible one-line change, refuses anything unsafe, tests the change in a clean clone, opens a pull request and rehearses it on a staging target. Production changes only after a person approves.

Who it is for. Engineering teams that run Node.js services on PostgreSQL — starting with Nelabs' own products (Orilee, OpenConnector and HEALIX itself) — and that will not hand production authority to an AI agent. It suits teams whose projects already have a health endpoint and a test command, because verification is part of the repair, not an afterthought.

The test every feature must pass. A real fault fires on a connected project. Before an engineer reaches the desk, one incident shows the evidence, a tested one-line fix, a pull request and a rehearsal deployment — and production is untouched until that engineer clicks Approve. If a feature does not move that sentence closer, it waits.

The loop itself existed in the prototype. Version 1 is the platform around it: fail-closed authentication and tenant isolation, durable orchestration on Temporal, one model gateway for every agent, observability, tests and evaluation, and a console with login and approval screens.

### 2. How it works

1. **Connect.** A project is registered with a health URL and checks, a repository, a test command and, for rehearsal and production, a deploy manifest. The initial set has three connected projects: Orilee, OpenConnector and HEALIX itself.
2. **Watch.** Sentinel probes every 60 seconds and scans logs (journald on Linux, with a cursor per source). A failed check or a log burst above its threshold opens a fault.
3. **Open one incident.** Faults are fingerprinted with a hash of project, kind and title, so repeats raise an occurrence count on the same incident instead of creating noise.
4. **Gather evidence.** Cartographer maps the stack frame to a file, then to a symbol, then to the commit that last changed it. It records a hypothesis with a confidence between 0.05 and 0.95; the default floor is 0.55, per project, and moves only on evidence.
5. **Propose the smallest fix.** Surgeon first looks for a known recipe. If none matches, the language model is asked for exactly one line replaced by one line — an exact `find` string, a `replace` string and a one-sentence explanation. The `find` string must occur exactly once in the file.
6. **Refuse what is unsafe.** Warden is plain code with four blocking gates: forbidden paths (authentication, billing, migrations, sessions, secrets, tenancy), secret patterns in the diff, dependency or lockfile edits, and any change over 40 lines or 3 files.
7. **Verify in a clean place.** Verifier clones the repository fresh, applies the patch and runs the project's own test command, with a 180-second limit. No tests means no pass.
8. **Open a pull request.** The GitHub client creates a branch named `swarm/incident-<id8>`, commits the change and opens a pull request. It never writes to the base branch and never merges.
9. **Rehearse.** Herald copies the new build into place, checks memory headroom, moves the previous release aside, restarts the service, waits out a 25-second health gate and replays canary checks. Any failure restores the previous release automatically.
10. **Wait for a person.** A production promotion for a critical or high-level incident (L1 or L2) is written as an approval row, and the workflow pauses durably — for an hour or a day. Approval or rejection resumes it; an SLA timer escalates if nobody answers.
11. **Promote or roll back.** Promotion deploys the production target only when staging succeeded and, for L1/L2, a person approved. A failed production gate rolls back automatically.
12. **Record and learn.** Every action, refusal, prompt, response, token count and deployment is appended to the ledger. Resolution updates the owning agent's accuracy, and a fix that keeps working can become a tested skill.

### 3. Main capabilities

| Capability | What it gives the user |
|---|---|
| Always-on detection | Probes and log scans run on a schedule; one incident per distinct fault, with occurrence counts |
| Evidence-linked diagnosis | Every hypothesis points to a file, a line, a symbol and the commit; confidence is shown |
| Small, minimum-surface repairs | One line in one file; known recipes first; no rewrites, no new files, no new imports |
| Deterministic safety gates | Warden and Verifier are plain code; a model cannot waive them; agents never merge or touch the base branch |
| Clean-room verification | A fresh clone and the project's own tests; pass or fail evidence is stored with the incident |
| Reviewable pull request | A branch and a PR with the patch and the evidence beside it |
| Rehearsal and promotion | Staging deploy with health gate, canary replay and automatic rollback; production only after approval |
| Human approval and durable waits | Approvals survive restarts, wait for days, and escalate on SLA breach; reject closes cleanly |
| Audit ledger and incident room | Every step, refusal, prompt, token and deployment; the room shows the work, not just the conclusion |
| Agent roster and factory | Nine seeded agents; specialists created on demand; tiers awarded and removed by measured outcomes |
| Skills from experience | Runbooks that move from draft to tested to active, each with assertions and a rollback plan |
| Multi-project and multi-tenant | Several projects and organisations, with scoped keys and organisation-filtered queries |
| Safe by default | A global kill switch, loopback binding, secrets from the environment, prompt redaction and retention |

### 4. What is in Version 1, and what waits

| In Version 1 | Later, when a trigger appears |
|---|---|
| One Node.js service and one worker on one Linux host, native under systemd (no containers) | Multi-swarm coordinators: a master orchestrator over independent swarms with per-swarm queues |
| Fail-closed authentication, scoped API keys, tenant isolation | Namespace per tenant, or PostgreSQL row-level security |
| Temporal small deployment (one server process, its two PostgreSQL databases, private Web UI) | High availability: multi-node Temporal and failover PostgreSQL |
| The LLM Brain: OpenCode Go in production, Ollama for local development | Semantic memory with pgvector (embeddings over skills and past incidents) |
| Console with login, key management, incident room, approvals with SLA | Object storage for large artefacts; Ansible or Terraform; Kubernetes |
| Prometheus, Grafana, OpenTelemetry, alerting, CI, tests, backups | Loki long-term logs, Vault-style secrets, MCP/A2A external agent adapters |

Version 1 is one host on purpose. Every row in the right-hand column has a named trigger (a product need, a written availability target, or a measured bottleneck), and each is designed to be added without reshaping the rest of the stack.

### 5. Principles

People stay in control. The AI proposes and a person approves. No agent merges a pull request or releases to production.

Evidence for every claim. A hypothesis without a file, line and commit behind it is not shown as fact. When the system is unsure it says so and leaves the field empty.

The model advises; the gates decide. Warden, Verifier, approvals and the kill switch are deterministic code. A model outage falls back to recipes and never stops a repair.

The ledger is the record. Every action and every refusal is appended, and the database allows no rewriting of that record. Prompts and responses are kept under a fixed retention window.

Private and minimal by default. Keys live in environment secret files, not the database. Outbound calls are allow-listed, prompts are redacted before they leave, agents hold only the tokens they need.

Measured, not assumed. Nothing is trusted until it has been tested: unit and workflow tests, the acceptance scripts, a golden-incident evaluation harness and restore drills. A change that lowers a score is reverted.

### 6. Phases

| Phase | Window | Goal |
|---|---|---|
| 0. Harden and box it | Weeks 0–2 | Fail-closed auth, secrets out of the database, kill switch everywhere, retry safety, migrations, logs and metrics, CI, backups — safe and reproducible before anything moves |
| 1. Durable orchestration pilot | Weeks 2–5 | Temporal small deployment (native, systemd), API and worker split, IncidentWorkflow with activities, schedules and signals, workflow tests, traces, shadow-mode parity on one project |
| 2. Production cutover and operations | Weeks 5–10 | Native production host behind TLS, dashboards and alerts, approvals with SLA, outbox, console login and key screens, evaluation harness, load baseline, chaos and restore drills, runbooks |
| 3. Multi-swarm scale | Quarter 2, on trigger | Master orchestrator and per-swarm coordinators, per-swarm queues, tenant namespaces if required, high-availability plan |

About 54.5 engineer-days of work stand between here and production cutover: about 11 working weeks with one engineer, or about 6 weeks with two. A remaining 12 engineer-days complete the operating model in the first 60 days after go-live (66.5 engineer-days in total: about 13–14 weeks solo, about 7–8 weeks with two engineers). Phase 3 has no date: it starts when the multi-swarm need is real.

### 7. Main risks and open items

| Risk or open item | Response |
|---|---|
| The model provider has usage limits (OpenCode Go is metered over 5 hours, weekly and monthly) or an outage | One adapter with retry, backoff on 429, a circuit breaker, deterministic recipe fallback; a second provider only if the limits actually block the loop |
| A confident wrong diagnosis costs more trust than a missed fault | Evidence and confidence on every hypothesis, a per-project floor that moves only on evidence, and human approval for L1/L2 production promotion |
| A safety gate is bypassed by a new code path | One central write check, CI checks that model calls live only in the LLM Brain, and no model call inside Warden or Verifier |
| The small Temporal deployment is a single process with no HA | Workflows pause and lose nothing if it restarts; both Temporal databases are in the backup job; HA is a documented upgrade when an availability target exists |
| A connected project has no reliable tests | Verifier requires a test command; no tests means no pass, and the incident goes to a person rather than shipping a guess |
| Native installs drift without containers | A versioned install script and checked-in systemd unit files; Ansible when a second host appears |
| Secrets or customer text leak into prompts or logs | Keys only from secret files; redaction before every model call and before storing; retention job; debug prompt printing forbidden in production |
| Tenant isolation is incomplete today | Organisation predicates completed and covered by cross-organisation tests in Phase 0; namespaces or row-level security when multi-tenant customers arrive |

Still open: the production model tiers and monthly budget on OpenCode Go; the host and managed-PostgreSQL choice; whether the console uses sessions plus passkeys or OIDC; the approval SLA duration and the on-call channel; when high availability is worth paying for; and which secondary provider, if any, is approved.

## Part 2 – Technology stack

### 8. Introduction to the stack

A technology stack is the set of tools that together make a product work. For HEALIX the stack must do two jobs at once: run an autonomous repair loop reliably across several projects, and keep a person in control of every action that could change production. It also has to be believable enough that an engineer, at 9 a.m., opens one screen and trusts what is shown.

The following eight goals shaped every choice.

1. **Node.js only.** One runtime language (modern ESM on Node.js 24 LTS), no build step and very few dependencies. The team writes JavaScript, not three runtimes.
2. **Durable by default.** Long work lives in Temporal workflows with retries, timers and replay; a crashed worker loses nothing.
3. **One data store.** PostgreSQL holds the business ledger, the workflow state, budgets and later vectors. No Redis, no message broker, no vector database until a measured reason exists.
4. **Deterministic safety; the model is an adviser.** Gates, approvals and the kill switch are plain code. The language model drafts a fix; it never decides whether the fix is allowed.
5. **One gateway for every model call.** Every agent asks one LLM Brain, which owns provider choice, retries, structured output, budgets, redaction and the ledger row.
6. **Small-team operations.** One Linux host, native services under systemd, self-hosted monitoring, an install script instead of an orchestration platform.
7. **Provable quality.** Tests, acceptance scripts, workflow tests, a golden-incident evaluation harness, load runs and chaos drills gate every change.
8. **Open, swappable parts.** MIT Temporal, MIT dependencies, an OpenAI-compatible provider boundary and open-weight local models; any one can be replaced without a rewrite.

The stack in nine layers.

| Layer | Job | Main technology |
|---|---|---|
| 1. Console and operator experience | Let an engineer see, judge and approve | 15 static HTML pages, one CSS file and one JS file served by the API; session login; key management; approvals room |
| 2. Access and security edge | Only the right person reaches the right data | TLS reverse proxy (Caddy or Nginx), scoped API keys, CSRF-protected sessions, organisation scoping, rate limits, security headers |
| 3. Application and API | Validate requests, apply policy, serve the console | Node.js 24 LTS ESM, `node:http` server, about 60 route branches, zod validation, no framework |
| 4. Durable orchestration | Run long work to completion and remember it | Temporal OSS: one server process, PostgreSQL databases `temporal` and `temporal_visibility`, private Web UI, TypeScript SDK |
| 5. Agent execution | Do the specialist work and delegate | Worker processes, `IncidentWorkflow` and activities wrapping the existing modules, nine seeded agents, factory specialists, skills |
| 6. AI model layer | Propose one-line patches and hold conversations | In-repo LLM Brain → OpenCode Go gateway (production); Ollama with gemma4:12b (local development); deterministic recipes |
| 7. Integrations and delivery | Touch the outside world safely | GitHub API (branch and PR only), health probes and journald, SSH and systemctl deploy targets, HMAC webhooks with an outbox |
| 8. Data and persistence | Keep the record and the workflow state | PostgreSQL 19: ledger `swarm_local` (26 tables), `temporal`, `temporal_visibility`; migrations; backups and point-in-time recovery |
| 9. Trust, testing and operations | Prove it works and keep it safe | GitHub Actions CI, node:test, acceptance scripts, `@temporalio/testing`, Prometheus, Grafana, OpenTelemetry, Tempo, Alertmanager, systemd, runbooks |

Layers 1, 2 and 6 are where Version 1 adds the most: the console gains real sign-in and key management, the edge becomes fail-closed, and the model layer collapses into one gateway. Layers 4 and 5 move execution from in-process timers and loops into Temporal without rewriting the domain rules.

### 9. Layer 1: the console and operator experience

The console is fifteen plain HTML pages served by the same Node.js process as the API. There is no single-page framework, no bundler and no build step: each page loads one stylesheet (`shell.css`) and one script (`app.js`), then talks to the same REST API that scripts and CI clients use. That keeps the console cheap to run and reviewable line by line, and it means the API surface is exercised by its own user interface every day.

The pages follow the life of an incident: Home (system health), Projects and a project page, Connect, Chats, Problems, an incident page and the incident room, Approvals, Tasks and a task page, Activity (runs), Staging (rehearsals), Agents and Settings. The room is the important one: it shows the evidence, the hypothesis, the patch, the gate outcomes, the transcript and the deployment beside each other, so a person can approve with understanding rather than trust. Version 1 adds the screens the prototype never needed: sign-in and sign-out, an API-key screen with scope, show-once value, prefix and revoke, an approvals view with an SLA countdown, a kill-switch banner with a guarded control, honest loading and error states, and a responsive navigation fix.

| Area | What we use | Notes |
|---|---|---|
| Pages | 15 static HTML pages served by `server.mjs` | Same REST API as keys, scripts and CI; no separate client codebase |
| Styling | One hand-written stylesheet, design tokens, light and dark themes | Inter and Space Grotesk faces; no CSS framework |
| Scripting | One plain browser ES module (`assets/app.js`) | Fetch helpers, formatting, conversation window; no bundler, no front-end dependencies |
| Sign-in and sessions | Login and logout screens, HttpOnly/Secure/SameSite session cookie, CSRF token, expiry | New in Version 1; in development an API key or loopback access can still be used |
| API keys | Create with scope picker, show the value once, list prefixes, revoke | Keys are stored only as SHA-256 hashes on the server |
| Operator views | Incident room, approvals with SLA countdown, tasks, activity, staging, settings, agents | Reads the same endpoints documented in the API surface |
| Safety in the UI | Kill-switch banner and guarded control; masked secret fields; explicit confirmation on sends and promotions | The UI asks; the server decides |
| Content security | Inline scripts moved out of all 15 pages so a strict CSP without `unsafe-inline` can be enforced | Required before production traffic |
| Accessibility and layout | Contrast, focus visibility, labels, keyboard reachability; navigation fits laptop and tablet widths | Part of the console UI update (HX-49) |
| Testing | Playwright smoke over all 15 pages against a seeded database | Runs in CI; a broken page blocks merge |

### 10. Layer 2: access and security edge

Nothing in HEALIX is public except the TLS endpoint in front of the API. Internally, the API, PostgreSQL, Temporal and its Web UI all listen privately. Fail-closed is the rule for Version 1: in production, a missing authentication configuration stops the process from starting rather than leaving the console open, and an unknown or invalid key returns 401 instead of falling back to a default organisation.

| Part | Technology | Job |
|---|---|---|
| TLS termination | Caddy or Nginx as the only public entry | HTTPS only; HTTP redirects; HSTS; static headers |
| Application authentication | Session cookie for the console, or a scoped bearer key (`swk_`) for clients; optional Basic over TLS for a single operator | Who is signing in, with no keyless fallback in production |
| Keys and scopes | SHA-256-hashed API keys with read, write or admin scopes; key shown once | Least privilege per integration or automation |
| Sessions and CSRF | HttpOnly, Secure, SameSite cookie; CSRF token on every state-changing request; expiry and logout | A browser session that cannot be replayed cross-site |
| Internal tokens | `x-swarm-token` / bearer key on internal trigger endpoints such as probe, index, diagnose, deploy | Scripts and cron jobs do not need a human login |
| Tenant isolation | `org_id` predicate on every query through one shared helper; cross-organisation tests for each route | Organisation A cannot read or act on organisation B |
| Agent permissions | Warden forbidden paths and secret patterns; tool allow-lists; spawn depth two; forbidden skill tools | An agent cannot touch auth, billing, migrations, secrets or tenancy |
| Write protection | One `assertWrites()` kill switch checked in workflow gates, patch pipeline, deploy, promote, rollback and tool actions | A single stop for every side effect |
| Rate limits and headers | Per-key and per-IP limits, login throttling, 1 MB body cap, consistent error envelope; HSTS, CSP, frame and nosniff headers | Abuse resistance and browser safety |
| Secret handling | Environment or secret files (mode 600; SOPS with age if committed); masked in the console; rotation runbook; never logged | Provider, GitHub and database credentials |
| Prompt privacy | Redaction of tokens, keys and personal data before a model call and before storage; retention job (default 30 days) | Prompts may contain logs and code; they must not leak |
| Audit integrity | Append-only ledger via least-privilege database roles; nightly export off-host | The record of what happened can be trusted |
| Supply chain | Dependabot/Renovate, `npm audit` in CI, lockfile-only installs, pinned Node LTS, non-root service user, secret scanning | Few dependencies, kept clean |

### 11. Layer 3: the application and API

The application is a modular monolith: one Node.js 24 LTS process serves the REST API and the console, and a second entry point (the worker) hosts Temporal workflows and activities using the same modules. `src/server.mjs` holds the HTTP server, the literal and pattern-matched routes (about 60 branches), the fifteen page routes and the static assets. Everything else lives in small ES modules with one responsibility each: `sentinel`, `tracer`, `indexer`, `cartographer`, `surgeon`, `warden`, `verifier`, `herald`, `github`, `factory`, `skills`, `pipeline`, `orchestrator`, `state`, `approvals`, `webhooks`, `reports` and `worker`.

The only runtime dependency is `pg`, the PostgreSQL driver. That is a deliberate ceiling: every additional package is a supply-chain and upgrade cost for a two-engineer team. Request handlers validate their bodies (zod), open a pooled connection with a 5-second statement timeout, call a domain function, and answer with JSON. A health endpoint is always open for uptime checks; a readiness endpoint checks the database (and, after the pilot, Temporal) and reports 503 when either is unreachable. Graceful shutdown drains the server, stops the workers and releases leases.

| Part | Technology | Job |
|---|---|---|
| Runtime | Node.js 24 LTS, ESM modules, no build step | One language for API, workers and scripts |
| HTTP server | `node:http` in `server.mjs` | Routes, static pages, JSON, body limits |
| Domain modules | 28 ESM modules under `src/` | Detection, mapping, patch, gates, deploy, factory, skills |
| Process model | `api` (HTTP and console) and `worker` (Temporal workers), both under systemd | API restarts do not interrupt running workflows |
| Validation | zod schemas at request and workflow boundaries | Malformed input fails before SQL or a model call |
| Database access | `pg` pool (max 4 connections, 5 s statement timeout) | Parameterised SQL only |
| Configuration | Environment variables; non-secret settings in the `settings` table; secrets from files only | One place per kind of configuration |
| Containerisation | None: native install on the host (systemd) | A deliberate decision; a versioned install script and unit files |
| Delivery | GitHub Actions: syntax, tests, acceptance scripts on an ephemeral PostgreSQL, migration check, deploy by pull and restart | No image build |
| API contract | OpenAPI 3 specification and usage notes (Phase 2) | Scripts and the console share one definition |

Why not microservices, GraphQL or TypeScript everywhere? At this team size a modular monolith with one database is easier to reason about, test and deploy; the module boundaries are already clear. TypeScript is optional hardening, not a prerequisite, and GraphQL would add a schema layer without a consumer that needs it.

### 12. Layer 4: durable orchestration

Long-running work runs on Temporal OSS, self-hosted in its documented small deployment: one Temporal Server process (frontend, history, matching and worker services together), one PostgreSQL 12+ instance holding two databases — `temporal` for workflow state and `temporal_visibility` for list queries — and the Temporal Web UI bound to the private network. A one-off schema tool job creates and upgrades the schema; the history-shard count is fixed (512) before first start. This mode has no high availability: if the server restarts, workflows pause and resume with nothing lost, which is an accepted trade for a single-host stage. The path to a larger or HA deployment is documented and does not change workflow code.

The workflows are written in TypeScript with the official Temporal SDK (1.28 line) inside the same repository as the application. They are deliberately thin: planning, budgets, guards and routing are deterministic workflow code that calls `state.mjs`; all I/O is in activities that wrap the existing modules (`probeAll`, `scanLogs`, `diagnose`, `proposePatch`, `checkPatch`, `verify`, `openPr`, `deployStaging`, `promote`, `rollback`, `recordOutcome`, `applySkill`, `emitWebhooks`). Every activity has an explicit timeout, retry policy and heartbeat, and every side effect carries an idempotency key stored in the ledger, so a retry never opens a second pull request or deploys twice.

| Part | Technology | Job |
|---|---|---|
| Workflow engine | Temporal Server (one process, native under systemd) | Durable execution, replay, timers, retries |
| SDK and workers | `@temporalio/*` TypeScript SDK; workers as a systemd service | Workflows and activities in the team's language |
| State and visibility | PostgreSQL `temporal` and `temporal_visibility` (same cluster, separate roles) | History, timers, list queries |
| Web UI | Temporal Web UI on the private network | Inspect running, failed and completed workflows by hand |
| Workflows | `IncidentWorkflow` per incident; `TaskWorkflow` per task; later `MasterOrchestratorWorkflow` and `SwarmCoordinatorWorkflow` | One unit of work per workflow, short-lived where possible |
| Schedules | Probe every 60 s, log scan, settle, reindex every 10 min, autopilot every 15 min | Replace every in-process `setInterval` |
| Commands and status | Signals and updates for approval decisions and kill-switch changes; queries for console status | Durable human-in-the-loop and live visibility |
| Retry policy | Per activity: timeouts, 2–4 retries with backoff, heartbeats on long calls, non-retryable list | A failed attempt is retried, a refused change is not |
| Idempotency | Keys in the ledger for PR, deploy, rollback, promote, webhook and model steps | No duplicate side effects on retry or replay |
| Testing | `@temporalio/testing` with a time-skipping test environment; shadow-mode parity on one project | Workflow logic proven before cutover |
| Tracing | Temporal OpenTelemetry interceptors (`@temporalio/interceptors-opentelemetry-v2`) | One trace across workflow and activities |

Why Temporal and not a workflow library inside the process? Because crash recovery, timers that last days for approvals, retries with history, task queues with concurrency limits, and namespaces for multi-tenant isolation are precisely the gaps the prototype could not close with in-process loops. Temporal supplies all of them under the MIT licence, runs from a single small deployment on the same host, and leaves the domain logic and ledger where they already are.

### 13. Layer 5: the agent layer and specialist workers

Agents in HEALIX are database rows plus ordinary functions, never separate services. Nine are seeded: Orchestrator (lead), Sentinel (watchdog), Tracer (forensics), Cartographer (mapper), Surgeon (fixer), Warden (security gate), Verifier (prover), Herald (release) and Archivist (memory, a row without module wiring today). The Agent Factory records outcomes and promotes or retires agents: probation for the first ten runs, promotion to a trusted tier at 70 percent accuracy with at least ten correct outcomes, retirement after twenty runs below 70 percent, and a spawn depth capped at two. Factory-created specialists (for example one per unseen log-signature class) are ordinary agents that inherit the same gates and ledger.

Skill runbooks move from draft to tested to active only with assertions and a rollback plan, and tools forbidden to skills — deploy, merge, release, rotate key, delete data — are rejected at test time. Workers claim tasks, run a bounded number of steps (eight by default), may delegate a piece to another agent or report back, and every step is written to `task_steps` and the ledger.

| Agent | Job | Model use |
|---|---|---|
| Orchestrator | Plans the incident, enforces the 24-step ceiling and the guards | Advisory plan only; the deterministic plan is the default |
| Sentinel | Probes projects and scans logs; opens incidents | None |
| Tracer | Normalises log lines into stable signatures; classifies severity | Optional class summarising; rule-based otherwise |
| Cartographer | Maps stack frame → file → symbol → commit; sets confidence | None; deterministic mapping |
| Surgeon | Looks up a recipe, then asks the model for a one-line fix | Strong tier (`diagnosis.patch`) |
| Warden | Four blocking gates on every proposed change | Never — CI forbids a model call in its module |
| Verifier | Fresh clone, apply patch, run the project's tests | None for pass or fail |
| Herald | Rehearsal deploy, health gate, canary, rollback, promotion | None for decisions |
| Archivist | Keeps the incident ledger | Optional summary later |
| Factory specialists | Created on demand per fault class | Standard tier for task steps (`worker.think`) |

### 14. Layer 6: the AI model layer (the LLM Brain)

Every model call in HEALIX goes through one small in-repo layer, the LLM Brain. An agent asks for a purpose — `diagnosis.patch`, `worker.think`, `chat.reply`, `log.classify` — and the Brain decides the tier and model, enforces the deadline, retries on 429, 5xx or timeout with jittered backoff (never more than two retries), opens a circuit breaker after repeated failures, validates the reply against a zod contract with one repair retry, checks the budget, redacts secrets and personal data, and writes exactly one `llm_calls` row with purpose, agent, model, tokens, cost, latency, attempt and outcome — success or failure.

Production uses the OpenCode Go subscription through the opencode.ai gateway. It is OpenAI-compatible (`POST /chat/completions`), so it fits the same adapter as any other provider; a session header (`x-opencode-session`) is sent only when the host is `opencode.ai`, and session ids are deterministic per purpose and incident. Go is a flat-rate plan (Go $10, Go Plus $40, Go Teams $20 per member per month) with usage metered over 5 hours, weekly and monthly, and a catalogue of curated coding models; the production tiers pick from Go-covered models and never from the free-tier model that OpenCode reserves for its own client. Development runs on Ollama on a 16 GB Apple Silicon laptop: `gemma4:12b` is the default (best measured score on the 16 GB coding trial, about 33 tokens per second with working tool calls), with `qwen3.5:9b` as a faster alternative and `ministral-3:14b` when tool-call accuracy matters more than speed. Both providers speak the same OpenAI-compatible API on the same code path.

| Purpose | Used by | Tier | Contract | Fallback when the model fails |
|---|---|---|---|---|
| `diagnosis.patch` | Surgeon | Strong (best Go coding model) | `patchProposal` — find, replace, explanation | Recipe; otherwise `needs_human` |
| `worker.think` | Task workers, factory specialists | Standard | `workerStep` — thought, optional action | Rule-based step; no-op |
| `chat.reply` | Chat personas in the console | Fast | `chatReply` — say, optional allowed action | Rule-based intents |
| `log.classify` | Tracer (optional) | Fast | `logClass` | Rule-based classifier |
| `summary` | Cartographer, Herald, Archivist (optional) | Fast | `summary` | No summary shown |
| `settings.test` | Settings page | Probe | None | Error in the UI |

Three rules keep the layer honest. The model is never in the safety path: Warden, Verifier, approval and kill switch are plain code, and a CI check verifies that the Brain is not imported there. Known faults use a recipe before any model call, so the cheapest and fastest repair needs no model at all. Every budget is a gate rather than a warning: per incident (for example three patch attempts), per task (eight steps), per organisation per day, and provider-window counters that align with the subscription's 5-hour, weekly and monthly limits. If a cap is hit, the call is refused, a ledger row records why, and the incident continues along its deterministic path.

### 15. Layer 7: integrations and delivery

HEALIX touches the outside world in a small number of defined places. Outbound only: nothing calls in except the console and API through the TLS proxy.

| Part | Technology | Job |
|---|---|---|
| GitHub | REST API with a personal access token or GitHub App token | Create branch `swarm/incident-<id8>`, commit, open PR; never merge, never target the base branch |
| Connected projects | HTTP health checks; journald through `journalctl` with a cursor per source | Detection inputs for probes and log bursts |
| Rehearsal target | SSH, `rsync`/`tar`, `systemctl` restart (or a local supervisor process) | Copy build, check `free -m` headroom, swap previous release, restart, health gate 25 s, canary replay |
| Production target | The project's `deploy.prod` manifest, reached only through `promote()` | Production deploy after staging success and (for L1/L2) human approval; automatic rollback |
| Webhooks | HMAC-SHA256 signature header, one retry today, transactional outbox in Phase 2 | Tell subscribers about incidents, patches, deployments |
| Chat actions | `/api/chat` with a five-action allow-list (check everything, list problems, diagnose incident, assign task, create agent) | Operator commands through the console, with guardrails |
| Host tools | `git`, `rsync`, `tar`, `journalctl`, `systemctl`, `free -m`, `openssl`, `/bin/sh` | Only the tools deployment and verification need |
| Outbound fetch | Node `fetch` with `AbortSignal` timeouts everywhere | Every call has a deadline; failures are recorded, never silent |

### 16. Layer 8: data and persistence

PostgreSQL 19 is the only data store. The product ledger lives in `swarm_local`; Temporal keeps its state in `temporal` and `temporal_visibility` on the same cluster with separate roles; backups cover all three. There is no Redis, no message broker and no vector store. The ledger holds 26 tables in six logical groups, from tenancy and settings to the verbatim transcript.

| Group | Tables | Notes |
|---|---|---|
| Tenancy and settings (5) | `orgs`, `api_keys`, `webhooks`, `webhook_deliveries`, `settings` | Hashed keys and scopes; `settings.writes` is the persistent kill switch |
| Projects and telemetry (5) | `subjects`, `slo_samples`, `log_signatures`, `logs_cursor`, `notifications` | Checks, deploy manifest, test command and confidence floor per project |
| Code map (3) | `repo_files`, `symbols`, `index_runs` | Symbols by file, kind, line and route |
| Incidents and delivery (4) | `incidents`, `incident_steps`, `deployments`, `approvals` | Generated level (L1–L4), occurrences, hypothesis, patch, PR link, deploy status |
| Agents and skills (3) | `agents`, `skills`, `skill_runs` | Tier, accuracy, spawn depth, skills file; draft → tested → active |
| Work and transcripts (6) | `runs`, `llm_calls`, `chats`, `tasks`, `task_steps`, `agent_messages` | Verbatim prompts and responses, tokens, latency; task steps and delegation |

Three practices keep the data dependable. Migrations are numbered SQL files applied by a tracked runner (`schema_migrations`), and CI builds a database from scratch to prove them. Nightly logical dumps plus write-ahead-log archiving give point-in-time recovery; both are copied off-host and a restore is drilled, not assumed. Retention jobs trim samples, transcripts and step logs to configurable windows while the incident record itself stays. A vector extension (pgvector) would live in this same database, and only starts when a semantic recall need is measured.

### 17. Layer 9: trust, testing and operations

Quality is the layer the other eight are judged by. Production runs on a single Linux host with native services (Node.js API and worker under systemd), Temporal, PostgreSQL and the monitoring stack — no containers, by decision. The release path is GitHub Actions: syntax and lint checks, unit tests, the acceptance scripts against an ephemeral PostgreSQL, a migration check, then deploy by pulling the tagged commit, `npm ci --omit=dev` and restarting the systemd units. Roll-back is a flag or a unit restart, not a rebuild.

| Area | Technology | Job |
|---|---|---|
| Structured logs | JSON logger with `request_id`, `org_id`, `incident_id`, `workflow_id` | Follow one incident across API and worker by id |
| Metrics | Prometheus (`prom-client`) plus Temporal SDK metrics | HTTP latency, incidents by state, queue depth, model tokens and cost |
| Dashboards and alerts | Grafana and Alertmanager | Dashboards; alerts to a named on-call channel for failed workflows, backlog, SLA breach, missed schedules, Temporal or database down |
| Traces | OpenTelemetry SDK and auto-instrumentation, Temporal OTel interceptors, OTLP collector, Tempo | One trace per incident through API → workflow → activity → model → deploy |
| Business audit | The ledger and Temporal Web UI | What happened, step by step, for people |
| Unit tests | `node:test` suites for state guards, Warden, fingerprints, factory thresholds | Policy code has a pass and a fail test |
| Acceptance tests | The seven existing `acceptance-*.mjs` scripts and the drill scenarios | Product behaviour on a real database in CI |
| Workflow tests | `@temporalio/testing` with mocked model, GitHub and deploy; shadow parity before cutover | Orchestration is tested without real clocks |
| Agent evaluation | Golden incident set scored for diagnosis accuracy, patch acceptance, gate precision, time to PR, cost and escalation | A prompt or model change shows a measured delta |
| Console tests | Playwright smoke over the 15 pages | Broken screens block merge |
| Performance | k6 or autocannon HTTP baseline; workflow throughput; slow-query log | Thresholds tracked per release |
| Chaos and restore drills | Worker kill, server restart, database restore, duplicate delivery, kill switch mid-incident | Recovery is demonstrated quarterly and on release |
| CI/CD and deployment | GitHub Actions; native systemd; TLS reverse proxy; install script and unit files | Reproducible changes with a one-flag rollback |
| Backups and runbooks | Nightly dump, WAL archiving, off-host copy, restore runbook; start/stop, upgrade, schema, stuck workflow, retry storm runbooks | A person can recover the system at 3 a.m. from a page of instructions |

The absence of containers is a conscious trade: fewer moving parts on one host, in exchange for discipline in two places — the install script and the systemd unit files are versioned, and Ansible is adopted when a second host appears.

### 18. How the layers connect

```
Connected projects (health URLs) · journald logs · GitHub repos
        │ probes / log reads (outbound)      ▲ branch + PR (never merge)
        ▼                                    │
Console / browser ──HTTPS──► TLS proxy ──────► API process (server.mjs)
  15 static pages · sessions · CSRF · keys      node:http · Temporal client
                                                 │ start / signal / query
                                                 ▼
                                Temporal Service — small deployment
                                1 server process + Web UI (private network)
                                databases: temporal · temporal_visibility
                                     │ task queues
                                     ├── Schedules: probe 60 s · log scan · settle ·
                                     │     reindex 10 min · autopilot 15 min
                                     ├── Workflows: IncidentWorkflow · TaskWorkflow
                                     └── Workers: activities wrapping HEALIX modules
                                           ├── Cartographer · Surgeon · Warden ·
                                           │     Verifier · Herald · GitHub · Factory
                                           ├── LLM Brain ──► OpenCode Go gateway
                                           │     (Ollama + gemma4:12b for local dev)
                                           └── every action → ledger

                  PostgreSQL 19 — swarm_local (26 tables) + temporal + temporal_visibility

Observability: JSON logs + Prometheus metrics + OpenTelemetry traces → Grafana
Alerts → Alertmanager → on-call
Delivery: GitHub Actions → tests → pull + npm ci + systemctl restart
```

Traced end to end an incident looks like this. A probe fails; a Sentinel schedule activity records an `slo_sample` and opens (or bumps) an incident in `swarm_local`. The schedule starts `IncidentWorkflow` with that incident's id. The workflow calls Cartographer, then Surgeon; Surgeon asks the LLM Brain for a patch only if no recipe matches, and the Brain records the call in `llm_calls`. The workflow runs Warden and Verifier as activities, then the GitHub activity opens the pull request, and Herald rehearses on staging with a health gate and a canary replay. If the incident is L1 or L2 the workflow writes an approval row and waits; an operator signs in to the console, reads the room and sends the approval signal; the promote activity runs, and a failed production gate rolls back automatically. Every step in that chain left a ledger row and a span.

### 19. Why this stack

| Decision | Reason |
|---|---|
| Node.js 24 LTS, ESM, no build step | One language and one runtime for API, workers and scripts; nothing to compile; the only dependency is the PostgreSQL driver |
| PostgreSQL for the ledger, Temporal state and later vectors | One reliable store to back up, restore, audit and reason about; no Redis, broker or vector database until a measured need exists |
| Temporal OSS (MIT) for durable orchestration | Crash recovery, retries, timers, signals, schedules and task queues out of the box; official TypeScript SDK; a documented small deployment fits one host |
| HEALIX keeps its own state machine, gates and ledger | Safety is domain logic and cannot be delegated to a framework; Temporal runs the work, HEALIX decides what is allowed |
| No agent framework (LangGraph, CrewAI, AutoGen, Microsoft Agent Framework) | They would duplicate the state machine and ledger; most are Python-only; LangGraph's production server is Elastic-2.0, not open source |
| One LLM Brain; OpenCode Go in production, Ollama locally | One policy for retries, budgets, validation, redaction and audit; flat-rate subscription with curated coding models; OpenAI-compatible boundary means a provider swap is configuration |
| Recipes before the model | Cheapest, fastest and safest for known fault shapes; no model call, no quota, no prompt risk |
| Static HTML console, no SPA framework | Fifteen pages on the same REST API; no bundler or framework to keep current; quick to review and secure |
| Prometheus, Grafana, OpenTelemetry, Tempo, self-hosted | No SaaS cost or data leaving the host; one incident traceable by id across every process |
| Native install under systemd, no containers | Deliberate decision: fewer moving parts for a small team; versioned install script and unit files; Ansible when a second host exists |
| GitHub Actions with tests, evaluation and drills | Production readiness is proven by gates and scores, not asserted |
| Small Temporal deployment without HA | Matches current scale and workload; HA is a documented upgrade when an availability target exists |

Considered and set aside. DBOS Transact was the strongest alternative orchestrator — MIT, a TypeScript library on PostgreSQL with no extra service — and remains the named fallback if the team ever refuses to operate Temporal; it lost on maturity, lack of namespace-style isolation and a commercial control plane (Conductor) for cluster operations. LangGraph.js is an excellent agent-graph library, but its open-source form has no task queue, scheduler or runtime isolation and its production server is Elastic-2.0 with a licence key. CrewAI and Microsoft Agent Framework are Python or .NET/Go only (AutoGen is archived). Kafka, RabbitMQ and NATS were set aside because Temporal signals plus a transactional outbox cover the need at this volume. Redis was set aside because Temporal removes the queue need and PostgreSQL handles limits and sessions. A separate vector database and pgvector today were set aside because no semantic recall use case exists yet. Kubernetes was set aside because one host and one team do not need it. Docker and Docker Compose were removed from the plan by decision: native systemd services with a versioned install script are simpler here. Observability SaaS, Vault, an LLM gateway appliance (LiteLLM, Bifrost) and Temporal Cloud are deferred until a trigger: log volume, regulated secrets, more than two providers, or an availability target, respectively. Airflow, Prefect, n8n and Dify were rejected as batch or low-code tools that do not fit a low-latency, approval-gated repair loop.

Model choices considered and set aside. Free-tier gateway models are for OpenCode clients, not for an API product; models above roughly 14 billion parameters need 24–32 GB of memory and do not fit the 16 GB development laptop; older coder models (Qwen2.5-Coder 14B, DeepSeek-Coder-V2) were rejected for writing tool calls as plain text; embedding models wait for a vector use case.

What to verify before each decision. Model names, provider prices, usage limits, licences, memory needs and Node and Temporal releases change quickly. Verify them at the time of each decision, and test every model, template and workflow on real incidents and real projects.
