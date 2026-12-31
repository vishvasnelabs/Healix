#!/usr/bin/env node
// Stage 9.3 second-provider failover acceptance. Local mock providers only.
// Exercises: primary outage -> fallback model, circuit open -> fallback,
// primary provider window exhausted -> fallback, org budget refuses without
// fallback, both providers down -> bounded error, recipe still works with no
// provider, audit rows recorded. No external model calls.
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { q, pool } from '../src/db.mjs';
import { ask, resetLlmState, llmMetrics } from '../src/llm/index.mjs';
import { propose } from '../src/surgeon.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = path.join(ROOT, 'tests', 'eval', 'fixture-repo');
const OUT = path.join(os.homedir(), '.local', 'share', 'healix-eval', 'failover-last.json');
let pass = 0, fail = 0;
const results = [];
const ok = (id, name, cond, detail = '') => {
  results.push({ id, name, pass: Boolean(cond), detail });
  if (cond) { pass++; console.log(`PASS  ${id} · ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`FAIL  ${id} · ${name}${detail ? ' — ' + detail : ''}`); }
};
function makeMock(state) {
  const srv = http.createServer((req, res) => {
    let body = ''; req.on('data', c => { body += c; }); req.on('end', () => {
      state.hits++;
      if (state.mode === 'fail500') {
        res.writeHead(500, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: { message: 'simulated outage' } }));
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ model: state.model, choices: [{ message: { content: JSON.stringify({ summary: `${state.model} ok` }) } }], usage: { prompt_tokens: 7, completion_tokens: 3 } }));
    });
  });
  return srv;
}

async function main() {
  const primary = { mode: 'ok', hits: 0, model: 'primary-test' };
  const fallback = { mode: 'ok', hits: 0, model: 'fallback-test' };
  const s1 = makeMock(primary), s2 = makeMock(fallback);
  await new Promise(r => s1.listen(0, '127.0.0.1', r));
  await new Promise(r => s2.listen(0, '127.0.0.1', r));
  const p1 = s1.address().port, p2 = s2.address().port;
  const envKeys = [
    'SWARM_LLM_URL', 'SWARM_LLM_KEY', 'SWARM_LLM_MODEL', 'SWARM_LLM_MODELS',
    'SWARM_LLM_MODEL_STRONG', 'SWARM_LLM_MODEL_STANDARD', 'SWARM_LLM_MODEL_FAST', 'SWARM_LLM_MODEL_WORKER',
    'SWARM_LLM_FALLBACK_URL', 'SWARM_LLM_FALLBACK_KEY', 'SWARM_LLM_FALLBACK_MODEL', 'SWARM_LLM_FALLBACK_MODELS',
    'SWARM_LLM_FALLBACK_MODEL_STRONG', 'SWARM_LLM_FALLBACK_MODEL_STANDARD', 'SWARM_LLM_FALLBACK_MODEL_FAST', 'SWARM_LLM_FALLBACK_MODEL_WORKER',
    'SWARM_LLM_FALLBACK_PROVIDER', 'SWARM_LLM_RETRIES', 'SWARM_LLM_BACKOFF_MS', 'SWARM_LLM_BREAKER_THRESHOLD', 'SWARM_LLM_BREAKER_MS',
    'SWARM_LLM_PROVIDER_5H_CALLS', 'SWARM_LLM_ORG_DAILY_CALLS', 'SWARM_LLM_ORG_DAILY_USD', 'SWARM_LLM_TIMEOUT_SCALE',
  ];
  const saved = {}; for (const k of envKeys) saved[k] = process.env[k];
  let orgId = null;
  try {
    Object.assign(process.env, {
      SWARM_LLM_URL: `http://127.0.0.1:${p1}/v1`, SWARM_LLM_KEY: 'primary-test-key', SWARM_LLM_MODEL: '',
      SWARM_LLM_MODELS: 'primary-strong,primary-standard,primary-fast,primary-worker',
      SWARM_LLM_MODEL_STRONG: 'primary-strong', SWARM_LLM_MODEL_STANDARD: 'primary-standard', SWARM_LLM_MODEL_FAST: 'primary-fast', SWARM_LLM_MODEL_WORKER: 'primary-worker',
      SWARM_LLM_FALLBACK_URL: `http://127.0.0.1:${p2}/v1`, SWARM_LLM_FALLBACK_KEY: 'fallback-test-key', SWARM_LLM_FALLBACK_MODEL: '',
      SWARM_LLM_FALLBACK_MODELS: 'fb-strong,fb-standard,fb-fast,fb-worker',
      SWARM_LLM_FALLBACK_MODEL_STRONG: 'fb-strong', SWARM_LLM_FALLBACK_MODEL_STANDARD: 'fb-standard', SWARM_LLM_FALLBACK_MODEL_FAST: 'fb-fast', SWARM_LLM_FALLBACK_MODEL_WORKER: 'fb-worker',
      SWARM_LLM_FALLBACK_PROVIDER: 'fallback-mock',
      SWARM_LLM_RETRIES: '0', SWARM_LLM_BACKOFF_MS: '5', SWARM_LLM_BREAKER_THRESHOLD: '99', SWARM_LLM_BREAKER_MS: '8000',
      SWARM_LLM_PROVIDER_5H_CALLS: '100000', SWARM_LLM_ORG_DAILY_CALLS: '100000', SWARM_LLM_ORG_DAILY_USD: '100000', SWARM_LLM_TIMEOUT_SCALE: '1',
    });

    // F1 · primary outage -> fallback model completes the call with audit trail
    resetLlmState(); primary.hits = 0; fallback.hits = 0; primary.mode = 'fail500'; fallback.mode = 'ok';
    const r1 = await ask({ purpose: 'summary', agent: 'failover-test', messages: [{ role: 'user', content: 'failover probe 1' }] });
    const audit1 = (await q("select provider, outcome from llm_calls where agent='failover-test' order by at")).rows;
    ok('F1', 'primary outage falls back to secondary OpenAI-compatible provider',
      r1.ok === true && r1.meta?.fallback === true && r1.meta?.provider === 'fallback-mock' && r1.meta?.primary_error === 'PROVIDER_UNAVAILABLE'
        && primary.hits === 1 && fallback.hits === 1 && audit1.some(a => a.provider === 'fallback-mock' && a.outcome === 'ok'),
      `ok ${r1.ok} · provider ${r1.meta?.provider} · fallback ${r1.meta?.fallback} · hits p/f ${primary.hits}/${fallback.hits} · audit ${JSON.stringify(audit1)}`);

    // F2 · circuit opened on primary is skipped, fallback used
    resetLlmState(); primary.hits = 0; fallback.hits = 0; primary.mode = 'fail500'; process.env.SWARM_LLM_BREAKER_THRESHOLD = '1';
    const first = await ask({ purpose: 'summary', agent: 'failover-test', messages: [{ role: 'user', content: 'circuit 1' }] });
    const hitsAfterFirst = primary.hits;
    const second = await ask({ purpose: 'summary', agent: 'failover-test', messages: [{ role: 'user', content: 'circuit 2' }] });
    const b = llmMetrics().breakers;
    const openings = Object.values(b).reduce((n, x) => n + Number(x.openings || 0), 0);
    ok('F2', 'open primary circuit breaker skips primary and uses fallback with no extra primary call',
      first.ok === true && second.ok === true && second.meta?.fallback === true && second.meta?.primary_error === 'CIRCUIT_OPEN'
        && primary.hits === hitsAfterFirst && fallback.hits === 2 && openings >= 1,
      `p/f hits ${primary.hits}/${fallback.hits} · second primary_error ${second.meta?.primary_error} · openings ${openings}`);
    process.env.SWARM_LLM_BREAKER_THRESHOLD = '99';

    // F3 · primary provider window exhausted -> fallback (org/incident caps still block)
    resetLlmState(); primary.hits = 0; fallback.hits = 0; primary.mode = 'ok'; fallback.mode = 'ok';
    await q("delete from llm_calls where agent='failover-test'");
    process.env.SWARM_LLM_PROVIDER_5H_CALLS = '1';
    await q("insert into llm_calls(agent,provider,model,outcome,at) values ('failover-seed','openai-compatible','seed','ok',now())");
    const r3 = await ask({ purpose: 'summary', agent: 'failover-test', messages: [{ role: 'user', content: 'window probe' }] });
    ok('F3', 'primary provider window exhausted falls back to secondary provider',
      r3.ok === true && r3.meta?.fallback === true && r3.meta?.primary_error === 'BUDGET_EXCEEDED' && primary.hits === 0 && fallback.hits === 1,
      `ok ${r3.ok} · primary_error ${r3.meta?.primary_error} · hits p/f ${primary.hits}/${fallback.hits}`);
    process.env.SWARM_LLM_PROVIDER_5H_CALLS = '100000';

    // F4 · organisation budget denial never falls back (no budget bypass)
    resetLlmState(); primary.hits = 0; fallback.hits = 0; primary.mode = 'ok'; fallback.mode = 'ok';
    orgId = (await q(`insert into orgs(slug,name) values ($1,$2) returning id`, [`failover-${Date.now().toString(36)}`, 'Failover test org'])).rows[0].id;
    process.env.SWARM_LLM_ORG_DAILY_CALLS = '0';
    const r4 = await ask({ purpose: 'summary', agent: 'failover-test', orgId, messages: [{ role: 'user', content: 'budget probe' }] });
    ok('F4', 'organisation budget denial is enforced and does not bypass via fallback',
      r4.ok === false && r4.error?.code === 'BUDGET_EXCEEDED' && r4.error?.scope === 'organisation' && primary.hits === 0 && fallback.hits === 0,
      `code ${r4.error?.code}/${r4.error?.scope} · hits p/f ${primary.hits}/${fallback.hits}`);
    process.env.SWARM_LLM_ORG_DAILY_CALLS = '100000';

    // F5 · both providers down -> bounded error, both attempted once
    resetLlmState(); primary.hits = 0; fallback.hits = 0; primary.mode = 'fail500'; fallback.mode = 'fail500';
    const r5 = await ask({ purpose: 'summary', agent: 'failover-test', messages: [{ role: 'user', content: 'both down' }] });
    ok('F5', 'both primary and fallback down returns bounded error with primary_error context',
      r5.ok === false && r5.error?.primary_error === 'PROVIDER_UNAVAILABLE' && r5.error?.fallback_provider === 'fallback-mock' && primary.hits === 1 && fallback.hits === 1,
      `code ${r5.error?.code} · primary_error ${r5.error?.primary_error} · hits p/f ${primary.hits}/${fallback.hits}`);
    primary.mode = 'ok'; fallback.mode = 'ok';

    // F6 · deterministic recipe completes with providers down (no model call)
    resetLlmState(); primary.hits = 0; fallback.hits = 0; primary.mode = 'fail500'; fallback.mode = 'fail500';
    const recipe = await propose({
      subject: { repo_path: FIXTURE },
      incident: { title: 'Low-stock list throws on empty order', detail: "TypeError: Cannot read properties of undefined (reading 'filter')\n    at lowStock (file:///app/src/inventory.mjs:3:17)" },
      hypothesis: { verdict: 'actionable', confidence: 0.8, floor: 0.55, suspect: { file: 'src/inventory.mjs', line: 3, symbol: 'lowStock' } },
    });
    ok('F6', 'deterministic recipe completes with both providers unavailable and makes zero provider calls',
      recipe.ok === true && recipe.strategy === 'recipe:optional-array' && primary.hits === 0 && fallback.hits === 0,
      `strategy ${recipe.strategy} · hits p/f ${primary.hits}/${fallback.hits}`);
  } finally {
    for (const k of envKeys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
    resetLlmState();
    await new Promise(r => s1.close(r)); await new Promise(r => s2.close(r));
    await q("delete from llm_calls where agent in ('failover-test','failover-seed')").catch(() => {});
    if (orgId) await q('delete from orgs where id=$1', [orgId]).catch(() => {});
  }
  const report = { generated_at: new Date().toISOString(), pass, fail, ok: fail === 0, results };
  await fsp.mkdir(path.dirname(OUT), { recursive: true });
  await fsp.writeFile(OUT, JSON.stringify(report, null, 2) + '\n');
  console.log(`\n${pass} passed, ${fail} failed · report ${OUT}`);
  return fail === 0 ? 0 : 1;
}
main().then(async code => { await pool.end().catch(() => {}); process.exit(code); }).catch(async e => { console.error('failover acceptance error:', e?.stack || e); await pool.end().catch(() => {}); process.exit(2); });
