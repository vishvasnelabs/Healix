#!/usr/bin/env node
// Stage 9.4 Playwright console E2E smoke: signs in with enforced auth and visits
// all 15 console pages, failing on document errors / console page errors.
// Uses an installed Chrome/Chromium executable (or bundled Playwright Chromium).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { startFirebaseMock } from './test-firebase-mock.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.E2E_PORT || 3399);
const BASE = process.env.E2E_BASE || `http://127.0.0.1:${PORT}`;
const OUT = path.join(os.homedir(), '.local/share/healix-eval/console-e2e-last.json');
const PAGES = [
  ['/', 'home'], ['/projects', 'projects'], ['/project', 'project'], ['/incidents', 'incidents'],
  ['/incident', 'incident'], ['/agents', 'agents'], ['/runs', 'runs'], ['/rehearsal', 'rehearsal'],
  ['/settings', 'settings'], ['/keys', 'keys'], ['/chat', 'chat'], ['/tasks', 'tasks'],
  ['/task', 'task'], ['/connect', 'connect'], ['/approvals', 'approvals'], ['/help', 'help'],
];
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function chromePath() {
  const candidates = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'].filter(Boolean);
  return candidates.find(p => fs.existsSync(p)) || null;
}
let pass = 0, fail = 0; const results = [];
const ok = (id, name, cond, detail = '') => {
  results.push({ id, name, pass: Boolean(cond), detail });
  if (cond) { pass++; console.log(`PASS  ${id} · ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`FAIL  ${id} · ${name}${detail ? ' — ' + detail : ''}`); }
};

async function main() {
  let server = null, fbMock = null;
  const user = 'e2e_operator@example.test';
  const passwd = 'E2e_' + crypto.randomBytes(12).toString('hex');
  const external = Boolean(process.env.E2E_BASE);
  if (!external) {
    fbMock = await startFirebaseMock({ users: [{ email: user, password: passwd, emailVerified: true }] });
    server = spawn(process.execPath, ['src/server.mjs'], {
      cwd: ROOT, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env, DATABASE_URL: process.env.DATABASE_URL || 'postgres://healix@127.0.0.1:5432/swarm_local', PORT: String(PORT), SWARM_REQUIRE_AUTH: '1', NODE_ENV: 'production',
        SWARM_FIREBASE_WEB_API_KEY: fbMock.key, SWARM_FIREBASE_PROJECT_ID: fbMock.projectId,
        SWARM_FIREBASE_AUTH_BASE: fbMock.base, SWARM_OPERATOR_EMAILS: user,
        SWARM_SECRETS_FILE: path.join(os.tmpdir(), 'healix-e2e-no-secrets.env'),
        SWARM_WORKERS: '0', SWARM_PROBE: '0',
        SWARM_WRITES: '1', SWARM_TEMPORAL: '0', SWARM_LLM_URL: '', SWARM_LLM_KEY: '',
      },
    });
    server.stdout.on('data', () => {});
    server.stderr.on('data', () => {});
    let up = false;
    for (let i = 0; i < 60; i++) {
      try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { up = true; break; } } catch { /* wait */ }
      await sleep(250);
    }
    if (!up) throw new Error('E2E server did not become healthy on ' + BASE);
  }
  const browser = await chromium.launch({ headless: true, executablePath: chromePath() || undefined, args: ['--no-sandbox'] });
  try {
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(String(e?.message || e).slice(0, 240)));
    page.on('response', (res) => { if (res.status() >= 500) pageErrors.push(`HTTP ${res.status()} ${res.url()}`); });
    await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
    await page.click('#create-link');
    const signupShown = await page.isVisible('#signup-form') && await page.isHidden('#login-form');
    await page.click('#back-to-login-signup');
    await page.click('#forgot-link');
    const resetShown = await page.isVisible('#reset-form') && await page.isHidden('#login-form');
    await page.click('#back-to-login');
    const passwordMasked = await page.getAttribute('#password', 'type') === 'password';
    ok('E2E-UI', 'Login page switches cleanly between sign-in, create-account and password-reset views', signupShown && resetShown && passwordMasked, `signup ${signupShown} · reset ${resetShown} · masked ${passwordMasked}`);
    await page.fill('#email', user);
    await page.fill('#password', passwd);
    await page.click('#login-submit');
    await page.waitForURL((u) => !String(u).includes('/login'), { timeout: 8000 });
    const loggedIn = !String(page.url()).includes('/login');
    ok('E2E-A', 'Playwright signs in through the enforced login page', loggedIn, page.url());

    for (const [pathName, name] of PAGES) {
      pageErrors.length = 0;
      let resp = null, navErr = null;
      try {
        resp = await page.goto(`${BASE}${pathName}`, { waitUntil: 'domcontentloaded', timeout: 10000 });
        await sleep(450);
      } catch (e) { navErr = String(e?.message || e).slice(0, 200); }
      const body = await page.evaluate(() => ({ text: document.body?.innerText?.trim() || '', path: location.pathname, title: document.title })).catch(() => ({ text: '', path: '', title: '' }));
      const status = resp ? resp.status() : 0;
      const good = !navErr && status === 200 && body.text.length > 15 && !body.path.startsWith('/login') && pageErrors.length === 0;
      if (!good) {
        const shot = path.join(os.homedir(), '.hermes/cache/scratch', `e2e-fail-${name}-${Date.now()}.png`);
        await page.screenshot({ path: shot, fullPage: true }).catch(() => {});
        results.push({ id: `E2E-${name}`, name: `${name} page`, pass: false, detail: `status ${status} · navErr ${navErr || 'none'} · errors ${pageErrors.join(' | ') || 'none'} · screenshot ${shot}` });
        fail++; console.log(`FAIL  E2E-${name} · ${name} page — status ${status} · navErr ${navErr || 'none'} · errors ${pageErrors.join(' | ') || 'none'} · text ${body.text.length}`);
      } else {
        results.push({ id: `E2E-${name}`, name: `${name} page`, pass: true, detail: `HTTP 200 · ${body.text.length} chars · ${body.title}` });
        pass++; console.log(`PASS  E2E-${name} · ${name} page — HTTP 200 · ${body.text.length} chars`);
      }
    }
  } finally {
    await browser.close().catch(() => {});
    if (fbMock) await fbMock.close().catch(() => {});
    if (server) { try { process.kill(-server.pid, 'SIGTERM'); } catch { try { server.kill('SIGTERM'); } catch { /* gone */ } } }
  }
  const report = { generated_at: new Date().toISOString(), base: BASE, pages: PAGES.length, pass, fail, ok: fail === 0, results };
  await fsp.mkdir(path.dirname(OUT), { recursive: true });
  await fsp.writeFile(OUT, JSON.stringify(report, null, 2) + '\n');
  console.log(`\n${pass} passed, ${fail} failed · report ${OUT}`);
  return fail === 0 ? 0 : 1;
}
main().then(code => process.exit(code)).catch(e => { console.error('console e2e error:', e?.stack || e); process.exit(2); });
