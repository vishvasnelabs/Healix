// LLM Brain · the single gateway for every model call in HEALIX.
// ask({purpose, agent, orgId, incidentId, messages}) → schema-valid data or a
// typed error. Responsibilities: model tiers and allow-list, redaction,
// retries/backoff/timeout, schema repair, circuit breaker, budgets, audit rows.

import crypto from 'node:crypto';
import { q } from '../db.mjs';
import { llmKey } from '../secrets.mjs';
import { redactMessages, redactText, redactValue } from './redact.mjs';
import { PURPOSES, resolveModel, allowedModels, endpointOf, providerName, limits } from './policies.mjs';
import { checkBudgets } from './budgets.mjs';
import { withSpan, markSpanError } from '../telemetry.mjs';

const SESSION = process.env.SWARM_LLM_SESSION || crypto.randomUUID();
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const metrics = {
  calls: 0, ok: 0, errors: 0, invalid: 0, denied: 0, blocked: 0,
  tokensIn: 0, tokensOut: 0, costUsd: 0, circuitOpenings: 0, byPurpose: {},
};
const breaker = new Map(); // provider:url → { failures, openedUntil }

export function llmMetrics() {
  return JSON.parse(JSON.stringify({ ...metrics, breakers: Object.fromEntries(breaker) }));
}
export function resetLlmState() {
  breaker.clear();
  for (const k of Object.keys(metrics)) {
    if (k === 'byPurpose') metrics.byPurpose = {};
    else metrics[k] = 0;
  }
}

export async function getProviderConfig() {
  let stored = {};
  try { stored = (await q("select value from settings where key='llm'")).rows[0]?.value || {}; } catch { /* no settings table yet */ }
  const url = process.env.SWARM_LLM_URL || stored.url || '';
  const model = process.env.SWARM_LLM_MODEL || stored.model || '';
  const envModels = String(process.env.SWARM_LLM_MODELS || '').split(',').map(s => s.trim()).filter(Boolean);
  const models = envModels.length ? envModels : (Array.isArray(stored.models) ? stored.models : []);
  return { url, model, models, key: llmKey(), provider: providerName(url), envPrefix: 'SWARM_LLM' };
}

/** Second OpenAI-compatible provider (fallback) — same adapter, separate URL/key/model list.
 *  Configured only through environment/secret file; never stored in DB settings. */
export async function getFallbackConfig() {
  const url = process.env.SWARM_LLM_FALLBACK_URL || '';
  const model = process.env.SWARM_LLM_FALLBACK_MODEL || '';
  const envModels = String(process.env.SWARM_LLM_FALLBACK_MODELS || '').split(',').map(s => s.trim()).filter(Boolean);
  const tierModels = ['STRONG', 'STANDARD', 'FAST', 'WORKER'].map(t => process.env[`SWARM_LLM_FALLBACK_MODEL_${t}`]).filter(Boolean);
  const models = envModels.length ? envModels : Array.from(new Set(tierModels));
  const key = process.env.SWARM_LLM_FALLBACK_KEY || process.env.SWARM_LLM_FALLBACK_API_KEY || '';
  return {
    url, model, models, key,
    provider: process.env.SWARM_LLM_FALLBACK_PROVIDER || providerName(url),
    envPrefix: 'SWARM_LLM_FALLBACK', fallback: true,
  };
}

const fail = (code, message, extra = {}) => ({ ok: false, error: { code, message: String(message || code).slice(0, 400), ...extra } });

function breakerCheck(name) {
  const b = breaker.get(name);
  if (!b || !b.openedUntil) return { open: false, halfOpen: false };
  if (Date.now() < b.openedUntil) return { open: true, halfOpen: false };
  return { open: false, halfOpen: true };
}
function breakerSuccess(name) {
  const b = breaker.get(name) || { failures: 0, openedUntil: 0, openings: 0 };
  breaker.set(name, { failures: 0, openedUntil: 0, openings: b.openings || 0 });
}
function breakerFailure(name) {
  const lim = limits();
  const b = breaker.get(name) || { failures: 0, openedUntil: 0, openings: 0 };
  b.failures += 1;
  if (b.failures >= lim.breakerThreshold) {
    if (!b.openedUntil || b.openedUntil <= Date.now()) {
      b.openings = (b.openings || 0) + 1;
      metrics.circuitOpenings = (metrics.circuitOpenings || 0) + 1;
    }
    b.openedUntil = Date.now() + lim.breakerMs;
  }
  breaker.set(name, b);
}

