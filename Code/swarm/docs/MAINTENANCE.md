# HEALIX Maintenance Handover (Stage 9.5)

**Date:** 30 December 2026  
**Profile:** Mac-hosted Phase 8 pilot (`docs/MACOS_PRODUCTION.md`) · **Hypercare window:** 2026-12-30 → 2027-01-13 · **closed early 2026-12-30 under owner waiver** (Day 1 observed HEALTHY; ongoing daily hypercare/weekly drills continue) · **M9:** Support Closed (Mac-hosted pilot, early-closure waiver).

## Ownership and contact path

| Role | Owner | Contact path |
|---|---|---|
| **Pilot maintenance owner (confirmed)** | Mac owner (user) — confirmed by owner direction 2026-12-30 for the Mac-hosted pilot | Console `https://healix.localhost:8443` (login in `~/.config/healix/console-dev-login.txt`), runbooks `docs/runbooks/`, local alert log `~/.local/share/healix-observability/oncall.log` |
| First responder / approver | Pilot owner | Same console; L1/L2 production approvals require a human |
| External on-call channel (O6) | **Not configured** — recorded deviation | Local Alertmanager sink `127.0.0.1:3900` only |
| Future Linux production owner | To be named before external cutover | `docs/PRODUCTION.md` checklist |

## Handover checklist

- [x] Code, migrations, tests, CI workflows, start/stop/rollback procedures documented
- [x] Runbooks (start-stop, upgrade-rollback, schema-migration, database-restore, stuck-workflow, retry-storm, kill-switch, model-provider-outage, hypercare) + Mac mapping (`docs/MACOS_PRODUCTION.md`)
- [x] Secrets in mode-600 file, never in DB/docs/chat (`~/.config/healix/secrets.env`; keys: provider/GitHub/console/DB)
- [x] Launchd agents installed 8/8: `{api, worker, tls, aux, backup, ledger, hypercare, drills}`
- [x] Backups daily 03:15 (local, keep 14) + ledger export 03:30 (local); restore drill current (latest RTO 239 ms, RPO 3 s)
- [x] Evaluation baseline + regression gate in CI (`tests/eval/baseline-scores.json`, `regression-thresholds.json`, `eval:gate`)
- [x] Performance baseline + thresholds (`tests/performance/baseline.json`, `thresholds.json`, `bench:performance`)
- [x] Monitoring/alerts: Prometheus 14 rules incl. spend/circuit rules; Alertmanager delivers to owner sink; Grafana/Tempo/OTel running
- [x] Scheduled drills: local launchd weekly Sunday 02:30 (`scripts/run-drills.sh`) + GitHub `recurring-drills` weekly
- [x] Monthly review pack template/generator (`docs/MONTHLY_REVIEW_PACK_TEMPLATE.md`, `scripts/review-pack.mjs`)
- [x] Open risks/known deviations recorded below and in `docs/MACOS_PRODUCTION.md`

## Tuned thresholds and settings (final)

| Area | Setting | Value / location |
|---|---|---|
| Evaluation regression | `tests/eval/regression-thresholds.json` | diagnosis top-1 / verdict / refusal / surgeon refusal / patch acceptance / Warden recall+precision+clean-allow / gate pass all **≥1.0**; fixture time-to-PR avg **≤2000 ms**, p95 **≤5000 ms**; pilot seed mapping **1.0**; baseline `tests/eval/baseline-scores.json` |
| Confidence floor | `tests/eval/baseline-scores.json` | **0.55** (perfect range 0.30–0.65; defaults kept) |
| Performance | `tests/performance/thresholds.json` | `/ready` ≥8,000 req/s p99 ≤50 ms; `/api/subjects` ≥4,000 req/s p99 ≤50 ms; 2-worker workflow ≥15 inc/s p95 ≤2,000 ms |
| Budgets | `src/llm/policies.mjs` + `docs/runbooks/model-spend.md` | incident patch **3**; task steps **8**; org daily **300 calls / $15**; org monthly **6,000 calls / $300**; provider 5h/7d/30d **200 / 1,000 / 3,000**; retries 2; breaker 5 failures / 60 s |
| Model fallback | `~/.config/healix/secrets.env` | primary configured (`opencode.ai`); secondary `NEEDS CONFIG` (`SWARM_LLM_FALLBACK_*` unset); adapter tested with mock (6/6) |
| Retention | Temporal `llm-retention` schedule | **24 h**, 30-day prompt/response purge; schedule unpaused; manual run 0 rows |
| Backups / restore | launchd backup + ledger; `scripts/restore-drill.mjs` | backup daily **03:15** (keep 14), ledger **03:30**; latest RTO **239 ms**, RPO **3 s**; off-host **O5 still open** |
| Outbox | `SWARM_OUTBOX_MAX_ATTEMPTS` / timeout | 5 attempts / 6000 ms; dedupe on `dedupe_key`; webhooks HMAC-signed |
| Console CSP/auth | `src/server.mjs`, `docs/API.md` | strict CSP (no inline); fail-closed `SWARM_REQUIRE_AUTH=1`; CSRF; session TLS/HSTS |

