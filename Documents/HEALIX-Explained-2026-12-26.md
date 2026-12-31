# HEALIX — Setup notes and full explainer

Date: 2026-12-26
Source: `~/Desktop/HEALIX_2026-12-26/Code/swarm` (unzipped from `HEALIX-source-2026-12-26.zip`)
Local console: http://127.0.0.1:3300

---

## 1. What HEALIX is

HEALIX (internally still called **swarm** everywhere in the code) is an autonomous
operations system. It watches connected web projects through health checks and log
feeds, turns faults into deduplicated **incidents**, classifies them into four
levels, diagnoses the cause against the project's own source code, writes a
one-line fix, pushes it through safety gates and tests, opens a pull request,
deploys it to a rehearsal/staging target with health gate + canary + automatic
rollback, and — for low-severity faults, when the project opted in — promotes it
to production. Critical and High incidents always wait for a human approval
before production.

Tagline: **Detect. Adapt. Recover. Evolve.**

Stack: zero-build Node.js ESM (no framework, single HTTP server), PostgreSQL 14+,
static HTML/CSS/JS console, in-process background loops. Only npm dependency: `pg`.

---

## 2. How it is put together

```
swarm/
  src/        backend modules (≈4.5k lines)
    server.mjs         HTTP server, REST API, page routes, chat endpoint, static files
    db.mjs             pg Pool (statement_timeout 5s so a locked table errors, not hangs)
    sentinel.mjs       health/latency probing, log ingestion, incident open/resolve
    tracer.mjs         log normalisation + signature hashing + classification
    logs.mjs           journalctl reader with cursor stored in Postgres
    indexer.mjs        repo walker → repo_files + symbols (functions, consts, classes, routes)
    cartographer.mjs   diagnosis: stack frame → file → symbol → git blame → confidence
    surgeon.mjs        patch proposal: recipe library first, then LLM (single find/replace)
    warden.mjs         patch gate: forbidden paths, secrets, dependency files, diff size
    verifier.mjs       fresh clone + apply patch + run subject's test_cmds
    github.mjs         branch / file / PR via GitHub API (never base branch, never merge)
    herald.mjs         staging deploy, health gate, canary replay, rollback, promote
    supervisor.mjs     local process runner for rehearsal targets (no systemd needed)
    pipeline.mjs       one incident: diagnose → propose → gate → verify → PR → stage → promote
    orchestrator.mjs   plan + run an incident through the state machine, budget, skills
    state.mjs          incident state machine + guards (refusals are recorded)
    autopilot.mjs      timed autonomous loop (diagnose + patch open incidents)
    worker.mjs         background task workers (claim tasks, LLM steps, delegate/report)
    factory.mjs        agents as data: tiers, probation, promotion, retirement, spawn depth
    skills.mjs         learned runbooks: draft → tested → active, with rollback
    tenancy.mjs        orgs, API keys (swk_…), scopes, request context
    webhooks.mjs       HMAC-signed outbound webhooks with retries and delivery log
    reports.mjs        SLA and cost reports with denominators
    onboarding.mjs     validation + creation of subjects
    notifier.mjs       one notification per fault (quiet window), webhook or ledger
    inject.mjs, drills.mjs  controllable fault endpoint + 12 drills (D1–D12)
    probe-cli.mjs      one-shot probe from the CLI
  public/     console: 15 HTML pages + shell.css (HEALIX brand) + app.js helper
  db/         schema.sql, seed.sql, migrations/001..013
  docs/       OPERATOR.md, QUICKSTART.md, STAGING.md, THREAT-MODEL.md
  scripts/    acceptance-*.mjs (end-to-end checks per phase)
```

### Concept map

