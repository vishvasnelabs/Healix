# HEALIX — Central LLM "Brain" Design

### Analysis of the current LLM integration and how to give every agent one reliable, central connection to its model

Prepared 2026-12-26 · Basis: HEALIX code snapshot (`Code/swarm`, verified that day) · Status: design proposal only — no code changed · Companions: `HEALIX-Production-Platform-Assessment-2026-12-26.pdf`, `HEALIX-Production-Readiness-Prioritized-Updates-2026-12-26.pdf` (this design is the detail behind **HX-13 / HX-14**).

## 1. Recommendation in brief

**Put one module — the "LLM Brain" (`src/llm/`) — between every agent and every model provider. No agent talks to a provider directly.**

- **Today** there are four separate `fetch` call sites with three different prompt styles, three different retry/timeout behaviours, one hard-coded default model (`hy4-flash-free`) repeated in three files, and only the Surgeon's calls are recorded in `llm_calls`. Chat calls have no timeout at all; worker calls fail silently; nothing handles HTTP 429 from the OpenCode Go limits; nothing validates the model's JSON against a contract; prompts are stored verbatim with no redaction.
- **The Brain** gives every agent the same door: `llm.ask({ purpose, agent, orgId, incidentId, messages, schema })`. Inside that door sit the policy (which model tier for which purpose), reliability (timeouts, retries, circuit breaker, fallback chain), structured-output validation, budget and rate control for your OpenCode Go subscription, redaction, the ledger row, metrics and traces.
- **Shape for now: an in-process TypeScript/ESM library** shared by the API and Temporal workers. A standalone gateway service or an open-source gateway (Bifrost / LiteLLM) is a later option with a clear trigger — not needed today.
- **Hard rule: the Brain is advisory only.** Warden, Verifier, approval and kill-switch decisions stay deterministic code and may never call the Brain. An LLM failure must never stop a repair; the caller falls back to recipes / `needs_human`.

## 2. What the current LLM integration actually does

Verified in the code on 2026-12-26. `llm_calls` is created in `db/migrations/007-transcript.sql` with columns: `id, incident_id, agent, provider, model, prompt, response, tokens_in, tokens_out, reasoning_tokens, ms, ok, error, at`. Nothing else in the schema stores a prompt.

| # | Call site | Where | What it does today | Timeout / retry | Recorded? |
|---|---|---|---|---|---|
| 1 | Surgeon patch proposal (`llmPropose`) | `src/surgeon.mjs` | One prompt, `temperature: 0`, `max_tokens` from `SWARM_LLM_MAX_TOKENS` (default 1500); `model = SWARM_LLM_MODEL` else `hy4-flash-free`; `x-opencode-session` from one per-process session UUID; extracts JSON with a `{...}` regex; JSON.parse without schema validation | 90 s timeout; retries **only** when content is empty (one retry with doubled budget); throws on any non-2xx (no 429/5xx retry) | **Yes** — `pipeline.mjs` inserts into `llm_calls` (provider hard-coded `'opencode'`, agent hard-coded `'Surgeon'`, `ok` always true, no error/cost columns); failures appear only as an `incident_steps` row |
| 2 | Worker step (`think()`) | `src/worker.mjs` | System prompt from agent name/purpose/skills_md + task/history/messages; `max_tokens: 700`; model default `hy4-flash-free`; parses JSON with a regex; retries once **only** when the reply is not JSON; `fetch(MODEL_URL())` uses `SWARM_LLM_URL` raw (no URL normalisation) | 90 s timeout; no status check — a 429/500 body parses to empty text and becomes `(no note)`; errors caught and turned into “could not reach the model” | **No** — no `llm_calls` row, tokens/cost ignored; only a `task_steps.thought` string |
| 3 | Chat reply (`/api/chat`) | `src/server.mjs` | System prompt from agent persona/skills + last 14 chat rows; `max_tokens: 900`; model = request body `b.model` or `SWARM_LLM_MODEL` or `hy4-flash-free`; session header `swarm-chat-<agent>` shared by every conversation of that agent | **No timeout on `fetch`**; retries once only when text is empty; error object → 502 | Partly — a `chats` message row and a `runs` row (`action='chat'`, tokens, model); **no `llm_calls`** row, no prompt transcript |
| 4 | Settings connection test and model list | `src/server.mjs` | POST a one-line message (`max_tokens: 8`) and GET the provider's model list using the key from the `settings` table | 20 s / 15 s timeouts; no retries | No |
| — | Configuration | `settings` table, key `llm` (`{url, model, key}`) | Restored into `process.env` at boot; URL normalised to end in `/chat/completions` **only** on the settings path; key stored in the database; free default model repeated in 3 modules | — | — |

