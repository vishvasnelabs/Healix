import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { q, pool } from './db.mjs';
import { probeAll, scanLogs, settleLogIncidents } from './sentinel.mjs';
import { reindex } from './indexer.mjs';
import { diagnose } from './cartographer.mjs';
import { patchIncident } from './pipeline.mjs';
import { deploy, rollback, promote } from './herald.mjs';
import { plan, run as runIncident, swarmView } from './orchestrator.mjs';
import { skills as listSkills } from './skills.mjs';
import { recordOutcome, createAgent } from './factory.mjs';
import { tick as autopilotTick, startAutopilot, stopAutopilot, autopilotStatus } from './autopilot.mjs';
import { startWorkers, stopWorkers, workerStatus, workTask } from './worker.mjs';
import { contextFor, createOrg, createApiKey, revokeKey, can, defaultOrg } from './tenancy.mjs';
import { createHook, deliveries, EVENTS } from './webhooks.mjs';
import { sla, cost as costReport } from './reports.mjs';
import { createSubject, validate } from './onboarding.mjs';
import { setWrites, loadWritesSetting, writesOn } from './writes.mjs';
import { once } from './idempotency.mjs';
import { llmKey, githubToken, secret } from './secrets.mjs';
import { startIncidentWorkflow, startTaskWorkflow, signalApprovalDecision, getIncidentWorkflowState, temporalReady, temporalEnabled, closeTemporal } from './temporal.mjs';
import { ensureSchedules, setAutopilotSchedulePaused, scheduleStates } from './schedules.mjs';
import { orchestrationMode } from './orchestration-mode.mjs';
import { ask, listModels, getProviderConfig, llmMetrics, llmOverview } from './llm/index.mjs';
import { runWithContext, currentContext, setContextValues, logEvent, installConsoleBridge } from './logger.mjs';
import { normalizeRoute, observeRequest, recordConsoleError, renderMetrics } from './metrics.mjs';
import { setSpanAttributes, shutdownTelemetry } from './telemetry.mjs';
import { firebaseConfigured, firebaseProjectId, firebaseOperators, firebaseSignIn, firebaseSendPasswordReset, firebaseSignUp, firebaseSignInWithGoogle, googleSignInEnabled, googleClientId, FirebaseAuthError } from './firebase-auth.mjs';
import { userOrgForLogin, userInfoForSession, ownerEmails } from './console-users.mjs';

installConsoleBridge();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUB = path.join(__dirname, '..', 'public');
const PORT = Number(process.env.PORT || 3300);
const TOKEN = process.env.SWARM_TOKEN || '';

const CSP = "default-src 'self'; script-src 'self' https://accounts.google.com/gsi/client; style-src 'self' https://accounts.google.com/gsi/style 'sha256-88QphsXJQwxKP9xXR175ZSMzpaq6Swzj9u3QQ+G2Wig='; img-src 'self' data: https://*.googleusercontent.com; font-src 'self'; connect-src 'self' https://accounts.google.com/gsi/; frame-src https://accounts.google.com/gsi/; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'";
const SEC_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'content-security-policy': CSP,
};
const json = (res, code, obj) => {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...SEC_HEADERS });
  res.end(JSON.stringify(obj));
};
const body = (req) => new Promise((ok, bad) => {
  let b = '';
  req.on('data', c => {
    b += c;
    if (b.length > 1e6) { const e = new Error('request body too large (1 MB limit)'); e.status = 413; bad(e); }
  });
  req.on('end', () => { try { ok(b ? JSON.parse(b) : {}); } catch (e) { e.status = 400; bad(e); } });
});
const auth = (req) => !TOKEN || req.headers['x-swarm-token'] === TOKEN;

/* a small in-memory limiter for mutating API calls (per key or client IP) */
const raceTimeout = (p, ms, fallback) => Promise.race([
  p,
  new Promise((resolve) => { const t = setTimeout(() => resolve(fallback), ms); t.unref?.(); }),
]);
const RL = new Map();
function rateLimited(who, max, windowMs = 60000) {
  const now = Date.now();
  const cur = RL.get(who);
  if (!cur || now - cur.start > windowMs) { RL.set(who, { start: now, n: 1 }); return false; }
  cur.n += 1;
  return cur.n > max;
}


/* ── the model provider, chosen in Settings ─────────────────────────────── */
// the LLM Brain gateway owns endpoint shaping and the provider /models listing
const normalizeLlmUrl = (u) => String(u || '').trim().replace(/\/+$/, '');
const llmCurrent = async () => {
  let c = {};
  try { c = (await q("select value from settings where key='llm'")).rows[0]?.value || {}; } catch { c = {}; }
  const has = (k) => Object.prototype.hasOwnProperty.call(c, k);
  const url = has('url') ? (c.url || '') : (process.env.SWARM_LLM_URL || '');
  const model = has('model') ? (c.model || '') : (process.env.SWARM_LLM_MODEL || '');
  const key = llmKey();   // environment or secret file only — never the database
  return { name: c.name || '', url, model, key, models: Array.isArray(c.models) ? c.models : [] };
};
const llmView = async (c) => {
  c = c || await llmCurrent();
  const k = c.key || '';
  return { name: c.name || '', url: c.url || '', model: c.model || '', hasKey: Boolean(k), hasUrl: Boolean(c.url),
           models: Array.isArray(c.models) && c.models.length ? c.models : (c.model ? [c.model] : []),
           keyHint: k ? `…${String(k).slice(-4)}` : '' };
};
const applyLlm = (c) => {
  if (c && c.url) process.env.SWARM_LLM_URL = normalizeLlmUrl(c.url); else delete process.env.SWARM_LLM_URL;
  if (c && c.model) process.env.SWARM_LLM_MODEL = c.model;
};

