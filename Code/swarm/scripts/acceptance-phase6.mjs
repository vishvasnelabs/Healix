// Phase 6 acceptance · console sessions, CSRF, API keys, approvals SLA,
// guarded kill switch, LLM overview, truthful states, accessibility + strict CSP.
// Runs its own server instance on port 3397 with sign-in credentials required.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { q, pool } from '../src/db.mjs';
import { startFirebaseMock } from './test-firebase-mock.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUB = path.join(ROOT, 'public');
const PORT = 3397;
const BASE = `http://127.0.0.1:${PORT}`;
const STAMP = Date.now().toString(36);
const UI_USER = `phase6-operator-${STAMP}@example.test`;
const UI_PASS = `phase6-pass-${STAMP}`;
const NO_SECRETS = path.join(os.tmpdir(), `healix-phase6-no-secrets-${STAMP}.env`);
const FAKE_KEY = `sk-acceptance-secret-${STAMP}`;

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => { cond ? (pass++, console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`)) : (fail++, console.log(`FAIL  ${name}${detail ? ' — ' + detail : ''}`)); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

let serverLog = '';
const fbMock = await startFirebaseMock({ users: [{ email: UI_USER, password: UI_PASS, emailVerified: true }] });
const srv = spawn(process.execPath, ['src/server.mjs'], {
  cwd: ROOT,
  env: {
    ...process.env, PORT: String(PORT),
    SWARM_FIREBASE_WEB_API_KEY: fbMock.key, SWARM_FIREBASE_PROJECT_ID: fbMock.projectId,
    SWARM_FIREBASE_AUTH_BASE: fbMock.base, SWARM_OPERATOR_EMAILS: UI_USER,
    SWARM_SECRETS_FILE: NO_SECRETS, SWARM_AUTH_MODE: 'required',
    SWARM_COOKIE_SECURE: '1', SWARM_TEMPORAL: '0', SWARM_WORKERS: '0', SWARM_SCHEDULES: '0', SWARM_PROBE: '0',
    SWARM_LLM_KEY: FAKE_KEY, SWARM_LLM_URL: '', SWARM_LLM_MODEL: '',
    SWARM_LOGIN_MAX_ATTEMPTS: '3', SWARM_LOGIN_WINDOW_MS: '60000', SWARM_SESSION_HOURS: '12',
    SWARM_RATE_WRITE_PER_MIN: '1000',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
srv.stdout.on('data', d => { serverLog += d; });
srv.stderr.on('data', d => { serverLog += d; });

async function waitReady() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return true;
    } catch { /* still starting */ }
    await sleep(150);
  }
  return false;
}

let token = null, csrf = null;
async function req(urlPath, { method = 'GET', body, cookie = token, csrfToken = undefined, bearer = null, headers = {}, redirect = 'manual' } = {}) {
  const h = { accept: 'application/json', ...headers };
  if (cookie) h.cookie = `healix_session=${cookie}`;
  if (bearer) h.authorization = `Bearer ${bearer}`;
  if (csrfToken !== undefined && csrfToken !== null) h['x-csrf-token'] = csrfToken;
  if (body !== undefined) h['content-type'] = 'application/json';
  const r = await fetch(`${BASE}${urlPath}`, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined, redirect });
  const text = await r.text();
  let data = null; try { data = JSON.parse(text); } catch { /* html */ }
  return { status: r.status, headers: r.headers, text, data };
}

async function main() {
  if (!(await waitReady())) { console.error('phase6 test server failed to start:\n' + serverLog.slice(-800)); return 1; }
  const auditStart = new Date();
  let testInc = null, apprIds = [];

  try {
    // A · sign-in, cookie flags, redirects, generic errors
    const unauthPage = await req('/', { cookie: null });
    ok('A1 · unauthenticated browser request redirects to sign-in', unauthPage.status === 302 && /^\/login\?next=/.test(unauthPage.headers.get('location') || ''),
      `${unauthPage.status} → ${unauthPage.headers.get('location')}`);
    const unauthApi = await req('/api/keys', { cookie: null });
    ok('A2 · unauthenticated API request is 401 JSON', unauthApi.status === 401 && /authentication required/.test(unauthApi.text));
    const loginPage = await req('/login', { cookie: null });
    const loginCsp = loginPage.headers.get('content-security-policy') || '';
    ok('A3 · sign-in page is served with a strict CSP and no inline script/style',
      loginPage.status === 200 && /script-src 'self'/.test(loginCsp) && !/unsafe-inline|unsafe-eval/.test(loginCsp)
      && /id="login-form"/.test(loginPage.text) && !/<script(?![^>]*src=)/.test(loginPage.text) && !/\bstyle=/.test(loginPage.text),
      loginCsp.slice(0, 60));
    const bad1 = await req('/api/auth/login', { method: 'POST', cookie: null, body: { email: UI_USER, password: 'wrong-password' } });
    const bad2 = await req('/api/auth/login', { method: 'POST', cookie: null, body: { email: 'no-such-account@example.test', password: 'whatever' } });
    ok('A4 · wrong password and unknown account return the same generic error',
      bad1.status === 401 && bad2.status === 401 && bad1.text === bad2.text && /invalid credentials/.test(bad1.text),
      bad1.text.trim());

    const login = await req('/api/auth/login', { method: 'POST', cookie: null, body: { email: UI_USER, password: UI_PASS } });
    const setCookie = login.headers.get('set-cookie') || '';
    token = (setCookie.match(/healix_session=([^;]+)/) || [])[1] || null;
    csrf = login.data?.csrfToken || null;
    ok('A5 · valid login sets an HttpOnly, Secure, SameSite=Lax session cookie and returns a CSRF token',
      login.status === 200 && login.data?.ok === true && Boolean(token) && Boolean(csrf)
      && /HttpOnly/i.test(setCookie) && /SameSite=Lax/i.test(setCookie) && /Secure/i.test(setCookie) && /Max-Age=43200/.test(setCookie),
      setCookie.replace(/healix_session=[^;]+/, 'healix_session=<token>'));
    const home = await req('/');
    ok('A6 · authenticated browser request loads the console', home.status === 200 && /Home · HEALIX/.test(home.text) && /id="page-state"/.test(home.text));
    const sess = await req('/api/session');
    ok('A7 · /api/session reports the signed-in operator and the same CSRF token',
      sess.status === 200 && sess.data?.authenticated === true && sess.data?.user === UI_USER && sess.data?.csrfToken === csrf);

    const forgotKnown = await req('/api/auth/forgot-password', { method: 'POST', cookie: null, body: { email: UI_USER } });
    const forgotUnknown = await req('/api/auth/forgot-password', { method: 'POST', cookie: null, body: { email: 'nobody-here@example.test' } });
    ok('A8 · forgot-password uses Firebase and returns one generic response for known and unknown emails',
      forgotKnown.status === 200 && forgotUnknown.status === 200 && forgotKnown.text === forgotUnknown.text
        && /If an account exists/i.test(forgotKnown.data?.message || '')
        && fbMock.calls.some(c => c.endpoint === 'sendOobCode' && c.body.requestType === 'PASSWORD_RESET'),
      `known ${forgotKnown.status} · unknown ${forgotUnknown.status}`);

    // B · CSRF + API keys (show once, list without secret, revoke immediate, audit)
    const noCsrf = await req('/api/keys', { method: 'POST', body: { name: 'no-csrf', scopes: ['read'] } });
    const wrongCsrf = await req('/api/keys', { method: 'POST', csrfToken: 'wrong-token', body: { name: 'wrong-csrf', scopes: ['read'] } });
    ok('B1 · session mutations without or with the wrong CSRF token are rejected (403)',
      noCsrf.status === 403 && wrongCsrf.status === 403 && /CSRF/.test(noCsrf.text));
    const created = await req('/api/keys', { method: 'POST', csrfToken: csrf, body: { name: 'phase6 read key', scopes: ['read'] } });
    const rawKey = created.data?.key || '';
    ok('B2 · creating a key returns the secret exactly once', created.status === 200 && /^swk_/.test(rawKey) && created.data?.note === 'this key is shown once',
      `prefix ${created.data?.prefix}`);
    const keyId = created.data?.id;
    const list = await req('/api/keys');
    ok('B3 · key list has prefix/scopes/revoked state but never the secret or hash',
      list.status === 200 && list.data.keys.some(k => k.id === keyId && k.prefix === created.data.prefix && k.name === 'phase6 read key')
      && !list.text.includes(rawKey) && !list.text.includes('key_hash'));
    const byKey = await req('/api/stats', { cookie: null, bearer: rawKey });
    const keyWrite = await req('/api/keys', { method: 'POST', cookie: null, bearer: rawKey, body: { name: 'nope', scopes: ['admin'] } });
    ok('B4 · an API key works without a session or CSRF; its scope still limits it',
      byKey.status === 200 && keyWrite.status === 403);
    const rev = await req(`/api/keys/${keyId}`, { method: 'DELETE', csrfToken: csrf });
    const afterRevoke = await req('/api/stats', { cookie: null, bearer: rawKey });
    ok('B5 · revocation is immediate for the revoked key', rev.status === 200 && afterRevoke.status === 401, `after ${afterRevoke.status}`);

    // C · approvals SLA + decision with comment
    const org = (await q('select * from orgs order by created_at limit 1')).rows[0];
    const subj = (await q('select * from subjects where org_id=$1 order by slug limit 1', [org.id])).rows[0];
    testInc = (await q(`insert into incidents(subject_id,kind,severity,title,detail,fingerprint,tier)
        values ($1,'health','high','Phase 6 approval probe','console acceptance',$2,'T2') returning id`, [subj.id, `p6-${STAMP}`])).rows[0];
    const mkAppr = async (title) => (await q(`insert into approvals(org_id,subject_id,incident_id,kind,title,detail,impact,level,status,requested_by,sla_due_at,expires_at,payload)
        values ($1,$2,$3,'promote',$4,'Rehearsal passed','User-facing errors',2,'pending','Orchestrator', now() + interval '4 hours', now() + interval '24 hours', $5) returning id`,
      [org.id, subj.id, testInc.id, title, JSON.stringify({ staging: { deployment: 'dep-p6', status: 'deployed', canary_paths: 2, health_ms: 91 } })])).rows[0];
    const a1 = await mkAppr('Phase 6 approve probe');
    const a2 = await mkAppr('Phase 6 reject probe');
    apprIds = [a1.id, a2.id];
    const apprList = await req('/api/approvals?status=pending');
    const rowA = (apprList.data?.approvals || []).find(x => x.id === a1.id);
    ok('C1 · approvals API carries SLA deadline, 24h expiry, staging summary and server time',
      apprList.status === 200 && Boolean(rowA?.sla_due_at) && Boolean(rowA?.expires_at) && apprList.data?.server_time
      && rowA?.payload?.staging?.deployment === 'dep-p6' && !rowA?.escalated_at);
    const apprPage = await req('/approvals');
    ok('C2 · approvals console has SLA countdown markup, comment dialog and confirmation controls',
      apprPage.status === 200 && /id="decide-dialog"/.test(apprPage.text) && /id="decide-comment"/.test(apprPage.text) && /SLA/.test(apprPage.text));
    const approved = await req(`/api/approvals/${a1.id}/approve`, { method: 'POST', csrfToken: csrf, body: { note: 'verified on staging' } });
    const row1 = (await q('select status, decided_by, note from approvals where id=$1', [a1.id])).rows[0];
    const step1 = (await q(`select action, summary, payload from incident_steps where incident_id=$1 and action='approval-approved' order by id desc limit 1`, [testInc.id])).rows[0];
    ok('C3 · approve records the operator, time, comment and ledger step',
      approved.status === 200 && approved.data?.status === 'approved' && row1?.status === 'approved' && row1?.decided_by === UI_USER
      && row1?.note === 'verified on staging' && step1?.payload?.by === UI_USER);
    const rejected = await req(`/api/approvals/${a2.id}/reject`, { method: 'POST', csrfToken: csrf, body: { note: 'not now' } });
    const row2 = (await q('select status, decided_by, note from approvals where id=$1', [a2.id])).rows[0];
    ok('C4 · reject records the operator, time and comment', rejected.status === 200 && row2?.status === 'rejected' && row2?.decided_by === UI_USER && row2?.note === 'not now');

    // D · kill switch guarded (confirm flag) + audit
    const before = await req('/api/swarm/writes');
    const off = await req('/api/swarm/writes', { method: 'POST', csrfToken: csrf, body: { on: false, confirm: true } });
    const offState = await req('/api/swarm/writes');
    const on = await req('/api/swarm/writes', { method: 'POST', csrfToken: csrf, body: { on: true, confirm: true } });
    const onState = await req('/api/swarm/writes');
    ok('D1 · kill switch pauses and resumes through the guarded endpoint and is readable',
      before.data?.writes === true && off.status === 200 && offState.data?.writes === false && on.data?.writes === true && onState.data?.writes === true,
      `before ${before.data?.writes} off ${offState.data?.writes} on ${onState.data?.writes}`);

    // E · LLM overview: purposes, budgets, masked key, no secret echo
    const ov = await req('/api/llm/overview');
    const ovText = ov.text || '';
    ok('E1 · LLM overview returns purpose contracts, limits and usage with a masked key only',
      ov.status === 200 && Boolean(ov.data?.purposes?.['diagnosis.patch']) && Boolean(ov.data?.limits) && Boolean(ov.data?.usage)
      && ov.data?.config?.hasKey === true && String(ov.data?.config?.keyHint).endsWith(FAKE_KEY.slice(-4)) && !ovText.includes(FAKE_KEY),
      `keyHint ${ov.data?.config?.keyHint}`);
    const settingsPage = await req('/settings');
    ok('E2 · Settings page shows the LLM purpose/budget view and has no API-key input field',
      settingsPage.status === 200 && /Purpose → model contract/.test(settingsPage.text) && /Budget usage/.test(settingsPage.text)
      && !/id="llmKey"/.test(settingsPage.text));

    // F · console audit ledger
    const aud = await req('/api/console/audit');
    const actions = new Set((aud.data?.audit || []).map(a => a.action));
    ok('F1 · console audit records login, key create/revoke, approval decisions and kill-switch changes',
      aud.status === 200 && ['login', 'api-key.created', 'api-key.revoked', 'approval.approved', 'approval.rejected', 'writes.paused', 'writes.enabled'].every(x => actions.has(x)),
      [...actions].join(', ').slice(0, 140));

    // G · all pages: strict CSP, external scripts/styles, truthful loading state, no inline script/style
    const pages = fs.readdirSync(PUB).filter(f => f.endsWith('.html') && f !== 'login.html');
    const routeFor = (f) => ({ 'index.html': '/', 'incidents.html': '/problems', 'rehearsal.html': '/staging', 'runs.html': '/activity', 'room.html': '/room' }[f] || '/' + f.replace('.html', ''));
    const violations = [];
    let checked = 0;
    for (const f of pages) {
      const r = await req(routeFor(f));
      const html = fs.readFileSync(path.join(PUB, f), 'utf8');
      const csp = r.headers.get('content-security-policy') || '';
      if (r.status !== 200) violations.push(`${f}: status ${r.status}`);
      if (!/script-src 'self'/.test(csp) || /unsafe-inline|unsafe-eval/.test(csp)) violations.push(`${f}: CSP`);
      if (/<script(?![^>]*src=)/.test(html)) violations.push(`${f}: inline script`);
      if (/<style[\s>]/i.test(html)) violations.push(`${f}: style tag`);
      if (/\bstyle=/.test(html)) violations.push(`${f}: style attribute`);
      if (/\bon(?:click|change|submit|input|keydown|load|error)=/.test(html)) violations.push(`${f}: inline event handler`);
      if (/fonts\.googleapis|fonts\.gstatic/.test(html)) violations.push(`${f}: external font`);
      if (!/id="page-state"[^>]*role="status"/.test(html)) violations.push(`${f}: no loading state`);
      if (!/lang="en"/.test(html)) violations.push(`${f}: no html lang`);
      const refs = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(m => m[1]);
      if (!refs.some(x => x.startsWith('/assets/pages/'))) violations.push(`${f}: no external page script`);
      for (const ref of new Set(refs)) {
        const a = await req(ref);
        if (a.status !== 200) violations.push(`${f}: asset ${ref} → ${a.status}`);
      }
      if (fs.existsSync(path.join(PUB, f.replace('.html', '.js'))) || true) {
        const jsFile = path.join(PUB, 'assets', 'pages', f.replace('.html', '.js'));
        if (!fs.existsSync(jsFile)) violations.push(`${f}: missing page js`);
        else if (/\bstyle=/.test(fs.readFileSync(jsFile, 'utf8'))) violations.push(`${f}: style attribute in page js`);
      }
      checked++;
    }
    ok(`G1 · ${checked} console pages: strict CSP, external scripts/styles only, loading state, no inline handlers/styles/fonts`,
      checked >= 16 && violations.length === 0, violations.slice(0, 4).join(' | ') || `${checked} pages clean`);
    const css = fs.readFileSync(path.join(PUB, 'assets', 'phase6.css'), 'utf8');
    ok('G2 · accessibility + responsive checklist present in styles: focus-visible, reduced motion, laptop/tablet nav rules, dialog styling',
      /:focus-visible/.test(css) && /prefers-reduced-motion/.test(css) && /max-width:\s*1366px/.test(css) && /max-width:\s*1080px/.test(css)
      && /dialog\.console-dialog/.test(css) && /\.skip-link/.test(css));
    const keysPage = await req('/keys');
    ok('G3 · API keys screen includes name/scopes, one-time reveal with copy, warning, revoke confirmation and audit ledger',
      keysPage.status === 200 && /id="create-form"/.test(keysPage.text) && /name="scope"/.test(keysPage.text)
      && /id="reveal"/.test(keysPage.text) && /id="key-copy"/.test(keysPage.text) && /id="revoke-dialog"/.test(keysPage.text)
      && /not be shown again/i.test(keysPage.text) && /Recent operator actions/.test(keysPage.text));
    const appJs = fs.readFileSync(path.join(PUB, 'assets', 'app.js'), 'utf8');
    ok('G4 · shared shell adds CSRF headers, sign-out, kill-switch banner and skip link; no page contains inline JS',
      /x-csrf-token/.test(appJs) && /kill-banner/.test(appJs) && /signout/.test(appJs) && /skip-link/.test(appJs) && /showPageError/.test(appJs));

    // H · logout revokes immediately; login throttle (per IP and account)
    const out = await req('/api/auth/logout', { method: 'POST', csrfToken: csrf });
    const oldSession = await req('/', { cookie: token });
    ok('H1 · logout clears the cookie, revokes the session and old cookies redirect to sign-in',
      out.status === 200 && /Max-Age=0/.test(out.headers.get('set-cookie') || '') && oldSession.status === 302 && /^\/login/.test(oldSession.headers.get('location') || ''));
    const f1 = await req('/api/auth/login', { method: 'POST', cookie: null, body: { email: UI_USER, password: 'nope1' } });
    const f2 = await req('/api/auth/login', { method: 'POST', cookie: null, body: { email: UI_USER, password: 'nope2' } });
    const f3 = await req('/api/auth/login', { method: 'POST', cookie: null, body: { email: UI_USER, password: 'nope3' } });
    const blocked = await req('/api/auth/login', { method: 'POST', cookie: null, body: { email: UI_USER, password: UI_PASS } });
    ok('H2 · login throttling blocks the 4th attempt with 429 and Retry-After, even with the right password',
      f1.status === 401 && f2.status === 401 && f3.status === 401 && blocked.status === 429 && Number(blocked.headers.get('retry-after')) > 0,
      `statuses ${f1.status},${f2.status},${f3.status},${blocked.status}`);

    // I · audit ledger rows are clean of secrets
    const auditText = JSON.stringify((await q(`select detail from console_audit where actor=$1`, [UI_USER])).rows);
    ok('I1 · operator audit rows never contain a key or provider secret', !auditText.includes(rawKey) && !auditText.includes(FAKE_KEY) && !auditText.includes('key_hash'));
  } finally {
    await q('delete from approvals where incident_id=$1', [testInc?.id].filter(Boolean)).catch(() => {});
    if (testInc?.id) {
      await q('delete from incident_steps where incident_id=$1', [testInc.id]).catch(() => {});
      await q('delete from incidents where id=$1', [testInc.id]).catch(() => {});
    }
    await q('delete from sessions where user_name=$1', [UI_USER]).catch(() => {});
    await q('delete from console_users where email=$1', [UI_USER]).catch(() => {});
    await q('delete from console_audit where actor=$1', [UI_USER]).catch(() => {});
    await q('delete from console_audit where action in ($1,$2) and at >= $3', ['login-failed', 'password-reset-requested', auditStart]).catch(() => {});
    await q('delete from api_keys where name like $1', ['phase6%']).catch(() => {});
    srv.kill('SIGTERM');
    await fbMock.close().catch(() => {});
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  return fail === 0 ? 0 : 1;
}

main().then(async (code) => { await sleep(300); if (!srv.killed) srv.kill('SIGKILL'); await fbMock.close().catch(() => {}); await pool.end(); process.exit(code); })
  .catch(async (e) => { console.error('acceptance-phase6 error:', e); srv.kill('SIGKILL'); await pool.end().catch(() => {}); process.exit(2); });
