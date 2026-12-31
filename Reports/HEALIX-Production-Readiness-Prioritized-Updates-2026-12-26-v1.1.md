# HEALIX — Production-Readiness Priorities (v1.1)

### Final prioritized list of major updates required to make HEALIX production-ready

Prepared 2026-12-26 · **v1.1 supersedes v1.0 (same date)** · Basis: `HEALIX-Production-Platform-Assessment-2026-12-26.pdf` (components, stack, phased roadmap) and the verified HEALIX code snapshot · Status: planning register only — no code modified

**Changes in v1.1**

| # | Change | Detail |
|---|---|---|
| 1 | **Containerisation removed** | HX-08 (container image + Compose stack) is dropped: containers are not required. Deployment is native on one Linux host — Node, PostgreSQL, Temporal server + UI, Prometheus/Grafana/Alertmanager/Tempo installed directly and run as systemd units behind a TLS reverse proxy; CI deploys by pull + restart rather than building images. Wording and dependencies of HX-09, HX-16, HX-18, HX-25, HX-26, HX-27 and Definition #8 are adjusted accordingly. For the update plan this withdraws the container recommendations of the Production Platform Assessment (§1.1, §4G, §6, §7); the rest of that report stands. |
| 2 | **Console UI updates added** | **HX-48** (P1) Console auth, session and API-key management UI; **HX-49** (P1) Console operations, states and accessibility UI. Evidence: the 15 static pages have no login/logout screen, every page carries an inline `<script>`, and no SLA/workflow-status views exist. |
| 3 | **Counts re-based** | 36 updates (was 35); ≈ 70.5 engineer-days (was 67): −1.5 d container image, −0.5 d image build in CI, +5.5 d for the two UI updates. |

## 1. How to read this list

This is the ordered answer to "what must change before HEALIX can be called production-ready". Every item closes a gap identified in the assessment (or a requirement it recorded), names an acceptance test ("Done when"), and carries an order-of-magnitude effort for **one engineer familiar with the code** (excludes code review, security audit and vendor approvals; ±40%). Windows are relative to approval (T0); no calendar dates are invented.

| Tier | Meaning | Updates | Effort (engineer-days) | Timing |
|---|---|---|---|---|
| **P0 — Blockers** | Must be true before **any** production traffic touches HEALIX | 11 | ≈ 13.5 | T0 → +2–3 weeks |
| **P1 — Required before cutover** | Must be true for the **production-ready sign-off** (durable orchestration, safety, observability, UI, operations) | 18 | ≈ 45.0 | +3 → +10 weeks |
| **P2 — Complete production operations** | Finish the operating model in the first ~60 days after go-live | 7 | ≈ 12 | +10 → +12 weeks |
| **Total — production-ready** | P0 + P1 + P2 | **36** | **≈ 70.5** | ≈ 14 weeks solo · ≈ 8 weeks with two engineers |

A fourth tier, **P3 — deferred scale** (12 items, §5), is explicitly **not required for production-ready**: it begins only when its named trigger fires and is tied to the Quarter-2 multi-swarm phase.

## 2. The prioritized list

### 2.1 P0 — Blockers (before any production traffic)