| Concept | Table | Meaning |
|---|---|---|
| Organisation | `orgs`, `api_keys` | tenant boundary; every subject belongs to an org |
| Subject (project) | `subjects` | a watched system: health URL + optional `checks[]`, repo, repo_path clone, log_source, tier (T0/T1/T2), deploy manifest (staging + `deploy.prod`), test_cmds, forbidden_paths, confidence_floor |
| Incident (bug) | `incidents` | kind `health/latency/log/security/build/drift`, severity `high/medium/low`, generated `level` L1–L4, fingerprint unique per subject, occurrences, status, `hypothesis`, `patch`, `pr_url`, `plan`, `budget`, `needs_human` |
| Ledger | `incident_steps` | every agent action on an incident: detected, diagnosed, proposed, cleared, blocked, verified, opened-pr, deployed, rolled_back, approval-*, transition, refused |
| Telemetry | `slo_samples`, `log_signatures`, `logs_cursor`, `notifications` | latency/up samples per check label, normalised log counts, journal cursor, notification quiet window |
| Code map | `repo_files`, `symbols`, `index_runs` | indexed source files and declarations |
| Agents | `agents` | DB rows with persona/purpose/tools/tier/probation/accuracy/spawn_depth/skills_md |
| Work | `tasks`, `task_steps`, `agent_messages`, `chats` | human-assigned tasks, worker steps, inter-agent messages, project chat transcripts |
| Delivery | `deployments`, `approvals` | deploy attempts (staging/production), pending/approved/rejected promotions |
| Evidence | `runs`, `llm_calls`, `skills`, `skill_runs`, `webhooks`, `webhook_deliveries`, `settings` | token/cost ledger, verbatim model prompts+responses, runbooks, outbound hooks, persisted settings (LLM config, kill switch) |

26 tables in total (information_schema count — the brief said 24). Base schema is `db/schema.sql`; migrations 001–013 add signal depth,
diagnosis, patch pipeline, rehearsal, swarm/factory, tenancy, transcripts, chat, tasks,
chat actions, swarm loop, chat scope, and levels+approvals.

---

## 3. The incident lifecycle, step by step

1. **Watch** — `server.mjs` runs a probe tick every 60 s (`SWARM_PROBE=0` disables; in
   this local setup it is off until you enable it or press *Check everything now*).
   `sentinel.probeAll()` tests each subject's `checks[]` (or a single derived health
   check): status match → marker match → latency budget, in that order of precedence,
   so one fault produces one incident. Every result is also stored in `slo_samples`.
   Failures open an incident keyed by `sha1(slug|kind|title)`; repeats bump
   `occurrences` instead of creating new rows. Log faults come from
   `journalctl -o json --after-cursor …` with a durable cursor, normalised by
   Tracer (UUIDs, paths, timestamps, emails, durations → placeholders) and grouped
   into signatures; ≥ `log_threshold` (default 5) occurrences open a `log` incident.
   When a subject is healthy again, only `health`/`latency` incidents without a PR
   are auto-resolved; log incidents settle after 15 quiet minutes.

2. **Levels** — level is a Postgres *generated column* on `incidents`:
   - **L1 Critical** — severity `high` and kind `health` (service unavailable)
   - **L2 High** — severity `high`, other kind (user-facing errors / log bursts)
   - **L3 Medium** — severity `medium`
   - **L4 Low** — everything else

3. **Diagnose (Cartographer)** — extracts stack frames from the incident text,
   maps the path onto the indexed repo (`repo_files`) by longest suffix, finds the
   enclosing symbol, runs `git blame` for author/date/commit. Confidence is built
   from evidence only: +0.45 frame resolves, +0.15 symbol, +0.10 function name
   matches symbol, +0.05 route, +0.10 blame found, +0.05 commit ≤14 days old.
   Verdict is `actionable` when confidence ≥ subject `confidence_floor` (default
   0.55), otherwise `insufficient`. It refuses to guess on ambiguous single-segment
   paths. Without an indexed repo it bottoms out at 0.05/0.20.

