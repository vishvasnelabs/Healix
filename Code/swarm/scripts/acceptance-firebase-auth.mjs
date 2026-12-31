// Firebase console-auth acceptance: allow-list, verified email, generic errors,
// password reset, and provider outage behaviour against a local Identity Toolkit mock.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { q, pool } from '../src/db.mjs';
import { startFirebaseMock } from './test-firebase-mock.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3396;
const BASE = `http://127.0.0.1:${PORT}`;
const STAMP = Date.now().toString(36);
const ALLOWED = `firebase-operator-${STAMP}@example.test`;
const ALLOWED_PASS = `FbPass-${STAMP}`;
const OUTSIDER = `outsider-${STAMP}@example.test`;
const OUTSIDER_PASS = `OutPass-${STAMP}`;
const UNVERIFIED = `unverified-${STAMP}@example.test`;
const UNVERIFIED_PASS = `UnvPass-${STAMP}`;
const DISABLED = `disabled-${STAMP}@example.test`;
const DISABLED_PASS = `DisPass-${STAMP}`;
const SIGNUP = `signup-${STAMP}@example.test`;
const SIGNUP_PASS = `SignupPass-${STAMP}!`;
const GOOGLE = `google-${STAMP}@example.test`;
const GOOGLE_OUTSIDER = `google-outsider-${STAMP}@example.test`;
const GOOGLE_CONFLICT = `google-conflict-${STAMP}@example.test`;
const NO_SECRETS = path.join(os.tmpdir(), `healix-fb-auth-no-secrets-${STAMP}.env`);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => { cond ? (pass++, console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`)) : (fail++, console.log(`FAIL  ${name}${detail ? ' — ' + detail : ''}`)); };

const mock = await startFirebaseMock({
  users: [
    { email: ALLOWED, password: ALLOWED_PASS, emailVerified: true },
    { email: OUTSIDER, password: OUTSIDER_PASS, emailVerified: true },
    { email: UNVERIFIED, password: UNVERIFIED_PASS, emailVerified: false },
    { email: DISABLED, password: DISABLED_PASS, emailVerified: true, disabled: true },
    { email: GOOGLE, emailVerified: true, displayName: 'Google Operator' },
    { email: GOOGLE_OUTSIDER, emailVerified: true },
    { email: GOOGLE_CONFLICT, emailVerified: true, displayName: 'Password Owner' },
  ], googleConflictEmails: [`google-conflict-${STAMP}@example.test`],
});
let serverLog = '';
const srv = spawn(process.execPath, ['src/server.mjs'], {
  cwd: ROOT,
  env: {
    ...process.env,
    DATABASE_URL: process.env.DATABASE_URL || 'postgres://healix@127.0.0.1:5432/swarm_local',
    PORT: String(PORT), SWARM_REQUIRE_AUTH: '1', NODE_ENV: 'production', SWARM_AUTH_MODE: 'required',
    SWARM_FIREBASE_WEB_API_KEY: mock.key, SWARM_FIREBASE_PROJECT_ID: mock.projectId,
    SWARM_FIREBASE_AUTH_BASE: mock.base, SWARM_OPERATOR_EMAILS: `${ALLOWED},${UNVERIFIED},${SIGNUP},${GOOGLE},${GOOGLE_CONFLICT}`,
    SWARM_GOOGLE_CLIENT_ID: 'test-google-client-id.apps.googleusercontent.com', SWARM_GOOGLE_TOKENINFO_URL: mock.tokeninfoUrl,
    SWARM_SECRETS_FILE: NO_SECRETS, SWARM_COOKIE_SECURE: '0',
    SWARM_LOGIN_MAX_ATTEMPTS: '50', SWARM_LOGIN_WINDOW_MS: '60000',
    SWARM_TEMPORAL: '0', SWARM_WORKERS: '0', SWARM_SCHEDULES: '0', SWARM_PROBE: '0',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
srv.stdout.on('data', d => { serverLog += d; }); srv.stderr.on('data', d => { serverLog += d; });

async function req(urlPath, { method = 'GET', body, cookie, csrf } = {}) {
  const h = { accept: 'application/json' };
  if (cookie) h.cookie = `healix_session=${cookie}`;
  if (csrf) h['x-csrf-token'] = csrf;
  if (body !== undefined) h['content-type'] = 'application/json';
  const r = await fetch(`${BASE}${urlPath}`, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined, redirect: 'manual' });
  let data = null; const text = await r.text(); try { data = JSON.parse(text); } catch { /* html */ }
  return { status: r.status, headers: r.headers, text, data };
}
const setCookieOf = (r) => (r.headers.get('set-cookie') || '').match(/healix_session=([^;]+)/)?.[1] || null;
let auditStart = new Date();

async function main() {
  let up = false;
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BASE}/api/health`)).ok) { up = true; break; } } catch { /* wait */ } await sleep(150); }
  if (!up) { console.error('firebase auth test server failed to start:\n' + serverLog.slice(-800)); return 1; }
  auditStart = new Date();

  // 1. Verified, allow-listed operator can sign in and keeps the normal HEALIX session.
  const good = await req('/api/auth/login', { method: 'POST', body: { email: ALLOWED, password: ALLOWED_PASS } });
  const cookie = setCookieOf(good);
  const session = await req('/api/session', { cookie });
  ok('F1 · allow-listed verified Firebase user gets a normal HEALIX session',
    good.status === 200 && good.data?.provider === 'firebase' && good.data?.user === ALLOWED && good.data?.role === 'owner' && Boolean(good.data?.org?.id) && Boolean(good.data?.csrfToken) && Boolean(cookie) && session.data?.authenticated === true && session.data?.user === ALLOWED,
    `login ${good.status} · session ${session.status}`);

  // 2. Valid Firebase account outside the allow-list is refused (403) and audited.
  const outsider = await req('/api/auth/login', { method: 'POST', body: { email: OUTSIDER, password: OUTSIDER_PASS } });
  const outsiderAudit = (await q("select action from console_audit where actor=$1 and action='login-denied' order by id desc limit 1", [OUTSIDER])).rows[0];
  ok('F2 · valid Firebase user outside the operator allow-list is refused with 403 and audited',
    outsider.status === 403 && outsider.data?.code === 'NOT_AUTHORISED' && !setCookieOf(outsider) && outsiderAudit?.action === 'login-denied',
    `status ${outsider.status} · code ${outsider.data?.code} · audit ${outsiderAudit?.action || 'none'}`);

  // 3. Unverified email is refused and Firebase verification mail is requested.
  const beforeVerify = mock.calls.filter(c => c.body.requestType === 'VERIFY_EMAIL').length;
  const unverified = await req('/api/auth/login', { method: 'POST', body: { email: UNVERIFIED, password: UNVERIFIED_PASS } });
  const afterVerify = mock.calls.filter(c => c.body.requestType === 'VERIFY_EMAIL').length;
  ok('F3 · unverified Firebase email is refused with 403 and a verification email is requested',
    unverified.status === 403 && unverified.data?.code === 'EMAIL_NOT_VERIFIED' && !setCookieOf(unverified) && afterVerify > beforeVerify,
    `status ${unverified.status} · code ${unverified.data?.code} · verify mails ${beforeVerify}→${afterVerify}`);

  // 4. Wrong password and disabled account share the same generic 401 response.
  const wrong = await req('/api/auth/login', { method: 'POST', body: { email: ALLOWED, password: 'definitely-wrong' } });
  const disabled = await req('/api/auth/login', { method: 'POST', body: { email: DISABLED, password: DISABLED_PASS } });
  ok('F4 · wrong password and disabled account return the same generic 401',
    wrong.status === 401 && disabled.status === 401 && wrong.text === disabled.text && /invalid credentials/.test(wrong.text) && !setCookieOf(wrong) && !setCookieOf(disabled),
    `${wrong.status} / ${disabled.status}`);

  // 5. Password reset is generic for known and unknown email; known one reaches Firebase.
  const resetCallsBefore = mock.calls.filter(c => c.body.requestType === 'PASSWORD_RESET').length;
  const resetKnown = await req('/api/auth/forgot-password', { method: 'POST', body: { email: ALLOWED } });
  const resetUnknown = await req('/api/auth/forgot-password', { method: 'POST', body: { email: `nobody-${STAMP}@example.test` } });
  const resetCallsAfter = mock.calls.filter(c => c.body.requestType === 'PASSWORD_RESET').length;
  ok('F5 · forgot-password returns the same generic 200 for known and unknown emails and calls Firebase',
    resetKnown.status === 200 && resetUnknown.status === 200 && resetKnown.text === resetUnknown.text && /If an account exists/.test(resetKnown.text) && resetCallsAfter >= resetCallsBefore + 2,
    `statuses ${resetKnown.status}/${resetUnknown.status}`);

  // 6. Google sign-in: public config is exposed; valid Google token becomes a HEALIX session.
  const cfg = await req('/api/auth/config');
  ok('G0 · auth config exposes Google sign-in when configured (no secret web key)',
    cfg.status === 200 && cfg.data?.googleEnabled === true && cfg.data?.googleClientId === 'test-google-client-id.apps.googleusercontent.com' && !cfg.text.includes(mock.key),
    `googleEnabled ${cfg.data?.googleEnabled}`);
  const google = await req('/api/auth/google', { method: 'POST', body: { id_token: `mock-google:${GOOGLE}` } });
  const googleCookie = setCookieOf(google);
  const googleSession = await req('/api/session', { cookie: googleCookie });
  ok('G1 · valid Google ID token signs in through Firebase and creates a HEALIX session',
    google.status === 200 && google.data?.provider === 'google' && google.data?.user === GOOGLE && Boolean(googleCookie) && googleSession.data?.user === GOOGLE,
    `status ${google.status} · session ${googleSession.data?.authenticated}`);
  const googleAccess = await req('/api/auth/google', { method: 'POST', body: { access_token: `mock-google-access:${GOOGLE}` } });
  ok('G4 · Google OAuth access token signs in through Firebase too',
    googleAccess.status === 200 && googleAccess.data?.provider === 'google' && googleAccess.data?.user === GOOGLE && Boolean(setCookieOf(googleAccess)),
    `status ${googleAccess.status}`);
  const googleOutsider = await req('/api/auth/google', { method: 'POST', body: { id_token: `mock-google:${GOOGLE_OUTSIDER}` } });
  ok('G2 · Google account outside allow-list is refused with 403 and no session',
    googleOutsider.status === 403 && googleOutsider.data?.code === 'NOT_AUTHORISED' && !setCookieOf(googleOutsider),
    `status ${googleOutsider.status} · code ${googleOutsider.data?.code}`);
  const googleBad = await req('/api/auth/google', { method: 'POST', body: { id_token: 'not-a-real-google-token' } });
  ok('G3 · invalid Google token is refused with 401 and no session',
    googleBad.status === 401 && googleBad.data?.code === 'INVALID_CREDENTIALS' && !setCookieOf(googleBad),
    `status ${googleBad.status} · code ${googleBad.data?.code}`);

  const googleConflict = await req('/api/auth/google', { method: 'POST', body: { id_token: `mock-google:${GOOGLE_CONFLICT}` } });
  ok('G5 · Google sign-in also works when an Email/Password account already uses that email (direct token verification)',
    googleConflict.status === 200 && googleConflict.data?.provider === 'google' && googleConflict.data?.user === GOOGLE_CONFLICT && Boolean(setCookieOf(googleConflict)),
    `status ${googleConflict.status} · code ${googleConflict.data?.code}`);

  // 7. Create account: pre-approved email only, email verification required before session.
  const weak = await req('/api/auth/register', { method: 'POST', body: { email: SIGNUP, password: 'short' } });
  ok('R1 · weak sign-up password is rejected before calling Firebase',
    weak.status === 400 && weak.data?.code === 'WEAK_PASSWORD' && !mock.calls.some(c => c.endpoint === 'signUp' && c.body.email === SIGNUP),
    `status ${weak.status} · code ${weak.data?.code}`);
  const notAllowed = await req('/api/auth/register', { method: 'POST', body: { email: `not-allowed-${STAMP}@example.test`, password: SIGNUP_PASS } });
  ok('R2 · sign-up for a non-allow-listed email is refused with 403 and never reaches Firebase',
    notAllowed.status === 403 && notAllowed.data?.code === 'NOT_AUTHORISED' && !mock.calls.some(c => c.endpoint === 'signUp' && c.body.email === `not-allowed-${STAMP}@example.test`),
    `status ${notAllowed.status} · code ${notAllowed.data?.code}`);
  const verifyBefore = mock.calls.filter(c => c.body.requestType === 'VERIFY_EMAIL').length;
  const created = await req('/api/auth/register', { method: 'POST', body: { name: 'New Operator', email: SIGNUP, password: SIGNUP_PASS } });
  const verifyAfter = mock.calls.filter(c => c.body.requestType === 'VERIFY_EMAIL').length;
  ok('R3 · allow-listed sign-up creates a Firebase account, sends verification and does not create a session',
    created.status === 201 && created.data?.ok === true && created.data?.verificationSent === true && !created.headers.get('set-cookie') && verifyAfter > verifyBefore,
    `status ${created.status} · verify mails ${verifyBefore}→${verifyAfter}`);
  const beforeVerifyLogin = await req('/api/auth/login', { method: 'POST', body: { email: SIGNUP, password: SIGNUP_PASS } });
  ok('R4 · new account cannot sign in until email is verified',
    beforeVerifyLogin.status === 403 && beforeVerifyLogin.data?.code === 'EMAIL_NOT_VERIFIED' && !setCookieOf(beforeVerifyLogin),
    `status ${beforeVerifyLogin.status} · code ${beforeVerifyLogin.data?.code}`);
  mock.verifyEmail(SIGNUP);
  const afterVerifyLogin = await req('/api/auth/login', { method: 'POST', body: { email: SIGNUP, password: SIGNUP_PASS } });
  ok('R5 · verified new account signs in with a normal HEALIX session',
    afterVerifyLogin.status === 200 && afterVerifyLogin.data?.user === SIGNUP && Boolean(setCookieOf(afterVerifyLogin)),
    `status ${afterVerifyLogin.status}`);
  const signupCookie = setCookieOf(afterVerifyLogin);
  const freshSubjects = await req('/api/subjects', { cookie: signupCookie });
  const freshCount = Array.isArray(freshSubjects.data) ? freshSubjects.data.length : (freshSubjects.data?.subjects?.length ?? -1);
  ok('R7 · new user gets a fresh isolated workspace, separate from the owner development workspace',
    afterVerifyLogin.data?.role === 'operator' && afterVerifyLogin.data?.org?.id && afterVerifyLogin.data.org.id !== good.data.org.id && /^user-/.test(afterVerifyLogin.data.org.slug || '') && freshSubjects.status === 200 && freshCount === 0,
    `role ${afterVerifyLogin.data?.role} · org ${afterVerifyLogin.data?.org?.slug} · subjects ${freshCount}`);
  const orgsList = await req('/api/orgs', { cookie: signupCookie });
  const visibleOrgIds = (orgsList.data?.orgs || []).map(o => o.id);
  ok('R8 · fresh user only sees their own workspace in /api/orgs (no cross-tenant listing)',
    orgsList.status === 200 && visibleOrgIds.length === 1 && visibleOrgIds[0] === afterVerifyLogin.data.org.id,
    `status ${orgsList.status} · orgs ${visibleOrgIds.length}`);
  const freshProbe = await req('/api/probe', { method: 'POST', body: {}, cookie: signupCookie, csrf: afterVerifyLogin.data.csrfToken });
  ok('R9 · fresh user check probes only their own workspace (no cross-tenant probe)',
    freshProbe.status === 200 && Array.isArray(freshProbe.data?.probed) && freshProbe.data.probed.length === 0,
    `status ${freshProbe.status} · probed ${freshProbe.data?.probed?.length}`);
  const duplicate = await req('/api/auth/register', { method: 'POST', body: { email: SIGNUP, password: SIGNUP_PASS } });
  ok('R6 · duplicate sign-up returns 409 ACCOUNT_EXISTS',
    duplicate.status === 409 && duplicate.data?.code === 'ACCOUNT_EXISTS', `status ${duplicate.status} · code ${duplicate.data?.code}`);

  // 8. Firebase outage fails closed with 503 and no session.
  await mock.close();
  const outage = await req('/api/auth/login', { method: 'POST', body: { email: ALLOWED, password: ALLOWED_PASS } });
  ok('F6 · Firebase outage fails closed with 503 and no session',
    outage.status === 503 && outage.data?.code === 'AUTH_PROVIDER_UNAVAILABLE' && !setCookieOf(outage),
    `status ${outage.status} · code ${outage.data?.code}`);
  return fail === 0 ? 0 : 1;
}