## Schedules and automation

- **Launchd:** `com.nelabs.healix.hypercare` daily **08:00** (stability report), `com.nelabs.healix.drills` weekly **Sunday 02:30** (soak/worker-kill/Temporal restart/duplicate webhook/kill switch/restore/failover/provider drills), backup **03:15**, ledger **03:30**, API/worker/TLS/aux continuously supervised.
- **Temporal schedules (7):** `outbox-dispatch` 5 s, `probe-subjects` 60 s, `settle-drift` 5 min, `log-scan` 10 min, `reindex` 10 min, `autopilot` 15 min, `llm-retention` 24 h.
- **GitHub Actions:** `ci` on push/PR; `recurring-drills` weekly Sunday 03:00 UTC (offline drill gates + backup/restore).

## Routine commands

```bash
cd ~/Desktop/HEALIX_2026-12-26/Code/swarm
node scripts/hypercare-check.mjs              # daily stability report
node scripts/hypercare-check.mjs --weekly --reports
node scripts/run-drills.sh                    # soak/chaos/restore/failover drills
node scripts/review-pack.mjs                  # monthly review pack
npm run eval:gate && npm run bench:performance && npm run console:e2e
launchctl kickstart -k gui/$(id -u)/com.nelabs.healix.api
sh scripts/install-macos-production.sh        # upgrade + restart all agents
```

## Open risks / deviations (carry to monthly review)

1. **Mac pilot only:** no public domain/TLS (loopback self-signed CA), workstation power/sleep applies; not external production-ready.
2. **O5 off-host backup not configured:** backups/ledger local-only; disk loss loses backups.
3. **O6 external on-call not configured:** alerts deliver to local sink/owner.
4. **Secondary provider credentials NEEDS CONFIG:** recipe fallback works; adapter failover tested with mocks.
5. **4 moderate OTel advisories accepted:** revisit when Temporal supports OTel ≥2.8 (`docs/SECURITY-ADVISORIES.md`).
6. **Hypercare window / M9:** window ends **2027-01-13**; M9 needs two-week evidence + sponsor confirmation. Run final weekly report + review pack then close.
7. **External Linux production cutover deferred:** follow `docs/PRODUCTION.md` when a Linux host + public TLS + off-host backup + on-call exist.

## End-of-hypercare closure procedure (when window reaches 2027-01-13)

1. Verify daily reports complete for all 14 days; run `node scripts/hypercare-check.mjs --weekly --reports`.
2. Generate final monthly/end-of-window review pack (`node scripts/review-pack.mjs --month 2027-01`); confirm no unhandled incident, evaluate accuracy/spend/RTO/RPO/open risks.
3. Confirm latest restore/chaos drill PASS and maintenance owner/contact unchanged.
4. Record sponsor confirmation in `docs/DECISIONS.md` and mark hypercare closed; then M9 can be presented (evaluation in CI, failover tested, docs/drills automated, maintenance handed over).
5. Keep weekly drills + monthly review pack running after handover.