4. **Propose (Surgeon)** — one file, one exact line replaced:
   - first a deterministic recipe (`optional-array`: guard an unguarded
     `const x = obj.foo;` before `.length/.map/.reduce` etc. when the fault is
     `Cannot read properties of undefined`);
   - otherwise an LLM call (OpenAI-compatible chat completions, `temperature 0`,
     JSON `{find, replace, explanation}`; if the model returns emptiness because it
     spent its budget thinking, one retry with double tokens). The find string must
     match exactly once. Verbatim prompt/response/tokens are stored in `llm_calls`.

5. **Gate (Warden)** — blocking checks: forbidden path globs (default `**/auth*`,
   `**/billing*`, `**/migrations/**`, `**/*.pem`, `**/*.key`, `**/.env*`,
   `**/secrets*/**`, `**/session*`, `**/permissions*`, `**/tenan*`), secret patterns
   in added lines (private keys, AWS keys, sk-…, gh*_…, xox…, nvapi-…, AIza…,
   hard-coded credentials), any `package.json`/lockfile change, and size limits
   (≤40 changed lines, ≤3 files by default). Any finding blocks.

6. **Verify (Verifier)** — fresh shallow clone of the repo to a temp dir, writes the
   patched file, runs the subject's `test_cmds` through `/bin/sh`; non-zero exit or
   no command is not a pass. (For `require_tests` subjects, the baseline suite
   output and test source are also captured before proposing so the LLM sees the
   assertions.)

7. **Write (github.mjs)** — creates branch `swarm/incident-<id8>` (hard-refuses the
   base branch), commits the file, opens a PR with diagnosis, change, gates and
   evidence. The system never merges and never pushes to main.

8. **Rehearse (Herald)** — if the subject has a `deploy` manifest, the PR branch is
   deployed automatically (`SWARM_AUTO_STAGE != 0`): fetch tarball from GitHub (or
   copy a prebuilt tree with `source.type="copy"`, optional `link_node_modules` /
   `link_next`), optional build only if `free -m` shows headroom (refuses rather
   than attempting), swap current dir → `.prev`, restart (systemd unit or local
   supervisor process), health-gate up to 25 s, then canary-replay `deploy.replay`
   paths; each path may declare `expect_status`; latency budget is
   `max(1500 ms, 3 × 24h p95)`. Any failure → automatic rollback to `.prev`,
   restart, health-check, recorded as `rolled_back`. Deploys are rows in
   `deployments` with canary JSON, health_ms, error, rolled_back.

9. **Promote / Approve** — if `deploy.prod.auto === true`:
   - L1/L2 → an **approval** row (`kind='promote'`, title, impact, level, payload
     with the staging deployment id) is created and the incident records
     `awaiting-approval`. Approve (`POST /api/approvals/:id/approve`) runs
     `promote()`, which deploys the same revision to `deploy.prod` with the same
     health gate + canary + rollback; Reject closes it.
   - L3/L4 → promoted automatically.
   `promote()` requires the source deployment to be `deployed` (staging-proven),
   requires `deploy.prod.{target_dir, unit, health, source}` and reuses `deploy()`
   in production mode.

10. **Operate** — the kill switch `POST /api/swarm/writes {"on":false}` sets
    `SWARM_WRITES=0` and persists in `settings`; orchestrator/pipeline refuse to
    write branches while off.

### State machine (state.mjs)

```
open         → diagnosing, needs_human, resolved
diagnosing   → patching (guard: actionable), needs_human, resolved
patching     → verifying (guard: warden cleared), needs_human
verifying    → staged (guard: tests green), needs_human, rolled_back
staged       → released (guard: human_only — always refused), rolled_back, resolved
rolled_back  → diagnosing, needs_human, resolved
needs_human  → diagnosing, resolved
resolved     → open
```

Illegal transitions and failed guards are refused and written to `incident_steps`
as `refused`. Step budget per incident defaults to 24 (`SWARM_MAX_STEPS`); when
exhausted the incident goes to `needs_human`.

### Orchestrator, autopilot, workers