const STRICT = process.env.SWARM_REQUIRE_AUTH === '1' || process.env.NODE_ENV === 'production' || process.env.SWARM_AUTH_MODE === 'required';
// Legacy operator credentials are kept ONLY for HTTP Basic script access; the
// console sign-in page uses Firebase email/password instead of direct compares.
const UI_USER = process.env.SWARM_UI_USER || secret('SWARM_UI_USER') || '';
const UI_PASS = process.env.SWARM_UI_PASS || secret('SWARM_UI_PASS') || '';
const BASIC_ON = Boolean(UI_USER && UI_PASS);
const FIREBASE_ON = firebaseConfigured();
if (STRICT && !FIREBASE_ON) {
  console.error('[swarm] refusing to start: production authentication requires Firebase email sign-in (SWARM_FIREBASE_WEB_API_KEY, SWARM_FIREBASE_PROJECT_ID, SWARM_OPERATOR_EMAILS)');
  process.exit(1);
}
const AUTH_ON = FIREBASE_ON || BASIC_ON;
const COOKIE_NAME = 'healix_session';
const SESSION_HOURS = Number(process.env.SWARM_SESSION_HOURS || 12);
const SESSION_IDLE_MIN = Number(process.env.SWARM_SESSION_IDLE_MIN || 30);
const LOGIN_MAX = Number(process.env.SWARM_LOGIN_MAX_ATTEMPTS || 5);
const LOGIN_WINDOW_MS = Number(process.env.SWARM_LOGIN_WINDOW_MS || 15 * 60 * 1000);

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const safeEqual = (a, b) => {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
};
const basicOk = (req) => {
  if (!BASIC_ON) return false;
  const m = String(req.headers.authorization || '').match(/^Basic\s+(.+)$/);
  if (!m) return false;
  let dec = '';
  try { dec = Buffer.from(m[1], 'base64').toString('utf8'); } catch { return false; }
  const i = dec.indexOf(':');
  if (i < 0) return false;
  return safeEqual(dec.slice(0, i), UI_USER) && safeEqual(dec.slice(i + 1), UI_PASS);
};
const cookieOf = (req) => {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) {
      const k = part.slice(0, i).trim();
      try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { out[k] = part.slice(i + 1).trim(); }
    }
  }
  return out;
};
const cookieHeader = (req, value, maxAge) => {
  const secure = Boolean(req.socket.encrypted) || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https'
    || process.env.SWARM_COOKIE_SECURE === '1' || (process.env.NODE_ENV === 'production' && process.env.SWARM_COOKIE_SECURE !== '0');
  return `${COOKIE_NAME}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
};
async function getSession(req) {
  const token = cookieOf(req)[COOKIE_NAME];
  if (!token) return null;
  try {
    const idleCutoff = new Date(Date.now() - SESSION_IDLE_MIN * 60000);
    const row = (await q(`select * from sessions where token_hash=$1 and revoked_at is null
                          and expires_at > now() and last_seen_at > $2`, [sha256(token), idleCutoff])).rows[0];
    if (!row) return null;
    await q('update sessions set last_seen_at=now() where id=$1', [row.id]).catch(() => {});
    return row;
  } catch { return null; }
}
async function createSession({ user, orgId, req }) {
  const token = crypto.randomBytes(32).toString('base64url');
  const csrf = crypto.randomBytes(18).toString('hex');
  const r = await q(`insert into sessions(token_hash,user_name,csrf_token,org_id,expires_at,ip,user_agent)
                     values ($1,$2,$3,$4, now() + ($5::int * interval '1 hour'), $6,$7) returning id, expires_at`,
    [sha256(token), user, csrf, orgId, SESSION_HOURS, req.socket.remoteAddress || null, String(req.headers['user-agent'] || '').slice(0, 200)]);
  return { token, csrf, id: r.rows[0].id, expiresAt: r.rows[0].expires_at };
}
const LOGIN_RL = new Map();
function loginBlocked(keys) {
  const now = Date.now();
  for (const k of keys) {
    const b = LOGIN_RL.get(k);
    if (b && now - b.start < LOGIN_WINDOW_MS && b.n >= LOGIN_MAX) {
      return { blocked: true, retryAfter: Math.ceil((LOGIN_WINDOW_MS - (now - b.start)) / 1000) };
    }
  }
  return { blocked: false };
}
function loginFail(keys) {
  const now = Date.now();
  for (const k of keys) {
    const b = LOGIN_RL.get(k);
    if (!b || now - b.start >= LOGIN_WINDOW_MS) LOGIN_RL.set(k, { start: now, n: 1 });
    else b.n += 1;
  }
}
function loginClear(keys) { for (const k of keys) LOGIN_RL.delete(k); }
async function auditEvent({ orgId = null, actor = 'operator', action, detail = {} }) {
  try {
    await q(`insert into console_audit(org_id,actor,action,detail) values ($1,$2,$3,$4)`,
      [orgId, String(actor).slice(0, 80), action, JSON.stringify(detail || {})]);
  } catch (e) { console.error('[audit] failed:', String(e?.message || e).slice(0, 140)); }
}
async function sendFile(res, file, type = 'text/html') {
  const buf = await fs.readFile(file);
  res.writeHead(200, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-cache', ...SEC_HEADERS });
  return res.end(buf);
}

async function handleRequest(req, res) {
  const url = new URL(req.url, 'http://x');
  try {
    // readiness is unauthenticated and must not touch the tenant context: a
    // dead database should answer 503, not a 500 from the org lookup
    if (url.pathname === '/ready') {
      const dbOk = await raceTimeout(q('select 1').then(() => true).catch(() => false), Number(process.env.SWARM_DB_READY_MS || 1500), false);
      const t = await temporalReady();
      const ok = dbOk && t.ok;
      return json(res, ok ? 200 : 503, { ok, database: dbOk, temporal: t.ok, error: t.error || undefined, ts: new Date().toISOString() });
    }
    if (url.pathname === '/api/health') return json(res, 200, { ok: true, service: 'swarm', ts: new Date().toISOString() });
    if ((url.pathname === '/openapi.json' || url.pathname === '/api/openapi.json') && req.method === 'GET') {
      try { return await sendFile(res, path.join(__dirname, '..', 'docs', 'openapi.json'), 'application/json'); }
      catch { return json(res, 404, { error: 'OpenAPI document missing' }); }
    }
    if (url.pathname === '/metrics' && req.method === 'GET') {
      // Prometheus scrape: loopback by default, or bearer token when configured;
      // never exposed through the browser session/API-key auth flow.
      const token = process.env.SWARM_METRICS_TOKEN || '';
      const remote = req.socket.remoteAddress || '';
      const loop = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
      const auth = String(req.headers.authorization || '');
      if (token ? !safeEqual(auth, `Bearer ${token}`) : !loop) return json(res, 403, { error: 'metrics are restricted' });
      try {
        const text = await renderMetrics();
        res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(text);
      } catch (e) { return json(res, 500, { error: 'metrics unavailable' }); }
    }

    // static assets are public so the sign-in page can load its CSS/JS
    if (url.pathname.startsWith('/assets/')) {
      const file = path.resolve(PUB, url.pathname.replace(/^\/+/, ''));
      if (!file.startsWith(PUB + path.sep)) return json(res, 403, { error: 'forbidden' });
      try {
        const type = file.endsWith('.css') ? 'text/css' : file.endsWith('.js') ? 'text/javascript' : file.endsWith('.svg') ? 'image/svg+xml' : file.endsWith('.png') ? 'image/png' : 'application/octet-stream';
        return await sendFile(res, file, type);
      } catch { return json(res, 404, { error: 'not found' }); }
    }

    // sign-in page
    if (url.pathname === '/login' && req.method === 'GET') {
      if (!AUTH_ON) {
        res.writeHead(302, { location: '/', ...SEC_HEADERS });
        return res.end();
      }
      const existing = await getSession(req);
      if (existing) { res.writeHead(302, { location: '/', ...SEC_HEADERS }); return res.end(); }
      if (!FIREBASE_ON) return json(res, 503, { error: 'Firebase sign-in is not configured on this instance' });
      try { return await sendFile(res, path.join(PUB, 'login.html'), 'text/html'); }
      catch { return json(res, 500, { error: 'login page missing' }); }
    }

    // Public Firebase auth configuration for the login page (no secrets: Web API key never exposed).
    if (url.pathname === '/api/auth/config' && req.method === 'GET') {
      return json(res, 200, {
        provider: 'firebase', googleEnabled: FIREBASE_ON && googleSignInEnabled(),
        googleClientId: googleSignInEnabled() ? googleClientId() : '',
      });
    }

    // Firebase email/password sign-in + password reset + sign-up + Google — the only unauthenticated writes
    if (url.pathname === '/api/auth/register' && req.method === 'POST') {
      if (!FIREBASE_ON) return json(res, 503, { error: 'Firebase sign-in is not configured on this instance' });
      let b;
      try { b = await body(req); } catch (e) { return json(res, e.status || 400, { error: String(e.message || e) }); }
      const email = String(b.email || '').trim();
      const name = String(b.name || '').trim();
      const password = String(b.password || '');
      const ipKey = `signup-ip:${req.socket.remoteAddress || '?'}`;
      const userKey = `signup-user:${email.toLowerCase()}`;
      const blocked = loginBlocked([ipKey, userKey]);
      if (blocked.blocked) {
        res.setHeader('retry-after', String(blocked.retryAfter));
        return json(res, 429, { error: 'too many sign-up attempts — try again later', code: 'RATE_LIMITED' });
      }
      loginFail([ipKey, userKey]);
      try {
        const created = await firebaseSignUp(name, email, password);
        await auditEvent({ actor: created.email, action: 'account-created', detail: { ip: req.socket.remoteAddress || null, provider: 'firebase', firebase_uid: created.uid, verification_sent: created.verificationSent } });
        return json(res, 201, {
          ok: true, email: created.email, verificationSent: created.verificationSent,
          message: created.verificationSent
            ? 'Account created. Check your inbox for a verification link, then sign in.'
            : 'Account created. Verify your email in Firebase, then sign in.',
        });
      } catch (e) {
        const fe = e instanceof FirebaseAuthError ? e
          : new FirebaseAuthError('AUTH_PROVIDER_UNAVAILABLE', 'Account creation is temporarily unavailable. Try again shortly.', 503, { auditReason: 'unexpected_error' });
        await auditEvent({ actor: email.slice(0, 60) || 'unknown', action: fe.code === 'NOT_AUTHORISED' ? 'signup-denied' : 'signup-failed', detail: { ip: req.socket.remoteAddress || null, provider: 'firebase', reason: fe.auditReason, provider_code: fe.providerCode || undefined } });
        if (fe.retryAfter) res.setHeader('retry-after', String(fe.retryAfter));
        return json(res, fe.status || 400, { error: fe.message, code: fe.code });
      }
    }

    if (url.pathname === '/api/auth/google' && req.method === 'POST') {
      if (!FIREBASE_ON) return json(res, 503, { error: 'Firebase sign-in is not configured on this instance' });
      let b;
      try { b = await body(req); } catch (e) { return json(res, e.status || 400, { error: String(e.message || e) }); }
      const idToken = String(b.id_token || '');
      const accessToken = String(b.access_token || '');
      const ipKey = `google-ip:${req.socket.remoteAddress || '?'}`;
      const blocked = loginBlocked([ipKey]);
      if (blocked.blocked) {
        res.setHeader('retry-after', String(blocked.retryAfter));
        return json(res, 429, { error: 'too many sign-in attempts — try again later', code: 'RATE_LIMITED' });
      }
      try {
        const fbUser = await firebaseSignInWithGoogle({ id_token: idToken, access_token: accessToken });
        loginClear([ipKey]);
        const identity = await userOrgForLogin(fbUser.email, fbUser.displayName);
        const org = identity.org;
        const sess = await createSession({ user: fbUser.email, orgId: org?.id || null, req });
        await auditEvent({ orgId: org?.id || null, actor: fbUser.email, action: 'login', detail: { ip: req.socket.remoteAddress || null, provider: 'google', firebase_uid: fbUser.uid, role: identity.role } });
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
          'set-cookie': cookieHeader(req, sess.token, SESSION_HOURS * 3600), ...SEC_HEADERS,
        });
        return res.end(JSON.stringify({ ok: true, user: fbUser.email, csrfToken: sess.csrf, expiresAt: sess.expiresAt, provider: 'google', org: org ? { id: org.id, slug: org.slug, name: org.name } : null, role: identity.role }));
      } catch (e) {
        const fe = e instanceof FirebaseAuthError ? e
          : new FirebaseAuthError('AUTH_PROVIDER_UNAVAILABLE', 'Sign-in service is temporarily unavailable. Try again shortly.', 503, { auditReason: 'unexpected_error' });
        loginFail([ipKey]);
        const denied = fe.code === 'NOT_AUTHORISED' || fe.code === 'EMAIL_NOT_VERIFIED';
        await auditEvent({ actor: 'google', action: denied ? 'login-denied' : 'login-failed', detail: { ip: req.socket.remoteAddress || null, provider: 'google', reason: fe.auditReason, provider_code: fe.providerCode || undefined } });
        if (fe.retryAfter) res.setHeader('retry-after', String(fe.retryAfter));
        return json(res, fe.status || 401, { error: fe.message, code: fe.code });
      }
    }

    if (url.pathname === '/api/auth/login' && req.method === 'POST') {
      if (!FIREBASE_ON) return json(res, 503, { error: 'Firebase sign-in is not configured on this instance' });
      let b;
      try { b = await body(req); } catch (e) { return json(res, e.status || 400, { error: String(e.message || e) }); }
      const email = String(b.email || '').trim();
      const password = String(b.password || '');
      const ipKey = `ip:${req.socket.remoteAddress || '?'}`;
      const userKey = `user:${email.toLowerCase()}`;
      const blocked = loginBlocked([ipKey, userKey]);
      if (blocked.blocked) {
        res.setHeader('retry-after', String(blocked.retryAfter));
        return json(res, 429, { error: 'too many sign-in attempts — try again later', code: 'RATE_LIMITED' });
      }
      try {
        const fbUser = await firebaseSignIn(email, password);
        loginClear([ipKey, userKey]);
        const identity = await userOrgForLogin(fbUser.email, fbUser.displayName);
        const org = identity.org;
        const sess = await createSession({ user: fbUser.email, orgId: org?.id || null, req });
        await auditEvent({ orgId: org?.id || null, actor: fbUser.email, action: 'login', detail: { ip: req.socket.remoteAddress || null, provider: 'firebase', firebase_uid: fbUser.uid, role: identity.role } });
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
          'set-cookie': cookieHeader(req, sess.token, SESSION_HOURS * 3600), ...SEC_HEADERS,
        });
        return res.end(JSON.stringify({ ok: true, user: fbUser.email, csrfToken: sess.csrf, expiresAt: sess.expiresAt, provider: 'firebase', org: org ? { id: org.id, slug: org.slug, name: org.name } : null, role: identity.role }));
      } catch (e) {
        const fe = e instanceof FirebaseAuthError ? e
          : new FirebaseAuthError('AUTH_PROVIDER_UNAVAILABLE', 'Sign-in service is temporarily unavailable. Try again shortly.', 503, { auditReason: 'unexpected_error' });
        loginFail([ipKey, userKey]);
        const denied = fe.code === 'NOT_AUTHORISED' || fe.code === 'EMAIL_NOT_VERIFIED';
        await auditEvent({
          actor: email.slice(0, 60) || 'unknown', action: denied ? 'login-denied' : 'login-failed',
          detail: { ip: req.socket.remoteAddress || null, provider: 'firebase', reason: fe.auditReason, provider_code: fe.providerCode || undefined },
        });
        if (fe.retryAfter) res.setHeader('retry-after', String(fe.retryAfter));
        const message = fe.code === 'INVALID_CREDENTIALS' ? 'invalid credentials' : fe.message;
        return json(res, fe.status || 401, { error: message, code: fe.code });
      }
    }

    // Password reset request via Firebase; always generic for unknown accounts.
    if (url.pathname === '/api/auth/forgot-password' && req.method === 'POST') {
      if (!FIREBASE_ON) return json(res, 503, { error: 'Firebase sign-in is not configured on this instance' });
      let b;
      try { b = await body(req); } catch (e) { return json(res, e.status || 400, { error: String(e.message || e) }); }
      const email = String(b.email || '').trim();
      const ipKey = `reset-ip:${req.socket.remoteAddress || '?'}`;
      const userKey = `reset-user:${email.toLowerCase()}`;
      const blocked = loginBlocked([ipKey, userKey]);
      if (blocked.blocked) {
        res.setHeader('retry-after', String(blocked.retryAfter));
        return json(res, 429, { error: 'too many reset attempts — try again later', code: 'RATE_LIMITED' });
      }
      // Count every request; reset counters are not cleared on success to bound abuse.
      loginFail([ipKey, userKey]);
      try {
        await firebaseSendPasswordReset(email);
        await auditEvent({ actor: email.slice(0, 60) || 'unknown', action: 'password-reset-requested', detail: { ip: req.socket.remoteAddress || null, provider: 'firebase' } });
        return json(res, 200, { ok: true, message: 'If an account exists for that email, a password reset link has been sent.' });
      } catch (e) {
        const fe = e instanceof FirebaseAuthError ? e
          : new FirebaseAuthError('AUTH_PROVIDER_UNAVAILABLE', 'Password reset is temporarily unavailable. Try again shortly.', 503, { auditReason: 'unexpected_error' });
        await auditEvent({ actor: email.slice(0, 60) || 'unknown', action: 'password-reset-failed', detail: { ip: req.socket.remoteAddress || null, provider: 'firebase', reason: fe.auditReason, provider_code: fe.providerCode || undefined } });
        if (fe.retryAfter) res.setHeader('retry-after', String(fe.retryAfter));
        return json(res, fe.status || 400, { error: fe.message, code: fe.code });
      }
    }

    // resolve caller: API key beats cookie; otherwise session, or open local mode
    const authorization = String(req.headers.authorization || '');
    const hasBearer = /^Bearer\s+/i.test(authorization);
    const hasBasic = /^Basic\s+/i.test(authorization);
    let session = null, ctx = null;
    if (hasBearer) {
      ctx = await contextFor(req);
      if (ctx.via === 'invalid') return json(res, 401, { error: 'invalid API key' });
    } else if (hasBasic) {
      // operator scripts may still use HTTP Basic when UI credentials are configured;
      // browsers without credentials are redirected/sent to the sign-in flow
      if (AUTH_ON && basicOk(req)) {
        const org = await defaultOrg().catch(() => null);
        ctx = { org, key: null, via: 'basic' };
      }
    } else {
      session = await getSession(req);
      if (session) {
        let org = null;
        if (session.org_id) {
          org = (await q('select * from orgs where id=$1', [session.org_id]).catch(() => ({ rows: [] }))).rows[0] || null;
        }
        if (!org) org = await defaultOrg().catch(() => null);
        ctx = { org, key: null, via: 'session', session, csrf: session.csrf_token };
      } else if (!AUTH_ON) {
        ctx = await contextFor(req);
      }
    }

    if (url.pathname === '/api/session' && req.method === 'GET') {
      if (session) {
        const info = await userInfoForSession(session.user_name, session.org_id).catch(() => ({ org: null, role: null }));
        return json(res, 200, { authenticated: true, user: session.user_name, csrfToken: session.csrf_token, org: info.org, role: info.role });
      }
      if (!AUTH_ON) {
        const org = await defaultOrg().catch(() => null);
        return json(res, 200, { authenticated: true, user: 'local', dev: true, csrfToken: 'dev', org: org ? { id: org.id, slug: org.slug, name: org.name } : null, role: 'owner' });
      }
      return json(res, 200, { authenticated: false });
    }

    // unauthenticated browser requests go to sign-in; API requests get 401
    if (!ctx) {
      if (url.pathname.startsWith('/api/')) return json(res, 401, { error: 'authentication required' });
      const next = encodeURIComponent(url.pathname + url.search);
      res.writeHead(302, { location: `/login?next=${next}`, ...SEC_HEADERS });
      return res.end();
    }

    // CSRF on every console-session mutation
    if (AUTH_ON && ctx.via === 'session' && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      const got = String(req.headers['x-csrf-token'] || '');
      if (!got || !safeEqual(got, session.csrf_token)) return json(res, 403, { error: 'CSRF token missing or invalid' });
    }

    const orgId = ctx.org?.id || null;
    const actor = session?.user_name || ctx.key?.name || 'local';
    const incidentMatch = url.pathname.match(/^\/api\/(?:incidents|thread)\/([0-9a-f-]{36})/i);
    setContextValues({ org_id: orgId ? String(orgId).slice(0, 40) : null, incident_id: incidentMatch ? incidentMatch[1] : null, actor: String(actor).slice(0, 60) });
    setSpanAttributes({ 'healix.org_id': orgId || '', 'healix.incident_id': incidentMatch ? incidentMatch[1] : '', 'healix.request_id': currentContext().request_id || '', 'healix.via': ctx.via, 'healix.actor': actor });
    const scope = (need) => {
      if (ctx.via === 'default' || ctx.via === 'session' || ctx.via === 'basic') return true;   // console operator / local dev / basic operator
      return can(ctx.key, need);
    };
    if (req.method !== 'GET' && req.method !== 'HEAD' && url.pathname.startsWith('/api/') &&
        rateLimited(ctx.key?.id || `ip:${req.socket.remoteAddress || '?'}`, Number(process.env.SWARM_RATE_WRITE_PER_MIN || 600))) {
      return json(res, 429, { error: 'rate limit exceeded — try again shortly' });
    }

    if (url.pathname === '/api/auth/logout' && req.method === 'POST') {
      if (session) {
        await q('update sessions set revoked_at=now() where id=$1', [session.id]).catch(() => {});
        await auditEvent({ orgId, actor, action: 'logout', detail: {} });
      }
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
        'set-cookie': cookieHeader(req, '', 0), ...SEC_HEADERS,
      });
      return res.end(JSON.stringify({ ok: true }));
    }

    const incidentInOrg = async (id) => (await q(
      `select i.id from incidents i join subjects s on s.id=i.subject_id where i.id=$1 and s.org_id=$2`,
      [id, orgId])).rows[0];
    const enqueueTaskWorkflow = (taskId) => {
      if (!temporalEnabled()) return;
      startTaskWorkflow(taskId).catch((e) => console.error('[temporal] task workflow start failed:', e?.message || e));
    };
    if (url.pathname === '/api/schedules' && req.method === 'GET') {
      if (!scope('read')) return json(res, 403, { error: 'read scope required' });
      try { return json(res, 200, { schedules: await scheduleStates() }); }
      catch (e) { return json(res, 503, { error: 'Temporal unavailable: ' + String(e?.message || e) }); }
    }

    if (url.pathname === '/api/stats') {
      const [inc, sub, dep, run, lv, ap] = await Promise.all([
        q(`select count(*) filter (where i.status in ('open','diagnosing','patching','verifying','staged')) as open,
                  count(*) filter (where i.status='resolved') as resolved,
                  count(*) filter (where i.severity='high' and i.status <> 'resolved') as high
             from incidents i join subjects s on s.id=i.subject_id where s.org_id=$1`, [orgId]),
        q(`select count(*) as total, count(*) filter (where enabled) as on from subjects where org_id=$1`, [orgId]),
        q(`select count(*) as total, count(*) filter (where d.status='deployed' and d.env='staging') as staged
             from deployments d join subjects s on s.id=d.subject_id where s.org_id=$1`, [orgId]),
        q(`select coalesce(sum(r.cost_usd),0) as cost, count(*) as runs
             from runs r join incidents i on i.id=r.incident_id join subjects s on s.id=i.subject_id where s.org_id=$1`, [orgId]),
        q(`select i.level, count(*) filter (where i.status <> 'resolved')::int as open, count(*)::int as total
             from incidents i join subjects s on s.id=i.subject_id where s.org_id=$1 group by i.level order by i.level`, [orgId]),
        q(`select count(*)::int as pending from approvals where status = 'pending' and org_id=$1`, [orgId]),
      ]);
      return json(res, 200, { incidents: inc.rows[0], subjects: sub.rows[0], deployments: dep.rows[0], runs: run.rows[0],
                              levels: lv.rows, approvals_pending: ap.rows[0]?.pending || 0 });
    }

    if (url.pathname === '/api/subjects' && req.method !== 'POST') {
      const rows = (await q(`
        select s.*,
          (select json_build_object('latency_ms', value) from slo_samples
            where subject_id=s.id and metric='latency_ms' order by at desc limit 1) as last_latency,
          (select count(*) from incidents i where i.subject_id=s.id and i.status <> 'resolved') as open_incidents,
          (select json_agg(x order by x.label) from (
             select l.label,
                    round((select value from slo_samples u
                            where u.subject_id=s.id and u.metric='latency_ms' and u.label=l.label
                            order by u.at desc limit 1))::int as ms,
                    (select value from slo_samples u
                      where u.subject_id=s.id and u.metric='up' and u.label=l.label
                      order by u.at desc limit 1) as up
               from (select distinct label from slo_samples
                      where subject_id=s.id and metric='latency_ms' and label is not null) l) x) as checks,
          (select count(*) from log_signatures g where g.subject_id=s.id
             and g.last_seen > now() - interval '15 minutes') as signatures
        from subjects s where s.org_id=$1 order by s.name`, [orgId])).rows;
      return json(res, 200, { subjects: rows });
    }

    if (url.pathname === '/api/metrics') {
      const slug = url.searchParams.get('subject');
      const target = Number(process.env.SWARM_SLO_TARGET || 0.999);
      const rows = (await q(`
        with s as (select id, slug, name from subjects where org_id=$3 and ($2::text is null or slug = $2)),
        lat as (
          select subject_id,
            percentile_cont(0.5) within group (order by value) filter (where at > now() - interval '1 hour') as p50_1h,
            percentile_cont(0.95) within group (order by value) filter (where at > now() - interval '1 hour') as p95_1h,
            percentile_cont(0.95) within group (order by value) filter (where at > now() - interval '24 hours') as p95_24h
          from slo_samples where metric='latency_ms' group by subject_id),
        up as (
          select subject_id,
            avg(value) filter (where at > now() - interval '5 minutes')  as up_5m,
            avg(value) filter (where at > now() - interval '1 hour')     as up_1h
          from slo_samples where metric='up' group by subject_id)
        select s.slug, s.name,
          round(coalesce(lat.p50_1h,0))::int as p50_1h_ms,
          round(coalesce(lat.p95_1h,0))::int as p95_1h_ms,
          round(coalesce(lat.p95_24h,0))::int as p95_24h_ms,
          round(coalesce((1-up.up_5m)*100,0)::numeric,2) as error_rate_5m,
          round(coalesce((1-up.up_1h)*100,0)::numeric,2) as error_rate_1h,
          round(coalesce(((1-up.up_1h) / nullif(1-$1::numeric,0)),0)::numeric,2) as burn,
          (select count(*) from incidents i where i.subject_id=s.id and i.status <> 'resolved') as open
        from s left join lat on lat.subject_id=s.id left join up on up.subject_id=s.id
        order by s.name`, [target, slug || null, orgId])).rows;
      return json(res, 200, { target, subjects: rows });
    }

    if (url.pathname === '/api/signals') {
      const slug = url.searchParams.get('subject');
      const rows = (await q(`
        select g.signature, g.level, g.count, g.first_seen, g.last_seen, g.normalised, s.slug
          from log_signatures g join subjects s on s.id=g.subject_id
         where s.org_id=$2 ${slug ? 'and s.slug=$1' : ''}
         order by g.last_seen desc limit 40`, slug ? [slug, orgId] : [null, orgId])).rows;
      return json(res, 200, { signals: rows });
    }

    if (url.pathname === '/api/notifications') {
      const rows = (await q(`select n.*, left(i.title,70) as title from notifications n
                              left join incidents i on i.id=n.incident_id
                              left join subjects s on s.id=i.subject_id
                              where s.org_id=$1
                              order by n.at desc limit 30`, [orgId])).rows;
      return json(res, 200, { notifications: rows });
    }

    if (url.pathname === '/api/incidents') {
      const status = url.searchParams.get('status');
      const rows = (await q(
        `select i.*, s.slug, s.name as subject, 
                (select count(*) from incident_steps st where st.incident_id=i.id) as steps
           from incidents i join subjects s on s.id=i.subject_id
          where s.org_id=$${status ? 2 : 1} and ${status ? 'i.status=$1' : "i.status <> 'resolved'"}
          order by (i.severity='high') desc, i.last_seen desc limit 100`,
        status ? [status, orgId] : [orgId])).rows;
      return json(res, 200, { incidents: rows });
    }

    const m = url.pathname.match(/^\/api\/incidents\/([0-9a-f-]{36})$/);
    if (m) {
      const inc = (await q(`select i.*, s.slug, s.name as subject, s.repo_path
                              from incidents i join subjects s on s.id=i.subject_id
                             where i.id=$1 and s.org_id=$2`, [m[1], orgId])).rows[0];
      if (!inc) return json(res, 404, { error: 'no such incident' });
      const steps = (await q(`select * from incident_steps where incident_id=$1 order by created_at`, [m[1]])).rows;
      const related = (await q(`select id, title, kind, status, occurrences, last_seen
                                  from incidents where subject_id=$1 and id <> $2
                                  order by last_seen desc limit 5`, [inc.subject_id, m[1]])).rows;
      return json(res, 200, { incident: inc, steps, related });
    }

    if (url.pathname === '/api/probe' && req.method === 'POST') {
      if (!auth(req)) return json(res, 401, { error: 'token required' });
      if (!scope('write')) return json(res, 403, { error: 'write scope required' });
      const out = await probeAll('manual', orgId);
      return json(res, 200, { probed: out });
    }

    if (url.pathname === '/api/logs/scan' && req.method === 'POST') {
      if (!auth(req)) return json(res, 401, { error: 'token required' });
      if (!scope('write')) return json(res, 403, { error: 'write scope required' });
      const scanned = await scanLogs(orgId);
      const settled = await settleLogIncidents(orgId);
      return json(res, 200, { scanned, settled });
    }

    const dm = url.pathname.match(/^\/api\/incidents\/([0-9a-f-]{36})\/diagnose$/);
    if (dm && req.method === 'POST') {
      if (!auth(req)) return json(res, 401, { error: 'token required' });
      if (!scope('write')) return json(res, 403, { error: 'write scope required' });
      if (!(await incidentInOrg(dm[1]))) return json(res, 404, { error: 'no such incident' });
      const hypothesis = await diagnose(dm[1]);
      return json(res, 200, { hypothesis });
    }

    const pm = url.pathname.match(/^\/api\/incidents\/([0-9a-f-]{36})\/patch$/);
    if (pm && req.method === 'POST') {
      if (!auth(req)) return json(res, 401, { error: 'token required' });
      if (!scope('write')) return json(res, 403, { error: 'write scope required' });
      if (!(await incidentInOrg(pm[1]))) return json(res, 404, { error: 'no such incident' });
      const out = await patchIncident(pm[1]);
      return json(res, 200, out);
    }

    const tl = url.pathname.match(/^\/api\/incidents\/([0-9a-f-]{36})\/timeline$/);
    if (tl) {
      const inc = (await q(`select i.*, s.slug, s.name as subject_name, s.tier as subject_tier, s.repo
                              from incidents i join subjects s on s.id=i.subject_id
                             where i.id=$1 and s.org_id=$2`, [tl[1], orgId])).rows[0];
      if (!inc) return json(res, 404, { error: 'no such incident' });
      const [steps, calls, deps, runs] = await Promise.all([
        q(`select id, agent, action, summary, payload, created_at from incident_steps
            where incident_id=$1 order by created_at, id`, [tl[1]]),
        q(`select id, agent, provider, model, prompt, response, tokens_in, tokens_out,
                  reasoning_tokens, ms, ok, error, at
             from llm_calls where incident_id=$1 order by at`, [tl[1]]),
        q(`select id, sha, branch, env, status, health_ms, canary, error, rolled_back, started_at, finished_at
             from deployments where incident_id=$1 order by started_at`, [tl[1]]),
        q(`select agent, action, count(*) n, coalesce(sum(ms),0) ms,
                  coalesce(sum(tokens_in),0) t_in, coalesce(sum(tokens_out),0) t_out,
                  coalesce(sum(reasoning_tokens),0) t_reason, coalesce(sum(cost_usd),0) cost
             from runs where incident_id=$1 group by agent, action order by 1`, [tl[1]]),
      ]);
      const totals = {
        tokens_in: calls.rows.reduce((a, r) => a + Number(r.tokens_in || 0), 0),
        tokens_out: calls.rows.reduce((a, r) => a + Number(r.tokens_out || 0), 0),
        reasoning: calls.rows.reduce((a, r) => a + Number(r.reasoning_tokens || 0), 0),
        agent_ms: runs.rows.reduce((a, r) => a + Number(r.ms || 0), 0),
        calls: calls.rows.length,
        steps: steps.rows.length,
      };
      return json(res, 200, {
        incident: inc, steps: steps.rows, calls: calls.rows,
        deployments: deps.rows, runs: runs.rows, totals,
      });
    }

    if (url.pathname === '/api/incidents') {
      const since = url.searchParams.get('since');
      if (since) { /* noop, kept for compatibility */ }
    }

    if (url.pathname === '/api/symbols') {
      const slug = url.searchParams.get('subject');
      const term = (url.searchParams.get('q') || '').trim();
      const rows = (await q(`
        select sy.name, sy.kind, sy.file, sy.line, sy.route
          from symbols sy join subjects s on s.id=sy.subject_id
         where s.org_id=$3 and ($1::text is null or s.slug=$1)
           and ($2 = '' or sy.name ilike '%'||$2||'%' or sy.file ilike '%'||$2||'%')
         order by sy.name limit 60`, [slug || null, term, orgId])).rows;
      return json(res, 200, { symbols: rows });
    }

    if (url.pathname === '/api/index') {
      if (req.method !== 'POST') return json(res, 405, { error: 'use POST' });
      if (!auth(req)) return json(res, 401, { error: 'token required' });
      const slug = url.searchParams.get('subject');
      const subs = (await q(`select * from subjects where org_id=$2 and ($1::text is null or slug=$1) and coalesce(repo_path,'') <> ''`, [slug || null, orgId])).rows;
      const runs = [];
      for (const s of subs) runs.push({ subject: s.slug, ...(await reindex(s)) });
      return json(res, 200, { indexed: runs });
    }

    if (url.pathname === '/api/index/runs') {
      const rows = (await q(`select r.*, s.slug from index_runs r join subjects s on s.id=r.subject_id where s.org_id=$1 order by at desc limit 10`, [orgId])).rows;
      return json(res, 200, { runs: rows });
    }

    const wf = url.pathname.match(/^\/api\/incidents\/([0-9a-f-]{36})\/workflow$/);
    if (wf && req.method === 'GET') {
      if (!(await incidentInOrg(wf[1]))) return json(res, 404, { error: 'no such incident' });
      try {
        const st = await getIncidentWorkflowState(wf[1]);
        if (!st) return json(res, 404, { error: 'no workflow for this incident' });
        return json(res, 200, st);
      } catch (e) {
        return json(res, 503, { error: 'Temporal unavailable: ' + String(e?.message || e) });
      }
    }

    const om = url.pathname.match(/^\/api\/incidents\/([0-9a-f-]{36})\/orchestrate$/);
    if (om && req.method === 'POST') {
      if (!auth(req)) return json(res, 401, { error: 'token required' });
      if (!scope('write')) return json(res, 403, { error: 'write scope required' });
      if (!(await incidentInOrg(om[1]))) return json(res, 404, { error: 'no such incident' });
      const mode = orchestrationMode();
      if (mode === 'workflow') {
        try {
          const started = await startIncidentWorkflow(om[1]);
          return json(res, 202, { status: started.existing ? 'running' : 'started', mode, workflowId: started.workflowId, runId: started.runId || null });
        } catch (e) {
          return json(res, 503, { error: 'Temporal unavailable: ' + String(e?.message || e) });
        }
      }
      const out = await runIncident(om[1]);
      return json(res, 200, { ...out, mode });
    }

    const plm = url.pathname.match(/^\/api\/incidents\/([0-9a-f-]{36})\/plan$/);
    if (plm && req.method === 'POST') {
      if (!auth(req)) return json(res, 401, { error: 'token required' });
      if (!(await incidentInOrg(plm[1]))) return json(res, 404, { error: 'no such incident' });
      return json(res, 200, { plan: await plan(plm[1]) });
    }

    const skm = url.pathname.match(/^\/api\/skills\/([0-9a-f-]{36})\/(test|activate)$/);
    if (skm && req.method === 'POST') {
      if (!auth(req)) return json(res, 401, { error: 'token required' });
      if (!scope('write')) return json(res, 403, { error: 'write scope required' });
      const { testSkill, activateSkill } = await import('./skills.mjs');
      const out = skm[2] === 'test' ? await testSkill(skm[1]) : await activateSkill(skm[1], { by: 'api' });
      return json(res, 200, out);
    }

    if (url.pathname === '/api/swarm') {
      return json(res, 200, await swarmView());
    }

    if (url.pathname === '/api/outcome' && req.method === 'POST') {
      if (!auth(req)) return json(res, 401, { error: 'token required' });
      const b = await body(req);
      const out = await recordOutcome(b.agent, { correct: Boolean(b.correct), incidentId: b.incident || null, note: b.note || null });
      return json(res, 200, out);
    }

    // ── what is happening, in one list ─────────────────────────
    if (url.pathname === '/api/updates') {
      const [inc, tsk, dep, prs] = await Promise.all([
        q(`select i.id, i.title, i.severity, i.status, i.first_seen at from incidents i join subjects s on s.id=i.subject_id where s.org_id=$1 order by i.first_seen desc limit 6`, [orgId]),
        q(`select id, title, agent, status, updated_at at from tasks where org_id=$1 and status in ('done','doing') order by updated_at desc limit 6`, [orgId]),
        q(`select d.id, d.sha, d.status, d.started_at at from deployments d join subjects s on s.id=d.subject_id where s.org_id=$1 order by d.started_at desc limit 4`, [orgId]),
        q(`select i.id, i.title, i.pr_number, i.first_seen at from incidents i join subjects s on s.id=i.subject_id where s.org_id=$1 and i.pr_number is not null order by i.first_seen desc limit 4`, [orgId]),
      ]);
      const items = [
        ...inc.rows.map(r => ({ kind: r.status === 'resolved' ? 'fixed' : 'problem', at: r.at,
          text: r.title, href: `/incident?id=${r.id}` })),
        ...tsk.rows.map(r => ({ kind: r.status === 'done' ? 'done' : 'working', at: r.at,
          text: `${r.agent} ${r.status === 'done' ? 'finished' : 'is working on'}: ${r.title}`, href: `/task?id=${r.id}` })),
        ...prs.rows.map(r => ({ kind: 'review', at: r.at, text: `A fix is waiting for review: ${r.title}`,
          href: `/incident?id=${r.id}` })),
        ...dep.rows.map(r => ({ kind: 'release', at: r.at, text: `Release ${(r.sha || '').slice(0, 7)} — ${r.status}`,
          href: '/staging' })),
      ].sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 12);
      return json(res, 200, { notifications: items });
    }

    // ── a project's repository, read properly ──────────────────
    if (url.pathname === '/api/github/project') {
      const slug = url.searchParams.get('slug');
      const subj = (await q('select * from subjects where slug=$1 and org_id=$2', [slug, orgId])).rows[0];
      if (!subj?.repo) return json(res, 200, { repo: null, issues: [], pulls: [], commits: [] });
      const token = githubToken();
      if (!token) return json(res, 400, { error: 'no GitHub token configured' });
      const gh = async (path) => {
        const r = await fetch(`https://api.github.com/repos/${subj.repo}${path}`,
          { headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'orilee-swarms' } });
        return r.ok ? r.json() : [];
      };
      const [repo, issues, pulls, commits] = await Promise.all([
        gh(''), gh('/issues?state=open&per_page=8'),
        gh('/pulls?state=all&per_page=8'), gh('/commits?per_page=6'),
      ]);
      return json(res, 200, {
        repo: { full_name: repo.full_name, default_branch: repo.default_branch, stars: repo.stargazers_count,
                open_issues: repo.open_issues_count, pushed_at: repo.pushed_at, private: repo.private },
        issues: (issues || []).filter(i => !i.pull_request).map(i => ({ number: i.number, title: i.title, url: i.html_url, at: i.created_at })),
        pulls: (pulls || []).map(p => ({ number: p.number, title: p.title, url: p.html_url, state: p.state, at: p.created_at })),
        commits: (commits || []).map(c => ({ sha: c.sha.slice(0, 7), message: c.commit.message.split('\n')[0], at: c.commit.author.date, author: c.commit.author.name })),
      });
    }

    // ── GitHub: bring other projects in ────────────────────────
    if (url.pathname === '/api/github/repos') {
      const token = githubToken();
      if (!token) return json(res, 400, { error: 'no GitHub token configured' });
      const q_ = url.searchParams.get('q');
      const r = await fetch(q_
        ? `https://api.github.com/search/repositories?q=${encodeURIComponent(q_)}&per_page=20`
        : `https://api.github.com/user/repos?per_page=50&sort=updated`,
        { headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'orilee-swarms' } });
      const j = await r.json();
      const repos = (j.items || j || []).map(x => ({ full_name: x.full_name, private: x.private,
        pushed_at: x.pushed_at, description: x.description, default_branch: x.default_branch }));
      return json(res, 200, { repos });
    }

    if (url.pathname === '/api/projects/connect' && req.method === 'POST') {
      if (!scope('write')) return json(res, 403, { error: 'write scope required' });
      const b = await body(req);
      const repo = String(b.repo || '').trim();
      if (repo && !/^[\w.-]+\/[\w.-]+$/.test(repo)) return json(res, 400, { error: 'use owner/name' });
      const slug = String(b.slug || (repo ? repo.split('/')[1] : '') || b.name || '')
        .toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
      if (!slug) return json(res, 400, { error: 'a name or a repository is required' });
      const name = String(b.name || (repo ? repo.split('/')[1] : slug));
      const health = String(b.health_url || '').trim();
      const expect = Number(b.expect_status || 200);
      const marker = String(b.marker || '').trim() || null;
      const logHint = String(b.log_hint || '').trim() || null;
      const deploy = b.deploy && typeof b.deploy === 'object' ? b.deploy : null;

      /* a project is only connected once it answers, so probe it now */
      let probe = null;
      if (health) {
        const t0 = Date.now();
        try {
          const r = await fetch(health, { redirect: 'manual', signal: AbortSignal.timeout(6000) });
          const text = (await r.text()).slice(0, 65536);
          probe = { status: r.status, ms: Date.now() - t0,
            ok: r.status === expect && (!marker || text.toLowerCase().includes(marker.toLowerCase())) };
        } catch (e) { probe = { status: 0, ok: false, error: String((e && e.message) || e) }; }
      }

      const exists = (await q('select id from subjects where slug=$1 and org_id=$2', [slug, orgId])).rows[0];
      if (exists) {
        await q(`update subjects set repo=coalesce(nullif($2,''), repo), name=$3, enabled=true,
                                        health_url=coalesce(nullif($4,''), health_url), expect_status=$5,
                                        log_hint=coalesce($6, log_hint),
                                        deploy=coalesce($7::jsonb, deploy)
                  where id=$1`,
          [exists.id, repo, name, health, expect, logHint, deploy ? JSON.stringify(deploy) : null]);
      } else {
        await q(`insert into subjects(org_id,slug,name,repo,enabled,tier,health_url,expect_status,log_hint,deploy)
                 values ($1,$2,$3,$4,true,'T2',$5,$6,$7,$8)`,
          [orgId, slug, name, repo, health, expect, logHint, deploy ? JSON.stringify(deploy) : null]);
      }
      const subj = (await q('select * from subjects where slug=$1 and org_id=$2', [slug, orgId])).rows[0];
      return json(res, 200, { project: subj, existed: Boolean(exists), probe });
    }

    // ── the queue: long work in flight ─────────────────────────
    if (url.pathname === '/api/queue') {
      return json(res, 200, await workerStatus());
    }

    if (url.pathname === '/api/messages') {
      const agent = url.searchParams.get('agent');
      const rows = (await q(`select * from agent_messages where org_id=$2 and ($1::text is null or to_agent=$1 or from_agent=$1)
                              order by at desc limit 60`, [agent, orgId])).rows;
      return json(res, 200, { messages: rows });
    }

    if (url.pathname === '/api/messages' && req.method === 'POST') {
      if (!scope('write')) return json(res, 403, { error: 'write scope required' });
      const b = await body(req);
      const r = await q(`insert into agent_messages(org_id,from_agent,to_agent,kind,content) values ($1,$2,$3,$4,$5) returning *`,
        [orgId, b.from || 'Orchestrator', b.to, b.kind || 'note', String(b.content || '').slice(0, 2000)]);
      return json(res, 200, { message: r.rows[0] });
    }

    const tsm = url.pathname.match(/^\/api\/tasks\/(\d+)$/);
    if (tsm) {
      const task = (await q('select * from tasks where id=$1 and org_id=$2', [tsm[1], orgId])).rows[0];
      if (!task) return json(res, 404, { error: 'no such task' });
      const steps = (await q('select * from task_steps where task_id=$1 order by n', [tsm[1]])).rows;
      const children = (await q('select id, agent, title, status from tasks where parent_id=$1 and org_id=$2', [tsm[1], orgId])).rows;
      const messages = (await q('select * from agent_messages where task_id=$1 order by at', [tsm[1]])).rows;
      return json(res, 200, { task, steps, children, messages });
    }

    // staff the swarm: many specialists, each with a narrow remit
    if (url.pathname === '/api/swarm/staff' && req.method === 'POST') {
      if (!scope('write')) return json(res, 403, { error: 'write scope required' });
      const b = await body(req);
      const want = Math.min(Number(b.count || 20), 200);
      const DOMAINS = ['Deploys','Databases','Queues','Caches','Auth','Billing','Search','Email','Mobile','Web','DNS','TLS',
        'Backups','Cron','APIs','Frontend','Analytics','Images','Logs','Rate limits'];
      const VERBS = ['watches','repairs','audits','tunes','guards'];
      let made = 0;
      for (let i = 0; i < want; i++) {
        const d = DOMAINS[i % DOMAINS.length];
        const v = VERBS[Math.floor(i / DOMAINS.length) % VERBS.length];
        const name = `${d} ${v} ${String(i + 1).padStart(2, '0')}`;
        const { created } = await createAgent({
          name, persona: 'Specialist', purpose: `${v[0].toUpperCase() + v.slice(1)} ${d.toLowerCase()} for this system`,
          tools: [d.toLowerCase().replace(/\s+/g, '_')], parent: (await q("select * from agents where name='Orchestrator'")).rows[0] || null,
        }).catch(() => ({ created: false }));
        if (created) made++;
      }
      const total = (await q('select count(*)::int n from agents where retired_at is null')).rows[0].n;
      return json(res, 200, { created: made, total });
    }

    // ── the loop, on demand and on a timer ─────────────────────
    if (url.pathname === '/api/autopilot' && req.method === 'GET') {
      return json(res, 200, autopilotStatus());
    }
    if (url.pathname === '/api/autopilot/run' && req.method === 'POST') {
      if (!scope('write')) return json(res, 403, { error: 'write scope required' });
      const out = await autopilotTick({ dryRun: Boolean((await body(req).catch(() => ({}))).dryRun) });
      return json(res, 200, out);
    }

    // ── tasks: what a person asked an agent to do ──────────────
    if (url.pathname === '/api/tasks') {
      if (req.method === 'POST') {
        if (!scope('write')) return json(res, 403, { error: 'write scope required' });
        const b = await body(req);
        const title = String(b.title || '').trim().slice(0, 300);
        if (!title) return json(res, 400, { error: 'a task needs a title' });
        const agent = String(b.agent || 'Orchestrator');
        const r = await q(`insert into tasks(org_id,agent,title,detail) values ($1,$2,$3,$4) returning *`,
          [orgId, agent, title, b.detail ? String(b.detail).slice(0, 4000) : null]);
        await q(`insert into chats(org_id,agent,role,content) values ($1,$2,'operator',$3)`,
          [orgId, agent, `Task: ${title}${b.detail ? '\n\n' + b.detail : ''}`]).catch(() => {});
        enqueueTaskWorkflow(r.rows[0].id);
        return json(res, 200, { task: r.rows[0] });
      }
      const rows = (await q(
        `select * from tasks where org_id=$2 and ($1::text is null or status=$1) order by
           case status when 'doing' then 0 when 'open' then 1 when 'done' then 2 else 3 end,
           created_at desc limit 200`, [url.searchParams.get('status'), orgId])).rows;
      return json(res, 200, { tasks: rows });
    }

    const tm = url.pathname.match(/^\/api\/tasks\/(\d+)\/status$/);
    if (tm && req.method === 'POST') {
      if (!scope('write')) return json(res, 403, { error: 'write scope required' });
      const b = await body(req);
      const st = String(b.status || 'done');
      if (!['open', 'doing', 'done', 'dropped'].includes(st)) return json(res, 400, { error: 'unknown status' });
      const r = await q(`update tasks set status=$2, updated_at=now() where id=$1 and org_id=$3 returning *`, [tm[1], st, orgId]);
      if (!r.rows[0]) return json(res, 404, { error: 'no such task' });
      return json(res, 200, { task: r.rows[0] });
    }

    // one project, everything attached to it
    if (url.pathname === '/api/project') {
      const slug = url.searchParams.get('slug') || 'orilee';
      const subj = (await q('select * from subjects where slug=$1 and org_id=$2', [slug, orgId])).rows[0];
      if (!subj) return json(res, 404, { error: 'no such project' });
      const [inc, runs, calls, deps, idx, chats, syms, appr] = await Promise.all([
        q(`select i.*, (select count(*) from incident_steps s where s.incident_id=i.id) steps
             from incidents i where i.subject_id=$1 order by i.first_seen desc limit 50`, [subj.id]),
        q(`select r.*, i.title as incident_title from runs r join incidents i on i.id=r.incident_id
             where i.subject_id=$1 order by r.at desc limit 80`, [subj.id]),
        q(`select c.*, i.title as incident_title from llm_calls c join incidents i on i.id=c.incident_id
             where i.subject_id=$1 order by c.at desc limit 50`, [subj.id]),
        q(`select * from deployments where subject_id=$1 order by started_at desc limit 30`, [subj.id]),
        q(`select * from index_runs where subject_id=$1 order by at desc limit 5`, [subj.id]),
        // agent conversations are not per-project
        q(`select * from chats where org_id=$1 order by at desc limit 40`, [orgId]),
        q(`select count(*)::int n, count(distinct file)::int files from symbols where subject_id=$1`, [subj.id]),
        q(`select a.*, i.title as incident_title from approvals a left join incidents i on i.id = a.incident_id
             where a.subject_id=$1 order by (a.status='''pending''') desc, a.created_at desc limit 30`, [subj.id]),
      ]);
      return json(res, 200, {
        subject: subj, incidents: inc.rows, runs: runs.rows, calls: calls.rows,
        deployments: deps.rows, index_runs: idx.rows, chats: chats.rows,
        symbols: syms.rows[0], approvals: appr.rows,
      });
    }

    // what the swarm actually did: steps are actions, with their summary
    if (url.pathname === '/api/executions') {
      const limit = Math.min(Number(url.searchParams.get('limit') || 120), 400);
      const rows = (await q(
        `select s.*, i.title as incident_title, i.status as incident_status, sub.slug as subject
           from incident_steps s join incidents i on i.id=s.incident_id
           join subjects sub on sub.id=i.subject_id
          where sub.org_id=$3 and ($1::text is null or sub.slug=$1)
          order by s.created_at desc limit $2`,
        [url.searchParams.get('subject'), limit, orgId])).rows;
      return json(res, 200, { executions: rows });
    }

    // conversation with an agent, and the record of it
    if (url.pathname === '/api/chats') {
      const agent = url.searchParams.get('agent');
      const project = url.searchParams.get('project');
      const rows = (await q(
        `select * from chats
          where org_id=$3 and case when $2::text is not null then project = $2
                     else ($1::text is null or agent = $1) end
          order by at asc limit 300`, [agent, project, orgId])).rows;
      return json(res, 200, { chats: rows });
    }

    if (url.pathname === '/api/chat' && req.method === 'POST') {
      const b = await body(req);
      let agentName = String(b.agent || 'Orchestrator');
      const message = String(b.message || '').slice(0, 8000);
      /* @Name addresses that agent; otherwise the selected agent answers */
      const men = message.match(/@([A-Za-z][A-Za-z0-9 _-]{1,30})/);
      if (men) {
        const hit = (await q('select name from agents where lower(name) = lower($1) limit 1', [men[1].trim()])).rows[0];
        if (hit) agentName = hit.name;
      }
      if (!message) return json(res, 400, { error: 'say something' });

      const agent = (await q('select * from agents where name=$1', [agentName])).rows[0];
      const project = b.project
        ? (await q('select * from subjects where slug=$1 and org_id=$2', [b.project, orgId])).rows[0] : null;
      let projectSlug = b.project ? String(b.project) : null;
      if (!projectSlug) {
        const first = (await q(`select slug from subjects where org_id=$1 order by name limit 1`, [orgId])).rows[0];
        projectSlug = first?.slug || null;      // every chat belongs to a project
      }
      const say = async (role, content, extra = {}) => (await q(
        `insert into chats(org_id,agent,role,content,kind,action,ok,model,tokens_in,tokens_out,ms,project)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning *`,
        [orgId, agentName, role, content, extra.kind || 'message', extra.action || null,
         extra.ok ?? null, extra.model || null, extra.tokens_in || 0, extra.tokens_out || 0, extra.ms || null,
         projectSlug])).rows[0];

      const created = [await say('operator', message)];

      // what an agent may actually do from a conversation
      const act = async (name, args = {}) => {
        try {
          if (name === 'check_everything') {
            const checks = await probeAll('chat', orgId);       // probeAll returns an array
            const opened = checks.reduce((n, p) => n + (p.opened || 0), 0);
            return { ok: true, summary: `Checked ${checks.length} systems. ${opened ? opened + ' new problem' + (opened > 1 ? 's' : '') + ' opened.' : 'Nothing new is broken.'}` };
          }
          if (name === 'list_problems') {
            const rows = (await q(`select i.title, i.status from incidents i join subjects s on s.id=i.subject_id where s.org_id=$1 and i.status <> 'resolved' order by i.first_seen desc limit 10`, [orgId])).rows;
            return { ok: true, summary: rows.length ? rows.map(r => `· ${r.title}`).join('\n') : 'Nothing is open right now.' };
          }
          if (name === 'diagnose_incident') {
            const inc = (await q(`select i.id, i.title from incidents i join subjects s on s.id=i.subject_id where s.org_id=$3 and (i.id::text=$1 or i.title ilike $2) limit 1`,
              [String(args.incident || ''), `%${args.incident || ''}%`, orgId])).rows[0];
            if (!inc) return { ok: false, summary: 'I could not find that problem.' };
            const out = await diagnose(inc.id);
            return { ok: true, summary: out.hypothesis.verdict === 'insufficient'
              ? `I looked at "${inc.title}" but the evidence is not enough to name a cause (${out.hypothesis.confidence}).`
              : `"${inc.title}" points at ${out.hypothesis.suspect?.name || out.hypothesis.file} in ${out.hypothesis.file} (${out.hypothesis.confidence}).` };
          }
          if (name === 'assign_task') {
            if (!(await writesOn())) return { ok: false, summary: 'Kill switch is off; task creation is refused.' };
            const t = (await q(`insert into tasks(org_id,agent,title,detail) values ($1,$2,$3,$4) returning *`,
              [orgId, args.agent || agentName, String(args.title || '').slice(0, 300), args.detail ? String(args.detail).slice(0, 2000) : null])).rows[0];
            enqueueTaskWorkflow(t.id);
            return { ok: true, summary: `Task ${t.id} is on the board for ${t.agent}: ${t.title}` };
          }
          if (name === 'create_agent') {
            if (!(await writesOn())) return { ok: false, summary: 'Kill switch is off; agent creation is refused.' };
            const name = String(args.name || '').trim();
            if (!/^[A-Za-z][A-Za-z0-9 -]{1,40}$/.test(name)) return { ok: false, summary: 'That name will not work; give me a plain one.' };
            const { agent: fresh, created: made } = await createAgent({
              name, persona: args.persona || 'Specialist',
              purpose: args.purpose || 'A task defined in conversation',
              tools: Array.isArray(args.tools) ? args.tools : (args.tools ? String(args.tools).split(',').map(t => t.trim()) : []),
              parent: (await q('select * from agents where name=$1', [agentName])).rows[0] || null,
            });
            if (args.skills_md) {
              await q('update agents set skills_md=$2 where id=$1', [fresh.id, String(args.skills_md).slice(0, 20000)]);
              const dir = path.join(process.env.SWARM_STATE_DIR || path.join(process.env.HOME || '.', '.swarm'), 'skills');
              await fs.mkdir(dir, { recursive: true });
              await fs.writeFile(path.join(dir, `${name.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}.md`), String(args.skills_md), 'utf8');
            }
            return { ok: true, summary: made
              ? `${name} exists now, on probation, and answers to ${agentName}. Its skill file is written.`
              : `${name} already existed; I left it alone.` };
          }
          return { ok: false, summary: `I do not know how to ${name}.` };
        } catch (e) {
          return { ok: false, summary: `That failed: ${e.message}` };
        }
      };

      const commit = async (text, action, result) => {
        const rows = [await say('agent', text)];
        if (action) rows.push(await say('agent', result.summary, { kind: 'result', action, ok: result.ok }));
        return rows;
      };

      const cfg = await getProviderConfig();

      // no model: still useful, by rule
      if (!cfg.url) {
        const t = message.toLowerCase();
        let result = null, action = null;
        if (/(check|probe|scan|is everything|look at everything)/.test(t)) { action = 'check_everything'; result = await act(action); }
        else if (/(what|which).*(broken|wrong|open|problem)/.test(t)) { action = 'list_problems'; result = await act(action); }
        const said = result ? 'Here is what I found.' : 'There is no model configured on this machine, so I can only run the simple checks. Try “check everything”, or connect a model to talk properly.';
        created.push(...await commit(said, action, result || { ok: true, summary: '' }));
        return json(res, 200, { messages: created, offline: true });
      }

      const history = (await q(`select role, content, agent from chats
                                 where kind='message'
                                   and ($2::text is null or project = $2 or project is null)
                                 order by at desc limit 14`, [agentName, projectSlug])).rows.reverse();
      const allowed = `check_everything, list_problems, diagnose_incident {"incident": "title or id"}, assign_task {"title","detail"}, create_agent {"name","purpose","persona","tools","skills_md"}`;
      const system = [
        `You are ${agentName}, an agent in the Swarm operations system.`,
        agent?.purpose ? `Purpose: ${agent.purpose}` : '',
        agent?.persona ? `Persona: ${agent.persona}` : '',
        agent?.tools?.length ? `You may reason about: ${(agent.tools || []).join(', ')}` : '',
        agent?.skills_md ? `Your skill file:\n${agent.skills_md}` : '',
        project ? `You are working on the project ${project.name} (${project.repo || project.slug}). Speak about it concretely.` : '',
        'Answer in plain language, short, no jargon, no markdown headings.',
        'You may also act. Reply with JSON only, exactly this shape:',
        '{"say": "<what you tell the person>", "action": {"name": "<action>", "args": {}} | null}',
        `Allowed actions: ${allowed}.`,
        'Use an action only when the person clearly asks for it. If they ask you to make a new agent, use create_agent and write its skills_md as short markdown: when to run, what it may touch, when to stop.',
        'You may not act on production. Never invent results; if you did not run an action, say so.',
      ].filter(Boolean).join('\n');

      const answer = await ask({
        purpose: 'chat.reply', agent: agentName, orgId,
        messages: [
          { role: 'system', content: system },
          ...history.map(h => ({ role: h.role === 'operator' ? 'user' : 'assistant',
            content: h.role === 'operator' ? h.content : `${h.agent}: ${h.content}` })),
          { role: 'user', content: message },
        ],
      });
      if (!answer.ok) {
        if (answer.error.code === 'NOT_CONFIGURED') {
          return json(res, 502, { error: 'model call failed: no model is configured for chat', code: 'NOT_CONFIGURED' });
        }
        return json(res, 502, { error: `model call failed: ${answer.error.message}`, code: answer.error.code });
      }

      const parsed = answer.data || {};
      let text = String(parsed.say || '').trim();
      if (!text && parsed.action?.name) text = `Right — ${parsed.action.name.replace(/_/g, ' ')}.`;
      if (!text) text = 'I did not get an answer back that time. Ask me again in a moment.';

      let result = null;
      if (parsed.action?.name) result = await act(parsed.action.name, parsed.action.args || {});
      const meta = answer.meta || {};
      const rows = [await say('agent', text, { model: meta.model || null, tokens_in: meta.tokensIn || 0,
        tokens_out: meta.tokensOut || 0, ms: meta.ms || 0, ok: Boolean(text) })];
      if (result) rows.push(await say('agent', result.summary, { kind: 'result', action: parsed.action.name, ok: result.ok }));

      await q(`insert into runs(agent,action,ms,tokens_in,tokens_out,model,ok) values ($1,'chat',$2,$3,$4,$5,true)`,
        [agentName, meta.ms || 0, meta.tokensIn || 0, meta.tokensOut || 0, meta.model || null]).catch(() => {});

      return json(res, 200, { messages: [...created, ...rows], model: meta.model || null, ms: meta.ms || 0 });
    }

    // a custom sub-agent, with a skill file of its own
    if (url.pathname === '/api/agents' && req.method === 'POST') {
      if (!scope('write')) return json(res, 403, { error: 'write scope required' });
      const b = await body(req);
      const name = String(b.name || '').trim();
      if (!/^[A-Za-z][A-Za-z0-9 -]{1,40}$/.test(name)) return json(res, 400, { error: 'a name, letters and digits' });
      const parent = b.parent ? (await q('select * from agents where name=$1', [b.parent])).rows[0] : null;
      const { agent, created } = await createAgent({
        name, persona: b.persona || 'Specialist', purpose: b.purpose || 'A task defined by the operator',
        tools: Array.isArray(b.tools) ? b.tools : [], parent: parent || null, faultClass: b.task || null,
      });
      const md = String(b.skills_md || '').slice(0, 20000);
      if (md) {
        await q('update agents set skills_md=$2 where id=$1', [agent.id, md]);
        const dir = path.join(process.env.SWARM_STATE_DIR || path.join(process.env.HOME || '.', '.swarm'), 'skills');
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(path.join(dir, `${name.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}.md`), md, 'utf8');
      }
      return json(res, 200, { agent: (await q('select * from agents where id=$1', [agent.id])).rows[0], created });
    }

    // every agent turn, newest first — the ledger behind the pages
    if (url.pathname === '/api/runs') {
      const limit = Math.min(Number(url.searchParams.get('limit') || 100), 500);
      const agent = url.searchParams.get('agent');
      const incident = url.searchParams.get('incident');
      const rows = (await q(
        `select r.*, i.title as incident_title, i.status as incident_status
           from runs r left join incidents i on i.id = r.incident_id
           left join subjects sb on sb.id = i.subject_id
          where sb.org_id=$4
            and ($1::text is null or r.agent = $1)
            and ($2::uuid is null or r.incident_id = $2)
          order by r.at desc limit $3`, [agent, incident, limit, orgId])).rows;
      return json(res, 200, { runs: rows });
    }

    // the verbatim model conversations: what was asked and what came back
    if (url.pathname === '/api/conversations') {
      const limit = Math.min(Number(url.searchParams.get('limit') || 50), 200);
      const agent = url.searchParams.get('agent');
      const incident = url.searchParams.get('incident');
      const rows = (await q(
        `select c.*, i.title as incident_title
           from llm_calls c left join incidents i on i.id = c.incident_id
           left join subjects sb on sb.id = i.subject_id
          where sb.org_id=$4
            and ($1::text is null or c.agent = $1)
            and ($2::uuid is null or c.incident_id = $2)
          order by c.at desc limit $3`, [agent, incident, limit, orgId])).rows;
      return json(res, 200, { calls: rows });
    }

    // one incident, joined with everything that happened around it
    if (url.pathname.startsWith('/api/thread/')) {
      const id = url.pathname.split('/').pop();
      const inc = (await q(`select i.*, s.slug, s.name as subject from incidents i
                              join subjects s on s.id = i.subject_id where i.id=$1 and s.org_id=$2`, [id, orgId])).rows[0];
      if (!inc) return json(res, 404, { error: 'no such incident' });
      const steps = (await q(`select * from incident_steps where incident_id=$1 order by created_at`, [id])).rows;
      const runs = (await q(`select * from runs where incident_id=$1 order by at`, [id])).rows;
      const calls = (await q(`select * from llm_calls where incident_id=$1 order by at`, [id])).rows;
      const deps = (await q(`select * from deployments where incident_id=$1 order by started_at`, [id])).rows;
      const approvals = (await q(`select * from approvals where incident_id=$1 order by created_at desc`, [id])).rows;
      return json(res, 200, { incident: inc, steps, runs, calls, deployments: deps, approvals });
    }

    if (url.pathname === '/api/agents') {
      return json(res, 200, { agents: (await q(`select * from agents order by tier, name`)).rows });
    }
    if (url.pathname === '/api/skills') {
      return json(res, 200, { skills: await listSkills() });
    }
    if (url.pathname === '/api/deployments') {
      const rows = (await q(`select d.*, s.slug, s.name as subject from deployments d
                              join subjects s on s.id=d.subject_id
                             where s.org_id=$1 order by started_at desc limit 50`, [orgId])).rows;
      return json(res, 200, { deployments: rows });
    }

    if (url.pathname === '/api/deploy' && req.method === 'POST') {
      if (!auth(req)) return json(res, 401, { error: 'token required' });
      if (!scope('write')) return json(res, 403, { error: 'write scope required' });
      const b = await body(req);
      const subj = (await q('select * from subjects where slug=$1 and org_id=$2', [b.subject, orgId])).rows[0];
      if (!subj) return json(res, 404, { error: 'no such subject' });
      const idemKey = b.idempotency_key || req.headers['idempotency-key'];
      if (idemKey) {
        const out = await once(String(idemKey).slice(0, 180), 'deploy', { subject: subj.slug, sha: b.sha }, () => deploy({ subject: subj, sha: b.sha, branch: b.branch || null, incidentId: b.incident || null }));
        return json(res, 200, out.replayed ? { ...out.value, replayed: true } : out.value);
      }
      const out = await deploy({ subject: subj, sha: b.sha, branch: b.branch || null, incidentId: b.incident || null });
      return json(res, 200, out);
    }

    const prm = url.pathname.match(/^\/api\/deployments\/([0-9a-f-]{36})\/promote$/);
    if (prm && req.method === 'POST') {
      if (!auth(req)) return json(res, 401, { error: 'token required' });
      if (!scope('write')) return json(res, 403, { error: 'write scope required' });
      if (!(await q(`select d.id from deployments d join subjects s on s.id=d.subject_id where d.id=$1 and s.org_id=$2`, [prm[1], orgId])).rows[0]) return json(res, 404, { error: 'no such deployment' });
      try {
        const out = await once(`promote:${prm[1]}`, 'promote', {}, () => promote(prm[1]));
        return json(res, 200, out.replayed ? { ...out.value, replayed: true } : out.value);
      } catch (e) {
        return json(res, 400, { error: String((e && e.message) || e) });
      }
    }

    const rbm = url.pathname.match(/^\/api\/deployments\/([0-9a-f-]{36})\/rollback$/);
    if (rbm && req.method === 'POST') {
      if (!auth(req)) return json(res, 401, { error: 'token required' });
      if (!scope('write')) return json(res, 403, { error: 'write scope required' });
      if (!(await q(`select d.id from deployments d join subjects s on s.id=d.subject_id where d.id=$1 and s.org_id=$2`, [rbm[1], orgId])).rows[0]) return json(res, 404, { error: 'no such deployment' });
      const out = await once(`rollback-api:${rbm[1]}`, 'rollback', {}, () => rollback(rbm[1], 'requested by a person'));
      return json(res, 200, out.replayed ? { ...out.value, replayed: true } : out.value);
    }

    // ── tenancy ────────────────────────────────────────────────
    if (url.pathname === '/api/orgs') {
      if (req.method === 'POST') {
        if (!scope('admin')) return json(res, 403, { error: 'admin scope required' });
        const b = await body(req);
        if (!b.slug || !b.name) return json(res, 400, { error: 'slug and name are required' });
        return json(res, 200, { org: await createOrg({ slug: b.slug, name: b.name }) });
      }
      const orgs = (ctx.via === 'key' || ctx.via === 'session') ? [ctx.org].filter(Boolean) : (await q('select id, slug, name, created_at from orgs order by created_at')).rows;
      return json(res, 200, { orgs });
    }

    if (url.pathname === '/api/keys') {
      if (req.method === 'POST') {
        if (!scope('admin')) return json(res, 403, { error: 'admin scope required' });
        const b = await body(req);
        const k = await createApiKey({ orgId, name: b.name || 'key', scopes: b.scopes || ['read'] });
        await auditEvent({ orgId, actor, action: 'api-key.created', detail: { id: k.id, name: k.name, scopes: k.scopes, prefix: k.prefix } });
        return json(res, 200, { key: k.key, id: k.id, prefix: k.prefix, scopes: k.scopes, name: k.name, note: 'this key is shown once' });
      }
      const keys = (await q(`select id, name, prefix, scopes, created_at, last_used_at, revoked_at
                               from api_keys where org_id=$1 order by created_at desc`, [orgId])).rows;
      return json(res, 200, { keys });
    }

    const kd = url.pathname.match(/^\/api\/keys\/([0-9a-f-]{36})$/);
    if (kd && req.method === 'DELETE') {
      if (!scope('admin')) return json(res, 403, { error: 'admin scope required' });
      const out = await revokeKey(kd[1], orgId);
      if (out.notFound) return json(res, 404, { error: 'no such key' });
      await auditEvent({ orgId, actor, action: 'api-key.revoked', detail: { id: kd[1] } });
      return json(res, 200, out);
    }

    // ── webhooks ───────────────────────────────────────────────
    if (url.pathname === '/api/hooks') {
      if (req.method === 'POST') {
        if (!scope('write')) return json(res, 403, { error: 'write scope required' });
        const b = await body(req);
        if (!/^https?:\/\//.test(String(b.url || ''))) return json(res, 400, { error: 'url must be http(s)' });
        const h = await createHook({ orgId, url: b.url, events: b.events || EVENTS });
        return json(res, 200, { hook: { id: h.id, url: h.url, events: h.events }, secret: h.secret, note: 'the signing secret is shown once' });
      }
      const hooks = (await q('select id, url, events, active, created_at from webhooks where org_id=$1 order by created_at desc', [orgId])).rows;
      return json(res, 200, { hooks });
    }

    if (url.pathname === '/api/deliveries') {
      return json(res, 200, { deliveries: await deliveries(orgId) });
    }

    // ── reports ────────────────────────────────────────────────
    if (url.pathname === '/api/reports/sla') {
      if (!scope('read')) return json(res, 403, { error: 'read scope required' });
      const days = Number(url.searchParams.get('days') || 30);
      return json(res, 200, await sla({ orgId, days }));
    }

    if (url.pathname === '/api/reports/cost') {
      if (!scope('read')) return json(res, 403, { error: 'read scope required' });
      const days = Number(url.searchParams.get('days') || 30);
      return json(res, 200, await costReport({ orgId, days }));
    }

    // ── onboarding ─────────────────────────────────────────────
    if (url.pathname === '/api/subjects/validate' && req.method === 'POST') {
      if (!scope('write')) return json(res, 403, { error: 'write scope required' });
      return json(res, 200, validate(await body(req)));
    }

    if (url.pathname === '/api/subjects' && req.method === 'POST') {
      if (!scope('write')) return json(res, 403, { error: 'write scope required' });
      const out = await createSubject(orgId, await body(req));
      return json(res, out.ok ? 200 : 400, out);
    }

    // ── approvals: heavy faults wait for a person ──────────────
    if (url.pathname === '/api/approvals' && req.method === 'GET') {
      const status = url.searchParams.get('status');
      const rows = (await q(
        `select a.*, s.slug as subject_slug, s.name as subject_name, i.title as incident_title, i.severity
           from approvals a
           left join subjects s on s.id = a.subject_id
           left join incidents i on i.id = a.incident_id
          where a.org_id=$2 and ($1::text is null or a.status = $1)
          order by (a.status = 'pending') desc, a.created_at desc limit 100`, [status, orgId])).rows;
      return json(res, 200, { approvals: rows, server_time: new Date().toISOString() });
    }
    const apm = url.pathname.match(/^\/api\/approvals\/([0-9a-f-]{36})\/(approve|reject)$/);
    if (apm && req.method === 'POST') {
      if (!scope('write')) return json(res, 403, { error: 'write scope required' });
      const b = await body(req).catch(() => ({}));
      const row = (await q('select * from approvals where id=$1 and org_id=$2', [apm[1], orgId])).rows[0];
      if (!row) return json(res, 404, { error: 'no such approval' });
      if (row.status !== 'pending') return json(res, 409, { error: `already ${row.status}` });
      const who = String(b.by || actor || 'operator').slice(0, 60);
      const note = String(b.note || '').slice(0, 300);
      const wanted = apm[2] === 'reject' ? 'rejected' : 'approved';
      await auditEvent({ orgId, actor, action: 'approval.' + wanted, detail: { approval: row.id, incident: row.incident_id, note } });

      // A durable IncidentWorkflow waiting for a decision gets a signal; it
      // records the decision, promotes (or closes) and keeps its own ledger.
      let signaled = false;
      if (row.incident_id && temporalEnabled()) {
        try {
          signaled = await signalApprovalDecision(row.incident_id, { approvalId: row.id, decision: wanted, by: who, note });
        } catch (e) { console.error('[temporal] approval signal failed:', e?.message || e); }
      }
      if (signaled) {
        for (let i = 0; i < 25; i++) {
          const cur = (await q('select status from approvals where id=$1', [row.id])).rows[0];
          if (cur && cur.status !== 'pending') break;
          await new Promise(r => setTimeout(r, 100));
        }
        const fin = (await q('select status, payload from approvals where id=$1', [row.id])).rows[0] || {};
        return json(res, 200, { ok: true, status: fin.status || wanted, signaled: true, result: fin.payload?.result ?? null });
      }

      // legacy path: no workflow is running for this incident
      if (apm[2] === 'reject') {
        await q(`update approvals set status='rejected', decided_by=$2, decided_at=now(), note=$3 where id=$1`,
          [row.id, who, note]);
        if (row.incident_id) await q(`insert into incident_steps(incident_id,agent,action,summary,payload)
          values ($1,'Operator','approval-rejected',$2,$3)`,
          [row.incident_id, 'approval rejected by ' + who + (note ? ': ' + note.slice(0, 160) : ''),
           JSON.stringify({ approval: row.id, by: who, note })]);
        return json(res, 200, { ok: true, status: 'rejected' });
      }
      let result = null;
      if (row.kind === 'promote' && row.payload && row.payload.deployment) {
        try { result = await promote(row.payload.deployment); }
        catch (e) { return json(res, 400, { error: String((e && e.message) || e) }); }
      }
      await q(`update approvals set status='approved', decided_by=$2, decided_at=now(), note=$3,
                      payload = payload || $4::jsonb where id=$1`,
        [row.id, who, note, JSON.stringify({ result: result ? result.status : 'done' })]);
      if (row.incident_id) await q(`insert into incident_steps(incident_id,agent,action,summary,payload)
        values ($1,'Operator','approval-approved',$2,$3)`,
        [row.incident_id, 'approved by ' + who + (result ? ' · promotion ' + result.status : ''),
         JSON.stringify({ approval: row.id, by: who, note, result })]);
      return json(res, 200, { ok: true, status: 'approved', result });
    }

    // ── model provider (Settings) ──────────────────────────────
    if (url.pathname === '/api/settings/llm' && req.method === 'GET') {
      if (!scope('admin')) return json(res, 403, { error: 'admin scope required' });
      return json(res, 200, await llmView());
    }
    if (url.pathname === '/api/settings/llm' && req.method === 'POST') {
      if (!scope('admin')) return json(res, 403, { error: 'admin scope required' });
      const b = await body(req);
      const rawUrl = String(b.url || '').trim();
      if (rawUrl && !/^https?:\/\//i.test(rawUrl)) return json(res, 400, { error: 'The base URL must start with http:// or https://' });
      const model = String(b.model || '').trim();
      if (!model) return json(res, 400, { error: 'A model name is required' });
      if (!rawUrl) return json(res, 400, { error: 'A base URL is required' });
      if (b.key !== undefined || b.clearKey) {
        return json(res, 400, { error: 'Provider keys are read from the environment or the secret file, not stored in settings.' });
      }
      const prev = (await q("select value from settings where key='llm'")).rows[0]?.value || {};
      const modelsIn = Array.isArray(b.models) ? b.models : (typeof b.models === 'string' ? b.models.split(/[,\n]/) : null);
      const models = Array.from(new Set((modelsIn ? modelsIn.map(x => String(x).trim()).filter(Boolean)
        : (Array.isArray(prev.models) && prev.models.length ? prev.models : [model])).concat([model])));
      const c = { name: String(b.name || '').trim(), url: normalizeLlmUrl(rawUrl), model, models };
      await q(`insert into settings(key,value,updated_at) values ('llm',$1,now())
               on conflict (key) do update set value=excluded.value, updated_at=now()`, [JSON.stringify(c)]);
      applyLlm(c);
      return json(res, 200, await llmView(c));
    }
    if (url.pathname === '/api/settings/llm/test' && req.method === 'POST') {
      if (!scope('write')) return json(res, 403, { error: 'write scope required' });
      const c = await llmCurrent();
      if (!c.url || !c.model) return json(res, 200, { ok: false, error: 'Save a base URL and a model first.' });
      const t0 = Date.now();
      const res0 = await ask({ purpose: 'settings.test', agent: 'operator', messages: [{ role: 'user', content: 'Reply with the word ok.' }] });
      if (!res0.ok) return json(res, 200, { ok: false, ms: Date.now() - t0, error: String(res0.error.message || res0.error.code).slice(0, 200) });
      return json(res, 200, { ok: true, ms: Date.now() - t0, model: res0.meta?.providerModel || res0.meta?.model || c.model,
        sample: String(res0.text || '').trim().slice(0, 60) });
    }

    /* ask the provider which models it serves, so the chat can offer a choice */
    if (url.pathname === '/api/settings/llm/models' && req.method === 'POST') {
      if (!scope('write')) return json(res, 403, { error: 'write scope required' });
      const out = await listModels();
      return json(res, 200, out);
    }

    if (url.pathname === '/api/llm/metrics' && req.method === 'GET') {
      if (!scope('read')) return json(res, 403, { error: 'read scope required' });
      return json(res, 200, llmMetrics());
    }

    if (url.pathname === '/api/llm/overview' && req.method === 'GET') {
      if (!scope('admin')) return json(res, 403, { error: 'admin scope required' });
      try { return json(res, 200, await llmOverview({ orgId })); }
      catch (e) { return json(res, 503, { error: 'overview unavailable: ' + String(e?.message || e) }); }
    }

    if (url.pathname === '/api/console/audit' && req.method === 'GET') {
      if (!scope('admin')) return json(res, 403, { error: 'admin scope required' });
      const rows = (await q(`select id, actor, action, detail, at from console_audit
        where org_id is not distinct from $1 order by at desc limit 100`, [orgId])).rows;
      return json(res, 200, { audit: rows });
    }
    if (url.pathname === '/api/console/error' && req.method === 'POST') {
      if (!scope('read')) return json(res, 403, { error: 'read scope required' });
      const b = await body(req).catch(() => ({}));
      const page = String(b.page || '/other');
      recordConsoleError(page);
      logEvent('warn', 'console.error', { page, message: String(b.message || '').slice(0, 300), kind: String(b.kind || 'error').slice(0, 40) });
      return json(res, 200, { ok: true });
    }

    // ── the kill switch, on the surface ────────────────────────
    if (url.pathname === '/api/swarm/writes' && req.method === 'GET') {
      return json(res, 200, { writes: await writesOn() });
    }
    if (url.pathname === '/api/swarm/writes' && req.method === 'POST') {
      if (!scope('write')) return json(res, 403, { error: 'write scope required' });
      const b = await body(req);
      const on = await setWrites(Boolean(b.on));
      if (temporalEnabled()) setAutopilotSchedulePaused(!on).catch(() => {});
      await auditEvent({ orgId, actor, action: on ? 'writes.enabled' : 'writes.paused', detail: { confirm: Boolean(b.confirm), via: ctx.via } });
      return json(res, 200, { writes: on });
    }

    // static
    /* one chat page per project: /p/<slug>/chat */
    if (/^\/p\/[\w.-]+\/chat\/?$/.test(url.pathname)) {
      const buf = await fs.readFile(path.join(PUB, 'chat.html'));
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...SEC_HEADERS });
      return res.end(buf);
    }

    const PAGES = {
      '/': 'index.html', '/incidents': 'incidents.html', '/incident': 'incident.html',
      '/agents': 'agents.html', '/runs': 'runs.html', '/rehearsal': 'rehearsal.html',
      '/settings': 'settings.html', '/keys': 'keys.html', '/room': 'incident.html',
      '/project': 'project.html', '/chat': 'chat.html', '/executions': 'runs.html',
      '/problems': 'incidents.html', '/activity': 'runs.html', '/tasks': 'tasks.html',
              '/staging': 'rehearsal.html', '/task': 'task.html', '/projects': 'projects.html', '/connect': 'connect.html', '/approvals': 'approvals.html', '/help': 'help.html',
    };
    const rel = PAGES[url.pathname] || url.pathname.replace(/^\//, '');
    const file = path.join(PUB, rel);
    if (!file.startsWith(PUB)) return json(res, 403, { error: 'forbidden' });
    try {
      const buf = await fs.readFile(file);
      const type = file.endsWith('.css') ? 'text/css' : file.endsWith('.js') ? 'text/javascript' : 'text/html';
      res.writeHead(200, { 'content-type': `${type}; charset=utf-8`, ...SEC_HEADERS });
      return res.end(buf);
    } catch { return json(res, 404, { error: 'not found' }); }
  } catch (e) {
    const code = Number(e?.status) || (/too large/i.test(String(e?.message)) ? 413 : 500);
    if (code >= 500) logEvent('error', 'http.error', { error: String(e?.message || e).slice(0, 300), status: code });
    return json(res, code, { error: String(e?.message || e), request_id: currentContext().request_id });
  }
}