async function recordCall(row) {
  metrics.calls += 1;
  const purpose = row.purpose || 'unknown';
  const p = metrics.byPurpose[purpose] ||= { calls: 0, ok: 0, error: 0, invalid: 0, denied: 0, tokensIn: 0, tokensOut: 0, costUsd: 0 };
  p.calls += 1;
  if (row.outcome === 'ok') { metrics.ok += 1; p.ok += 1; }
  else if (row.outcome === 'invalid') { metrics.invalid += 1; p.invalid += 1; metrics.errors += 1; p.error += 1; }
  else if (row.outcome === 'denied' || row.outcome === 'circuit_open') { metrics.denied += 1; p.denied += 1; }
  else { metrics.errors += 1; p.error += 1; }
  metrics.tokensIn += Number(row.tokensIn || 0);
  metrics.tokensOut += Number(row.tokensOut || 0);
  metrics.costUsd += Number(row.costUsd || 0);
  p.tokensIn += Number(row.tokensIn || 0);
  p.tokensOut += Number(row.tokensOut || 0);
  p.costUsd += Number(row.costUsd || 0);
  try {
    await q(`insert into llm_calls(incident_id,agent,provider,model,prompt,response,tokens_in,tokens_out,
                                   reasoning_tokens,ms,ok,error,purpose,attempt,outcome,cost_usd,org_id,task_id)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
      [row.incidentId || null, row.agent || 'system', row.provider || null, row.model || null,
       row.prompt != null ? String(row.prompt).slice(0, 20000) : null,
       row.response != null ? String(row.response).slice(0, 20000) : null,
       Number(row.tokensIn || 0), Number(row.tokensOut || 0), Number(row.reasoningTokens || 0),
       Number(row.ms || 0), row.outcome === 'ok', row.error ? String(row.error).slice(0, 400) : null,
       row.purpose || null, Number(row.attempt || 1), row.outcome || 'error',
       Number.isFinite(Number(row.costUsd)) ? Number(row.costUsd) : 0, row.orgId || null, row.taskId || null]);
  } catch (e) {
    // never log the prompt or response here
    console.error('[llm] audit insert failed:', String(e?.message || e).slice(0, 160));
  }
}

function promptOf(messages) {
  try { return JSON.stringify(messages); } catch { return String(messages); }
}

function parseJsonObject(text) {
  const s = String(text || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try { return JSON.parse(s); } catch { /* try embedded */ }
  const m = s.match(/\{[\s\S]*\}/);
  if (!m) return undefined;
  try { return JSON.parse(m[0]); } catch { return undefined; }
}

function zodErrorText(zodError) {
  const issue = zodError?.issues?.[0];
  if (!issue) return 'invalid schema';
  const path = (issue.path || []).join('.') || 'root';
  return `${path}: ${issue.message}`.slice(0, 220);
}

async function httpCall({ cfg, model, pol, messages }) {
  const lim = limits();
  const timeoutMs = Math.max(30, Math.round(pol.timeoutMs * lim.timeoutScale));
  const endpoint = endpointOf(cfg.url);
  const headers = {
    'content-type': 'application/json',
    ...(cfg.key ? { authorization: `Bearer ${cfg.key}` } : {}),
    ...(endpoint.includes('opencode.ai') ? { 'x-opencode-session': SESSION } : {}),
  };
  const t0 = Date.now();
  try {
    const res = await fetch(endpoint, {
      method: 'POST', headers,
      body: JSON.stringify({ model, messages, max_tokens: pol.maxTokens, temperature: pol.temperature }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const raw = await res.text();
    let j = null;
    try { j = JSON.parse(raw); } catch { /* non-json error body */ }
    const ms = Date.now() - t0;
    if (!res.ok) {
      const msg = j?.error?.message || raw.slice(0, 200) || res.statusText || `HTTP ${res.status}`;
      return { httpOk: false, status: res.status, retryable: res.status === 429 || res.status >= 500, error: `HTTP ${res.status}: ${msg}`, ms };
    }
    const text = j?.choices?.[0]?.message?.content || '';
    const usage = j?.usage || {};
    return {
      httpOk: true, status: res.status, ms, text,
      providerModel: j?.model || model,
      usage: {
        tokensIn: Number(usage.prompt_tokens || 0),
        tokensOut: Number(usage.completion_tokens || 0),
        reasoningTokens: Number(usage.completion_tokens_details?.reasoning_tokens || 0),
        costUsd: Number(usage.cost || 0),
      },
    };
  } catch (e) {
    const ms = Date.now() - t0;
    const timedOut = e?.name === 'TimeoutError' || /aborted|timeout/i.test(String(e?.message || e));
    return { httpOk: false, status: 0, retryable: true, error: timedOut ? 'timeout' : String(e?.message || e).slice(0, 200), ms };
  }
}

// Traced wrapper: one span per model call with purpose, model, tokens and
// outcome (never prompt/response text). Errors are kept at 100% in sampling.
export async function ask(args = {}) {
  const { purpose, agent = 'system', orgId = null, incidentId = null, taskId = null } = args;
  return withSpan('llm.call', {
    'llm.purpose': purpose || 'unknown', 'healix.agent': agent,
    'healix.org_id': orgId || '', 'healix.incident_id': incidentId || '',
    'healix.task_id': taskId !== null && taskId !== undefined ? String(taskId) : '',
  }, async (span) => {
    const res = await askCore(args);
    if (res && res.ok) {
      span.setAttribute('llm.model', String(res.meta?.model || ''));
      span.setAttribute('llm.provider', String(res.meta?.provider || ''));
      span.setAttribute('llm.tokens_in', Number(res.meta?.tokensIn || 0));
      span.setAttribute('llm.tokens_out', Number(res.meta?.tokensOut || 0));
      span.setAttribute('llm.cost_usd', Number(res.meta?.costUsd || 0));
      span.setAttribute('llm.fallback', Boolean(res.meta?.fallback));
      span.setAttribute('healix.outcome', 'ok');
    } else {
      span.setAttribute('healix.outcome', String(res?.error?.code || 'error'));
      markSpanError(span, String(res?.error?.code || 'error'));
    }
    return res;
  });
}

async function askWithProvider({ cfg, purpose, agent, orgId, incidentId, taskId, messages, pol }) {
  const model = resolveModel({ purpose, tier: pol.tier, config: cfg });
  if (!model) return fail('NOT_CONFIGURED', `no model is configured for ${purpose}`);
  const allow = allowedModels(cfg);
  if (allow.length && !allow.includes(model)) {
    await recordCall({ purpose, agent, incidentId, orgId, taskId, provider: cfg.provider, model, outcome: 'denied',
      error: `model not in allow-list: ${model}`, prompt: null });
    return fail('MODEL_NOT_ALLOWED', `model ${model} is not in the configured allow-list`, { provider: cfg.provider });
  }

  const breakerKey = `${cfg.provider}:${cfg.url}`;
  const bs = breakerCheck(breakerKey);
  if (bs.open) {
    await recordCall({ purpose, agent, incidentId, orgId, taskId, provider: cfg.provider, model, outcome: 'circuit_open',
      error: 'circuit breaker open', prompt: null });
    return fail('CIRCUIT_OPEN', 'provider circuit breaker is open; using fallback', { provider: cfg.provider });
  }

  const budget = await checkBudgets({ purpose, orgId, incidentId, taskId, provider: cfg.provider });
  if (!budget.ok) {
    await recordCall({ purpose, agent, incidentId, orgId, taskId, provider: cfg.provider, model, outcome: 'denied',
      error: `${budget.code}: ${budget.scope}: ${budget.message}`, prompt: null });
    return fail(budget.code, budget.message, { scope: budget.scope, provider: cfg.provider });
  }

  const lim = limits();
  const baseMessages = redactMessages(messages);
  const schema = pol.schema;
  let convo = baseMessages.slice();
  let infraRetriesLeft = lim.retries;
  let repairUsed = false;
  let attempt = 0;
  let totalMs = 0;

  while (attempt < 6) {
    attempt += 1;
    const r = await httpCall({ cfg, model, pol, messages: convo });
    totalMs += r.ms || 0;
    const promptText = promptOf(convo);

    if (!r.httpOk) {
      await recordCall({
        purpose, agent, incidentId, orgId, taskId, provider: cfg.provider, model,
        prompt: promptText, response: null, attempt, outcome: 'error', error: r.error, ms: r.ms,
      });
      breakerFailure(breakerKey);
      if (r.retryable && infraRetriesLeft > 0) {
        infraRetriesLeft -= 1;
        const delay = Math.min(5000, lim.backoffMs * (2 ** (attempt - 1))) + Math.floor(Math.random() * Math.max(1, lim.backoffMs) * 0.25);
        if (delay > 0) await sleep(delay);
        continue;
      }
      const code = r.status === 0 ? 'PROVIDER_TIMEOUT' : (r.retryable ? 'PROVIDER_UNAVAILABLE' : 'PROVIDER_REFUSED');
      return fail(code, r.error, { status: r.status || undefined, attempts: attempt, provider: cfg.provider });
    }

    breakerSuccess(breakerKey);
    const responseText = redactText(r.text);
    const usage = r.usage;

    if (!schema) {
      await recordCall({
        purpose, agent, incidentId, orgId, taskId, provider: cfg.provider, model,
        prompt: promptText, response: responseText, attempt, outcome: 'ok',
        tokensIn: usage.tokensIn, tokensOut: usage.tokensOut, reasoningTokens: usage.reasoningTokens,
        costUsd: usage.costUsd, ms: totalMs,
      });
      return { ok: true, data: null, text: responseText, meta: { provider: cfg.provider, model, providerModel: r.providerModel, ...usage, ms: totalMs, attempts: attempt } };
    }

    const parsed = parseJsonObject(r.text);
    const check = parsed === undefined ? { success: false, error: { issues: [{ path: [], message: 'response was not valid JSON' }] } } : schema.safeParse(parsed);
    if (check.success) {
      await recordCall({
        purpose, agent, incidentId, orgId, taskId, provider: cfg.provider, model,
        prompt: promptText, response: responseText, attempt, outcome: 'ok',
        tokensIn: usage.tokensIn, tokensOut: usage.tokensOut, reasoningTokens: usage.reasoningTokens,
        costUsd: usage.costUsd, ms: totalMs,
      });
      return { ok: true, data: redactValue(check.data), meta: { provider: cfg.provider, model, providerModel: r.providerModel, ...usage, ms: totalMs, attempts: attempt } };
    }

    const errText = zodErrorText(check.error);
    await recordCall({
      purpose, agent, incidentId, orgId, taskId, provider: cfg.provider, model,
      prompt: promptText, response: responseText, attempt, outcome: 'invalid', error: `schema: ${errText}`,
      tokensIn: usage.tokensIn, tokensOut: usage.tokensOut, reasoningTokens: usage.reasoningTokens,
      costUsd: usage.costUsd, ms: totalMs,
    });
    if (repairUsed) return fail('SCHEMA_INVALID', errText, { attempts: attempt, provider: cfg.provider });
    repairUsed = true;
    convo = [
      ...baseMessages,
      { role: 'assistant', content: responseText.slice(0, 4000) },
      { role: 'user', content: `That response was invalid (${errText}). Reply again with JSON only, matching the required shape. No prose, no code fences.` },
    ];
  }
  return fail('RETRY_EXHAUSTED', 'too many model attempts', { attempts: attempt, provider: cfg.provider });
}

function fallbackEligible(error) {
  if (!error) return false;
  if (error.code === 'BUDGET_EXCEEDED' && error.scope === 'provider_window') return true;
  return ['CIRCUIT_OPEN', 'PROVIDER_UNAVAILABLE', 'PROVIDER_TIMEOUT', 'PROVIDER_REFUSED', 'NOT_CONFIGURED'].includes(error.code);
}

async function askCore({ purpose, agent = 'system', orgId = null, incidentId = null, taskId = null, messages }) {
  const pol = PURPOSES[purpose];
  if (!pol) return fail('UNKNOWN_PURPOSE', `unknown purpose: ${purpose}`);
  if (!Array.isArray(messages) || messages.length === 0) return fail('INVALID_REQUEST', 'messages are required');
  const args = { purpose, agent, orgId, incidentId, taskId, messages, pol };
  const primary = await getProviderConfig();
  if (primary.url) {
    const out = await askWithProvider({ cfg: primary, ...args });
    if (out.ok) return out;
    if (!fallbackEligible(out.error)) return out;
    const fb = await getFallbackConfig();
    if (!fb.url) return out;
    const fbOut = await askWithProvider({ cfg: fb, ...args });
    if (fbOut.ok) {
      return { ...fbOut, meta: { ...fbOut.meta, fallback: true, primary_error: out.error?.code || 'error', primary_provider: primary.provider } };
    }
    return { ...fbOut, error: { ...fbOut.error, primary_error: out.error?.code || 'error', fallback_provider: fb.provider } };
  }
  const fb = await getFallbackConfig();
  if (!fb.url) return fail('NOT_CONFIGURED', 'no model provider base URL is configured');
  const fbOut = await askWithProvider({ cfg: fb, ...args });
  if (fbOut.ok) return { ...fbOut, meta: { ...fbOut.meta, fallback: true, primary_error: 'NOT_CONFIGURED' } };
  return fbOut;
}

/** Provider model listing for the operator console (not a completion call). */
export async function listModels() {
  const cfg = await getProviderConfig();
  if (!cfg.url) return { ok: false, error: 'Save a base URL first.' };
  const base = endpointOf(cfg.url).replace(/\/chat\/completions$/, '');
  try {
    const r = await fetch(`${base}/models`, {
      headers: {
        ...(cfg.key ? { authorization: `Bearer ${cfg.key}` } : {}),
        ...(cfg.url.includes('opencode.ai') ? { 'x-opencode-session': 'swarm-settings-models' } : {}),
      },
      signal: AbortSignal.timeout(15000),
    });
    const raw = await r.text();
    let j = null; try { j = JSON.parse(raw); } catch { /* not json */ }
    if (!r.ok) return { ok: false, status: r.status, error: String(j?.error?.message || raw || r.statusText).slice(0, 200) };
    const list = (Array.isArray(j?.data) ? j.data : (Array.isArray(j?.models) ? j.models : []))
      .map(x => (typeof x === 'string' ? x : (x.id || x.name))).filter(Boolean);
    return { ok: true, models: Array.from(new Set(list)).slice(0, 100) };
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 200) };
  }
}


/** Operator overview for Settings (stage 6.3): models per purpose, masked key, budget usage. */
export async function llmOverview({ orgId = null } = {}) {
  const cfg = await getProviderConfig();
  const fb = await getFallbackConfig();
  const lim = limits();
  const allow = allowedModels(cfg);
  const purposes = {};
  for (const [purpose, pol] of Object.entries(PURPOSES)) {
    purposes[purpose] = {
      tier: pol.tier, timeoutMs: pol.timeoutMs, maxTokens: pol.maxTokens,
      model: resolveModel({ purpose, tier: pol.tier, config: cfg }),
    };
  }
  const usage = { todayCalls: 0, todayCostUsd: 0, provider5h: 0, providerWeek: 0, providerMonth: 0 };
  try {
    const day = (await q(`select count(*)::int n, coalesce(sum(cost_usd),0)::float8 cost from llm_calls
      where ($1::uuid is null or org_id=$1) and at >= date_trunc('day', now()) and outcome <> 'denied'`, [orgId || null])).rows[0];
    usage.todayCalls = Number(day?.n || 0);
    usage.todayCostUsd = Number(day?.cost || 0);
    const win = (await q(`select
      count(*) filter (where at > now() - interval '5 hours')::int as h5,
      count(*) filter (where at > now() - interval '7 days')::int as wk,
      count(*) filter (where at > now() - interval '30 days')::int as mo
      from llm_calls where provider=$1 and outcome <> 'denied'`, [providerName(cfg.url)])).rows[0];
    usage.provider5h = Number(win?.h5 || 0);
    usage.providerWeek = Number(win?.wk || 0);
    usage.providerMonth = Number(win?.mo || 0);
  } catch { /* usage panel shows zeros only while the table is unavailable */ }
  return {
    config: {
      url: cfg.url, model: cfg.model, models: allow, provider: providerName(cfg.url),
      hasKey: Boolean(cfg.key), keyHint: cfg.key ? `…${String(cfg.key).slice(-4)}` : '',
      fallback: { configured: Boolean(fb.url), provider: fb.provider, models: allowedModels(fb), hasKey: Boolean(fb.key) },
    },
    purposes, limits: lim, usage, metrics: llmMetrics(),
  };
}

/** Retention: null prompt and response on rows older than `days`. */
export async function purgeLlmRetention({ days } = {}) {
  const n = Number(days || limits().retentionDays);
  const r = await q(`update llm_calls set prompt=null, response=null
    where at < now() - ($1::int * interval '1 day') and (prompt is not null or response is not null)`, [n]);
  return { purged: r.rowCount, days: n };
}