- `orchestrator.plan()` records the intended sequence; `run()` enforces budget,
  auto-creates a specialist agent for unseen log fault classes, applies the first
  matching **active skill**, then runs diagnose → patch. It never calls a tool
  itself; each action is a named step handed to a specialist.
- **Autopilot** (`SWARM_AUTOPILOT=1`): every 15 min, up to 2 open incidents with no
  PR and no `needs_human`, diagnose; skip if confidence < 0.55; if
  `SWARM_WRITES=1`, patch (which can open a PR and stage), never merges.
- **Workers** (`SWARM_WORKERS`, default 2): claim tasks atomically (`for update
  skip locked`), up to 8 steps each (`SWARM_TASK_STEPS`), one LLM decision per step
  (`thought` + optional `delegate`/`report`), writes `task_steps`,
  `agent_messages`, heartbeats, re-queues stale tasks after 10 min.

### Agents and the factory

Agents are rows in `agents`, seeded with Orchestrator, Sentinel, Tracer,
Cartographer, Surgeon, Warden, Verifier, Herald, Archivist. New agents (from
`/api/agents`, `/api/swarm/staff`, chat action `create_agent`, or auto-specialist
per log fault class) start at **T0 on probation** (10 runs). Each outcome
(`recordOutcome`) updates runs/correct_count/accuracy: accuracy ≥ 0.70 with ≥ 10
correct promotes T0→T1; accuracy < 0.70 after 20 runs retires the agent. Spawn
depth is capped at 2. `skills_md` is the agent's personal skill file (also written
to `SWARM_STATE_DIR/skills/<name>.md`). `/api/swarm/staff` can generate up to 200
domain specialists (Deploys, Databases, Queues, …).

### Skills

`skills` are runbooks with steps (each needs `tool` + `expect`; `deploy`, `merge`,
`release`, `rotate-key`, `delete-data` are forbidden), assertions (tests) and a
rollback. Status draft → tested (when steps/assertions/rollback are complete) →
active (only from tested). Active skills are matched by `trigger {kind, contains}`
and run before the Surgeon improvises; runs are logged in `skill_runs`, failures
trigger the rollback step.

### Chat

`POST /api/chat {agent, message, project, model}`. `@Name` in the message
addresses an agent. Without an LLM configured it falls back to rules
("check everything", "what is broken"). With an LLM it sends a JSON-only system
prompt and permits five actions: `check_everything`, `list_problems`,
`diagnose_incident`, `assign_task`, `create_agent` (can write a skills_md file).
History is the last 14 message-kind turns of that project chat. Model list can be
loaded from the provider (`/api/settings/llm/models`) and picked in the composer.
Every turn, action result, token count and ms is stored in `chats` and `runs`.

### Tenancy, keys, webhooks, auth

- Orgs + API keys `swk_…` (only hash stored, prefix shown), scopes `read`/`write`/
  `admin`; `contextFor(req)` picks org from key or default org (first org).
- Scoped queries filter by `org_id` for subjects, incidents, deployments, projects.
- Optional UI basic auth via `SWARM_UI_USER`/`SWARM_UI_PASS` (unset here → open);
  server binds `127.0.0.1` only.
- Webhooks: `POST /api/hooks`, secret shown once, deliveries signed
  `x-swarm-signature: sha256=<hmac-sha256(raw body)>`, one retry, every attempt
  recorded. Events: `incident.opened`, `incident.resolved`, `patch.opened`,
  `deployment.staged`, `deployment.rolled_back`.
- Notifier: one webhook notification per fingerprint per 30-minute quiet window
  (or ledger-only if no `SWARM_NOTIFY_WEBHOOK`).
- Threat model in `docs/THREAT-MODEL.md` maps each threat to a control and a drill;
  key stance: no production release by an agent, no merges, no secrets/billing/
  auth/migration paths, untrusted text never reaches an agent that can write.

---

## 4. Console pages