| ID | Major update | Area | What changes and why | Done when (acceptance) | Effort (d) | Depends on |
|---|---|---|---|---|---|---|
| **HX-01** | Mandatory, fail-closed production authentication | Security | Prod boot refuses to start without auth; console and `/api/*` require valid credentials or a scoped key; invalid/unknown key returns 401 with **no default-org fallback**; open keyless access and `basicOk()` default-pass removed in production mode. Evidence: `basicOk()` returns true when UI creds unset; `SWARM_REQUIRE_AUTH` is opt-in and only checks header presence. | Prod boot fails without auth config; unauthenticated `/` and `/api/*` return 401 (except `/api/health`); an arbitrary bearer token cannot reach data; test covers it. | 1 | — |
| **HX-02** | Secrets out of the database | Security | LLM key, GitHub token/App key and DB credentials live in env/secret files (chmod 600; SOPS+age if stored in repo); the `settings` table stores only masked references; rotation runbook added. Evidence: `settings.llm` saves the provider key in plaintext and restores it into `process.env`. | No plaintext secret exists in the database, backups or settings API responses; boot reads only env/secret files; rotation is documented and tested without schema change. | 0.5 | — |
| **HX-03** | One central kill switch on every write path | Reliability / Security | A single `assertWrites(ctx)` check in workflow gates, pipeline `patchIncident()`, deploy/promote/rollback, notification/webhook senders, skill actions; direct bypass routes blocked. Evidence: kill switch checked only in `orchestrator.run()` and autopilot; the direct patch route bypasses it. | With `writes.off`, every write, deploy, promote and tool action refuses and records an `incident_steps` row; test covers the direct patch route. | 1 | — |
| **HX-04** | Complete tenant isolation + cross-org tests | Security | Shared org-scoped query helper; add the missing `org_id` predicates (runs, chats, updates, thread, reports); an automated test per org-scoped route proves org A cannot read org B. Evidence: threat model lists uneven org filters as a residual risk. | Every org-scoped route is covered by a passing cross-org test in CI; no keyed request can fall back to a default org. | 2 | — |
| **HX-05** | Loop and worker safety fixes | Reliability | Re-entrancy guard on the 60 s Sentinel tick and autopilot; task attempt cap + exponential backoff + terminal error (no infinite requeue); SIGTERM drains timers, stops workers, releases leases. Evidence: async tick under `setInterval` with no overlap guard; `attempts` never bounds retries; SIGTERM only closes server/pool. | A slow tick cannot overlap (test); a task stops after N attempts with the error recorded; no row is left `doing` after a graceful restart. | 2 | — |
| **HX-06** | Migration runner with `schema_migrations` | Database | Tracked, idempotent SQL migration runner and a `schema_migrations` table; CI builds a fresh database from schema + all migrations. Evidence: 13 migrations applied manually; no tracking table. | Fresh database builds from schema + migrations in CI; re-running is a no-op; current schema version is recorded. | 0.5 | — |
| **HX-07** | Scheduled backups, PITR and a tested restore | Reliability / Database | Nightly dump + WAL archiving / PITR (managed PostgreSQL or pgBackRest), off-host copy, documented RPO/RTO, restore into a scratch database and verify ledger counts. Evidence: `pg_dump` appears only inside an acceptance drill; no scheduled job exists in the repo. | Backup runs on schedule with an off-host copy; a restore drill recreates `swarm_local` with matching counts inside the stated RTO. | 1 | HX-06 |
| **HX-09** | CI/CD pipeline (GitHub Actions) | Infrastructure / Testing | Workflow: install, syntax/lint, unit tests, the 7 acceptance scripts against an ephemeral PostgreSQL, migration check, then deploy by pulling the tagged commit on the host, `npm ci --omit=dev` and restarting the systemd units (no image build). Evidence: no `.github/` workflow in the snapshot. | A pull request is blocked by failing tests; main deploys through the pipeline with the commit recorded; the deploy job is one step with a documented rollback. | 1.5 | HX-06 |
| **HX-10** | Unit-test baseline + acceptance suite in CI | Testing | `node:test` suites for every `state.mjs` transition and guard, each Warden gate, fingerprints, factory promotion/retirement thresholds and skill forbidden tools; the 7 acceptance scripts run in CI. Evidence: no unit-test runner; acceptance scripts run manually. | Each state transition, guard and Warden gate has a pass and a fail test; all 7 acceptance scripts run green in CI on a fresh database. | 2 | HX-09 |
| **HX-11** | Structured JSON logging with correlation IDs | Monitoring | Structured logger (e.g. pino) with `request_id`, `org_id`, `incident_id`, `workflow_id`; replaces free-text console lines; auth headers and secrets redacted. Evidence: logging is `console.log`/`console.error` strings. | Log lines are parseable JSON carrying correlation IDs; one incident can be followed across API and worker entries by ID. | 1 | — |
| **HX-12** | Prometheus metrics, readiness and uptime probe | Monitoring | `prom-client` `/metrics` (HTTP latency, incidents by status, task queue depth, LLM latency/tokens/cost); `/ready` checks DB connectivity; external uptime probe on `/api/health` alerts to a named channel. Evidence: `/api/metrics` returns JSON SLO data only; no time series, no readiness, no alerting. | Prometheus can scrape `/metrics`; `/ready` returns 503 when the DB is unreachable; a failed uptime probe raises an alert. | 1 | — |