### 2.1 Gaps this leaves (each becomes a Brain requirement)

| ID | Gap (evidence) | Consequence |
|---|---|---|
| **L1** | Four call sites, four header/URL/model assemblies; URL normalisation exists only in `server.mjs` | Adding a provider or changing the model means editing 4+ files; a base-URL typo works in chat but breaks the Surgeon |
| **L2** | Only Surgeon calls reach `llm_calls`; worker and chat usage is metered inconsistently or not at all; `provider` is hard-coded `'opencode'` | No true cost per incident, per agent or per day; provider swap would mislabel the ledger; chat/worker spend is invisible |
| **L3** | No HTTP-status-aware retry/backoff anywhere; no 429 handling; no circuit breaker; no fallback provider | OpenCode Go's 5-hour/weekly/monthly limits will surface as raw failures; a provider blip fails a patch instead of retrying or falling back |
| **L4** | Chat `fetch` has no abort timeout | A hung provider holds an HTTP request open indefinitely |
| **L5** | No schema validation of model JSON beyond a regex + `JSON.parse`; each site re-implements the retry-on-bad-JSON idea differently | Malformed output can reach a tool or abort a step; no single place to test or repair |
| **L6** | No per-incident, per-agent or per-day token/cost budget; no concurrency limit | A looping or reasoning-heavy model can burn the subscription with nothing stopping it |
| **L7** | `x-opencode-session` semantics are inconsistent (per-process UUID, per-worker ID, per-agent name, fixed test IDs) | Prompt-cache/routing behaviour is unpredictable; all chats of one agent share a session |
| **L8** | Default model `hy4-flash-free` is hard-coded in 3 files; free-tier models are for OpenCode clients, not API clients; chat accepts any model string from the request body | Production would run on a non-production model, or on whatever model a caller names |
| **L9** | Prompts (file contents, logs, test output, skills) are stored verbatim with no redaction/retention; `SWARM_LLM_DEBUG=1` prints them to stderr | Secrets/customer text can land in the ledger and logs; contradicts the threat model (this is HX-14) |
| **L10** | No tokens/cost recorded for worker or chat in a common place; `usage.cost` is read by the Surgeon but has no column to live in | Cannot report or cap spend (HX-13/HX-31) |
| **L11** | Agent code calls `fetch` itself; nothing prevents a 5th direct call site appearing | Central policy is unenforceable; the drift repeats |

## 3. Options for a central LLM connection ("suggest me some")

| Option | What it is | Strengths | Costs / risks | Verdict |
|---|---|---|---|---|
| **A. In-repo LLM Brain module** (`src/llm/`) | One ESM library every agent imports; policy, adapters, retries, validation, ledger, metrics inside | Zero new infrastructure; same process for API and Temporal workers; fits HX-13; one code path; easy tests with a fake server | Only serves this codebase; policy changes ship with the app; budgets live in Postgres tables you own | **Recommended now** |
| **B. In-house gateway service** (own small HTTP service on loopback, OpenAI-compatible) | Separate process in front of providers that every worker calls over HTTP | One quota/audit point independent of app deploys; language-agnostic; shared by future services | Another service to deploy/monitor; adds network hop and failure mode; needs its own auth | **Later** — trigger: a second runtime/language or a second product shares provider keys |
| **C. Open-source AI gateway product** | Self-hosted gateway between HEALIX and providers. Late-2026 landscape: **Bifrost** (Maxim AI, Apache-2.0, Go single binary, ~10.7k★; failover, virtual keys, budgets, MCP gateway), **LiteLLM Proxy** (Rust core + Python SDK, ~66k★; virtual keys, budgets and spend tracking need a database, fallbacks, 100+ providers), **Portkey Gateway** (MIT, ~13.5k★; routing + 50+ guardrails); *TensorZero is archived (discontinued June 2026) — do not adopt*; Envoy AI Gateway only if already on Envoy | Multi-provider failover, per-key budgets, spend dashboards, guardrails out of the box | A new service/database to run and secure; its config duplicates Brain policy; overkill for one provider and one team today | **Later** — trigger: more than two providers, per-tenant virtual keys/budgets, or several apps sharing provider keys |
| **D. Managed gateway / aggregator** | OpenRouter, Cloudflare AI Gateway, or OpenCode Console/Go itself | No self-host; fast start | Data leaves your control; another dependency; limited custom policy | **Not needed** — OpenCode Go is already your managed provider gateway |
| **E. Client SDK only** (OpenAI SDK for Node, Vercel AI SDK, LangChain.js) | Libraries that call providers | Typed clients, streaming helpers | Convenience, not a policy layer: retries, budgets, audit, routing and validation would still be scattered | Optional **inside** the Brain adapter; not a replacement |

