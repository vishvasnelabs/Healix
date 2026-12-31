#!/usr/bin/env node
// Stage 9.3 spend/circuit alert test: verifies Prometheus rules exist, injects
// test alerts into Alertmanager, and confirms delivery to the owner on-call sink.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const PROM = 'http://127.0.0.1:9095';
const AM = 'http://127.0.0.1:9093';
const LOG = process.env.HEALIX_ONCALL_LOG || path.join(os.homedir(), '.local/share/healix-observability/oncall.log');
const OUT = path.join(os.homedir(), '.local/share/healix-eval/spend-alerts-last.json');
const REQUIRED = [
  'HealixModelSpendAboveBudget', 'HealixModelSpendDailyHalfBudget',
  'HealixModelSpendMonthlyAboveBudget', 'HealixModelProviderWindowHigh',
  'HealixModelCircuitBreakerRepeated',
];
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0; const results = [];
const ok = (id, name, cond, detail = '') => {
  results.push({ id, name, pass: Boolean(cond), detail });
  if (cond) { pass++; console.log(`PASS  ${id} · ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`FAIL  ${id} · ${name}${detail ? ' — ' + detail : ''}`); }
};
async function getJson(url) { try { const r = await fetch(url, { signal: AbortSignal.timeout(5000) }); return { status: r.status, json: await r.json().catch(() => null) }; } catch (e) { return { status: 0, json: null, error: String(e?.message || e) }; } }
async function postJson(url, body, method = 'POST') { try { const r = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) }); return { status: r.status, text: await r.text() }; } catch (e) { return { status: 0, text: String(e?.message || e) }; } }

async function main() {
  // 1. Prometheus rules loaded
  const rules = await getJson(`${PROM}/api/v1/rules?type=alert`);
  const names = new Set((rules.json?.data?.groups || []).flatMap(g => (g.rules || []).filter(r => r.type === 'alerting').map(r => r.name)));
  const missing = REQUIRED.filter(n => !names.has(n));
  ok('S1', 'Prometheus loads spend, budget and circuit-breaker alert rules',
    rules.status === 200 && missing.length === 0,
    `rules ${names.size} · missing [${missing.join(',') || 'none'}]`);

  // 2. inject firing test alerts to Alertmanager and confirm owner routing
  const started = new Date().toISOString();
  const labelsBase = { owner: 'platform-on-call', service: 'llm', severity: 'warning', test: 'stage93' };
  const tests = [
    ['HealixModelSpendDailyHalfBudget', { org: 'stage93-test' }],
    ['HealixModelSpendMonthlyAboveBudget', { org: 'stage93-test' }],
    ['HealixModelProviderWindowHigh', { window: '5h' }],
    ['HealixModelCircuitBreakerRepeated', { provider: 'stage93-primary' }],
  ];
  const alerts = tests.map(([alertname, extra]) => ({
    labels: { alertname, ...labelsBase, ...extra }, annotations: { summary: `stage 9.3 test ${alertname}`, description: 'controlled alert routing test' }, startsAt: started,
  }));
  const inj = await postJson(`${AM}/api/v2/alerts`, alerts);
  let delivered = [];
  const readDelivered = () => {
    const logText = fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8') : '';
    const entries = logText.trim().split(/\r?\n/).filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    return entries.flatMap(e => (e.alerts || []).map(a => ({ name: a.labels?.alertname, owner: a.labels?.owner, test: a.labels?.test, status: a.status, received_at: e.received_at })))
      .filter(a => a.test === 'stage93' && a.status === 'firing' && new Date(a.received_at).getTime() >= new Date(started).getTime() - 1000);
  };
  for (let i = 0; i < 25; i++) {
    delivered = readDelivered();
    if (tests.every(([n]) => delivered.some(a => a.name === n))) break;
    await sleep(300);
  }
  const deliveredNames = new Set(delivered.map(a => a.name));
  ok('S2', 'Alertmanager delivers all new spend/circuit alerts to owner on-call sink',
    inj.status === 200 && tests.every(([n]) => deliveredNames.has(n)) && delivered.some(a => a.owner === 'platform-on-call'),
    `inject ${inj.status} · delivered ${[...deliveredNames].join(',')} · owner platform-on-call`);

  // 3. resolve test alerts (clean up active alert state)
  const ended = new Date(Date.now() - 1000).toISOString();
  const resolved = alerts.map(a => ({ ...a, startsAt: new Date(Date.now() - 60000).toISOString(), endsAt: ended }));
  const res = await postJson(`${AM}/api/v2/alerts`, resolved);
  await sleep(1500);
  const active = await getJson(`${AM}/api/v2/alerts?active=true&silenced=false&inhibited=false`);
  const activeTest = (Array.isArray(active.json) ? active.json : []).filter(a => a.labels?.test === 'stage93');
  ok('S3', 'test alerts can be resolved and do not remain active in Alertmanager',
    res.status === 200 && activeTest.length === 0,
    `resolve ${res.status} · active test alerts ${activeTest.length}`);

  // 4. metric names exposed by API after restart (spend/month/circuit)
  let metricText = '';
  try { const r = await fetch('http://127.0.0.1:3300/metrics', { signal: AbortSignal.timeout(5000) }); metricText = await r.text(); } catch { /* ignore */ }
  const needMetrics = ['healix_llm_org_cost_month_usd', 'healix_llm_org_month_budget_usd', 'healix_llm_provider_window_limit_calls', 'healix_llm_circuit_openings_total'];
  const present = needMetrics.filter(m => metricText.includes(m + '{') || metricText.includes(m + ' '));
  ok('S4', 'API exposes monthly spend, provider-window limit and circuit-opening metrics',
    present.length === needMetrics.length, `present ${present.join(',') || 'none'}`);

  const report = { generated_at: new Date().toISOString(), pass, fail, ok: fail === 0, results };
  await fsp.mkdir(path.dirname(OUT), { recursive: true });
  await fsp.writeFile(OUT, JSON.stringify(report, null, 2) + '\n');
  console.log(`\n${pass} passed, ${fail} failed · report ${OUT}`);
  return fail === 0 ? 0 : 1;
}
main().then(code => process.exit(code)).catch(e => { console.error('spend-alerts acceptance error:', e?.stack || e); process.exit(2); });