**P0 subtotal: 11 updates · ≈ 13.5 engineer-days.**

### 2.2 P1 — Required before production cutover

| ID | Major update | Area | What changes and why | Done when (acceptance) | Effort (d) | Depends on |
|---|---|---|---|---|---|---|
| **HX-13** | LLM adapter consolidation | LLM infrastructure | One module owns provider URL/key/model, the `x-opencode-session` header (only for opencode.ai), timeouts, retries, zod validation of LLM JSON, per-purpose model settings (diagnosis / chat / worker), token/cost accounting, circuit breaker and daily budget cap. Evidence: four direct `fetch` call sites; one global `SWARM_LLM_MODEL`, default `hy4-flash-free`. | All callers use the adapter; malformed LLM JSON is rejected and retried once before the step fails; model per purpose is config; spend per incident/day is visible and capped. | 3 | HX-02 |
| **HX-14** | Prompt/response redaction and retention | Security / LLM | Redact secrets and PII before prompts leave the host and before rows are stored; scheduled retention job (default 30 days) over `llm_calls`, `incident_steps`, `slo_samples`, `runs`; make the control real — the threat model already claims it. Evidence: no redaction/retention implementation exists. | Redaction unit tests pass (token/key/email patterns masked); retention job deletes expired rows on schedule; the threat model matches code. | 2 | HX-06, HX-13 |
| **HX-15** | API hardening | Backend / Security | zod validation on request bodies and params; rate limits per key/IP and login throttling; security headers (HSTS, CSP, frame, nosniff); 1 MB body cap enforced with a consistent error envelope; TLS terminated at the reverse proxy. Evidence: no validation library, rate limiting or security-headers code. | Invalid payloads return 400 before touching SQL; a rate-limit test returns 429; security headers present; only TLS is exposed externally. | 2 | HX-01 |
| **HX-16** | Supply-chain hygiene | Security | Dependabot/Renovate for dependency PRs, `npm audit` in CI, a dedicated non-root service user, pinned Node LTS and lockfile enforcement (`npm ci`), secret scanning; new runtime dependencies require review. Evidence: one dependency today but no audit or install-pinning controls. | CI fails on a high vulnerability or leaked secret; services run as a non-root user; dependency-update PRs are automatic. | 1 | HX-09 |
| **HX-17** | Append-only audit + least-privilege DB roles | Security / Database | Separate roles: app role without UPDATE/DELETE on ledger tables (`incident_steps`, `runs`, `llm_calls`), migration role, Temporal role; nightly ledger export. | A permission-denied test proves the app cannot alter or delete ledger rows; roles are provisioned by migration and documented. | 1.5 | HX-06 |
| **HX-18** | Temporal OSS deployment (small) | Orchestration / Infrastructure | Staging then production (native binaries under systemd — no containers): one server process, PostgreSQL `temporal` + `temporal_visibility`, schema tool, private Web UI, metrics endpoint, both databases in the backup job; `NUM_HISTORY_SHARDS=512` at first start; one namespace per environment. | Workflows run; the Web UI is reachable only on the private network; both Temporal databases are backed up; Temporal metrics are scraped. | 2.5 | HX-07, HX-09 |
| **HX-19** | API/worker split + Temporal workers | Backend / Orchestration | `api` = `server.mjs` + Temporal client; a new `worker` entry registers workflows and activities; worker concurrency replaces `SWARM_WORKERS`; in-process loops retired behind an `ORCH_ENGINE` flag. Evidence: one process currently boots HTTP, timers, workers and autopilot. | The API can restart without interrupting running workflows; workers scale independently; no business loop remains in the API process. | 3 | HX-18 |
| **HX-20** | Durable incident workflow + activities + idempotency | Orchestration / Reliability | `IncidentWorkflow` runs the plan, budget and guards from `state.mjs`; activities wrap diagnose, propose, Warden, verify, PR, stage, promote and rollback with explicit retry, timeout and heartbeat policies; idempotency keys stored in the ledger for every side effect. | Killing a worker mid-incident resumes with no duplicate PR, deploy or webhook; refused transitions stay recorded; parity with the legacy pipeline on fixture incidents. | 4.5 | HX-18, HX-19, HX-03, HX-05 |
| **HX-21** | Schedules and signals replace timers | Orchestration / Communication | Temporal Schedules for probe (60 s), log scan, settle, reindex (10 m) and autopilot (15 m); kill-switch changes and cancellation as signals; status queries for the console. Evidence: `setInterval` timers and polling. | No in-process interval remains; a missed schedule raises an alert; the kill-switch signal stops a running workflow within seconds. | 2 | HX-18, HX-19, HX-20 |
| **HX-22** | Durable HITL approvals with SLA | Human approvals / Reliability | The approval API writes the `approvals` row and sends an update/signal to the waiting workflow; the workflow waits on a durable timer; approve runs the promote activity, reject closes; an SLA breach re-notifies and escalates. | A run paused at approval for a simulated 24 h resumes correctly (time-skipped workflow test); reject closes cleanly; SLA timer escalates to the on-call channel. | 2 | HX-20, HX-21 |
| **HX-23** | Transactional outbox for webhooks and notifications | Communication / Reliability | The event and an outbox row are written in one transaction; a delivery activity retries with an idempotency key and HMAC signature; delivery log retained. Evidence: webhook POST follows the DB write with one retry, so a crash can lose or duplicate it. | A crash between the DB write and the POST loses nothing; a duplicate-delivery test is suppressed; the existing HMAC verification test still passes. | 2 | HX-18, HX-20 |
| **HX-24** | Workflow tests + shadow-mode parity before cutover | Testing / Orchestration | `@temporalio/testing` workflow tests (guards, retries, approvals, kill switch) with mocked LLM, GitHub and deploy; shadow mode on one canary subject — Temporal path runs dry-run activities while the legacy path executes — comparing decisions, gates, steps and refusals. | The parity report shows identical outcomes across N incidents; workflow tests run in CI; flipping the cutover flag forward and back is tested. | 3.5 | HX-10, HX-20, HX-13 |
| **HX-25** | OpenTelemetry tracing | Monitoring | OTel SDK and auto-instrumentation in API and worker (HTTP, `pg`, `fetch`), Temporal OTel interceptors, OTLP to a Collector; spans carry `incident_id`, `org_id`, `workflow_id`; traces stored in Tempo. | One incident's trace spans API → workflow → activities → LLM → deploy and is queryable by incident ID. | 2 | HX-11, HX-19 |
| **HX-26** | Grafana dashboards, Alertmanager and Tempo | Monitoring | Prometheus + Grafana + Alertmanager + Tempo installed as native services (package or binary + systemd — no containers); dashboards for API latency, workflow outcomes, task backlog, LLM latency/tokens/cost, incident MTTR; alert rules routed to the on-call channel; private Temporal UI link. | Dashboards show live data; alerts fire for failed workflow, queue backlog, approval SLA breach, missed schedule, Temporal or DB down. | 3 | HX-12, HX-25 |
| **HX-27** | Production deployment, cutover and runbooks | Infrastructure / Reliability | Native production install on one Linux host — Node, PostgreSQL, Temporal, monitoring — all under systemd units behind a TLS reverse proxy, env configuration, backups; cut over with `ORCH_ENGINE=temporal`; legacy loops retained one release for rollback; runbooks for start/stop, upgrade, schema, restore, stuck workflow, retry storm, kill switch. | Production runs in Temporal mode with a tested flag rollback; each runbook has been executed once in staging; alerts reach the on-call channel. | 3 | HX-18 to HX-26, HX-48, HX-49 |
| **HX-28** | Load baseline and restore/chaos drill | Testing / Reliability | HTTP baseline (`k6` or autocannon); workflow throughput with N incidents on 2 workers; drills that kill a worker, restart the server and restore from backup; results and thresholds recorded. | p95 latency and throughput baselines recorded; drills show resume without duplicates; RTO/RPO demonstrated. | 2.5 | HX-27 |
| **HX-48** | Console UI — authentication, sessions and API keys | UI / Security | Login and logout screens with HttpOnly/Secure/SameSite session cookie, CSRF token on state-changing requests and session expiry; API-key screens to create (scope picker, show-once value, copy), list prefixes and revoke; masked secret fields; inline scripts/styles moved out of the 15 pages so a CSP without `unsafe-inline` can be enforced. Evidence: no login/logout view exists; all 15 pages carry an inline `<script>`; key handling is limited to the settings page. | A browser user signs in, creates a scoped key once, sees it masked afterwards and revokes it; logged-out requests redirect to login; CSRF test passes; CSP without `unsafe-inline` holds. | 3 | HX-01, HX-15 |
| **HX-49** | Console UI — operations, states and accessibility | UI / Monitoring | Approvals screen with SLA countdown and escalation state; incident/task views showing workflow phase and waiting-for-approval; kill-switch banner and guarded control; LLM settings with masked key and test-connection feedback; honest loading/empty/error states on every page; fix nav wrapping and responsive layout; contrast/focus/labels pass; consistent timezone timestamps; brand asset cleanup. Evidence: ad-hoc fetch handling, no SLA or workflow-state views, Settings and Staging nav wrap, no accessibility pass. | All 15 pages show a visible loading and error state; an operator can see approval age and kill-switch state; keyboard-only navigation reaches every control; nav fits laptop and tablet widths. | 2.5 | HX-15 (SLA/workflow views with HX-22, HX-26) |

