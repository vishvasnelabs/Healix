# Mac-Hosted HEALIX Production Profile (Phase 8 macOS Adaptation)

**Date:** 30 December 2026  
**Decision:** With no external Linux server available, the owner directed using this Mac to complete Phase 8. This profile makes the Mac a **single-host native production pilot** using launchd, local HTTPS, fail-closed authentication, backups, monitoring and rehearsed runbooks. It is a **recorded deviation** from the Linux/systemd + public-domain profile in `docs/PRODUCTION.md`; that Linux document remains the target for any future external production cutover.

## What runs where

| Component | Path / endpoint | Bind |
|---|---|---|
| Production app copy | `~/.local/share/healix-prod/swarm` (TCC-safe copy; launchd agents cannot read `~/Desktop`) | — |
| HEALIX API + console | launchd `com.nelabs.healix.api` → `http://127.0.0.1:3300` | loopback |
| HTTPS reverse proxy | launchd `com.nelabs.healix.tls` → `https://healix.localhost:8443`, HTTP `:8080` → HTTPS 301 | loopback |
| Temporal worker | launchd `com.nelabs.healix.worker` → loopback metrics `127.0.0.1:9464` | loopback |
| Auxiliary supervisor | launchd `com.nelabs.healix.aux` → PostgreSQL 19, Temporal, Prometheus/Grafana/Alertmanager/Tempo/OTel via native launchers | loopback (Tempo now also bound to `127.0.0.1`) |
| Nightly backup | launchd `com.nelabs.healix.backup` daily 03:15 → `~/.local/share/healix-backups` | local |
| Ledger export | launchd `com.nelabs.healix.ledger` daily 03:30 → `~/.local/share/healix-ledger-exports` | local |
| Hypercare report | launchd `com.nelabs.healix.hypercare` daily 08:00 → `~/.local/share/healix-hypercare/daily/` | local |
| Recurring drills | launchd `com.nelabs.healix.drills` weekly Sunday 02:30 → `scripts/run-drills.sh` logs `~/.local/share/healix-drills` | local |
| TLS material | `~/.config/healix/tls/{ca.pem,fullchain.pem,privkey.pem}` (CA + SAN `healix.localhost`, `localhost`, `127.0.0.1`) | mode 600 keys |
| Secrets | `~/.config/healix/secrets.env` (mode 600; includes `SWARM_FIREBASE_WEB_API_KEY`, `SWARM_FIREBASE_PROJECT_ID`, `SWARM_OPERATOR_EMAILS`, legacy `SWARM_UI_USER`/`SWARM_UI_PASS` (Basic scripts only), provider key, GitHub token) | user-only |
| Logs | `~/.local/share/healix-prod/logs/{api,worker,tls,aux,backup,ledger}.log` | — |

## Install / upgrade

```bash
cd ~/Desktop/HEALIX_2026-12-26/Code/swarm
sh scripts/install-macos-production.sh
node scripts/macos-cutover-check.mjs
```

`install-macos-production.sh` syncs the app to `~/.local/share/healix-prod/swarm`, ensures the launchd-safe copy, creates TLS certs, copies local console credentials into the mode-600 secret file, stops any dev launchers, renders `deploy/launchd/*.plist.template` into `~/Library/LaunchAgents`, bootstraps six agents, and waits for health. Re-running it is the **upgrade** procedure.

## Start / stop / restart

```bash
UIDN=$(id -u)
launchctl kickstart -k gui/$UIDN/com.nelabs.healix.api
launchctl kickstart -k gui/$UIDN/com.nelabs.healix.worker
launchctl bootout gui/$UIDN/com.nelabs.healix.api
launchctl bootstrap gui/$UIDN ~/Library/LaunchAgents/com.nelabs.healix.api.plist
launchctl print gui/$UIDN/com.nelabs.healix.api
```

## Rollback / recovery

