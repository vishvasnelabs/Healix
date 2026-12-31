#!/usr/bin/env node
// A3 routing & confidence evaluation.
//
//   node scripts/eval-routing.mjs [--out path]
//   npm run eval:routing
//
// Evaluates the configured per-purpose LLM routing table (strong/standard/fast),
// verifies the no-default-provider contract, exercises actual gateway dispatch
// against a local mock provider (no external model calls, no API cost), and
// includes the confidence-threshold sweep from tests/eval/baseline-scores.json.
// Audit rows created by this script use agent='routing-eval' and are removed.

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { q, pool } from '../src/db.mjs';
import { ask, getProviderConfig } from '../src/llm/index.mjs';
import { PURPOSES, resolveModel, allowedModels, limits } from '../src/llm/policies.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const outFlag = args.indexOf('--out');
const OUT = outFlag >= 0 ? path.resolve(args[outFlag + 1]) : path.join(os.homedir(), '.local', 'share', 'healix-eval', 'routing-last.json');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function noDefaultAskCheck() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) {
    if (/^SWARM_LLM_/.test(k) || k === 'OPENCODE_GO_API_KEY') delete env[k];
  }
  const script = `
    import { ask } from './src/llm/index.mjs';
    import { resolveModel, allowedModels } from './src/llm/policies.mjs';
    import { pool } from './src/db.mjs';
    const emptyCfg = { url: 'https://api.example.test/v1', model: '', models: [] };
    const model = resolveModel({ purpose: 'diagnosis.patch', tier: 'strong', config: emptyCfg });
    const allow = allowedModels(emptyCfg);
    const r = await ask({ purpose: 'settings.test', agent: 'routing-eval', messages: [{ role: 'user', content: 'ping' }] });
    console.log(JSON.stringify({ ok: r.ok, code: r.error?.code || null, message: r.error?.message || null, model, allow }));
    await pool.end();
  `;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: ROOT, env, encoding: 'utf8', timeout: 20000 });
  const line = String(r.stdout || '').trim().split('\n').filter(Boolean).pop() || '{}';
  try { return JSON.parse(line); }
  catch { return { ok: null, code: 'PARSE_ERROR', raw: (r.stdout || r.stderr || '').slice(0, 300) }; }
}