**P1 subtotal: 18 updates · ≈ 45 engineer-days (including UI items HX-48, HX-49).**

### 2.3 P2 — Complete production operations (first ~60 days after go-live)

| ID | Major update | Area | What changes and why | Done when (acceptance) | Effort (d) | Depends on |
|---|---|---|---|---|---|---|
| **HX-29** | Agent evaluation harness | Testing / Agent development | Golden incident set (fixture repo, known defects, recorded LLM responses) scored automatically: diagnosis accuracy, patch accepted/verified, Warden precision, time-to-PR, tokens/cost, escalation rate; results per release; CI gate on regression. | The harness runs in CI on demand and publishes a score report; a prompt or model change shows a measurable delta. | 3 | HX-10, HX-27 |
| **HX-30** | Prompt regression suite | Testing / Agent development | Prompts move into a versioned registry; fixed cases assert expected schema/outcome; the version used is recorded in `llm_calls`. | Prompt version is stored in `llm_calls`; the suite fails on regression; a prompt change requires a score report. | 1.5 | HX-13, HX-29 |
| **HX-31** | Second-provider fallback and budget alerts | LLM infrastructure | Optional secondary OpenAI-compatible endpoint behind the adapter's circuit breaker; per-day and per-tenant spend alerts computed from `llm_calls`. | A primary outage fails over or degrades to deterministic recipes with a recorded step; a spend alert fires at threshold. | 1.5 | HX-13, HX-26 |
| **HX-32** | OpenAPI contract and API docs | Backend | OpenAPI 3 specification for the REST routes validated against handlers in CI; usage docs for keys, scopes and webhook signing. | The spec is checked in and contract-tested against routes; docs cover every scope and the webhook signature. | 1 | HX-15 |
| **HX-33** | Automated chaos and soak drills | Testing / Reliability | Schedule the drill scenarios (worker kill, server restart, DB restore, duplicate delivery, kill switch mid-incident, 24 h approval wait) weekly in staging with pass/fail reporting. | Drills run on schedule with logged results; failures raise alerts. | 2 | HX-27, HX-28 |
| **HX-34** | Console end-to-end smoke tests | Testing | Playwright smoke over the 15 console pages: load, auth, incident room, approvals, chat send, settings, against a seeded database. | The suite passes in CI; a broken console page blocks merge. | 1 | HX-09, HX-48 |
| **HX-35** | Performance suite and database tuning | Testing / Database | Nightly `k6` scenarios (API mix, probe burst, workflow fan-out) with thresholds; slow-query log review and indexes. | Thresholds are tracked across releases; regressions fail the nightly run; slow queries are fixed or indexed. | 2 | HX-27, HX-28 |

