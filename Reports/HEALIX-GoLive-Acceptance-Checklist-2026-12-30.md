# HEALIX Go-Live Acceptance Checklist (Stage 8.5)

**Project:** Nelabs / HEALIX (`swarm`)  
**Prepared:** 30 December 2026  
**Status:** **LOCAL STAGE 8.5 PREPARATION COMPLETE — FORMAL ACCEPTANCE WITHHELD / NOT SIGNED** — production cutover paused; live training attendance, first live results and formal acceptance are pending production go-live. HEALIX is **not marked production-ready** and **M8 is not signed**.

## Phase 8 sign-off checks

| Criterion | Status | Evidence / note |
|---|---|---|
| Pilot report shows real faults handled end to end; gates refused unsafe probes; tests passed in a clean clone | **PASS (staging)** | Stage 8.2 report; PR #4 draft unmerged; 424 tests pass; recipe-path gap recorded |
| Security and data review clear, or every finding has an owner and accepted date | **PARTIAL / PENDING** | Local checks passed (`acceptance:phase8-1` 15/15, secret scan 0, perms OK); **4 moderate npm advisories** need owner/decision; production security/data review owner TBD |
| Restore drill and chaos drills passed with measured RTO/RPO; release baseline recorded | **PASS** | Stage 8.3 report: RTO ~1.5 s, RPO 0 rows; chaos drills passed; HTTP/workflow baselines recorded |
| Production live in fail-closed mode behind TLS; no containers; install script and units in repo | **PENDING (DEFERRED)** | Installer/nginx/systemd artefacts in repo and statically validated; host deployment/TLS cutover paused |
| Every runbook executed once; team trained; handover pack available | **PARTIAL / PENDING** | 8 runbooks written; local equivalents rehearsed; on-host rehearsals deferred; recorded local operator briefing (4m23s) + training guide + session record complete; human attendance signatures and production-host walkthrough pending; handover pack finalized locally |
| Milestone M8 Go-Live Accepted approved before Phase 9 support begins | **PENDING** | Requires production host cutover + remaining checks |

## Acceptance sign-off (to be completed after go-live)

| Role | Name | Decision | Date | Notes |
|---|---|---|---|---|
| Sponsor / Product Owner |  |  |  |  |
| Engineering Lead |  |  |  |  |
| Operations Owner |  |  |  |  |
| Security / Data Review Owner |  |  |  |  |

**Formal acceptance is withheld.** Do not enter Phase 9 hypercare until production is live, runbooks are rehearsed on host, training is recorded/completed, security review is closed or accepted, and this checklist is signed.