| Route | Page | What it shows |
|---|---|---|
| `/` | Home | system hero ("Everything is healthy" / N critical bugs), Bugs by level (L1–L4), Needs your approval, Recent bugs, Recent runs, Agent conversations, Projects; "Check everything now" runs `/api/probe` |
| `/projects` | Projects list | all connected projects |
| `/project?slug=` | Project home | per-project overview: levels, bugs, runs, approvals, chats, deployments, symbols |
| `/connect` | Connect a project | form → `POST /api/projects/connect` (probes the health URL before saving) |
| `/p/<slug>/chat` and `/chat` | Project chat | unified conversation, `@agent`, model picker |
| `/problems` (`/incidents`) | Incidents | open/closed incident list |
| `/incident?id=` and `/room?id=` | Incident room | hypothesis, evidence, steps timeline, LLM calls, runs, deployments, approvals |
| `/approvals` | Approvals | Waiting (pending) + History; Approve/Reject buttons |
| `/tasks`, `/task?id=` | Tasks | human-assigned tasks, steps, handed-off children, inter-agent messages |
| `/activity` (`/runs`, `/executions`) | Activity | ledger of agent turns |
| `/staging` (`/rehearsal`) | Staging | subjects + deploy targets, deployments, canary results |
| `/settings` | Settings | LLM base URL/key/model/model list, test connection, load models, kill switch |
| `/agents` | Agents | roster with tiers/accuracy |

Brand: Inter + Space Grotesk, navy `#101B3D`, electric blue `#245BFF`, cyan
`#18D7E8`, violet `#8875F5`, white canvas, `public/assets/shell.css` (brand block)
and `healix-mark.png`.

---

## 5. API surface (from server.mjs)

- Health/stats: `GET /api/health`, `/api/stats`, `/api/metrics`, `/api/signals`,
  `/api/notifications`, `/api/updates`, `/api/queue`, `/api/swarm`
- Subjects: `GET/POST /api/subjects`, `POST /api/subjects/validate`,
  `POST /api/projects/connect`, `GET /api/project?slug=`, `GET /api/github/project`,
  `GET /api/github/repos`
- Incidents: `GET /api/incidents`, `GET /api/incidents/:id`,
  `GET /api/incidents/:id/timeline`, `POST …/diagnose`, `POST …/patch`,
  `POST …/orchestrate`, `POST …/plan`, `GET /api/thread/:id`
- Ledgers: `GET /api/runs`, `/api/conversations`, `/api/executions`,
  `/api/chats`, `/api/messages` (+POST), `/api/tasks` (+POST, `/:id/status`),
  `GET /api/tasks/:id`
- Chat: `POST /api/chat`
- Agents/skills: `GET/POST /api/agents`, `POST /api/swarm/staff`,
  `GET /api/skills`, `POST /api/skills/:id/(test|activate)`,
  `POST /api/outcome`
- Deploys: `GET /api/deployments`, `POST /api/deploy`,
  `POST /api/deployments/:id/promote`, `…/rollback`
- Approvals: `GET /api/approvals`, `POST /api/approvals/:id/(approve|reject)`
- Settings: `GET/POST /api/settings/llm`, `POST /api/settings/llm/test`,
  `POST /api/settings/llm/models`, `POST /api/swarm/writes` (kill switch)
- Tenancy/webhooks/reports: `/api/orgs`, `/api/keys` (+DELETE /:id), `/api/hooks`,
  `/api/deliveries`, `/api/reports/sla`, `/api/reports/cost`
- Internal: `POST /api/probe`, `/api/logs/scan`, `POST /api/index`,
  `GET /api/index/runs`, `GET /api/symbols`
- Autopilot: `GET /api/autopilot`, `POST /api/autopilot/run`

Auth: `x-swarm-token` (`SWARM_TOKEN`) for many POST routes when set; otherwise
open. `SWARM_REQUIRE_AUTH=1` additionally requires a bearer API key on `/api/*`.

---

