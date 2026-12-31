# HEALIX Phase 9 — Stage 9.5 Automated Chaos/Soak Drills & Maintenance Handover

**Date:** 30 December 2026  
**Scope:** Mac-hosted pilot; **Stage 9.5 technical deliverables complete**. Stage 9.1 hypercare is **ACTIVE Day 1/14** (window 2026-12-30 → 2027-01-13); **M9 remains pending** the real two-week stability window and sponsor confirmation.

## 1. Recurring scheduled drills

- **Launchd weekly staging drill:** `com.nelabs.healix.drills` loaded, runs **Sunday 02:30** from the production app copy → `scripts/run-drills.sh`.
- **Kickstarted and passed on 30 Dec** (logs `~/.local/share/healix-drills/`; history `~/.local/share/healix-drills/history.jsonl`):
  - reliability soak/chaos **12/12** (24 synthetic incidents soak, duplicate webhook once, kill switch refusal, worker outage, Temporal restart, no duplicate transitions)
  - restore drill **PASS** (fresh backup, checksum OK, counts match; RTO **239 ms**, RPO **3 s**)
  - second-provider failover **6/6**
  - side-effect/idempotency **5/5**
  - provider failure **7/7**
- **Launchd adaptation:** `acceptance-reliability.mjs` now uses `launchctl bootout`/`bootstrap` for the Mac production worker (instead of pgrep/SIGKILL racing KeepAlive); full chaos suite passes under launchd and leaves worker loaded.
- **GitHub scheduled workflow:** `.github/workflows/drills.yml` runs weekly (Sunday 03:00 UTC) + `workflow_dispatch` on Postgres: migrate/roles/seed, unit tests, eval gate, side-effect, provider-failure, failover, backup/restore. Full Temporal soak/worker-kill/Temporal-restart chaos runs on the Mac staging host via the weekly launchd agent (Temporal server is not in GitHub CI).
- **Install/startup hardening:** `install-macos-production.sh` now waits for each bootout to release its label, retries `launchctl bootstrap`, waits for `/ready`, and verifies all 8 launchd agents loaded; fixed a bootstrap race observed during drill cadence.
- **Alert fix:** Prometheus backup metrics default directory corrected to `~/.local/share/healix-backups` (was reading an old path and firing false `HealixRestoreOverdue`); production API wrapper sets `SWARM_BACKUP_DIR`; active alerts now **0**.

## 2. Monthly review pack template and generator

- Template/cadence: `docs/MONTHLY_REVIEW_PACK_TEMPLATE.md` (uptime, repairs, accuracy, spend, RTO/RPO, performance, risks, owner sign-off).
- Generator: `scripts/review-pack.mjs` reads hypercare daily JSON, eval baseline/last-run, performance, restore and drill history, DB counts, and writes `Reports/HEALIX-Review-Pack-<YYYY-MM>.md`.
- Generated sample: `Reports/HEALIX-Review-Pack-2026-12.md` — uptime HEALTHY, 11/11 services, active alerts 0, incidents 10 (6 resolved/closed, 5 repairs with PR), accuracy 21/21 & 10/10, spend $0 recorded (36 in/14 out tokens), RTO 239 ms / RPO 3 s, performance thresholds pass.

## 3. Final runbook update and handover

- `docs/MAINTENANCE.md`: **pilot maintenance owner confirmed as Mac owner (user)** for this Mac-hosted pilot; contact path console `https://healix.localhost:8443`, runbooks, local on-call log; external Linux production owner to be named before external cutover; external on-call O6 still open/deviation.
- Tuned thresholds/settings recorded in `docs/MAINTENANCE.md`:
  - evaluation regression thresholds all core metrics **1.0**, fixture time-to-PR avg ≤2000 ms / p95 ≤5000 ms, seed mapping 1.0; confidence floor 0.55
  - performance thresholds: `/ready` ≥8,000 req/s p99 ≤50 ms; `/api/subjects` ≥4,000 req/s p99 ≤50 ms; 2-worker workflow ≥15 inc/s p95 ≤2000 ms
  - budgets: incident 3, task 8, org daily 300/$15, monthly 6,000/$300, provider 200/1,000/3,000; retention 24 h schedule/30-day purge; backup keep 14, RTO 239 ms/RPO 3 s
- Mac production doc updated for 8 launchd agents (`api, worker, tls, aux, backup, ledger, hypercare, drills`); runbooks README links maintenance handover.
- Handover checklist completed except items explicitly pending: external off-host backup O5, external on-call O6, real secondary provider credential `NEEDS CONFIG`, 4 moderate advisories accepted, hypercare window close 2027-01-13.

## 4. End-of-hypercare summary (interim — Day 1/14)

- **Window:** started 2026-12-30 09:01 UTC; ends 2027-01-13 09:01 UTC; state `~/.local/share/healix-hypercare/window.json`; status **active**.
- **Day 1 report:** HEALTHY; 11/11 services OK, 0 active alerts, backup 0.4 h, restore current, 5/5 Prometheus targets, 0 new incidents/approvals/deployments/LLM calls in window (pre-window backlog listed separately).
- **Recurring automation now live:** daily hypercare 08:00, weekly drills Sunday 02:30, backup 03:15, ledger 03:30, GitHub weekly recurring-drills.
- **Closure procedure (pending 2027-01-13):** 14 daily reports + weekly reports → final review pack `--month 2027-01` → confirm no unhandled incident, drills passing, maintenance owner unchanged → sponsor confirmation in `docs/DECISIONS.md` → close support window → present M9.
- **M9 status: NOT SIGNED** — cannot truthfully close a two-week stability window after one day; technical Stage 9.5 deliverables are complete and the handover is ready.

## 5. Final validation snapshot

| Check | Result |
|---|---|
| Unit / workflows / eval gate | **51/51**, **9/9**, **GATE PASS** |
| Recurring drills kickstart | **PASS** — reliability 12/12, restore PASS, failover 6/6, side-effects 5/5, provider-failure 7/7 |
| Mac cutover check | **6/6** |
| OpenAPI acceptance | **4/4** |
| Playwright console E2E | **16/16** |
| Hypercare Day 1 | **HEALTHY** |
| Launchd agents | **8/8 loaded** |
| Active alerts | **0** |
| Audit high/critical | **0** (4 moderate accepted) |

## Status
Stage 9.5 **technical deliverables COMPLETE**; Stage 9.1 hypercare **ACTIVE** until 2027-01-13; **M9 not signed**; external Linux production cutover deferred.
