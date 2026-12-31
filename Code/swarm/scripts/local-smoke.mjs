#!/usr/bin/env node
// O1 local smoke: live API/console, staging/prod-sim, observability, kill switch.
// No secrets printed; local-only. Full enforced-auth/API-key coverage is phase6.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const API = (process.env.SWARM_API || 'http://127.0.0.1:3300').replace(/\/$/, '');
const OUT = path.join(os.homedir(), '.local', 'share', 'healix-bench', 'local-smoke-last.json');
let pass = 0, fail = 0;
const results = [];
const ok = (id, name, cond, detail = '') => {
  results.push({ id, name, pass: Boolean(cond), detail });
  if (cond) { pass++; console.log(`PASS  ${id} · ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`FAIL  ${id} · ${name}${detail ? ' — ' + detail : ''}`); }
};
async function get(url, opts = {}) {
  try { const r = await fetch(url, { redirect: opts.redirect || 'follow', signal: AbortSignal.timeout(4000), ...opts }); return { ok: r.ok, status: r.status, headers: r.headers, text: await r.text() }; }
  catch (e) { return { ok: false, status: 0, headers: new Headers(), text: String(e?.message || e) }; }
}

async function main() {
  const health = await get(`${API}/api/health`);
  const ready = await get(`${API}/ready`);
  ok('O1-A1', 'local API health and readiness answer 200', health.status === 200 && ready.status === 200,
    `health ${health.status} · ready ${ready.status}`);
  let rj = null; try { rj = JSON.parse(ready.text); } catch { /* */ }
  ok('O1-A2', 'readiness reports database and Temporal ready', rj?.ok === true || (rj?.database === true && rj?.temporal === true),
    JSON.stringify(rj || {}).slice(0, 160));

  const login = await get(`${API}/login`);
  const csp = login.headers.get('content-security-policy') || '';
  ok('O1-A3', 'console entry serves strict CSP (no inline script/style); enforced login form is covered by phase6',
    login.status === 200 && /script-src 'self'/.test(csp) && !/unsafe-inline|unsafe-eval/.test(csp) && !/<script(?![^>]*src=)/.test(login.text) && !/\bstyle=/.test(login.text),
    `HTTP ${login.status} · CSP ${csp ? 'strict' : 'missing'} · ${/id="login-form"/.test(login.text) ? 'login form' : 'local-open home'}`);
  const home = await get(`${API}/`);
  ok('O1-A4', 'console home responds cleanly', [200, 302].includes(home.status), `HTTP ${home.status}`);
  const asset = await get(`${API}/assets/app.js`);
  ok('O1-A5', 'console static asset loads', asset.status === 200 && asset.text.length > 100, `HTTP ${asset.status} · ${asset.text.length} bytes`);

  const keys = await get(`${API}/api/keys`);
  ok('O1-A6', 'API-key surface responds (200 local-open or 401 auth-required; phase6 covers enforced auth)',
    keys.status === 200 || keys.status === 401, `HTTP ${keys.status}`);

  const staging = await get('http://127.0.0.1:8000/health');
  const prodsim = await get('http://127.0.0.1:8001/health');
  ok('O1-A7', 'local staging and prod-sim health answer 200', staging.status === 200 && prodsim.status === 200,
    `staging ${staging.status} · prodsim ${prodsim.status}`);

  const obs = [
    ['prometheus', 'http://127.0.0.1:9095/-/healthy'], ['alertmanager', 'http://127.0.0.1:9093/-/ready'],
    ['tempo', 'http://127.0.0.1:3200/ready'], ['grafana', 'http://127.0.0.1:3301/api/health'], ['temporal-ui', 'http://127.0.0.1:8233/'],
  ];
  const obsResults = [];
  for (const [name, url] of obs) { const r = await get(url); obsResults.push({ name, status: r.status }); }
  ok('O1-A8', 'local observability/Temporal UI endpoints healthy', obsResults.every(x => x.status >= 200 && x.status < 400),
    obsResults.map(x => `${x.name} ${x.status}`).join(' · '));

  // kill switch: GET + round-trip if the local API allows unauthenticated write toggle
  const wget = await get(`${API}/api/swarm/writes`);
  let wj = null; try { wj = JSON.parse(wget.text); } catch { /* */ }
  const beforeWrites = wj?.writes;
  let roundTrip = false, detail = `GET ${wget.status} writes=${beforeWrites}`;
  if (wget.status === 200 && typeof beforeWrites === 'boolean') {
    try {
      const off = await fetch(`${API}/api/swarm/writes`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on: false, confirm: true }), signal: AbortSignal.timeout(4000) });
      const offBody = await off.text();
      const during = await get(`${API}/api/swarm/writes`);
      const on = await fetch(`${API}/api/swarm/writes`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on: beforeWrites, confirm: true }), signal: AbortSignal.timeout(4000) });
      const after = await get(`${API}/api/swarm/writes`);
      roundTrip = off.status === 200 && offBody.includes('"writes":false') && during.text.includes('"writes":false') && on.status === 200 && after.text.includes(`"writes":${beforeWrites}`);
      detail = `GET ${wget.status} · off ${off.status} · during ${during.text.trim()} · restore ${on.status} · after ${after.text.trim()}`;
    } catch (e) { detail = `round-trip error: ${String(e?.message || e)}`; }
  }
  ok('O1-A9', 'kill switch read/round-trip (restored to original), or 401 in enforced-auth production mode',
    (wget.status === 401) || (wget.status === 200 && roundTrip), detail);

  const report = { generated_at: new Date().toISOString(), pass, fail, ok: fail === 0, results };
  await fsp.mkdir(path.dirname(OUT), { recursive: true });
  await fsp.writeFile(OUT, JSON.stringify(report, null, 2) + '\n');
  console.log(`\n${pass} passed, ${fail} failed · report ${OUT}`);
  return fail === 0 ? 0 : 1;
}
main().then(code => process.exit(code)).catch(e => { console.error('local-smoke error:', e); process.exit(2); });
