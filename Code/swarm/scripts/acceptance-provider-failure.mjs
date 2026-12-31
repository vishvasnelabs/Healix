#!/usr/bin/env node
// R5 provider failure / retry storm acceptance. Uses a local mock provider only.
// Exercises bounded retries, circuit breaker, timeout cap, org budget cap, and
// deterministic recipe/refusal fallback without provider calls.

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { q, pool } from '../src/db.mjs';
import { ask, resetLlmState, llmMetrics } from '../src/llm/index.mjs';
import { propose } from '../src/surgeon.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = path.join(ROOT, 'tests', 'eval', 'fixture-repo');
const OUT = path.join(os.homedir(), '.local', 'share', 'healix-eval', 'provider-failure-last.json');
let pass = 0, fail = 0;
const results = [];
const ok = (id, name, cond, detail = '') => {
  results.push({ id, name, pass: Boolean(cond), detail });
  if (cond) { pass++; console.log(`PASS  ${id} · ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`FAIL  ${id} · ${name}${detail ? ' — ' + detail : ''}`); }
};

async function main() {
  let mode = 'ok';
  let slowMs = 150;
  let mockHits = 0;
  let flakyLeft = 2;
  const mock = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      mockHits++;
      if (mode === 'fail500') {
        res.writeHead(500, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: { message: 'simulated provider outage' } }));
      }
      if (mode === 'flaky' && flakyLeft > 0) {
        flakyLeft--;
        res.writeHead(429, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: { message: 'simulated rate limit' } }));
      }
      if (mode === 'slow') {
        return setTimeout(() => {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ model: 'slow-test', choices: [{ message: { content: JSON.stringify({ summary: 'too late' }) } }], usage: { prompt_tokens: 2, completion_tokens: 2 } }));
        }, slowMs);
      }
      const content = mode === 'raw' ? 'ok' : JSON.stringify({ summary: 'recovered' });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ model: 'mock-test', choices: [{ message: { content } }], usage: { prompt_tokens: 5, completion_tokens: 3 } }));
    });
  });
  await new Promise(r => mock.listen(0, '127.0.0.1', r));
  const port = mock.address().port;
  const envKeys = [
    'SWARM_LLM_URL', 'SWARM_LLM_KEY', 'SWARM_LLM_MODEL', 'SWARM_LLM_MODELS',
    'SWARM_LLM_MODEL_STRONG', 'SWARM_LLM_MODEL_STANDARD', 'SWARM_LLM_MODEL_FAST', 'SWARM_LLM_MODEL_WORKER',
    'SWARM_LLM_RETRIES', 'SWARM_LLM_BACKOFF_MS', 'SWARM_LLM_BREAKER_THRESHOLD', 'SWARM_LLM_BREAKER_MS',
    'SWARM_LLM_TIMEOUT_SCALE', 'SWARM_LLM_ORG_DAILY_CALLS', 'SWARM_LLM_ORG_DAILY_USD',
    'SWARM_LLM_PROVIDER_5H_CALLS', 'SWARM_LLM_PROVIDER_WEEK_CALLS', 'SWARM_LLM_PROVIDER_MONTH_CALLS',
  ];
  const saved = {};
  for (const k of envKeys) saved[k] = process.env[k];
  let tempOrgId = null;
  const startedAt = new Date().toISOString();
  const report = { generated_at: new Date().toISOString(), checks: [] };
  try {
    Object.assign(process.env, {
      SWARM_LLM_URL: `http://127.0.0.1:${port}/v1`,
      SWARM_LLM_KEY: 'provider-fail-test-key',
      SWARM_LLM_MODEL: '',
      SWARM_LLM_MODELS: 'strong-test,standard-test,fast-test,worker-test',
      SWARM_LLM_MODEL_STRONG: 'strong-test',
      SWARM_LLM_MODEL_STANDARD: 'standard-test',
      SWARM_LLM_MODEL_FAST: 'fast-test',
      SWARM_LLM_MODEL_WORKER: 'worker-test',
      SWARM_LLM_RETRIES: '2',
      SWARM_LLM_BACKOFF_MS: '5',
      SWARM_LLM_BREAKER_THRESHOLD: '3',
      SWARM_LLM_BREAKER_MS: '8000',
      SWARM_LLM_TIMEOUT_SCALE: '1',
      SWARM_LLM_ORG_DAILY_CALLS: '100000',
      SWARM_LLM_ORG_DAILY_USD: '100000',
      SWARM_LLM_PROVIDER_5H_CALLS: '100000',
      SWARM_LLM_PROVIDER_WEEK_CALLS: '100000',
      SWARM_LLM_PROVIDER_MONTH_CALLS: '100000',
    });

    // A1/A2 · outage retries bounded + breaker opens and stops traffic
    resetLlmState(); mockHits = 0; mode = 'fail500';
    const outage = await ask({ purpose: 'summary', agent: 'provider-fail', messages: [{ role: 'user', content: 'outage probe' }] });
    const hitsAfterOutage = mockHits;
    const breakers = llmMetrics().breakers;
    const opened = Object.values(breakers).some(b => b.openedUntil > Date.now());
    const circuit = await ask({ purpose: 'summary', agent: 'provider-fail', messages: [{ role: 'user', content: 'circuit probe' }] });
    const hitsAfterCircuit = mockHits;
    ok('R5-A1', 'provider outage stops after bounded attempts (1 + 2 retries)',
      outage.ok === false && outage.error?.code === 'PROVIDER_UNAVAILABLE' && hitsAfterOutage === 3,
      `code ${outage.error?.code} · requests ${hitsAfterOutage}`);
    ok('R5-A2', 'circuit breaker opens after threshold and causes zero additional provider calls',
      opened && circuit.ok === false && circuit.error?.code === 'CIRCUIT_OPEN' && hitsAfterCircuit === hitsAfterOutage,
      `open ${opened} · code ${circuit.error?.code} · requests ${hitsAfterCircuit}`);

    // A3 · transient 429 recovers with bounded retries
    resetLlmState(); mockHits = 0; mode = 'flaky'; flakyLeft = 2;
    const flaky = await ask({ purpose: 'summary', agent: 'provider-fail', messages: [{ role: 'user', content: 'flaky probe' }] });
    ok('R5-A3', 'two transient 429s recover on the third bounded attempt',
      flaky.ok === true && flaky.meta?.attempts === 3 && mockHits === 3 && flaky.data?.summary === 'recovered',
      `ok ${flaky.ok} · attempts ${flaky.meta?.attempts} · requests ${mockHits}`);

    // A4 · timeouts are bounded and do not hang
    resetLlmState(); mockHits = 0; mode = 'slow'; process.env.SWARM_LLM_TIMEOUT_SCALE = '0.001'; process.env.SWARM_LLM_RETRIES = '1';
    const t0 = Date.now();
    const timed = await ask({ purpose: 'settings.test', agent: 'provider-fail', messages: [{ role: 'user', content: 'slow probe' }] });
    const timedMs = Date.now() - t0;
    ok('R5-A4', 'provider timeouts are capped and bounded (no runaway wait)',
      timed.ok === false && timed.error?.code === 'PROVIDER_TIMEOUT' && mockHits === 2 && timedMs < 2000,
      `code ${timed.error?.code} · requests ${mockHits} · ${timedMs} ms`);
    process.env.SWARM_LLM_TIMEOUT_SCALE = '1'; process.env.SWARM_LLM_RETRIES = '2';

    // A5 · organisation daily call budget denies before provider call
    resetLlmState(); mockHits = 0; mode = 'raw';
    const org = (await q(`insert into orgs(slug,name) values ($1,$2) returning id`, [`provider-fail-${Date.now().toString(36)}`, 'Provider failure temp org'])).rows[0];
    tempOrgId = org.id;
    process.env.SWARM_LLM_ORG_DAILY_CALLS = '1';
    const first = await ask({ purpose: 'settings.test', agent: 'provider-fail', orgId: org.id, messages: [{ role: 'user', content: 'budget one' }] });
    const second = await ask({ purpose: 'settings.test', agent: 'provider-fail', orgId: org.id, messages: [{ role: 'user', content: 'budget two' }] });
    ok('R5-A5', 'organisation daily budget denies the next call before any provider request',
      first.ok === true && second.ok === false && second.error?.code === 'BUDGET_EXCEEDED' && mockHits === 1,
      `first ${first.ok} · second ${second.error?.code} · requests ${mockHits}`);
    process.env.SWARM_LLM_ORG_DAILY_CALLS = '100000';

    // A6 · deterministic recipe fallback works while provider is failing
    resetLlmState(); mockHits = 0; mode = 'fail500';
    const recipe = await propose({
      subject: { repo_path: FIXTURE },
      incident: { title: 'Low-stock list throws on empty order', detail: "TypeError: Cannot read properties of undefined (reading 'filter')\n    at lowStock (file:///app/src/inventory.mjs:3:17)" },
      hypothesis: { verdict: 'actionable', confidence: 0.8, floor: 0.55, suspect: { file: 'src/inventory.mjs', line: 3, symbol: 'lowStock' } },
    });
    ok('R5-A6', 'deterministic recipe repair does not depend on the provider',
      recipe.ok === true && recipe.strategy === 'recipe:optional-array' && mockHits === 0,
      `strategy ${recipe.strategy} · provider requests ${mockHits}`);

    // A7 · non-recipe fault refuses cleanly when provider fails (no hang/runaway)
    resetLlmState(); mockHits = 0; mode = 'fail500'; process.env.SWARM_LLM_RETRIES = '0';
    const refused = await propose({
      subject: { repo_path: FIXTURE },
      incident: { title: 'Unknown fault', detail: 'Error: unexpected failure' },
      hypothesis: { verdict: 'actionable', confidence: 0.8, floor: 0.55, suspect: { file: 'src/catalog.mjs', line: 3, symbol: 'featuredNames' } },
    });
    ok('R5-A7', 'non-recipe proposal refuses cleanly on provider outage',
      refused.ok === false && /no safe change found/.test(String(refused.reason)) && Boolean(refused.modelError) && mockHits === 1,
      `reason ${refused.reason} · requests ${mockHits}`);
  } finally {
    for (const k of envKeys) {
      if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
    }
    resetLlmState();
    await new Promise(r => mock.close(r));
    await q("delete from llm_calls where agent='provider-fail'").catch(() => {});
    // remove mock test-model rows from this run (agents using propose record as Surgeon)
    await q("delete from llm_calls where at >= $1 and model = any($2::text[])", [startedAt, ['strong-test', 'standard-test', 'fast-test', 'worker-test', 'slow-test']]).catch(() => {});
    if (tempOrgId) await q('delete from orgs where id=$1', [tempOrgId]).catch(() => {});
  }
  report.checks = results;
  report.pass = pass; report.fail = fail; report.ok = fail === 0;
  await fsp.mkdir(path.dirname(OUT), { recursive: true });
  await fsp.writeFile(OUT, JSON.stringify(report, null, 2) + '\n');
  console.log(`\n${pass} passed, ${fail} failed · report ${OUT}`);
  return fail === 0 ? 0 : 1;
}

main().then(async (code) => { await pool.end().catch(() => {}); process.exit(code); })
  .catch(async (e) => { console.error('provider-failure acceptance error:', e?.stack || e); await pool.end().catch(() => {}); process.exit(2); });
