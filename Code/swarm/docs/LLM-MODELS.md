# LLM Brain · models, policies and local development (Phase 5)

Every model call in HEALIX goes through `src/llm/index.mjs` (`ask`). The gateway owns
model tiers, the allow-list, redaction, retries/backoff/timeouts, the circuit
breaker, budgets and the `llm_calls` audit ledger. No module outside `src/llm/`
may reference a provider endpoint or a model name; `npm run llm:gate` fails CI if
one does. There is **no built-in default model**: with no configured model the
caller falls back deterministically, and the gateway returns `NOT_CONFIGURED`.

## Purposes and output contracts

| Purpose | Tier | Timeout | Max tokens | Schema (zod) |
|---|---|---|---|---|
| `diagnosis.patch` | strong | 60 s | 1500 | `{ find, replace, explanation? }` |
| `worker.think` | standard | 45 s | 700 | `{ thought, action: null \| delegate \| report }` |
| `chat.reply` | fast | 20 s | 900 | `{ say, action: null \| 5 allowed actions }` |
| `log.classify` | fast | 15 s | 200 | `{ kind, severity }` |
| `summary` | fast | 15 s | 300 | `{ summary }` |
| `settings.test` | fast | 15 s | 16 | none (plain text) |

Invalid JSON or schema runs **one** repair request, then fails with typed
`SCHEMA_INVALID`. Typed errors returned to callers: `NOT_CONFIGURED`,
`MODEL_NOT_ALLOWED`, `BUDGET_EXCEEDED` (with `scope`), `CIRCUIT_OPEN`,
`SCHEMA_INVALID`, `PROVIDER_TIMEOUT`, `PROVIDER_UNAVAILABLE`, `PROVIDER_REFUSED`,
`UNKNOWN_PURPOSE`, `INVALID_REQUEST`.

## Local development (stage 5.4) — Ollama on loopback

The code picks these defaults **only when the configured URL is loopback**
(`localhost`, `127.0.0.1`, `::1`); a hosted provider always needs an explicit
model in the allow-list.

| Tier | Local model | Why |
|---|---|---|
| strong | `gemma4:12b` | default for diagnosis/patching; strongest local reasoning within 16 GB |
| standard | `gemma4:12b` | worker reasoning when a stronger model is not needed |
| fast | `qwen3.5:9b` | chat, classification, summaries; lowest latency |
| worker tool calling | `ministral-3:14b` | `worker.think` uses this for reliable JSON/tool calls |

Recommended dev hardware: Apple Silicon (M-series) or x86 with **16 GB
unified/ram minimum**, 24–32 GB comfortable; quantized Q4 weights of these
models total roughly 20–28 GB on disk. A GPU is not required; CPU-only prefill
is acceptable for the small prompts in the purposes above, but diagnosis calls
will be noticeably slower than hosted models. This dev host has no Ollama
installed, so the table is a **plan, not a measured benchmark**; measure with
your own machine before relying on latency numbers.

Local setup sketch:

```sh
# install Ollama for macOS/Linux, then pull the models you intend to allow
ollama pull gemma4:12b
ollama pull qwen3.5:9b
ollama pull ministral-3:14b

export SWARM_LLM_URL=http://127.0.0.1:11434/v1
export SWARM_LLM_MODELS=gemma4:12b,qwen3.5:9b,ministral-3:14b
# leave SWARM_LLM_MODEL_* unset to use the loopback tier defaults above
```

Optional tier overrides (recommended once production model IDs are chosen —
open item **O4**):

```sh
export SWARM_LLM_MODEL_STRONG=...
export SWARM_LLM_MODEL_STANDARD=...
export SWARM_LLM_MODEL_FAST=...
export SWARM_LLM_MODEL_WORKER=...
export SWARM_LLM_MODELS=model-a,model-b    # allow-list; anything else is refused
```

`SWARM_LLM_KEY` (or the secrets file) supplies the provider key; it is never
stored in `settings`. The operator console can set base URL, single model and
the allow-list (`POST /api/settings/llm`), test connectivity (`/api/settings/llm/test`
→ purpose `settings.test`) and list provider models (`/api/settings/llm/models`).

## Budgets, redaction, retention, observability