**P2 subtotal: 7 updates · ≈ 12 engineer-days.**

**Grand total for production-ready (HX-01 to HX-35, plus UI HX-48 and HX-49): 36 updates · ≈ 70.5 engineer-days.**

## 3. Critical path and sequencing

Work proceeds in three convoys before the Temporal path becomes the bottleneck:

1. **Safety convoy (days 1–4, parallel):** HX-01 authentication, HX-02 secrets, HX-03 kill switch, HX-04 tenant isolation, HX-06 migration runner. Nothing else should go to production configuration before these.
2. **Reproducibility convoy (days 3–8, parallel):** HX-05 loop safety, HX-07 backups + restore, HX-11 structured logs, HX-12 metrics/readiness; then HX-09 CI and HX-10 unit tests.
3. **Orchestration convoy (the long pole, days 6–45):** HX-18 Temporal deployment → HX-19 process split → HX-20 durable incident workflow → HX-21 schedules/signals → HX-22 approvals, HX-23 outbox, HX-24 parity; in parallel HX-13/14/15/16/17 (LLM adapter, redaction, API hardening, supply chain, roles) and HX-25/26 (tracing, dashboards); closes with HX-27 cutover and HX-28 load/drill. The UI track runs alongside: HX-48 with HX-01/HX-15; HX-49 after HX-15 lands (SLA and workflow views after HX-22/HX-26); both must be finished before HX-27.

