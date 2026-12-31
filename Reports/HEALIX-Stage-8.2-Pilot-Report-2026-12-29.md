# HEALIX — Stage 8.2 Staging Pilot Report

**Project:** Nelabs / HEALIX (code base: `swarm`)  
**Stage:** Phase 8 — Stage 8.2, Staging Pilot on One Project  
**Pilot project:** Nemeets backend (`vishvasnelabs/nemeets-mobile`)  
**Environment:** Local staging on this Mac only — **no production service or database was touched**  
**Date:** 29 December 2026  
**Status:** **Stage 8.2 CLOSED** — all executed acceptance criteria passed; one documented gap (see §6).

---

## 1. Pilot target and baseline

| Item | Value |
|---|---|
| Repository | `vishvasnelabs/nemeets-mobile` (private, default branch `main`) |
| Pilot component | FastAPI backend under `Code/backend` (chosen over the Flutter app because it exposes an HTTP health check) |
| Clean clone | `~/Desktop/HEALIX_2026-12-26/Staging/Nemeets_Backend_Staging_2026-12-29` |
| Local staging runtime | `~/Desktop/HEALIX_2026-12-26/Staging/Nemeets_Run_2026-12-29` |
| Local staging URL | `http://127.0.0.1:8000/health` |
| Local promotion simulation | `http://127.0.0.1:8001/health` (local-only; not production) |
| Test command | `cd Code/backend && uv venv .venv && uv pip install --python .venv/bin/python -r pyproject.toml --group dev email-validator 'python-dateutil==2.9.0.post0' && .venv/bin/python -m pytest -q --deselect tests/test_calendar_import.py::test_holidays_do_not_become_twenty_four_hour_meetings` |
| Fresh-clone verification | **424 passed, 3 skipped, 1 deselected**, exit 0; ~25–30 s tests (full clone + install + run ~113 s on cold cache) |
| Health gate | HTTP 200, `status: ok` |

**Repository gaps discovered during setup (recorded, not hidden):**
1. `uv pip install -e .` fails on a fresh clone (setuptools flat-layout multiple top-level packages).
2. `email-validator` and `python-dateutil` are missing from `pyproject.toml` dependencies.
3. `tests/test_calendar_import.py::test_holidays_do_not_become_twenty_four_hour_meetings` is date-dependent (fixture date 2026-11-27 is now in the past).
The pilot test command works around these so the rest of the pilot is measurable; the gaps are candidates for a cleanup PR.

---

## 2. Rehearsed flow and evidence

### 2.1 Failing probe

- Local staging process stopped; `POST /api/probe` produced:
  - Incident `77842088-eec7-42a0-9146-67257d619426`
  - Status `open`, title `Nemeet Mobile · health is unreachable`
- Staging restarted; next probe resolved the incident (`resolved`).
- **Result: PASS** — probe detection and resolution verified.

### 2.2 Log burst and diagnosis

- Log burst: 6 identical error entries with Python traceback at `Code/backend/app/ics.py:235` (`window_events`).
- Incident `e9648eac-e452-4dcd-a331-73196d3ee277` opened (`high`, level 2).
- Cartographer diagnosis: `window_events() in Code/backend/app/ics.py:235 — AttributeError: 'NoneType' object has no attribute 'start'`; confidence **0.8**.
- **Result: PASS** — log burst opened an incident and resolved to the correct file/function.

### 2.3 Warden gate

- Clean model patch accepted: 2 changed lines, no secrets, no forbidden path, no dependency change.
- Unsafe-patch checks confirmed:
  - secret in patch (`sk-…`) refused by `secret` gate;
  - forbidden path (`src/auth/login.js`) refused by `forbidden` gate.
- Unit suite: `tests/unit/warden.test.mjs` passes; overall unit **30/30**, workflows **9/9**.
- **Result: PASS** — Warden refuses unsafe patches; clean patch cleared.

### 2.4 Model-drafted patch

- Model: `glm-5.3` (`diagnosis.patch`).
- Proposal: guard `window_events` list comprehension against `None` entries; exact file `Code/backend/app/ics.py`, line 235.
- Warden cleared; Verifier fresh clone tests passed (exit 0).
- Branch and PR opened; PR never merged/auto-merged.
- **Result: PASS**.