## 4. The recommended design — how the Brain works

```
Agent (Surgeon, worker.think, chat, Tracer classify, …)
   │  llm.ask({ purpose, agent, incidentId, orgId, messages, schema? })
   ▼
Policy: agent + purpose → tier (strong / standard / fast / local-dev), model allow-list, temperature, max tokens, timeout, retry budget, cost cap
   │
   ├─ Redact (secrets, emails, tokens) + size cap + versioned prompt template
   ├─ Budget & rate control (per incident / per task / per org / per day; provider window counters)
   ├─ Idempotency key → if this exact step already succeeded, return the stored result (no second charge)
   ├─ Concurrency limiter (e.g. max 2–4 calls in flight against the Go subscription)
   ▼
Provider adapter (one OpenAI-compatible adapter)
   ├─ primary: OpenCode Go (opencode.ai; x-opencode-session only for this host)
   ├─ local dev: Ollama (http://127.0.0.1:11434/v1)
   └─ optional secondary provider (later, HX-31)
   │  one timeout implementation · retry 429/5xx/timeout with jittered backoff (max 2) · honour Retry-After · circuit breaker
   ▼
Validate: zod contract per purpose (patchProposal, workerStep, chatReply, logClass …) → one repair retry on failure → typed error
   ▼
Record: one llm_calls row ALWAYS (success or failure) + Prometheus metrics + OTel span
   ▼
Return { text, json, model, provider, usage, costUsd, attempts, requestId, latencyMs }
   │  or a typed error: LlmRateLimited · LlmUnavailable · LlmTimeout · LlmInvalidOutput · LlmBudgetExceeded
   ▼
Caller applies its deterministic fallback (recipe / rule-based chat / no-op step / needs_human)
```

### 4.1 Per-purpose policy (defaults to start with)

| Purpose | Used by | Tier | Temp | Max out | Timeout | Retries + repair | Contract | Deterministic fallback |
|---|---|---|---|---|---|---|---|---|
| `diagnosis.patch` | Surgeon | **strong** (best Go coding model) | 0 | 1500 | 60 s | 2 retries + 1 repair | `patchProposal` | recipe library, else `needs_human` |
| `worker.think` | Task workers + factory specialists | **standard** | 0.2 | 700 | 45 s | 2 retries + 1 repair | `workerStep` | rule-based step / no-op (as today) |
| `chat.reply` | Chat personas (any agent) | **fast** | 0.3 | 900 | 20 s | 1 retry + 1 repair | `chatReply` | rule-based intents (“check everything”) |
| `log.classify` | Tracer (optional) | **fast** | 0 | 300 | 15 s | 1 retry | `logClass` | `classify()` rules |
| `summary` | Cartographer / Herald / Archivist (optional) | **fast** | 0.2 | 400 | 20 s | 1 retry | `summary` | no summary |
| `settings.test` | Settings page | — | 0 | 8 | 20 s | 0 | none | error in UI |