Rule of thumb: no cost- or safety-sensitive change ships without its test in the same PR; no P1 orchestration item is started while a P0 item affecting it is open.

## 4. Definition of production-ready (final gate)

HEALIX is production-ready when **all** of these are provably true:

| # | Statement | Proven by |
|---|---|---|
| 1 | No unauthenticated access to console or API and no invalid key reaches data; the console has a login screen, CSRF-protected sessions and key management | HX-01, HX-04, HX-15, HX-48 tests in CI |
| 2 | No secret exists in the database or backups; rotation is documented | HX-02 check + review |
| 3 | Kill switch stops every write, deploy and tool action, including direct routes | HX-03 test |
| 4 | An incident survives worker, API or server restart with no duplicate PR, deploy or webhook | HX-20, HX-23, HX-28 drill |
| 5 | Approvals pause a run durably and escalate on SLA breach | HX-22 time-skipped test |
| 6 | Each incident is traceable end-to-end by ID across logs, traces and ledger; alerts reach a named channel | HX-11, HX-25, HX-26 |
| 7 | Backups restore within the documented RTO; Temporal and ledger databases are both covered | HX-07, HX-28 restore drill |
| 8 | Every change passes unit + workflow + acceptance tests in CI and deploys a pinned, reproducible build (lockfile, Node LTS, systemd units) | HX-09, HX-10, HX-24 |
| 9 | LLM spend per incident and per day is visible and capped; malformed model output cannot reach a tool | HX-13, HX-31 |
| 10 | Runbooks exist and were executed once; rollback is a flag flip | HX-27 |
| 11 | Every console page has loading/empty/error states, approvals show SLA status, the kill switch is visible and guarded, and the UI is responsive and accessible | HX-49 checks, HX-34 smoke tests |

