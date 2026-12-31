# HEALIX — Next Improvement Roadmap: Accuracy, Reliability, Evaluation & Performance

**Baseline:** `healix-local-2026-12-30` (stable local baseline; `Reports/HEALIX-Local-Baseline-2026-12-30.md`, `Backups/HEALIX_Local_Baseline_2026-12-30/`)  
**Date:** 30 December 2026  
**Scope:** Local/staging improvements from the frozen local baseline. **No production deployment. No formal Phase 9 support window started. No M8 sign-off. HEALIX is not marked production-ready.**  
**Guiding rule:** measure first, change one lever at a time, keep every change evaluation-gated, preserve architecture and safety controls.

---

## 1. Baseline scorecard and improvement targets

| Dimension | Metric | Frozen local baseline | Proposed target (next cycle) |
|---|---|---|---|
| Accuracy | Diagnosis top-1 correctness on golden incidents | 1 pilot incident correct at confidence 0.8 (sample 1) | ≥90% top-1 file+line+symbol on golden set (≥20 incidents across JS/TS + Python + Dart where supported) |
| Accuracy | Patch acceptance / verified repair rate | 1/1 model patch Warden-cleared and Verifier-passed in pilot | ≥80% verified repair rate on golden set with no safety-gate bypasses |
| Accuracy | Warden precision / recall on unsafe patches | Unit refusal tests pass; no measured golden precision/recall | Warden recall 100% on known unsafe mutations; precision ≥95%; zero secret/forbidden/dep-limit bypasses |
| Evaluation | Prompt/model/recipe regression gate | No golden harness in CI (manual pilot evidence only) | Golden harness runs in CI; prompt/model/recipe/threshold change failing threshold is blocked |
| Reliability | `/ready` non-2xx under 20-conn load | 81 × 503 / 8,918 = **0.91%**, p99 1,448 ms | **0** non-2xx under documented load profile; p99 < 200 ms |
| Reliability | Restore RTO / RPO | RTO ~1.5 s; RPO 0 rows vs snapshot | Maintain RTO ≤5 s local, RPO 0 rows; automate drill in local CI/staging |
| Reliability | Chaos invariants | Worker kill+Temporal restart resumed; duplicate webhook single delivery; kill switch 0 PR/0 deploy | Repeatable automated chaos/soak suite passes each run with no duplicate PR/deploy and no lost workflow |
| Performance | HTTP `/api/health` | 20,018 req/s, p95 ≤1 ms, 0 errors | No regression >10% throughput or >2× p95 against baseline |
| Performance | HTTP `/api/subjects` | 674 req/s, p95 ≤33 ms, 0 errors | No regression >10% throughput or >20% p95; optimize with measured plans only |
| Performance | Workflow throughput (synthetic, 2 workers) | 63.16 incidents/s, p95 147 ms | ≥ baseline throughput; p95 no worse; measure separately for actionable path |
| Performance | Fresh-clone Verifier cold run | ~113 s cold clone+install+tests (25–30 s tests) | Reduce cold verification wall time by ≥40% without weakening clean-clone verification |
| Cost/efficiency | LLM cost / time-to-PR per incident | Not yet systematically measured per golden set | Measure cost and time-to-PR per incident in golden harness; enforce existing budgets |

Targets are goals for the next improvement cycle, not current results. Every change must report baseline vs candidate deltas in the evaluation report.

---

## 2. Guardrails (must remain unchanged)

Preserve the existing architecture and safety controls while improving quality:

- **Architecture preserved:** Node.js ESM API/console, PostgreSQL 19 ledger, Temporal workflows/worker, native local services (no containers), single LLM gateway (`src/llm/`), Warden → Verifier → surrogate PR → staging rehearsal → human approval flow, native observability stack.
- **Safety controls preserved:** fail-closed auth in production mode, session/CSRF protections, kill switch on every side effect, Warden forbidden-path/secret/dependency/size gates, Verifier in a fresh clone, PRs never auto-merged, L1/L2 approval gates and SLA escalation, no default model/provider, secrets only in mode-600/640 secret file, redaction in logs, no production writes.
- **No production in this roadmap:** all experiments run on local baseline, local staging and local-only promotion simulation. Production host work stays paused unless separately authorized.
- **No formal Phase 9 support window:** this is a local improvement backlog, not the hypercare/support commitment.
- **Eval-gated changes:** no prompt/model/recipe/threshold change lands without golden-set comparison; a drop beyond agreed tolerance reverts the change.
- **Schema changes** require tracked migration + restore test; no direct manual DB edits.

---

## 3. Workstreams and prioritized backlog

### Workstream E — Evaluation Foundation (highest priority; enables everything else)

Goal: turn pilot/incident evidence into a repeatable, scored regression harness in CI.

| ID | Initiative | Deliverable / acceptance | Effort (eng-days) | Depends |
|---|---|---|---:|---|
| E1 | Golden incident library | Curate ≥20 incidents from local history + synthetic fixtures across Python (Nemeets backend), JS/TS (fixture-style), and unsupported-language/refusal cases; store evidence, expected diagnosis file/line/symbol, expected patch/decision, gate expectation | 1.5 | baseline |
| E2 | Scoring harness | Script (`scripts/eval-incidents.mjs`) runs golden set against current provider/mock configuration; records diagnosis accuracy, patch acceptance, Warden precision/recall, fresh-clone test pass, time-to-PR, LLM cost/incident, escalation rate, MTTR; per-run JSON + summary | 1.5 | E1 |
| E3 | Prompt/model/recipe regression gate | CI/local command fails if score drops beyond threshold; records run history and candidate-vs-baseline deltas; no model/prompt/recipe change without passing gate | 1.0 | E2 |
| E4 | Accuracy reporting | Local console/report view or markdown report generated from harness results; tracks baseline vs candidate over time | 0.5 | E2 |

**Exit criteria:** golden harness passes on frozen baseline and is wired into local/CI gate; baseline scores recorded; every later workstream references it.

### Workstream A — Agent Accuracy

Goal: improve diagnosis/patch quality and refusal behavior without weakening gates.

| ID | Initiative | Deliverable / acceptance | Effort (eng-days) | Depends |
|---|---|---|---:|---|
| A1 | Python & multi-language evidence quality | Harden Python traceback/frame parsing and symbol resolution; add Python-compatible recipe(s) or explicit unsupported refusal; test on Nemeets incidents | 1.0 | E2 |
| A2 | Context selection & test evidence | Improve file/function context selection, test-output condensing, and test source retrieval for non-JS test conventions; measure diagnosis and patch acceptance delta | 1.0 | E2 |
| A3 | Model routing & confidence calibration | Evaluate per-purpose model routing (strong/standard/fast) and confidence thresholds on golden set; keep no-default-provider contract and budgets | 1.0 | E2 |
| A4 | Refusal & ambiguity handling | Strengthen Surgeon refusal on insufficient evidence; reduce false patches; measure Warden/Verifier rejection and refusal rate | 0.5 | E2 |
| A5 | Warden precision/recall evaluation | Add mutation tests for forbidden paths, secrets, dependency/size limits; record precision/recall; preserve all existing blocks | 0.5 | E1 |
| A6 | Recipe library coverage | Expand deterministic recipes only where golden data shows repeatable faults; preserve one-line/shape limits | 1.0 | E2 |

**Exit criteria:** diagnosis accuracy and verified repair rate meet target on golden set; no safety gate regressions; refusal cases remain safe.

### Workstream R — Reliability

Goal: eliminate measured reliability gaps and prove recovery through repeatable drills.

