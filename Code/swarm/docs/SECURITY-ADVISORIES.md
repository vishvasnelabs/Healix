# Security Advisories — Accepted Moderate Findings

**Date:** 30 December 2026  
**Scope:** Local reminder; production security review still required before M8.

## Current `npm audit`

- High/critical: **0** (gate `npm audit --audit-level=high` passes)
- Moderate: **4** (all transitive under `@temporalio/interceptors-opentelemetry@1.28.0`)
  - `@opentelemetry/core` <2.8.0 — GHSA-8988-4f7v-96qf: W3C Baggage unbounded memory allocation
  - propagates to `@opentelemetry/resources`, `@opentelemetry/sdk-trace-base`, `@temporalio/interceptors-opentelemetry`

## Attempted fix and reason for acceptance

Adding package overrides to force `@opentelemetry/core`, `resources`, and `sdk-trace-base` to **2.8.0** made `npm audit` report **0 vulnerabilities**. However, with that override the Temporal worker started and built its workflow bundle but **failed every workflow activation** (`Failed to process Workflow Activation`, `workflowExists:false`), including synthetic incidents. The override was reverted to the supported OTel **1.30.1** line and workflow processing recovered (P1 workflow benchmark 24/24, provider failure/reliability suites pass).

Decision: **explicitly accept the 4 moderate advisories** until a Temporal release supports OTel ≥2.8.
- Risk rationale: the W3C Baggage parser path is relevant to inbound propagated traceheaders; HEALIX's provider traffic is configured via loopback/internal endpoints and does not accept untrusted public vendor baggage headers. Monitor Temporal release notes and retry the upgrade; production security review must revisit this item.
- Verify current state: `npm audit --audit-level=high` (passes), `npm ls @opentelemetry/core` shows `1.30.1` under Temporal interceptor.

Other hygiene checked: `secret:scan` 221 files, 0 findings; `perms:check` OK.