Model ids are configuration, not code: the allow-list contains Go-covered model ids (from opencode.ai/console/go#models) — **`hy4-flash-free` is not used by an API client**. Local dev overrides the tier with `gemma4:12b` on Ollama; same code path.

### 4.2 Which agents use the Brain (and which must never use it)

| Agent | LLM? | Purpose | Rule |
|---|---|---|---|
| **Orchestrator** | Optional | `plan` (advisory) behind a flag | Current deterministic `plan()` remains the default; the model may only annotate |
| **Sentinel** | No | — | Probing is deterministic; no model call |
| **Tracer** | Optional | `log.classify` | `classify()` rules stay the fallback; LLM only enriches the signature group |
| **Cartographer** | Optional | `summary` | Mapping (frames → file → symbol → blame → confidence) stays deterministic |
| **Surgeon** | **Yes** | `diagnosis.patch` | Recipe first; the model proposes one-line JSON; schema-validated by the Brain |
| **Warden** | **Never** | — | Pure gate; CI check forbids any Brain import in `warden.mjs` |
| **Verifier** | Optional | `summary` of a failing log | Never changes pass/fail; test exit code alone decides |
| **Herald** | No for gates; optional `summary` for release note | Deploy/rollback decisions stay code |
| **Archivist** | Optional | `summary` (no module today) | Row-only today; later embeddings |
| **Factory specialists / task workers** | **Yes** | `worker.think` | Same loop as today, but through the Brain; every call metered |
| **Chat personas (any agent)** | **Yes** | `chat.reply` | Action list and `act()` allow-list unchanged; model override from the request body removed (allow-list only) |
| **Settings test** | Probe | `settings.test` | Verifies URL/key/model via the same adapter |

### 4.3 Reliability rules (how "reliable" is defined)

1. **Every call has a deadline.** `AbortSignal.timeout()` per purpose (chat included). No unbounded fetch remains.
2. **Retries are status-aware.** Retry only network error, timeout, 429 and 5xx — max 2, exponential backoff with jitter starting at 1 s (cap 20 s); honour `Retry-After`; never retry 4xx other than 429.
3. **One repair retry for schema failures.** Send the validation error back once; a second failure is `LlmInvalidOutput` — the step is refused, not patched.
4. **Circuit breaker.** 5 consecutive failures in 30 s opens the circuit for 60 s (half-open probe after); open circuit = immediate typed error, no waiting.
5. **Fallback chain.** primary Go model → same-tier second Go model (if configured) → optional secondary provider → typed error → caller's deterministic fallback. The incident never stalls on the Brain.
6. **Idempotency.** Key = hash(incident/task, purpose, step, prompt version, attempt-safe nonce). If a Temporal activity retries after a 500 that actually succeeded, the Brain returns the stored result instead of paying twice.
7. **Budget is a gate, not a warning.** Before sending: per-incident cap (e.g. patch ≤ 3 calls / ≤ 6k output tokens), per-task cap (worker ≤ 8 steps — already exists), per-org daily cap, per-provider window counters for the OpenCode Go 5-hour/week/month allowances. Over cap → `LlmBudgetExceeded`, step recorded, incident continues on the deterministic path.
8. **Concurrency limit** (2–4 in-flight model calls) in front of the Go subscription so a burst of incidents queues instead of tripping 429s.

### 4.4 Ledger, observability, security

- **Extend `llm_calls`** (one migration): `org_id`, `purpose`, `task_id`, `request_id uuid`, `attempt int`, `cost_usd numeric`, `prompt_version text`, `cached bool`; make `agent`/`provider`/`model` real values (drop the `'Surgeon'` / `'opencode'` hard-coded defaults); record failures with `ok=false, error=…`. Every Brain call writes exactly one row — Surgeon, worker, chat, test.
- **Metrics:** `llm_requests_total{agent,purpose,model,status}`, `llm_tokens_total{…,direction}`, `llm_cost_usd_total{org}`, `llm_latency_seconds` histogram, `llm_fallbacks_total`, `llm_budget_rejections_total`, circuit state gauge.
- **Traces:** one span per call with `incident_id`, `workflow_id`, `agent`, `purpose`, `model`, `tokens`, `cost`, `status`; provider call is a child span (HTTP semantics).
- **Security:** key from env/secret file only (HX-02); redact secrets/PII before send and before storing (HX-14); `SWARM_LLM_DEBUG` removed from production paths; prompts kept only in `llm_calls` under the retention window; model must be on the allow-list; no raw `fetch` to a model outside `src/llm/`.
- **Enforcement:** a CI grep gate — `chat/completions` and `SWARM_LLM_` may appear only under `src/llm/`; plus the Warden rule (no Brain import in `warden.mjs` / `verifier.mjs` pass-fail path).

## 5. Implementation steps (inside HX-13 + HX-14)

| Step | Change | Effort |
|---|---|---|
| 1 | Add `src/llm/` (index, policy, adapter, errors) with timeouts/retry/backoff/circuit breaker + config from env (key from env; model allow-list); move **Surgeon** to it; keep recipe-first order | 1–1.5 d |
| 2 | Move **worker.think**, **chat**, **settings test/models** to the Brain; delete duplicate URL/header/model code; remove chat model override outside allow-list; deterministic fallbacks unchanged | 0.5–1 d |
| 3 | Migration: extend `llm_calls`; write every call (incl. failures/chat/worker); add Prometheus metrics + OTel span; budget/rate counters; redaction hook | 1–1.5 d |
| 4 | zod contracts for each purpose + one repair retry; fake-provider tests (200 / 429 / 500 / timeout / malformed JSON / empty content / budget exceeded / circuit opens); update docs | 1 d |
| **Total** | ≈ **4–5 engineer-days** (replaces the 3 d estimate of HX-13; adds the shared part of HX-14) | |

**Done when:** every agent's model call flows through `llm.ask()`; `grep chat/completions src` hits only `src/llm/`; every call (success or failure) is one `llm_calls` row with purpose/tier/provider/model/tokens/cost/request id; a 429 or timeout retries with backoff and never throws raw fetch errors; malformed JSON is repaired once and then refused; a hung provider cannot hold chat > 25 s; budget exceeded makes zero API calls; Ollama works in dev with the same code; Warden/Verifier still contain no model call.

## 6. Later options and triggers

| Option | Start only when |
|---|---|
| Standalone gateway service (Option B) | A second runtime/language (e.g. a Python agent) or a second product needs provider keys/budgets |
| Bifrost or LiteLLM (Option C) | More than two providers, per-tenant virtual keys/budgets, or several apps sharing provider keys; Bifrost if a single Go binary is preferred, LiteLLM if provider breadth + Python ecosystem fit matters (its budgets need a database) |
| Second cloud provider (HX-31) | OpenCode Go limits or a provider outage actually block the repair loop |
| Streaming responses | Chat UX demands token streaming (does not change the Brain contract; add a streaming method) |
| Embeddings for semantic memory | A measured recall use case exists (HX-39, pgvector) |

## 7. Open decisions

1. **Which Go models** fill the strong / standard / fast tiers (from opencode.ai/console/go#models) — decide before HX-13 lands; start with the best coding model for `diagnosis.patch` and the fastest for chat/worker.
2. **Per-incident / per-org token caps** — proposed: 3 patch calls and 6k output tokens per incident; daily org cap configurable in `settings` (non-secret).
3. **Repair policy** — one schema-repair retry is recommended; two only if evaluation shows it pays for itself.
4. **Whether chat may pick a model** — recommended: only from the allow-list, never an arbitrary string from the request body.
5. **Gateway timing** — stay with option A until a trigger in §6 fires; revisit at the same time as multi-swarm (Quarter 2).

## Appendix — Evidence and sources (checked 2026-12-26)

- Code facts: `src/surgeon.mjs` (LLM call, prompt, 90 s timeout, empty-content retry, `temperature: 0`, `SWARM_LLM_SESSION`), `src/worker.mjs` (`think()`, 90 s timeout, JSON-only retry, no status check, no usage), `src/server.mjs` (chat handler: no timeout, per-agent session id, model from request body; settings test 20 s / models 15 s; `normalizeLlmUrl` only on settings save), `src/pipeline.mjs` (only `llm_calls` insert; hard-coded provider/agent), `db/migrations/007-transcript.sql` (`llm_calls` columns), `src/settings` storage in `settings` key `llm`; env vars `SWARM_LLM_URL`, `SWARM_LLM_KEY`, `SWARM_LLM_MODEL`, `SWARM_LLM_MAX_TOKENS`, `SWARM_LLM_SESSION`, `SWARM_LLM_DEBUG`.
- OpenCode platform: Go subscription plans (Go $10, Go Plus $40, Go Teams $20/member; usage windows; ~27 coding models) — <https://opencode.ai/docs/console/go/>; console model endpoints — <https://opencode.ai/docs/console/models/>; Ollama OpenAI-compatible API (JSON mode, tools, seeds) — <https://docs.ollama.com/api/openai-compatibility>.
- Gateway landscape (Dec 2026): Bifrost (Apache-2.0, Go, ~10.7k GitHub stars), LiteLLM (Rust core + Python SDK, ~66k stars; virtual keys/budgets/spend fallbacks — budgets require a database), Portkey Gateway (MIT, ~13.5k stars); TensorZero archived June 2026 (not recommended). Star counts from the GitHub API on 2026-12-26.
- Related HEALIX reports: Production Platform Assessment (§C LLM infrastructure, §4 C), Prioritized Updates (HX-02, HX-13, HX-14, HX-25, HX-31).