- **Pipeline rollback:** add `SWARM_TEMPORAL=0` to `~/.config/healix/secrets.env` (keep mode 600), `launchctl kickstart -k gui/$(id -u)/com.nelabs.healix.api`; health/ready/HTTPS stay green. Remove the line and kickstart to return to Temporal mode. Rehearsed 2026-12-30.
- **Version rollback:** keep a previous copy of `~/.local/share/healix-prod/swarm` (or reinstall from a verified checkout) and kickstart API/worker. Schema migrations are forward-only; check `node scripts/migrate.mjs --status` first.
- **Database restore:** rehearse with `node scripts/restore-drill.mjs --latest` (checksum + scratch restore + count comparison; latest measured RTO **249 ms**, RPO **14 s**); restore runbook `docs/runbooks/database-restore.md`.
- **Kill switch:** `POST /api/swarm/writes {"on":false,"confirm":true}` through HTTPS session/CSRF (or direct DB setting); rehearsed in `macos-cutover-check.mjs` M5 and restored to `writes:true`.
- **Provider outage / retry storm:** `npm run acceptance:provider-failure` (mock provider; 7/7 pass) + `docs/runbooks/model-provider-outage.md`, `retry-storm.md`.
- **Stuck workflow:** `docs/runbooks/stuck-workflow.md` and Temporal UI `http://127.0.0.1:8233`.

## Runbook rehearsal map

| Runbook | Mac-hosted rehearsal |
|---|---|
| start / stop | launchctl kickstart / bootout API + worker; launchd agents loaded (6/6) |
| upgrade / rollback | `install-macos-production.sh` sync + kickstart; `SWARM_TEMPORAL=0` flag rehearsal health/ready/HTTPS 200 then restored |
| schema migration | `node scripts/migrate.mjs --status` — 22 migrations applied |
| database restore | `node scripts/restore-drill.mjs --latest` — checksum OK, RTO 249 ms, RPO 14 s, counts match (34/22/4/10), scratch dropped |
| stuck workflow | earlier Stage 8.3 chaos/reliability evidence; Temporal native UI and launchers available |
| retry storm | `acceptance:provider-failure` 7/7 (bounded retries, breaker, timeout, budget, recipe/refusal) |
| kill switch | `macos-cutover-check.mjs` M5: off→false, on→true through HTTPS with session/CSRF |
| model provider outage | `acceptance:provider-failure` A1/A2/A4/A6/A7 — bounded retries/circuit/timeout/refusal/recipe |

## Fail-closed / security checks

- `SWARM_REQUIRE_AUTH=1` + `NODE_ENV=production` in `macos-run-api.sh`; production refuses to start without Firebase sign-in config (`SWARM_FIREBASE_WEB_API_KEY`, `SWARM_FIREBASE_PROJECT_ID`, `SWARM_OPERATOR_EMAILS`). The console login page uses Firebase email/password; HEALIX sessions/CSRF/audit are unchanged. `SWARM_UI_USER`/`SWARM_UI_PASS` are optional and only used for HTTP Basic script access.
- HTTPS `:8443` with HSTS; HTTP `:8080` 301 → HTTPS; unauthenticated `/` → `/login?next=…`; `/api/keys` → 401; strict CSP login page with `login-form`; Secure/HttpOnly/SameSite=Lax session cookie; CSRF-protected API-key create/revoke and kill switch; logout revokes session.
- Local CA is at `~/.config/healix/tls/ca.pem`; use `curl --cacert … --resolve healix.localhost:8443:127.0.0.1 https://healix.localhost:8443/...` or import CA into a browser profile for the pilot.
- All HEALIX/observability listeners verified loopback (`127.0.0.1`/`::1`); Tempo corrected from wildcard to `127.0.0.1`.

## Recorded deviations from Linux production profile (accepted for Mac pilot)

1. **Host/OS:** macOS 26.5 (M5, 16 GB) instead of Linux 4 vCPU/8 GB; workstation power/sleep/update behaviour applies; keep the Mac awake and logged in for the pilot.
2. **Service manager:** launchd LaunchAgents instead of systemd; production app copy under `~/.local/share/healix-prod/swarm` due to macOS TCC (Desktop is not readable by launchd jobs).
3. **Public domain/TLS:** local-only `https://healix.localhost:8443` with self-signed local CA instead of public DNS + Let’s Encrypt nginx on 80/443. No external/public access from this profile.
4. **Off-host backup (O5):** nightly backups/ledger export are local-only (`~/.local/share/...`); **no off-host destination yet**; disk loss loses backups.
5. **On-call (O6):** local Alertmanager sink `127.0.0.1:3900` remains; no external on-call channel; named pilot owner is the Mac user.
6. **Acceptance:** formal external sponsor/operations signatures are replaced by the owner’s instruction to use this Mac to complete Phase 8 for the pilot; real external production cutover on Linux must re-run Stage 8.4/8.5 with a public domain, off-host backup and on-call.