## 5. P3 — Deferred scale items (NOT required for production-ready)

These are intentionally excluded from the gate above. Each starts only when its trigger fires (Quarter 2 at the earliest, per the assessment).

| ID | Update | Trigger to start |
|---|---|---|
| **HX-36** | Multi-swarm model: `swarms` table, `swarm_id`, `MasterOrchestratorWorkflow`, `SwarmCoordinatorWorkflow`, per-swarm task queues, per-swarm pause/kill | Product requires more than one independent swarm per organisation |
| **HX-37** | Tenant namespace isolation (Temporal namespace per org) or PostgreSQL RLS | Multi-tenant customers or an audit requires database-level isolation |
| **HX-38** | High availability: multi-node Temporal + HA PostgreSQL, tested failover | A written SLA or RTO/RPO requires surviving host failure |
| **HX-39** | Semantic memory with `pgvector` 1.0 (embeddings for skills and past incidents) | Measured evidence that semantic recall beats SQL/symbol search |
| **HX-40** | S3-compatible object storage for large artifacts | Evidence or logs outgrow host disk or must be shared across nodes |
| **HX-41** | Infrastructure as code (Ansible/Terraform) | More than one host or repeated full-environment rebuilds |
| **HX-42** | Kubernetes | Multi-node autoscaling/HA requirement, or a platform team already runs a cluster |
| **HX-43** | Loki / long-term log store | Multiple hosts or compliance retention beyond journald |
| **HX-44** | Vault-style dynamic secrets manager | Regulated workloads or many rotating secrets |
| **HX-45** | MCP / A2A adapters for external tools and agents | A requirement to call third-party agent or tool servers |
| **HX-46** | Optional leaf agent SDK (e.g. OpenAI Agents SDK or LangGraph.js inside one activity) | A real agent-graph use case appears inside a single activity |
| **HX-47** | TypeScript / JSDoc type-check hardening | Team growth or a refactor needs static types; not needed for readiness |

## 6. Capacity, window reconciliation and decisions

**Capacity check against the assessment windows.** The assessment's windows (Phase 0 weeks 0–2, Phase 1 weeks 2–5, Phase 2 weeks 5–10) assumed one engineer. This register sizes the work honestly: P0 ≈ 13.5 days, P1 ≈ 45 days, P2 ≈ 12 days (≈ 70.5 engineer-days, including the two UI updates). To keep the 10-week cutover window, run P0 with **two people** (≈ 1.5–2 weeks) and split P1 between an infrastructure/observability owner, a workflow/LLM owner and the UI track (≈ 6 weeks). **Solo, plan ≈ 14 weeks** to P2 completion (≈ 11–12 weeks to go-live at HX-27). Estimates assume a developer already familiar with the codebase.

**Decisions needed before the dependent items start (unchanged from the assessment):**

| Decision | Recommendation | Needed by |
|---|---|---|
| Production hosting target | One Linux host, native install under systemd (Node, PostgreSQL, Temporal, monitoring) — **no containers**; managed PostgreSQL (PITR) optional for Phase 0–2 | HX-07, HX-18 |
| Console authentication model | Scoped API keys + Basic over TLS now; sessions/OIDC in P2 if more than two operators | HX-01 |
| Production LLM models and budget | A strong paid model for diagnosis (HX-13 `diagnosis` tier) and an economy model for chat/workers; monthly budget per org | HX-13 |
| Secondary LLM provider | Approve one fallback OpenAI-compatible endpoint and its data-processing terms | HX-31 (P2) |
| Availability target | Decide the SLA/RTO/RPO; default single host + tested backups until HX-38 | HX-27, HX-38 |

**Key risks to this plan**