const server = http.createServer((req, res) => {
  const requestId = String(req.headers['x-request-id'] || '').trim().slice(0, 80) || crypto.randomUUID();
  const startedAt = Date.now();
  res.setHeader('x-request-id', requestId);
  runWithContext({ request_id: requestId }, () => {
    handleRequest(req, res).catch((e) => {
      logEvent('error', 'http.unhandled', { error: String(e?.message || e).slice(0, 300) });
      if (!res.headersSent) json(res, 500, { error: 'internal error', request_id: requestId });
      else try { res.end(); } catch { /* ignore */ }
    });
  });
  res.on('finish', () => {
    try {
      const pathname = new URL(req.url, 'http://x').pathname;
      const route = normalizeRoute(req.method || 'GET', pathname);
      const ms = Date.now() - startedAt;
      observeRequest({ method: req.method || 'GET', route, status: res.statusCode, ms });
      logEvent(res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info', 'http.request', {
        method: req.method || 'GET', route, status: res.statusCode, ms,
      });
    } catch { /* logging must never break a response */ }
  });
});

// the kill switch survives a restart
(async () => {
  await loadWritesSetting();
  try {
    const r = await q("select value from settings where key='llm'");
    if (r.rows[0] && r.rows[0].value) applyLlm(r.rows[0].value);
  } catch { /* table may not exist yet */ }
})();

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[swarm] listening on 127.0.0.1:${PORT}`);
  // every periodic job is a Temporal schedule (stage 4.4); no in-process timers
  if (temporalEnabled() && process.env.SWARM_SCHEDULES !== '0') {
    ensureSchedules()
      .then(r => console.log('[swarm] schedules:', (r.schedules || []).map(x => `${x.id}${x.created ? '*' : ''}`).join(' ')))
      .catch(e => console.error('[swarm] schedule setup failed:', e?.message || e));
  }
});

// drain cleanly: stop timers and workers, close the listener, release the pool.
let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[swarm] ${signal} received — draining`);
  const hard = setTimeout(() => { console.error('[swarm] drain timed out, exiting'); process.exit(1); }, Number(process.env.SWARM_SHUTDOWN_MS || 10000));
  hard.unref?.();
  stopAutopilot();
  stopWorkers();
  await closeTemporal().catch(() => {});
  await new Promise((resolve) => server.close(resolve));
  await pool.end().catch(() => {});
  await shutdownTelemetry().catch(() => {});
  clearTimeout(hard);
  console.log('[swarm] drained');
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