## 6. Configuration (env)

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection string (required) |
| `PORT` | HTTP port (default 3300); binds `127.0.0.1` |
| `SWARM_LLM_URL` / `SWARM_LLM_KEY` / `SWARM_LLM_MODEL` / `SWARM_LLM_MAX_TOKENS` | OpenAI-compatible endpoint, key, default model (also editable in Settings, persisted in `settings`) |
| `SWARM_LLM_MODEL_LIST` | optional comma list of chat models |
| `SWARM_UI_USER` / `SWARM_UI_PASS` | basic auth for console (unset → open) |
| `SWARM_TOKEN` | shared token for `x-swarm-token` routes |
| `SWARM_WORKERS` | worker count (0 = off; default 2) |
| `SWARM_AUTOPILOT` (`1`) / `SWARM_AUTOPILOT_EVERY_MS` / `SWARM_AUTOPILOT_LIMIT` | autonomous loop |
| `SWARM_PROBE` (`0` off) / `SWARM_EVERY_MS` | sentinel loop |
| `SWARM_WRITES` | kill switch (persisted as `settings.writes`) |
| `SWARM_GITHUB_TOKEN` / `SWARM_GH_REPO` / `SWARM_GH_BASE` / `SWARM_GH_APP_ID` / `SWARM_GH_APP_KEY` / `SWARM_GH_INSTALLATION_ID` | GitHub access (PAT or App) |
| `SWARM_MAX_STEPS`, `SWARM_TASK_STEPS`, `SWARM_STALE_MS`, `SWARM_STATE_DIR` | budgets/state |
| `SWARM_LOG_THRESHOLD`, `SWARM_LOG_QUIET_MIN`, `SWARM_QUIET_MIN`, `SWARM_NOTIFY_WEBHOOK` | logs/notifications |
| `SWARM_SLO_TARGET`, `SWARM_DB_TIMEOUT_MS`, `SWARM_AUTO_STAGE`, `SWARM_REQUIRE_AUTH` | misc |

The archive deliberately contains no `.env` and no live secrets.

---

## 7. What I set up locally

- **PostgreSQL 19** (Postgres.app 3.0, downloaded to `~/Applications/Postgres.app`):
  - data dir `~/.local/share/healix-pg/data`, log `~/.local/share/healix-pg/postgres.log`
  - listening `127.0.0.1:5432`, trust auth for local user `healix`, database `swarm_local`
- **Database**: `db/schema.sql` + migrations `001`–`013` + `db/seed.sql`
  (3 subjects: orilee, openconnector, swarm; 9 agents; org `nelabs`).
- **Node deps**: `npm install` (14 packages, only `pg` + transitive).
- **Server**: `~/Desktop/HEALIX_2026-12-26/Code/start-healix.sh` starts Postgres if
  needed, then `node src/server.mjs` on `127.0.0.1:3300` with
  `SWARM_PROBE=0` (no outbound probing until you run a probe or set `SWARM_PROBE=1`).
  Logs: `~/.local/share/healix-pg/swarm.log`.
- **Verified on the live instance**:
  - `GET /api/health` → `{"ok":true,"service":"swarm"}`
  - `POST /api/probe` → all 3 subjects ok (openconnector 577 ms, orilee 987 ms, swarm 3 ms)
  - all console pages load with no JS errors
  - `scripts/acceptance-signals.mjs` → 11 passed, 1 failed (the one failure is
    `journalctl` being unavailable on macOS; expected locally)
  - `scripts/acceptance-product.mjs` → 14 passed, 0 failed (tenancy isolation,
    scopes, validation, signed webhook + delivery, SLA denominators, kill switch)

### Archive bugs found and fixed while setting up

All of these are stale-write-path bugs from tenancy migration 006 making
`subjects.org_id NOT NULL`:

1. `db/seed.sql` inserted subjects without `org_id` → README's documented order
   (schema → migrations → seed) failed. Fixed: seed now selects the default org.
2. `src/server.mjs` `POST /api/projects/connect` inserted without `org_id` and
   looked subjects up across orgs by slug. Confirmed failure
   (`null value in column "org_id"`), fixed to pass `orgId` and scope the lookup.
