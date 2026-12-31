# HEALIX — Stage 8.4 Local Validation & Deferred Production-Host Report

**Project:** Nelabs / HEALIX (`swarm`)  
**Stage:** Phase 8 — Stage 8.4, Production Host, Cutover and Runbooks  
**Date:** 30 December 2026  
**Scope:** Production deployment explicitly paused by the user. All work that can be safely tested locally was completed; production-host-dependent items are deferred below. **No production service, host, or database was touched.**

**Status:** Stage 8.4 **local scope complete; production host/cutover DEFERRED** — Stage 8.4 is not closed and **M8 is not signed** until host deployment, TLS cutover, and on-host runbook rehearsals are done.

---

## 1. Repository artefacts validated locally

| Artefact | Validation | Result |
|---|---|---|
| `docs/runbooks/start-stop.md`, `upgrade-rollback.md`, `schema-migration.md`, `database-restore.md`, `stuck-workflow.md`, `retry-storm.md`, `kill-switch.md`, `model-provider-outage.md` | Exist, non-empty, indexed from `docs/runbooks/README.md` | **PASS** (8/8) |
| `docs/PRODUCTION.md` | Host layout, prerequisites, cutover, rollback agreement and blockers documented | **PASS** |
| `deploy/nginx/healix.conf.template` | Static checks: TLS cert/key directives, HTTP→HTTPS redirect, HSTS, downstream `127.0.0.1:3300`; syntax test on Linux nginx **deferred** | **PASS (static)** |
| `scripts/install-production.sh` | `bash -n` syntax OK; executable; root guard returns `run as root` when invoked non-root; Linux-only guard present; actual install **deferred** | **PASS (static/guard)** |
| Systemd units (11) | Every `.service` uses `User=healix`; `acceptance:phase8-1` B1 passed | **PASS** |
| `deploy/healix-secrets.env.example` | Placeholders documented, UI auth variables present, mode guidance present | **PASS** |
| Observability/Temporal/app configuration | Loopback bindings present in configs/services; Prometheus/Grafana/Tempo/OTel/Alertmanager configs checked in static review | **PASS (static)** |

---

## 2. Runbook rehearsals possible locally

| Runbook | Local rehearsal evidence | Production-host-dependent part deferred |
|---|---|---|
| `start-stop.md` | Restarted local PostgreSQL 19, Temporal server/UI, API (`:3300`), worker after services were stopped; `/api/health` 200 and `/ready` 200 (database + Temporal true) | systemd service status/start/stop, nginx reload, public TLS `/ready` |
| `upgrade-rollback.md` | Started temporary API on `:3396` with `SWARM_TEMPORAL=0` (documented pipeline rollback flag): `/api/health` 200; installer syntax/guard verified | `rsync`/npm install on host, `systemctl restart`, previous-version directory rollback |
| `schema-migration.md` | `node scripts/migrate.mjs --status`: migrations applied through `020-role-grants-and-audit`; `node scripts/migrate.mjs`: `0 applied, 20 already present` (idempotent) | migration on production DB under systemd stop/start |
| `database-restore.md` | Stage 8.3 drill on local host: backup `swarm_local-20261229-161751.dump`, restore to scratch DB (32 tables, 20 migrations, 5 subjects, 22 incidents), RPO marker present, restore ~1.2 s, app health 273 ms, `/ready` true | restore from production backup and off-host destination (O5) |
| `stuck-workflow.md` | Workflow state endpoint queried successfully (`/api/incidents/.../workflow` → finished state); Temporal status/health checks verified | inject/recover a stuck workflow on production Temporal under systemd |
| `retry-storm.md` | `npm run acceptance:durable` **15/15**: failed delivery pending/backoff, retry signature valid, duplicate key/row causes no second delivery, notification quiet window | production queue/retry storm drill and dashboards |
| `kill-switch.md` | Stage 8.3 drill: kill switch turned off mid-`propose`; workflow finished `refused` / `needs_human`, **0 PR, 0 deploy**; switch restored on; `/api/swarm/writes` verified | production kill-switch trip/re-enable with real on-call |
| `model-provider-outage.md` | `npm run acceptance:llm` **19/19**: circuit breaker opens and cools down, per-incident/task/org/provider budgets enforced, retention purge, settings test/model listing, metrics hooks | live provider outage/circuit recovery on host |

---

## 3. Security, supply-chain and regression checks (local)

| Check | Result |
|---|---|
| `npm run acceptance:phase8-1` | **15 passed, 0 failed** — supply chain, non-root units, secret permissions, append-only roles/grants, ledger export/off-host handling, no secrets in examples |
| `npm run audit` (high+) | **PASS** — high+ clean; reports **4 moderate severity vulnerabilities** (recorded gap/finding) |
| `npm run secret:scan` | **PASS** — 205 files scanned, 0 findings |
| `npm run perms:check` | **PASS** — secret file mode OK |
| Unit tests | **30/30 pass** |
| Workflow tests | **9/9 pass** |
| Migration status | 20 migrations applied, 0 pending; idempotent re-run |

**Security finding:** `npm audit` reports 4 moderate-severity dependency vulnerabilities (no high/critical). Owner: **Security/Platform**; review/update before go-live or record explicit accepted risk.

---

## 4. Deferred production-host items (blocked)

| Deferred item | Owner | Blocking input/missing prerequisite |
|---|---|---|
| Provision Linux production host; install Node 24 LTS, PostgreSQL 19, temporal/observability binaries, native services under systemd | Platform/Operations | Host hostname/IP, SSH root/sudo access, deployment authorization |
| Install script execution and on-host readiness verification | Platform | Linux host + populated `/etc/healix/secrets.env` |
| DNS + TLS certificate/key issuance and nginx TLS/HSTS cutover | Platform/Operations | Production domain + cert/key or ACME method |
| Rehearse each of the 8 runbooks once on the host under systemd | Operations | Production host access |
| Off-host backup destination and restore verification (O5) | Operations | Backup target/credentials (`OFFSITE_BACKUP_RSYNC`) |
| Named approver/sponsor and production on-call channel (O6) | Sponsor/Operations | Named people and receiver endpoint/rotation |
| Production security/data review | Security owner | Owner assignment + review of findings (including 4 moderate npm advisories) |
| Fail-closed production auth + Temporal feature flag cutover | Platform | Production host live |
| Toggle `SWARM_TEMPORAL=0` rollback on host and observe dashboards/alerts | Platform/Operations | Production host + on-call |

---

## 5. Stage outcome

- **Stage 8.4 local work:** complete and evidenced.
- **Production deployment/cutover:** **PAUSED / DEFERRED** by user instruction.
- **Stage 8.4 closure:** withheld (needs host-level execution and rehearsals). **M8 remains unsigned.**
- Stage 8.5 preparation (operator training guide, handover pack, go-live acceptance checklist) was started where possible without a live production host; live training recording, first live results and formal acceptance remain deferred.