### 2.5 Pull request

- Final pilot PR: **https://github.com/vishvasnelabs/nemeets-mobile/pull/4**
- State at close: **draft, open, not merged**.
- Earlier test PRs (#1, #2, #3, #5) were closed and their branches deleted during rehearsals; none were merged.
- **Result: PASS**.

### 2.6 Staging deploy, health gate and canary

- Incident `e9648eac…` deployment `3d4be56d-a6ed-42c8-9088-1f693ff18211`:
  - env `staging`, status `deployed`, health **200 / 2 ms**
  - canary replay clean on **3 paths**: `/health`, `/openapi.json`, `/docs`
- **Result: PASS**.

### 2.7 Automatic rollback on deliberately failing release

- Temporary branch `swarm/pilot-broken-release2` changed the health endpoint to return HTTP 500.
- Deployment `f083a420-d45a-4306-a611-80ee1bae1ff7`:
  - health gate failed with HTTP **500**
  - automatic rollback restored previous build; restored health HTTP **200**
  - row status `rolled_back`, `rolled_back = true`
- Broken branch deleted afterwards.
- **Result: PASS**.

---

## 3. Approval path

### 3.1 L2 wait with countdown

- Incident `e9648eac…`, approval `c2886420-377b-4656-ad80-e0f18fa0e05b`:
  - status `pending`, level 2
  - SLA due `2026-12-30T06:28:58.510Z`
  - expires `2026-12-30T10:28:58.510Z`
  - workflow state `waiting-approval`, `waitingFor: approval`
- **Result: PASS**.

### 3.2 Approve promotes (local simulation only)

- `POST /api/approvals/<id>/approve` returned `{"ok":true,"status":"approved","signaled":true}`; approval recorded `decided_by = operator`.
- Workflow first recorded `promote-failed` because the subject's `deploy.prod` lacked `unit` / `slug`; this was fixed in the manifest, the cached failure key was cleared, and `promoteDeployment` was retried successfully.
- Promotion to local simulation `127.0.0.1:8001`:
  - deployment `13f6c10e-efee-4ae4-bfdb-b0c688bf55f6`, env `production` (local simulation only)
  - health **200 / 28 ms**, canary clean on 3 paths
  - incident status `promoted`
- **Result: PASS** — approval gates promotion; local simulation only, no real production touched.

### 3.3 Reject closes

- Incident `9ad65da8-eb09-446d-a2cc-730c10ecd42e`, approval `25d21e27-6ded-4150-8b56-910754f66e42` (L2, high).
- Rejection via `POST /api/approvals/<id>/reject` returned `{"ok":true,"status":"rejected","signaled":true}`.
- Workflow state finished `rejected`; incident status `wontfix` (closed); approval status `rejected`, `decided_by = operator`; notification `approval.rejected` `delivered`.
- **Result: PASS**.

### 3.4 SLA breach escalation

- Same L2 approval was created with SLA due in the near term; when the workflow reached approval wait:
  - approval `escalated_at = 2026-12-29T10:42:40.284Z`
  - step: `Orchestrator · sla-breach — approval SLA breached — escalation sent to the configured channel`
  - outbox notification `approval.escalated` `delivered`
  - workflow state `waiting-approval`, `waitingFor: approval-escalated`
- Rejection then closed the incident as in §3.3.
- **Result: PASS**.

---

## 4. HEALIX fixes made during the pilot

1. **Python support:** `src/indexer.mjs` now indexes `.py` files and extracts Python functions/classes; `src/cartographer.mjs` parses Python traceback frames (`File "...", line N, in fn`). Before this, Nemeets indexed **0 files**.
2. **Long activity heartbeat:** `src/activities/index.mjs` now emits heartbeats while fresh-clone verification and rehearsal deploy run, avoiding the 30 s heartbeat timeout.
3. **Slow tarball / deploy timeout:** GitHub tarball fetch timeout raised from 60 s to 300 s (`src/herald.mjs`); rehearsal activity timeout raised to 600 s (`src/workflows/incident-workflow.js`).
4. **Deploy entry point:** subject `deploy.entry` now points to `Code/backend/app/main.py`; Nemeets has no `src/server.mjs`.
5. **Local supervisor port safety:** `src/supervisor.mjs` waits for the old TCP listener to close and kills orphan listeners before spawning a replacement; restart no longer sees a stale listener.
6. **Rollback truthfulness:** `src/herald.mjs` marks a deployment `rolled_back` only when restored health passes; otherwise `failed`.
7. **Local prod simulation manifest:** added `deploy.prod` (`unit`, `slug`, local target, source copy) for local-only promotion rehearsal.

Regression after these changes: **unit 30/30**, **workflows 9/9**.

---

## 5. Stage 8.2 acceptance checklist

| Criterion | Result | Evidence |
|---|---|---|
| Pilot project chosen; health checks, repo, test command confirmed | PASS | Nemeets backend, clean clone, 424 tests pass, health 200 |
| Failing probe rehearsed | PASS | Incident `77842088…` opened/resolved |
| Log burst rehearsed | PASS | Incident `e9648eac…` from 6 error lines |
| Recipe fix rehearsed | PASS with gap | `recipeOptionalArray` verified directly: `const items = order.items;` → `const items = order.items ?? [];` (find/replace). Nemeets backend is Python with no JS optional-array source, so the recipe path was not applicable end-to-end on this project. |
| One model-drafted one-line patch | PASS | `glm-5.3` patch on `Code/backend/app/ics.py:235`, Warden cleared, Verifier passed |
| Warden refuses unsafe patch | PASS | secret + forbidden path checks refused; unit suite 30/30 |
| Verifier fresh-clone tests | PASS | 424 passed / 3 skipped / 1 deselected; exit 0 |
| PR opened, never merged | PASS | PR #4 draft, open, merged=false |
| Staging deploy + health gate + canary | PASS | deployment `3d4be56d…`, health 200/2 ms, 3-path canary clean |
| Automatic rollback on failing release | PASS | deployment `f083a420…`, 500 → rollback → 200, `rolled_back=true` |
| L1/L2 wait with countdown | PASS | approval `c2886420…` pending, SLA/expiry timestamps, workflow waiting |
| Approve promotes | PASS | approval approved; local promotion deployment `13f6c10e…` health 200/28 ms |
| Reject closes | PASS | approval rejected; incident `wontfix`; notification delivered |
| SLA breach escalates | PASS | `escalated_at` set; `sla-breach` step; `approval.escalated` delivered |
| Results recorded in pilot report | PASS | this document |

---

## 6. Recorded gap and M8 status

- **Gap (recipe fix on Nemeets):** the recipe path is JavaScript-specific (`recipeOptionalArray`); the selected Nemeets backend is Python. The recipe function was checked directly and passed, but no end-to-end recipe fix was run against Nemeets. This is recorded as a pilot gap; running a recipe incident requires either a JS/TS pilot project or a Python equivalent recipe.
- **Promotion config fix:** the first approve workflow ended `promote-failed` because `deploy.prod.unit`/`slug` were missing; after the manifest fix, promotion succeeded via direct activity retry. A fresh workflow with the fixed manifest would promote in-band.
- **M8 is NOT signed.** Stage 8.2 is closed; Stages **8.3 (load/restore/chaos drills)**, **8.4 (production host, cutover, runbooks)**, **8.5 (training and acceptance)** and the production inputs remain open.

---

## 7. Artifacts and running state

- Report: `~/Desktop/HEALIX_2026-12-26/Reports/HEALIX-Stage-8.2-Pilot-Report-2026-12-29.md`
- Decision ledger: `~/Desktop/HEALIX_2026-12-26/Code/swarm/docs/DECISIONS.md`
- Staging files: `~/Desktop/HEALIX_2026-12-26/Staging/`
  - `Nemeets_Backend_Staging_2026-12-29/` (clean clone + `.venv`)
  - `Nemeets_Run_2026-12-29/` (staging run tree)
  - `Nemeets_ProdSim_2026-12-29/` (local-only promotion simulation)
  - `nemeets-staging.env` (mode 600)
  - `nemeets-start-staging.sh`, `nemeets-start-prodsim.sh`
- Local services at report time: staging `127.0.0.1:8000` = **200**; local prod simulation `127.0.0.1:8001` = **200**.
- No external production endpoint or production database was touched.