| Risk | Mitigation |
|---|---|
| Solo capacity stretches the window from 10 to 13–14 weeks | Staff P0 with a second engineer, or accept the solo schedule explicitly |
| Temporal small deployment has no HA | Private binding, alerting, both DBs in backups, restore drill (HX-07/28); HA is HX-38 on SLA trigger |
| Scope creep (P3 features pulled into P0/P1) | P3 starts only on its trigger; multi-swarm is explicitly post-go-live |
| Test debt reappears after cutover | CI gates (HX-09/10/24/29/30/34) are part of the Definition of Done |
| LLM provider outage or cost spike | Adapter circuit breaker + budget caps (HX-13), deterministic recipe fallback (existing), second provider (HX-31) |
| Native-install drift (manual host setup errors now that there is no image) | Provision from a versioned install script plus checked-in systemd unit files; Ansible (HX-41) when a second host appears |

## 7. Traceability to the assessment areas

| Assessment area | Updates in this register |
|---|---|
| Agent orchestration | HX-18, HX-19, HX-20, HX-21, HX-24 (HX-36 in P3) |
| Agent development | HX-13, HX-20, HX-24, HX-29, HX-30 (HX-45, HX-46 in P3) |
| LLM infrastructure | HX-02, HX-13, HX-14, HX-31 |
| Backend | HX-01, HX-15, HX-19, HX-32, HX-48 |
| Database and storage | HX-06, HX-07, HX-17, HX-22, HX-35 (HX-39, HX-40 in P3) |
| Communication | HX-21, HX-23 |
| Infrastructure | HX-09, HX-16, HX-18, HX-27 (HX-41, HX-42 in P3) |
| Monitoring | HX-11, HX-12, HX-25, HX-26 (HX-43 in P3) |
| Security | HX-01, HX-02, HX-03, HX-04, HX-14, HX-15, HX-16, HX-17, HX-48 (HX-37, HX-44 in P3) |
| Reliability | HX-03, HX-05, HX-07, HX-20, HX-21, HX-22, HX-23, HX-27, HX-28, HX-33 (HX-38 in P3) |
| Testing | HX-09, HX-10, HX-24, HX-28, HX-29, HX-30, HX-33, HX-34, HX-35 |
| Console UI (added in v1.1) | HX-48, HX-49, HX-34 (with HX-01, HX-15, HX-22, HX-26) |

## Appendix — Evidence references (checked 2026-12-26)

- Gap evidence is stated in the "What changes and why" column and in `HEALIX-Production-Platform-Assessment-2026-12-26.pdf` §3 (baseline table: area, code evidence, gap) and §4 (per-component tables). Key code facts: no container file or CI workflow in the snapshot (containers are not required — see v1.1 change 1); no schema_migrations table; `settings.llm` holds the provider key; `/api/metrics` returns JSON SLO data only; no rate limiting, validation library, security headers, tracing, redaction or retention code; no embeddings/vector code; `basicOk()` returns true when UI credentials are unset; kill switch checked only in `orchestrator.run()` and autopilot; async Sentinel tick under `setInterval` with no overlap guard; SIGTERM closes server/pool but does not drain timers or workers; backups only appear as a drill step.
- Effort figures are engineer-days for one developer familiar with the codebase; they exclude review, security audit, vendor/procurement approvals and ongoing operations, and are order-of-magnitude (±40%).
- Companion documents: `HEALIX-Production-Platform-Assessment-2026-12-26.pdf` (stack, area tables, roadmap, risks, sources), `HEALIX-Orchestration-Platform-Evaluation-2026-12-26.pdf` (platform selection basis), `HEALIX-Orchestration-Three-Options-Comparison-2026-12-26.pdf` (management comparison).
- External facts used for planning were checked on 2026-12-26: Temporal small self-hosted deployment (one server process, PostgreSQL `temporal` + `temporal_visibility`, Web UI, no HA); Temporal TypeScript SDK/testing/interceptors packages at 1.28.0; `pgvector` 1.0.0; Node 24 LTS (EOL 2028-04-30). Full URLs are listed in Appendix B of the Production Platform Assessment.
