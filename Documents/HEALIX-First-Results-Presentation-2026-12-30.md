# HEALIX — First Results Presentation (Pre-Live Local/Staging Record)

**Status:** Pre-live results presented from local/staging evidence; **live production results are pending** because production cutover is paused. Do not present this as production go-live evidence.

## What HEALIX demonstrated locally

1. **Real pilot fault handled end to end (Stage 8.2 — Nemeets backend, local staging only)**
   - Failing probe incident opened and resolved after service restart.
   - Log burst with Python traceback at `Code/backend/app/ics.py:235` → diagnosed `window_events()` (confidence 0.8).
   - `glm-5.3` drafted a guard patch; Warden cleared; Verifier ran **424 tests** in a fresh clone (**0 failures**).
   - Draft PR #4 opened and never merged: https://github.com/vishvasnelabs/nemeets-mobile/pull/4
   - Staging deployment healthy **200 / 2 ms**, canary clean on `/health`, `/openapi.json`, `/docs`.
   - Deliberately broken release returned health 500; **automatic rollback** restored health 200.
   - L2 approval path exercised: countdown, approve → local promotion healthy 28 ms; reject closed incident; SLA breach escalated with delivered notification.

2. **Load baseline (Stage 8.3, local macOS, autocannon 20 conn × 10 s)**
   - `/api/health`: **20,018 req/s**, p95 ≤ 1 ms, 0 errors.
   - `/api/subjects`: **674 req/s**, p95 ≤ 33 ms, 0 errors.
   - Gap recorded: `/ready` returned **81 × 503 / 8,918** under load; owner API/Platform.

3. **Workflow throughput (2 workers)**
   - 12 controlled incidents: **63.16 incidents/s**, completion **p95 147 ms**, no lost workflow.
   - Actionable incident path remains minutes per incident (tests/model/deploy); owner Platform/Verifier.

4. **Restore drill**
   - Latest dump restored to scratch: 32 tables, 20 migrations, 5 subjects, 22 incidents; RPO marker present (**0 rows lost**).
   - Restore ~1.2 s + app health 273 ms → **~1.5 s RTO**; backup age ~14 s at drill.
   - Off-host backup destination remains open item O5.

5. **Chaos**
   - Killed active worker mid-workflow + restarted Temporal server: surviving worker finished; **1 PR, 1 branch, 0 duplicate deploys**, no lost workflow.
   - Duplicate webhook delivery: acceptance-durable **15/15**; duplicate key caused no second delivery.
   - Kill switch off mid-incident: workflow `refused`, **0 PR / 0 deploy**, no lost workflow.

6. **Readiness/security local checks (Stage 8.4 local scope)**
   - Production artefacts (installer/nginx/systemd/runbooks) prepared and statically validated; not host-executed.
   - `acceptance:phase8-1` **15/15**; secret scan **0 findings**; perms OK; unit **30/30**, workflows **9/9**; `npm audit` high+ passes with **4 moderate** advisories recorded.

## Pending live-production results

- Production host install/TLS/fail-closed cutover, on-host runbook execution, real on-call alert delivery, and first days of production incident metrics.
- Production dashboard links and named on-call/approver contacts.
- Formal acceptance signature (Sponsor, Engineering, Operations, Security) — withheld.