let code = 2;
try { code = await main(); }
catch (e) { console.error('firebase auth acceptance error:', e); code = 2; }
finally {
  const testEmails = [ALLOWED, OUTSIDER, UNVERIFIED, DISABLED, SIGNUP, GOOGLE, GOOGLE_OUTSIDER, GOOGLE_CONFLICT];
  const defaultOrgId = (await q('select id from orgs order by created_at limit 1').catch(() => ({ rows: [] }))).rows[0]?.id || null;
  const createdOrgs = (await q('select distinct org_id from console_users where email = any($1::text[])', [testEmails]).catch(() => ({ rows: [] }))).rows.map(r => r.org_id).filter(id => id && id !== defaultOrgId);
  await q('delete from sessions where user_name = any($1::text[])', [testEmails]).catch(() => {});
  await q('delete from console_users where email = any($1::text[])', [testEmails]).catch(() => {});
  await q("delete from console_audit where at >= $1 and action in ('login','login-failed','login-denied','password-reset-requested','password-reset-failed','account-created','signup-denied','signup-failed')", [auditStart]).catch(() => {});
  for (const orgId of createdOrgs) {
    await q('delete from api_keys where org_id=$1', [orgId]).catch(() => {});
    await q('delete from orgs where id=$1', [orgId]).catch(() => {});
  }
  srv.kill('SIGTERM'); await sleep(250); if (!srv.killed) srv.kill('SIGKILL');
  await mock.close().catch(() => {});
  await pool.end();
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(code);