| ID | Initiative | Deliverable / acceptance | Effort (eng-days) | Depends |
|---|---|---|---:|---|
| R1 | `/ready` load behavior | Fix 503/tail latency under 20-conn autocannon load (separate liveness/readiness, bounded DB/Temporal checks, load shedding); re-run load test to 0 non-2xx and p99<200 ms | 1.0 | baseline |
| R2 | Actionable-path latency & verifier reliability | Measure actionable incident phases; reduce cold-clone verification overhead safely (dependency cache strategy that still tests clean code/tests); confirm heartbeat/timeout margins | 1.5 | E2 |
| R3 | Automated chaos/soak suite | Script repeatable local chaos drills (worker kill, Temporal restart, duplicate webhook, kill switch mid-incident) and sustained soak with invariants: no lost workflow, no duplicate PR/deploy | 1.0 | baseline |
| R4 | Idempotency & side-effect audit | Verify all write paths (branch, PR, deploy, promote, rollback, webhook/outbox, task action) use idempotency/kill switch; add tests for duplicate delivery/replay | 0.5 | R3 |
| R5 | Provider failure & retry storm behavior | Exercise primary provider outage, circuit breaker, retry/budget caps on golden incidents; confirm deterministic fallback and no runaway retries | 0.5 | E2 |
| R6 | Restore maintenance | Automate local restore drill cadence; verify checksums, RTO/RPO; document scratch restore results | 0.5 | baseline |

**Exit criteria:** `/ready` load target met; chaos/soak pass repeatedly; no duplicate PR/deploy or lost workflow; restore drill remains green.

### Workstream P — Performance

Goal: establish repeatable performance thresholds and optimize from measured bottlenecks only.

| ID | Initiative | Deliverable / acceptance | Effort (eng-days) | Depends |
|---|---|---|---:|---|
| P1 | Performance benchmark suite | Versioned local scripts for HTTP (autocannon) and workflow throughput (2 workers) with committed threshold checks; outputs baseline JSON artifact | 1.0 | baseline |
| P2 | Fresh-clone Verifier speed | Profile clone/install/test; use safe package cache/index where it does not change repo content or weaken fresh-clone tests; target ≥40% cold wall-time reduction | 1.0 | R2 |
| P3 | Database workload tuning | Enable `pg_stat_statements` locally; review slow queries/indexes from real local workload/load runs; add/remove indexes only with measured `EXPLAIN` evidence and migration | 1.0 | P1 |
| P4 | API/workflow memory & pool tuning | Measure API/worker RSS, DB pool behavior, worker concurrency under load; tune documented defaults with no regression | 0.5 | P1 |
| P5 | Performance dashboard/threshold report | Add local trend summary/dashboard panels for HTTP p95, workflow p95, error rate, verifier duration, `/ready`; compare each run to baseline | 0.5 | P1 |
| P6 | Retention/backup impact check | Confirm retention jobs/schedules and backup overhead do not affect baseline; document measured impact | 0.5 | P1 |

**Exit criteria:** committed thresholds run locally/CI; P2 reduction measured; DB changes evidence-based with migrations; no regressions vs frozen baseline.

### Workstream O — Local Operations & Quality Hygiene (supports the four focus areas)

| ID | Initiative | Deliverable / acceptance | Effort (eng-days) |
|---|---|---|---:|
| O1 | Local staging/runbook automation | Keep local staging/prod-sim start/stop deterministic; add local smoke for console pages/auth/API-key/kill-switch | 0.5 |
| O2 | Security hygiene | Resolve or explicitly accept 4 moderate npm advisories; keep secret scan/perms/audit gates green | 0.5 |
| O3 | Metrics/SLO baseline doc refresh | Update local baseline report and runbook links after improvements; preserve production-deferred items list | 0.5 |

*(Indicative total ~15–17 engineer-days across 4–6 weeks for one engineer; can be split across parallel workstreams. This is an improvement backlog, not a formal Phase 9 support commitment.)*

---

## 4. Sequencing and milestones