- Budget environment variables (defaults in `src/llm/policies.mjs`):
  - `SWARM_LLM_INCIDENT_PATCH_MAX` (3) — `diagnosis.patch` calls per incident
  - `SWARM_LLM_TASK_STEP_MAX` (8) — `worker.think` calls per task
  - `SWARM_LLM_ORG_DAILY_CALLS` (300), `SWARM_LLM_ORG_DAILY_USD` (15) — per org per day
  - `SWARM_LLM_PROVIDER_5H_CALLS` (200), `_WEEK_CALLS` (1000), `_MONTH_CALLS` (3000) — provider windows (align these to the subscription once **O4** is decided)
  - `SWARM_LLM_RETRIES` (2), `SWARM_LLM_BACKOFF_MS` (500), `SWARM_LLM_BREAKER_THRESHOLD` (5), `SWARM_LLM_BREAKER_MS` (60000), `SWARM_LLM_RETENTION_DAYS` (30)
- Every attempt (success, invalid, error, denial, breaker-open) is one `llm_calls`
  row: `purpose, agent, provider, model, attempt, outcome, tokens_in, tokens_out,
  reasoning_tokens, cost_usd, ms, ok, error, incident_id, task_id, org_id, at`.
- Redaction runs on prompts **before** send and on responses before return/store:
  API keys, GitHub/Slack/AWS tokens, Bearer headers, private keys, DSNs, emails,
  phone numbers, configured secret values and `SWARM_REDACT_PATTERNS`.
- Retention: the `llm-retention` Temporal schedule runs `purgeLlmRetention`
  daily and nulls `prompt`/`response` on rows older than the window; counts and
  costs remain for the ledger.
- Metrics: `GET /api/llm/metrics` (and `llmMetrics()` in-process) exposes call
  counts by purpose, tokens, cost and circuit-breaker state.

## Verification

```sh
npm test                      # includes redactor, policies, gate unit tests
npm run llm:gate              # CI provider-isolation check
npm run acceptance:llm        # mock-provider acceptance: 19 checks
```

Production model IDs and provider caps remain **open (O4)**; nothing in this
phase claims a benchmark or a hosted-provider default.


## Second-provider failover (Stage 9.3)

Configure a second OpenAI-compatible provider through the same LLM Brain adapter; it is used only when the primary is unavailable, circuit-open, or over its provider rolling-window cap (never for organisation/incident/task budget denials):

```sh
SWARM_LLM_FALLBACK_URL=https://secondary.example/v1
SWARM_LLM_FALLBACK_KEY=***
SWARM_LLM_FALLBACK_MODELS=fallback-model-a,fallback-model-b
SWARM_LLM_FALLBACK_MODEL_STRONG=fallback-model-a
SWARM_LLM_FALLBACK_MODEL_STANDARD=fallback-model-b
SWARM_LLM_FALLBACK_MODEL_FAST=fallback-model-b
SWARM_LLM_FALLBACK_MODEL_WORKER=fallback-model-b
SWARM_LLM_FALLBACK_PROVIDER=secondary-openai-compatible   # optional label
```

- Failover is triggered on `PROVIDER_UNAVAILABLE`, `PROVIDER_TIMEOUT`, `PROVIDER_REFUSED`, `CIRCUIT_OPEN`, `NOT_CONFIGURED` (primary) or `BUDGET_EXCEEDED` with scope `provider_window`.
- `BUDGET_EXCEEDED` for organisation/incident/task scope does **not** fall back; the fallback provider has its own provider-window check and breaker.
- If both providers fail, the error includes `primary_error` and `fallback_provider`; deterministic recipes still work with zero provider calls.
- Audit rows record `provider` (`primary` vs fallback configured name) and outcome. `llmOverview()` exposes fallback configured/provider/models/hasKey (never the key).
- Current Mac pilot has **no secondary provider credential configured** (NEEDS CONFIG); controlled failover tests use local mock providers (`npm run acceptance:failover`, 6/6). Set the env values above in `~/.config/healix/secrets.env` to enable a real secondary.

### Final budget table (defaults; see `docs/runbooks/model-spend.md` for alert matrix)

| Limit | Env | Default |
|---|---|---:|
| Incident patch calls | `SWARM_LLM_INCIDENT_PATCH_MAX` | 3 |
| Task model steps | `SWARM_LLM_TASK_STEP_MAX` | 8 |
| Org daily calls / cost | `SWARM_LLM_ORG_DAILY_CALLS` / `_USD` | 300 / $15 |
| Org monthly calls / cost | `SWARM_LLM_ORG_MONTHLY_CALLS` / `_USD` | 6,000 / $300 |
| Provider 5h / 7d / 30d calls | `SWARM_LLM_PROVIDER_*` | 200 / 1,000 / 3,000 |
| Retries / breaker | `SWARM_LLM_RETRIES` / `SWARM_LLM_BREAKER_THRESHOLD` / `_MS` | 2 / 5 / 60,000 ms |
