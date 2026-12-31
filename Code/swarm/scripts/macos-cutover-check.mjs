#!/usr/bin/env node
// Mac-hosted Phase 8 cutover check over HTTPS (fail-closed auth, API key, kill switch).
// Uses the local CA and credentials from console-dev-login.txt; never prints secrets.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import http from 'node:http';
import crypto from 'node:crypto';

const HOME = os.homedir();
const CA_PATH = process.env.HEALIX_TLS_CA || path.join(HOME, '.config/healix/tls/ca.pem');
const CA = fs.readFileSync(CA_PATH);
const LOGIN_FILE = process.env.HEALIX_DEV_LOGIN_FILE || path.join(HOME, '.config/healix/console-dev-login.txt');
const OUT = path.join(HOME, '.local/share/healix-prod/cutover-check-last.json');
const creds = Object.fromEntries(fs.readFileSync(LOGIN_FILE, 'utf8').split(/\r?\n/).filter(Boolean).map(l => {
  const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1)];
}));
let pass = 0, fail = 0; const results = [];
const ok = (id, name, cond, detail = '') => {
  results.push({ id, name, pass: Boolean(cond), detail });
  if (cond) { pass++; console.log(`PASS  ${id} · ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`FAIL  ${id} · ${name}${detail ? ' — ' + detail : ''}`); }
};
function req(urlPath, { method = 'GET', body, cookie, csrf, bearer, headers = {} } = {}) {
  return new Promise((resolve) => {
    const h = { ...headers };
    if (cookie) h.cookie = `healix_session=${cookie}`;
    if (csrf) h['x-csrf-token'] = csrf;
    if (bearer) h.authorization = `Bearer ${bearer}`;
    let data = null;
    if (body !== undefined) { data = Buffer.from(JSON.stringify(body)); h['content-type'] = 'application/json'; h['content-length'] = data.length; }
    const r = https.request({ hostname: '127.0.0.1', port: 8443, path: urlPath, method, headers: { host: 'healix.localhost:8443', ...h }, ca: CA, servername: 'healix.localhost', timeout: 8000 }, (res) => {
      let text = ''; res.on('data', c => { text += c; }); res.on('end', () => {
        let json = null; try { json = JSON.parse(text); } catch { /* html */ }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    r.on('error', e => resolve({ status: 0, headers: {}, text: String(e.message || e), json: null }));
    r.on('timeout', () => { r.destroy(); resolve({ status: 0, headers: {}, text: 'timeout', json: null }); });
    if (data) r.write(data);
    r.end();
  });
}
function httpReq(port, pathName) {
  return new Promise(resolve => {
    const r = http.request({ hostname: '127.0.0.1', port, path: pathName, method: 'GET' }, res => { res.resume(); resolve({ status: res.statusCode, headers: res.headers }); });
    r.on('error', () => resolve({ status: 0, headers: {} })); r.end();
  });
}
function sessionCookie(res) {
  const sc = res.headers['set-cookie'] || [];
  const first = Array.isArray(sc) ? sc.find(x => x.startsWith('healix_session=')) || '' : String(sc);
  const m = first.match(/^healix_session=([^;]+)/);
  return { token: m ? m[1] : null, raw: first };
}

async function main() {
  const health = await req('/api/health');
  const ready = await req('/ready');
  const root = await req('/');
  ok('M1', 'HTTPS health/readiness 200 with HSTS; HTTP redirects to HTTPS',
    health.status === 200 && ready.status === 200 && /max-age=63072000/.test(health.headers['strict-transport-security'] || '')
      && (await httpReq(8080, '/api/health')).status === 301,
    `health ${health.status} · ready ${ready.status} · HSTS ${Boolean(health.headers['strict-transport-security'])}`);
  const apiUnauth = await req('/api/keys');
  const loginPage = await req('/login');
  const csp = loginPage.headers['content-security-policy'] || '';
  ok('M2', 'fail-closed auth: root redirects to sign-in, API unauth 401, login page strict CSP',
    root.status === 302 && /^\/login\?next=/.test(root.headers.location || '') && apiUnauth.status === 401
      && loginPage.status === 200 && /script-src 'self'/.test(csp) && !/unsafe-inline|unsafe-eval/.test(csp) && /id="login-form"/.test(loginPage.text),
    `root ${root.status} ${root.headers.location || ''} · api ${apiUnauth.status} · login ${loginPage.status}`);
  const loginEmail = creds.email || creds.username || '';
  const bad = await req('/api/auth/login', { method: 'POST', body: { email: loginEmail, password: 'definitely-wrong' } });
  const login = await req('/api/auth/login', { method: 'POST', body: { email: loginEmail, password: creds.password } });
  const sc = sessionCookie(login);
  const csrf = login.json?.csrfToken;
  ok('M3', 'bad login 401; valid login sets HttpOnly+Secure+SameSite=Lax cookie with CSRF token',
    bad.status === 401 && login.status === 200 && Boolean(sc.token) && /HttpOnly/i.test(sc.raw) && /Secure/i.test(sc.raw) && /SameSite=Lax/i.test(sc.raw) && Boolean(csrf),
    `bad ${bad.status} · login ${login.status} · cookie flags ${/HttpOnly/i.test(sc.raw)}/${/Secure/i.test(sc.raw)}/${/SameSite=Lax/i.test(sc.raw)}`);
  const keys = await req('/api/keys', { cookie: sc.token });
  const keyCreate = await req('/api/keys', { method: 'POST', cookie: sc.token, csrf, body: { name: 'mac-prod-cutover-check', scopes: ['read'] } });
  const rawKey = keyCreate.json?.key || keyCreate.json?.rawKey;
  const statsByKey = await req('/api/stats', { bearer: rawKey });
  const rev = keyCreate.json?.id ? await req(`/api/keys/${keyCreate.json.id}`, { method: 'DELETE', cookie: sc.token, csrf }) : { status: 0 };
  const afterRevoke = await req('/api/stats', { bearer: rawKey });
  ok('M4', 'authenticated API-key create, bearer use and revoke work through HTTPS',
    keys.status === 200 && keyCreate.status === 200 && Boolean(rawKey) && statsByKey.status === 200 && rev.status === 200 && afterRevoke.status === 401,
    `keys ${keys.status} · create ${keyCreate.status} · bearer ${statsByKey.status} · revoke ${rev.status} · after ${afterRevoke.status}`);
  const w0 = await req('/api/swarm/writes', { cookie: sc.token });
  const off = await req('/api/swarm/writes', { method: 'POST', cookie: sc.token, csrf, body: { on: false, confirm: true } });
  const wOff = await req('/api/swarm/writes', { cookie: sc.token });
  const on = await req('/api/swarm/writes', { method: 'POST', cookie: sc.token, csrf, body: { on: true, confirm: true } });
  const wOn = await req('/api/swarm/writes', { cookie: sc.token });
  ok('M5', 'kill switch round-trip works through HTTPS and restores writes=true',
    w0.status === 200 && off.status === 200 && wOff.json?.writes === false && on.status === 200 && wOn.json?.writes === true,
    `GET ${w0.status} writes=${w0.json?.writes} · off ${off.status}→${wOff.json?.writes} · on ${on.status}→${wOn.json?.writes}`);
  const out = await req('/api/auth/logout', { method: 'POST', cookie: sc.token, csrf });
  const old = await req('/', { cookie: sc.token });
  ok('M6', 'logout revokes session and old cookie redirects to sign-in',
    out.status === 200 && old.status === 302 && /^\/login/.test(old.headers.location || ''), `logout ${out.status} · old cookie ${old.status}`);
  const report = { generated_at: new Date().toISOString(), https_endpoint: 'https://healix.localhost:8443', pass, fail, ok: fail === 0, results };
  await fsp.mkdir(path.dirname(OUT), { recursive: true });
  await fsp.writeFile(OUT, JSON.stringify(report, null, 2) + '\n');
  console.log(`\n${pass} passed, ${fail} failed · report ${OUT}`);
  return fail === 0 ? 0 : 1;
}
main().then(code => process.exit(code)).catch(e => { console.error('mac cutover check error:', e?.stack || e); process.exit(2); });