| Phase | Focus | Exit check | Indicative effort |
|---|---|---|---:|
| **0 · Freeze & measure** | Baseline snapshot done; add E1 golden library + E2 harness skeleton + P1 benchmark scripts | Baseline scores + HTTP/workflow thresholds recorded locally | 2.5 d |
| **1 · Evaluation + reliability quick wins** | E3 gate, R1 `/ready` fix, R3 chaos/soak automation, O2 advisories | Eval gate blocks regressions; `/ready` 0 non-2xx under load; chaos/soak pass | 3.0 d |
| **2 · Accuracy** | A1 Python/multi-language, A2 context/tests, A3 routing/calibration, A4/A5/A6 | Golden accuracy/repair targets met; Warden recall 100%; no safety regression | 4.5 d |
| **3 · Performance** | P2 verifier speed, P3 DB tuning, P4 pool/RSS tuning, P5/P6 reports | ≥40% cold verification reduction; performance thresholds green; measured DB improvements | 3.5 d |
| **4 · Consolidate** | R4/R5/R6, O1/O3, re-freeze new local baseline | New baseline snapshot with delta report; safety controls verified intact | 2.0 d |

**Priority order if time-constrained:** E1 → E2 → R1 → E3 → P1 → A1 → R2/P2 → R3 → P3 → A2–A6 → R4–R6.

---

## 5. Metrics & reporting

Each improvement run records:
- **Accuracy:** top-1 diagnosis file/line/symbol accuracy, patch acceptance rate, Warden precision/recall, refusal correctness.
- **Evaluation:** golden-set version/hash, model/provider/prompt/recipe config, run timestamp, pass/fail per incident, score deltas vs previous run.
- **Reliability:** chaos/soak invariant pass/fail, restore RTO/RPO, `/ready` non-2xx/p99, workflow completion and duplicate side-effect counts.
- **Performance:** HTTP throughput/p95/p99, workflow throughput/p95, verifier cold/warm duration, DB query timings/index evidence, RSS/pool stats.
- **Safety:** Warden blocks, approval gating, kill switch drills, secret scan, auth tests, audit/ledger checks (all must remain green).

Artifacts go under dated `Reports/` and `Backups/` paths; no secrets or raw production data.

---

## 6. Risks and controls

| Risk | Control |
|---|---|
| Overfitting golden set / tuning prompts to pass tests | Hold-out incidents, version golden set, require cross-project fixtures, report per-project deltas |
| Safety regression while chasing accuracy | Warden/Verifier/kill-switch/auth tests are mandatory gates; safety gates are non-negotiable |
| Performance changes weaken clean-clone verification | Cache only dependencies/build artifacts, never test/source substitution; verify clean checkout hash and fresh test execution |
| Scope creep into production/Phase 9 | Roadmap executes local-only; production host work and formal support window remain separate decisions requiring M8/go-live approval |
| Model/provider drift or outage | Keep gateway, no default provider, deterministic fallbacks, budgets/circuit breaker; eval per provider config |
| Data leakage/secrets in fixtures | Synthetic/anonymized evidence only; secret scan + redaction tests required |

---

## 7. Immediate next actions (safe local work)

1. Implement **E1 golden incident library** seeded from Stage 8.2 pilot (Nemeets `window_events` incident), Stage 8.3 chaos/synthetic incidents, and existing test fixtures; include at least one Python, one JS/TS, and one unsupported/refusal case.
2. Implement **E2 scoring harness + P1 benchmark runner** as local scripts; record frozen baseline scores alongside `Backups/HEALIX_Local_Baseline_2026-12-30/manifest.json`.
3. Fix **R1 `/ready`** load-shedding/readiness behavior and re-run autocannon to prove 0 non-2xx at 20 connections.
4. Add **E3 CI/local regression gate** so future prompt/model/recipe edits fail on score drop.
5. Then start **A1** and **P2/R2** with baseline-vs-candidate reports.

**Status:** Roadmap prepared; no steps executed yet beyond the frozen local baseline. Production deployment and formal Phase 9 support remain deferred; M8 remains unsigned.
