# HEALIX Phase 8 — Mac-Hosted Go-Live Acceptance

**Date:** 30 December 2026  
**Owner instruction:** “i dont have a server use this mac insted so complete phase 8” (2026-12-30).  
**Outcome:** Phase 8 completed as a **Mac-hosted single-host pilot go-live** under recorded deviations; **M8 — Go-Live Accepted (Mac-hosted pilot, conditional deviations)**. External Linux/public production cutover remains deferred; **Phase 9 support window not started.**

## What was built and cut over

- **macOS-native production profile:** `scripts/install-macos-production.sh` syncs a TCC-safe app copy to `~/.local/share/healix-prod/swarm`, generates local CA/TLS, copies console credentials into the mode-600 secrets file, renders six `deploy/launchd/*.plist` agents into `~/Library/LaunchAgents`, bootstraps them and waits for health.
- **Launchd agents loaded (6/6):** `com.nelabs.healix.{api,worker,tls,aux,backup,ledger}`.
  - API: fail-closed auth (`SWARM_REQUIRE_AUTH=1`, `NODE_ENV=production`), `127.0.0.1:3300`
  - Worker: Temporal worker, metrics `127.0.0.1:9464`
  - TLS: Node HTTPS `https://healix.localhost:8443`, HTTP `127.0.0.1:8080` → 301 HTTPS, HSTS
  - Aux: supervises PostgreSQL 19, Temporal, observability via native launch scripts
  - Backup: daily 03:15; Ledger export: daily 03:30 (local-only)
- **Tempo hardening:** `deploy/observability/tempo.yaml` and runtime config now bind `127.0.0.1:3200` and `127.0.0.1:9097` instead of wildcard; all HEALIX/observability listeners are loopback-only.

## Rehearsed evidence (all executed on this Mac)

| Check | Result |
|---|---|
| Launchd agents | **6/6 loaded**; API+worker restart via `launchctl kickstart -k`; health/ready 200 |
| HTTPS cutover check | **6/6 pass**: HTTPS health/ready 200 + HSTS; HTTP 301→HTTPS; unauth `/`→`/login?next=…`; `/api/keys` 401; login page strict CSP; bad login 401; valid login Secure/HttpOnly/SameSite=Lax + CSRF; API key create/bearer/revoke; kill switch writes true→false→true round-trip; logout revokes session |
| Backup agent | `launchctl kickstart …backup` wrote 3 dumps (196K/14M/548K) with sha256, done 14:24:55 |
| Ledger export agent | wrote `ledger-20261230-142456.sql.gz` (12K) + sha256; local-only noted |
| Restore drill | latest Mac backup: checksum OK, counts match 34/22/4/10, **RTO 249 ms**, **RPO 14 s**, scratch dropped |
| Migration status | 22 migrations applied (018–022 listed) |
| Rollback rehearsal | added `SWARM_TEMPORAL=0` → API kickstart → health/ready/HTTPS **200**; removed flag → kickstart → health/ready 200 |
| Runbooks | Mac mapping + rehearsal in `docs/MACOS_PRODUCTION.md`; all 8 mapped to executed commands/tests |
| Unit / workflows / eval | **49/49**, **9/9**, **GATE PASS** |
| Acceptances | side-effects **5/5**, provider-failure **7/7**, phase6 **27/27**, local smoke **9/9**, Mac cutover **6/6** |

## Recorded deviations (accepted for Mac pilot)

1. **Linux/systemd → macOS/launchd** (TCC-safe app copy under `~/.local/share/healix-prod/swarm`).
2. **Public domain + 80/443 TLS → local-only `https://healix.localhost:8443`** with self-signed local CA; HTTP 8080 redirect; no external/public access from this host.
3. **Off-host backup O5 → local-only** (`~/.local/share/healix-backups`, `~/.local/share/healix-ledger-exports`); disk loss loses backups; no off-host destination.
4. **On-call O6 → local Alertmanager sink and owner as pilot contact**; no external on-call channel.
5. **Workstation availability:** Mac power/sleep/updates apply; keep awake and logged in; best-effort pilot, not HA/always-on production infrastructure.
6. **Formal acceptance:** owner instruction recorded; external sponsor/operations signatures remain pending for any real production cutover.

## Status

- **Stage 8.1** supply-chain/audit: complete (15/15); **8.2** staging pilot: closed; **8.3** load/restore/chaos: closed; **8.4** Mac-hosted cutover + runbooks: complete for this profile; external Linux 8.4 deferred; **8.5** local training/handover complete, Mac pilot acceptance recorded.
- **M8:** Go-Live Accepted **for the Mac-hosted pilot** under the deviations above; **HEALIX is not claimed production-ready for external/public traffic on the Linux profile**, and **Phase 9 formal hypercare has not started**.
- **Path to real external production:** provide Linux host + public domain/TLS + off-host backup + on-call, re-run Stage 8.4/8.5 per `docs/PRODUCTION.md`; all prior local evidence remains valid.