async function main() {
  const staticCfg = await getProviderConfig().catch(() => ({ url: '', model: '', models: [], provider: 'unconfigured' }));
  let host = '';
  try { host = staticCfg.url ? new URL(staticCfg.url).hostname : ''; } catch { /* keep empty */ }
  const allow = allowedModels(staticCfg);
  const configuredRoutes = {};
  for (const [purpose, pol] of Object.entries(PURPOSES)) {
    configuredRoutes[purpose] = {
      tier: pol.tier, timeoutMs: pol.timeoutMs, maxTokens: pol.maxTokens, temperature: pol.temperature,
      model: resolveModel({ purpose, tier: pol.tier, config: staticCfg }) || null,
    };
  }
  const staticRoutesOk = !staticCfg.url
    ? null
    : Object.values(configuredRoutes).every(r => r.model && (!allow.length || allow.includes(r.model)));
  const lim = limits();
  const budgetLimitsPresent = Object.values(lim).every(v => Number.isFinite(Number(v)) && Number(v) >= 0) && lim.incidentPatchCalls > 0 && lim.orgDailyCalls > 0;

  // no-default-provider contract: with no SWARM_LLM_* environment values, a
  // non-local URL with no model picks no model, the allow-list is empty, and
  // ask() returns NOT_CONFIGURED without making a provider call.
  const childAsk = noDefaultAskCheck();
  const noDefaultModel = childAsk.model;
  const noDefaultAllowed = Array.isArray(childAsk.allow) ? childAsk.allow : [];
  const noDefaultOk = noDefaultModel === '' && noDefaultAllowed.length === 0 && childAsk.ok === false && childAsk.code === 'NOT_CONFIGURED';

  // actual gateway dispatch against a local mock provider
  let nextContent = '{}';
  const requests = [];
  const mock = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      let parsed = null;
      try { parsed = JSON.parse(body); } catch { /* invalid */ }
      if (req.method !== 'POST' || !parsed) { res.writeHead(400); return res.end('bad request'); }
      requests.push({ model: parsed.model, max_tokens: parsed.max_tokens, temperature: parsed.temperature });
      const payload = JSON.stringify({
        model: parsed.model,
        choices: [{ message: { content: nextContent } }],
        usage: { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 },
      });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(payload);
    });
  });
  await new Promise(r => mock.listen(0, '127.0.0.1', r));
  const port = mock.address().port;
  const saved = {};
  const envKeys = [
    'SWARM_LLM_URL', 'SWARM_LLM_KEY', 'SWARM_LLM_MODEL', 'SWARM_LLM_MODEL_STRONG',
    'SWARM_LLM_MODEL_STANDARD', 'SWARM_LLM_MODEL_FAST', 'SWARM_LLM_MODEL_WORKER',
    'SWARM_LLM_MODELS', 'SWARM_LLM_PROVIDER_5H_CALLS', 'SWARM_LLM_PROVIDER_WEEK_CALLS',
    'SWARM_LLM_PROVIDER_MONTH_CALLS', 'SWARM_LLM_RETRIES', 'SWARM_LLM_BACKOFF_MS',
  ];
  for (const k of envKeys) saved[k] = process.env[k];
  const mockChecks = [];
  try {
    Object.assign(process.env, {
      SWARM_LLM_URL: `http://127.0.0.1:${port}/v1`,
      SWARM_LLM_KEY: 'routing-eval-local-key',
      SWARM_LLM_MODEL: '',
      SWARM_LLM_MODEL_STRONG: 'strong-test',
      SWARM_LLM_MODEL_STANDARD: 'standard-test',
      SWARM_LLM_MODEL_FAST: 'fast-test',
      SWARM_LLM_MODEL_WORKER: 'worker-test',
      SWARM_LLM_MODELS: 'strong-test,standard-test,fast-test,worker-test',
      SWARM_LLM_PROVIDER_5H_CALLS: '100000',
      SWARM_LLM_PROVIDER_WEEK_CALLS: '100000',
      SWARM_LLM_PROVIDER_MONTH_CALLS: '100000',
      SWARM_LLM_RETRIES: '0',
      SWARM_LLM_BACKOFF_MS: '0',
    });

    const probes = [
      { purpose: 'diagnosis.patch', tier: 'strong', expectedModel: 'strong-test', content: JSON.stringify({ find: 'a', replace: 'b', explanation: 'probe' }) },
      { purpose: 'worker.think', tier: 'standard', expectedModel: 'worker-test', content: JSON.stringify({ thought: 'probe', action: null }) },
      { purpose: 'worker.think', tier: 'standard', expectedModel: 'standard-test', clearWorker: true, content: JSON.stringify({ thought: 'probe', action: null }) },
      { purpose: 'chat.reply', tier: 'fast', expectedModel: 'fast-test', content: JSON.stringify({ say: 'probe', action: null }) },
      { purpose: 'log.classify', tier: 'fast', expectedModel: 'fast-test', content: JSON.stringify({ kind: 'log', severity: 'info' }) },
      { purpose: 'summary', tier: 'fast', expectedModel: 'fast-test', content: JSON.stringify({ summary: 'probe' }) },
      { purpose: 'settings.test', tier: 'fast', expectedModel: 'fast-test', content: 'pong' },
    ];
    for (const [i, p] of probes.entries()) {
      if (p.clearWorker) delete process.env.SWARM_LLM_MODEL_WORKER;
      else process.env.SWARM_LLM_MODEL_WORKER = 'worker-test';
      nextContent = p.content;
      const before = requests.length;
      const t0 = Date.now();
      const res = await ask({ purpose: p.purpose, agent: 'routing-eval', messages: [{ role: 'user', content: `routing probe ${i + 1}` }] });
      const reqs = requests.slice(before);
      const actualModel = reqs.length === 1 ? reqs[0].model : null;
      const ok = Boolean(res.ok) && actualModel === p.expectedModel && res.meta?.model === p.expectedModel && reqs.length === 1;
      mockChecks.push({
        purpose: p.purpose, tier: p.tier, expected_model: p.expectedModel, actual_model: actualModel,
        requests: reqs.length, ok, ms: Date.now() - t0, tokens_in: res.meta?.tokensIn ?? 0, tokens_out: res.meta?.tokensOut ?? 0,
        error: res.ok ? null : (res.error?.code || res.error?.message || 'error'),
      });
    }
  } finally {
    for (const k of envKeys) {
      if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
    }
    await new Promise(r => mock.close(r));
    await q("delete from llm_calls where agent='routing-eval'").catch(() => {});
  }
  const mockOk = mockChecks.length > 0 && mockChecks.every(c => c.ok);

  let confidenceSweep = null;
  try {
    const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'eval', 'baseline-scores.json'), 'utf8'));
    confidenceSweep = base.confidence_sweep || null;
  } catch { /* absent until golden harness runs */ }

  const summary = {
    generated_at: new Date().toISOString(),
    configured: {
      provider_host: host || null,
      provider_configured: Boolean(staticCfg.url),
      key_present: Boolean(staticCfg.key),
      allowed_models: allow,
      routes: configuredRoutes,
      route_models_allowed: staticRoutesOk,
    },
    budgets: lim,
    budget_limits_present: budgetLimitsPresent,
    no_default_provider: {
      non_local_empty_model: noDefaultModel,
      non_local_allow_list: noDefaultAllowed,
      ask_without_env: childAsk,
      ok: noDefaultOk,
    },
    mock_routing: {
      provider: `http://127.0.0.1:${port}/v1 (temporary)`,
      checks: mockChecks,
      passed: mockChecks.filter(c => c.ok).length,
      total: mockChecks.length,
      ok: mockOk,
    },
    confidence_sweep: confidenceSweep,
    overall_pass: Boolean(mockOk && noDefaultOk && budgetLimitsPresent && (staticRoutesOk === null || staticRoutesOk === true)),
  };
  await fsp.mkdir(path.dirname(OUT), { recursive: true });
  await fsp.writeFile(OUT, JSON.stringify(summary, null, 2) + '\n');
  console.log(`A3 ROUTING EVALUATION report ${OUT}`);
  console.log(`configured provider: ${summary.configured.provider_configured ? host : '(none)'} · allowed models: ${allow.join(', ') || '(none)'}`);
  for (const [p, r] of Object.entries(configuredRoutes)) console.log(`route ${p}: tier=${r.tier} model=${r.model || '(none)'} maxTokens=${r.maxTokens}`);
  for (const c of mockChecks) console.log(`${c.ok ? 'PASS' : 'FAIL'} mock ${c.purpose} tier=${c.tier} expected=${c.expected_model} actual=${c.actual_model} requests=${c.requests}`);
  console.log(`no-default-provider: ${noDefaultOk ? 'PASS' : 'FAIL'} (empty model=${JSON.stringify(noDefaultModel)}, allow=${JSON.stringify(noDefaultAllowed)}, ask=${childAsk.code})`);
  console.log(`budgets: ${budgetLimitsPresent ? 'PASS' : 'FAIL'} incident-patch=${lim.incidentPatchCalls} org-daily-calls=${lim.orgDailyCalls} org-daily-usd=${lim.orgDailyUsd} provider-5h=${lim.provider5hCalls}`);
  if (confidenceSweep) {
    console.log(`confidence thresholds: current=${confidenceSweep.current_default_floor} perfect=${JSON.stringify(confidenceSweep.perfect_thresholds)} recommended=${confidenceSweep.recommended_floor}`);
    for (const r of confidenceSweep.results) console.log(`  t=${r.threshold} accuracy=${r.accuracy} precision=${r.precision} recall=${r.recall} tp=${r.true_positive} fp=${r.false_positive} fn=${r.false_negative} tn=${r.true_negative}`);
  } else console.log('confidence thresholds: no golden sweep yet (run npm run eval:golden -- --write-baseline)');
  console.log(`OVERALL ${summary.overall_pass ? 'PASS' : 'FAIL'}`);
  return summary.overall_pass ? 0 : 1;
}

main().then(async (code) => { await pool.end().catch(() => {}); process.exit(code); })
  .catch(async (e) => { console.error('eval-routing error:', e?.stack || e); await pool.end().catch(() => {}); process.exit(2); });
