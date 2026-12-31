# HEALIX API Usage Notes

**OpenAPI 3 document:** [`docs/openapi.json`](/Users/vishvaspatel/Desktop/HEALIX_2026-12-26/Code/swarm/docs/openapi.json) — also served at `GET /openapi.json` and `GET /api/openapi.json` (anonymous).  
**Base URLs:** `https://healix.localhost:8443` (Mac-hosted pilot) · `http://127.0.0.1:3300` (loopback).  
**Version:** `1.0.0` (Stage 9.4 contract).

## Authentication and scopes

| Mechanism | How | Notes |
|---|---|---|
| **Session cookie** (`cookieAuth`) | `POST /api/auth/login` with `{email,password}` verified by **Firebase Authentication** (email/password provider) sets `healix_session` (`HttpOnly`, `Secure`, `SameSite=Lax`) and returns `csrfToken` | Every non-GET browser/API request must send `x-csrf-token`; missing/invalid → 403. Logout revokes immediately. Wrong password/unknown account return one generic 401; unverified email (`EMAIL_NOT_VERIFIED`) and non-allow-listed accounts (`NOT_AUTHORISED`) return 403; throttling returns 429 + Retry-After. |
| **Password reset** | `POST /api/auth/forgot-password` with `{email}` calls Firebase `sendOobCode(PASSWORD_RESET)` | Always returns the same generic 200 for known and unknown emails; invalid email → 400, throttled → 429, Firebase outage → 503. |
| **Create account** | `POST /api/auth/register` with `{name?, email, password}` calls Firebase `signUp` | Only emails on `SWARM_OPERATOR_EMAILS` may create an account. Password ≥8 chars; duplicate → 409; weak → 400; sends a verification email and returns 201 **without** creating a session until the email is verified. |
| **Google sign-in** | `POST /api/auth/google` with `{id_token}` from Google Identity Services | Server exchanges the Google token with Firebase `signInWithIdp`, verifies allow-list/email, then creates the same HEALIX session cookie + CSRF. Requires Firebase Google provider enabled and `SWARM_GOOGLE_CLIENT_ID` set; login page loads GIS only when `/api/auth/config` reports `googleEnabled:true`. |
| **Auth config** | `GET /api/auth/config` | Public `{provider, googleEnabled, googleClientId}` for the login page; never exposes the Web API key or operator list. |
| **API key bearer** (`bearerAuth`) | `Authorization: Bearer <key>` | Keys are created at `POST /api/keys` (secret shown once), scoped `read`, `write`, `admin`; only `read` is granted to read-only endpoints; key creation/revocation needs a session/admin. |
| **Operator Basic** (`basicAuth`) | HTTP Basic with configured `SWARM_UI_USER/PASS` (optional legacy scripts only) | Console browser login no longer compares static username/password; Basic is preserved only for operator scripts when those env vars are explicitly set. |
| **Anonymous** | `/api/health`, `/ready`, `/openapi.json`, `/api/auth/login`, `/api/auth/register`, `/api/auth/google`, `/api/auth/config`, `/api/auth/forgot-password`, static login page | `/metrics` is restricted outside loopback (Bearer `SWARM_METRICS_TOKEN` or loopback scrape). |

In production (`NODE_ENV=production` or `SWARM_REQUIRE_AUTH=1`) the server refuses to start without Firebase sign-in config (`SWARM_FIREBASE_WEB_API_KEY`, `SWARM_FIREBASE_PROJECT_ID`, `SWARM_OPERATOR_EMAILS`); local development without Firebase/Basic config is open mode only. Firebase ID tokens and passwords are verified server-side and never returned to the browser; HEALIX session/CSRF/audit architecture is unchanged.

## Request conventions

- JSON request bodies (`content-type: application/json`), size limit enforced by the server; `GET`/`DELETE` have no body.
- **Error envelope:** every non-2xx JSON response is at least `{ "error": "human readable message" }`; typed gateway errors may add `code` (e.g. `BUDGET_EXCEEDED`, `MODEL_NOT_ALLOWED`, `CIRCUIT_OPEN`, `PROVIDER_UNAVAILABLE`) and `scope`. Auth failures are deliberately generic; sign-in throttling returns `429` with `Retry-After`.
- **Idempotency:** `POST /api/deploy` accepts `Idempotency-Key` header or `idempotency_key` JSON field; promote/rollback/deploy side effects use the `side_effects` ledger and return `replayed: true` on replay. `POST /api/swarm/writes` requires `{"on": bool, "confirm": true}` and CSRF; it controls every branch/PR/deploy/promote/rollback write.
- **Pagination/limits:** list endpoints cap rows (100–300) and accept bounded filters (`days`, `limit`, `subject`, etc.); timestamps are ISO-8601 UTC.
- **Rate limits:** sign-in attempts per IP and per account are throttled; API writes are rate-limited per key/session.

## Webhooks

- Create a hook at `POST /api/hooks` with `{ "url": "https://…", "events": ["patch.opened", ...] }` (empty `events` = all events). The signing **secret is returned once** and stored only in `webhooks`.
- Delivery is durable through the transactional outbox (`outbox` → `webhook_deliveries`) with dedupe on `dedupe_key`; failures retry with backoff up to `SWARM_OUTBOX_MAX_ATTEMPTS` (default 5).
- Outbound request headers:
  - `x-swarm-event`: event name
  - `x-swarm-signature`: `sha256=<lowercase hex HMAC-SHA256(rawBody, hookSecret)>`
  - `x-swarm-outbox-id`: stable outbox row id
  - `x-swarm-attempt`: attempt number (starts at 1)
- Body envelope: `{"event": "...", "at": "ISO-8601", "data": {...}}`. Verify by computing HMAC over the **raw request body** with the hook secret and comparing timing-safely; de-duplicate by `x-swarm-outbox-id` (the same event may be retried; `POST /api/deliveries` shows status/attempts). Test hook endpoint: local receiver can run on loopback; no secrets in payloads, prompts or logs.

## Changed / notable contracts (Stage 9.4)

- `GET /openapi.json` / `GET /api/openapi.json`: this contract.
- `GET /api/llm/overview` includes `config.fallback` (`configured`, `provider`, `models`, `hasKey` — never the key) from Stage 9.3.
- API key creation returns the secret only once; store it safely and revoke at `DELETE /api/keys/{id}`.
- `GET /ready` returns 503 when PostgreSQL or Temporal is unavailable; `/api/health` is liveness only. Never use `/api/health` as a readiness probe.
- 4 moderate `@opentelemetry` advisories remain accepted (see `docs/SECURITY-ADVISORIES.md`); high/critical gate is 0.

## Resource and performance notes

- Measured Mac-hosted baseline (Stage 9.4): `GET /ready` > 8k req/s (p99 ≤ 50 ms), `GET /api/subjects` > 4k req/s (p99 ≤ 50 ms), 2-worker workflow throughput > 15 inc/s (p95 ≤ 2 s); thresholds are in `tests/performance/thresholds.json` and run via `npm run bench:performance`.
- Rate-limit / timeout expectations: list/report endpoints designed for ≤ 100 concurrent console clients; large log scans and deploy/promote calls are background/durable and may return before completion.