3. `src/drills.mjs` drill subjects and four acceptance scripts
   (`acceptance-signals`, `-diagnosis`, `-patch`, `-hardening`) inserted subjects
   without `org_id`. Fixed with the default-org subselect.
4. `src/worker.mjs` had its LLM auth header mangled by the archive's secret
   scrubber (`Bearer *** || ''` instead of `Bearer ${MODEL_KEY() || ''}`), so worker
   LLM calls would never authenticate. Restored.

### Still needed to exercise the full pipeline here

- an LLM endpoint/key/model (Settings page or env) for Surgeon / chat / workers;
- a `SWARM_GITHUB_TOKEN` and a real repo with tests for PR/staging flows;
- for staging: a subject with `deploy` manifest (Linux systemd target, or a `local`
  target via `src/supervisor.mjs`);
- `acceptance-diagnosis`, `-patch`, `-staging`, `-swarm` depend on fixture repos
  (`teamhintonn/swarm-fixture`, an orders fixture) that are **not** in this archive;
- `journalctl` log ingestion only works on a Linux host;
- the Electron desktop wrapper and `/Applications/Swarm.app` mentioned in the README
  are not part of this source archive.

### Known gaps, risks and observations from reading the code

- **No auth by default.** With `SWARM_UI_USER`/`SWARM_UI_PASS` and `SWARM_TOKEN`
  unset, the console and API are open; the server binds `127.0.0.1`, so this is
  only safe locally (the live host is documented as sitting behind a proxy/basic auth).
- **Tenancy filtering is not uniform.** Subjects, incidents, deployments, keys,
  hooks and reports are org-scoped, but `/api/updates`, `/api/notifications`,
  `/api/runs`, `/api/executions`, `/api/chats`, `/api/thread/:id` and the chat
  actions (`check_everything`, `list_problems`) are not — a second org can see
  or trigger work across tenants. `docs/THREAT-MODEL.md` lists "agents are
  global, not per tenant" as a residual risk.
- **`onboarding.validate` requires `deploy.unit` even for `target: "local"`**
  manifests, while `herald.manifestOf` only requires
  `target_dir, start_cmd, health, port` for local targets. A local rehearsal
  manifest cannot be created through `POST /api/subjects` as written (it works
  if inserted directly or through `/api/projects/connect`, which skips validation).
- **Seed subjects never scan logs**: seed sets `log_hint = 'journalctl -u …'`
  but not `log_source`, and `scanLogs()` only reads rows with `log_source` set.
- **Linux-only pieces**: `journalctl` ingestion, `systemctl` restarts, `free -m`
  build headroom (on macOS `headroomMb()` returns 0, so any `build.cmd` is
  refused), and `sudo` for units. T2 staging here needs `target: "local"`.
- **Generated level + approvals**: only L1/L2 go through an approval, and only
  when `deploy.prod.auto === true`; a project without `deploy.prod` just stops
  at a staged deployment / open PR.
- **Diagnosis is deliberately narrow**: it only resolves stack frames with
  `file:line` paths that match the indexed repo (or a `/api/...` route token),
  and it only patches one exact line. A stack-less log burst therefore ends at
  `insufficient` (confidence 0.05–0.20) and goes to `needs_human`.
- **The archive is a snapshot, not a deployable release**: no `.env`, no
  Electron wrapper, no fixture repositories used by the acceptance scripts
  (`teamhintonn/swarm-fixture` and an orders fixture), no Dockerfile.

### Postgres without Docker (how it is running)

Docker is **not** a project dependency (no Dockerfile/compose in the archive). After
the user questioned Docker, I removed it from the setup and installed Postgres.app
natively under `~/Applications`. To stop/start Postgres manually:

```sh
PGBIN=~/Applications/Postgres.app/Contents/Versions/19/bin
"$PGBIN/pg_ctl" -D ~/.local/share/healix-pg/data stop
./start-healix.sh          # starts Postgres + the server
```
