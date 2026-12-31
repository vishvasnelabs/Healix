// Phase 3 acceptance · platform hardening
// A. fail-closed authentication (startup refuses, strict mode, invalid key)
// B. secrets never live in the settings table
// C. tenant isolation for reads, writes, approvals and admin
// D. the kill switch stops in-flight writes before anything external happens
// E. bounded task retries and a clean terminal state
// F. graceful shutdown on SIGTERM

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { q, pool } from '../src/db.mjs';
import { createOrg, createApiKey, revokeKey } from '../src/tenancy.mjs';
import { assertWrites, writesOn, setWrites } from '../src/writes.mjs';
import { deploy, rollback } from '../src/herald.mjs';
import { requeueStale } from '../src/worker.mjs';
import { startFirebaseMock } from './test-firebase-mock.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API = process.env.SWARM_API || 'http://127.0.0.1:3300';
const DATABASE_URL = process.env.DATABASE_URL || '';
const NO_SECRETS = path.join(os.tmpdir(), `healix-phase3-no-secrets-${Date.now()}.env`);
const fbMock = await startFirebaseMock({ users: [{ email: 'ops@example.test', password: 'p3-check', emailVerified: true }] });
let pass = 0, fail = 0;
const ok = (n, c, d = '') => { c ? (pass++, console.log(`PASS  ${n}${d ? ' — ' + d : ''}`)) : (fail++, console.log(`FAIL  ${n}${d ? ' — ' + d : ''}`)); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function call(url, { method = 'GET', key = null, body = null } = {}) {
  const headers = {};
  if (key) headers.authorization = `Bearer ${key}`;
  if (body !== null) headers['content-type'] = 'application/json';
  const res = await fetch(url, { method, headers, body: body === null ? undefined : JSON.stringify(body) });
  let json = null;
  try { json = await res.json(); } catch { /* not json */ }
  return { status: res.status, json };
}

function startServer(port, env = {}) {
  const child = spawn(process.execPath, ['src/server.mjs'], {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL, PORT: String(port), SWARM_PROBE: '0', SWARM_WORKERS: '0', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.output = '';
  child.stdout.on('data', c => { child.output += c; });
  child.stderr.on('data', c => { child.output += c; });
  return child;
}

async function waitHealth(port, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (r.ok) return true;
    } catch { /* not up yet */ }
    await sleep(200);
  }
  return false;
}

async function main() {
  const makeId = Math.random().toString(36).slice(2, 8);
  const home = (await q('select * from orgs order by created_at limit 1')).rows[0];
  const other = await createOrg({ slug: `p3-${makeId}`, name: `Phase3 Org ${makeId}` });
  const keys = [];
  const addKey = async (orgId, name, scopes) => { const k = await createApiKey({ orgId, name, scopes }); keys.push(k); return k; };
  const adminA = await addKey(home.id, `p3-a-admin-${makeId}`, ['admin']);
  const readA = await addKey(home.id, `p3-a-read-${makeId}`, ['read']);
  const adminB = await addKey(other.id, `p3-b-admin-${makeId}`, ['admin']);
  const readB = await addKey(other.id, `p3-b-read-${makeId}`, ['read']);
  const subjectA = (await q('select * from subjects where org_id=$1 order by name limit 1', [home.id])).rows[0];
  const incidentA = (await q(`insert into incidents(subject_id,kind,severity,title,detail,fingerprint,tier)
      values ($1,'health','medium','Phase 3 tenancy probe','org A only',$2,'T2') returning id`,
    [subjectA.id, `p3-${makeId}`])).rows[0];
  const approvalA = (await q(`insert into approvals(org_id,subject_id,incident_id,kind,title,status)
      values ($1,$2,$3,'promote','Phase 3 approval probe','pending') returning id`,
    [home.id, subjectA.id, incidentA.id])).rows[0];
  const taskA = (await q(`insert into tasks(org_id,agent,title) values ($1,'Orchestrator','Phase 3 task probe') returning id`,
    [home.id])).rows[0];
  const staleOpen = (await q(`insert into tasks(org_id,agent,title,status,attempts,claimed_at,last_beat)
      values ($1,'Orchestrator','retry probe one','doing',1, now() - interval '10 minutes', now() - interval '10 minutes') returning id`,
    [home.id])).rows[0];
  const staleDrop = (await q(`insert into tasks(org_id,agent,title,status,attempts,claimed_at,last_beat)
      values ($1,'Orchestrator','retry probe cap','doing',3, now() - interval '10 minutes', now() - interval '10 minutes') returning id`,
    [home.id])).rows[0];
  const originalWrites = await writesOn();

  try {
    // ── A. fail-closed auth ─────────────────────────────────────
    console.log('--- A · fail-closed authentication ---');
    const badStrict = startServer(3395, { SWARM_REQUIRE_AUTH: '1', SWARM_UI_USER: '', SWARM_UI_PASS: '', SWARM_SECRETS_FILE: NO_SECRETS, SWARM_FIREBASE_WEB_API_KEY: '', SWARM_FIREBASE_PROJECT_ID: '', SWARM_OPERATOR_EMAILS: '' });
    const badExit = await new Promise((resolve) => {
      const timer = setTimeout(() => { badStrict.kill('SIGKILL'); resolve(-1); }, 5000);
      badStrict.on('exit', (code) => { clearTimeout(timer); resolve(code); });
    });
    ok('A1 · strict mode refuses to start without Firebase sign-in config + operator allow-list',
      badExit === 1 && /refusing to start/.test(badStrict.output), `exit ${badExit}`);

    const strict = startServer(3394, { SWARM_REQUIRE_AUTH: '1', SWARM_UI_USER: 'ops', SWARM_UI_PASS: 'p3-check',
      SWARM_SECRETS_FILE: NO_SECRETS, SWARM_FIREBASE_WEB_API_KEY: fbMock.key, SWARM_FIREBASE_PROJECT_ID: fbMock.projectId,
      SWARM_FIREBASE_AUTH_BASE: fbMock.base, SWARM_OPERATOR_EMAILS: 'ops@example.test' });
    try {
      const up = await waitHealth(3394);
      const anon = await fetch('http://127.0.0.1:3394/api/stats');
      const wrong = await fetch('http://127.0.0.1:3394/api/stats', { headers: { authorization: 'Basic ' + Buffer.from('ops:nope').toString('base64') } });
      const good = await fetch('http://127.0.0.1:3394/api/stats', { headers: { authorization: 'Basic ' + Buffer.from('ops:p3-check').toString('base64') } });
      const bogus = await call('http://127.0.0.1:3394/api/stats', { key: 'swk_not_a_real_key' });
      ok('A2 · strict mode requires credentials on every route',
        up && anon.status === 401 && wrong.status === 401 && good.status === 200 && bogus.status === 401,
        `anon ${anon.status} · wrong basic ${wrong.status} · correct basic ${good.status} · bogus key ${bogus.status}`);
    } finally { strict.kill('SIGTERM'); }

    const bogus = await call(`${API}/api/stats`, { key: 'swk_not_a_real_key' });
    const bogusWrite = await call(`${API}/api/swarm/writes`, { method: 'POST', key: 'swk_not_a_real_key', body: { on: false } });
    ok('A3 · an invalid key is refused, never mapped to the default organisation',
      bogus.status === 401 && bogusWrite.status === 401, `read ${bogus.status} · write ${bogusWrite.status}`);

    // ── B. secrets never in settings ────────────────────────────
    console.log('--- B · secrets hygiene ---');
    const llmKeyReject = await call(`${API}/api/settings/llm`, { method: 'POST', key: adminA.key, body: { key: 'sk-should-never-be-stored', url: 'http://127.0.0.1:11434/v1', model: 'x' } });
    const llmStored = (await q(`select value from settings where key='llm'`)).rows[0]?.value || {};
    const settingsForKey = await q(`select key from settings where value::text ~ '(sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,})'`);
    ok('B1 · the settings API refuses provider keys', llmKeyReject.status === 400 && !('key' in llmStored), `status ${llmKeyReject.status}`);
    ok('B2 · no secret-shaped value is stored in settings', settingsForKey.rows.length === 0, `${settingsForKey.rows.length} row(s) matched`);
    const llmReadKey = await call(`${API}/api/settings/llm`, { key: readA.key });
    ok('B3 · a read key cannot read global settings', llmReadKey.status === 403, `status ${llmReadKey.status}`);

    // ── C. tenant isolation ─────────────────────────────────────
    console.log('--- C · tenant isolation ---');
    const statsA = await call(`${API}/api/stats`, { key: adminA.key });
    const statsB = await call(`${API}/api/stats`, { key: adminB.key });
    ok('C1 · stats are counted per organisation',
      Number(statsA.json?.subjects?.total) >= 1 && Number(statsB.json?.subjects?.total) === 0 && Number(statsB.json?.incidents?.open) === 0,
      `A subjects ${statsA.json?.subjects?.total} · B subjects ${statsB.json?.subjects?.total}`);

    const listB = await call(`${API}/api/incidents?status=open`, { key: adminB.key });
    const inList = (listB.json?.incidents || []).some(i => i.id === incidentA.id);
    const oneB = await call(`${API}/api/incidents/${incidentA.id}`, { key: adminB.key });
    const oneA = await call(`${API}/api/incidents/${incidentA.id}`, { key: adminA.key });
    ok('C2 · another tenant cannot read an incident', !inList && oneB.status === 404 && oneA.status === 200,
      `list leak ${inList} · B ${oneB.status} · A ${oneA.status}`);

    const diagB = await call(`${API}/api/incidents/${incidentA.id}/diagnose`, { method: 'POST', key: adminB.key });
    const diagRead = await call(`${API}/api/incidents/${incidentA.id}/diagnose`, { method: 'POST', key: readA.key });
    ok('C3 · another tenant cannot act on an incident, and read keys cannot write',
      diagB.status === 404 && diagRead.status === 403, `B ${diagB.status} · readA ${diagRead.status}`);

    const approvalsB = await call(`${API}/api/approvals`, { key: adminB.key });
    const approvalLeak = (approvalsB.json?.approvals || []).some(a => a.id === approvalA.id);
    const approveB = await call(`${API}/api/approvals/${approvalA.id}/approve`, { method: 'POST', key: adminB.key, body: { by: 'intruder' } });
    const approveRead = await call(`${API}/api/approvals/${approvalA.id}/approve`, { method: 'POST', key: readB.key, body: { by: 'reader' } });
    ok('C4 · approvals are invisible and inert across tenants',
      !approvalLeak && approveB.status === 404 && approveRead.status === 403,
      `leak ${approvalLeak} · B ${approveB.status} · readB ${approveRead.status}`);

    const keysB = await call(`${API}/api/keys`, { key: adminB.key });
    const keyLeak = (keysB.json?.keys || []).some(k => k.id === adminA.id);
    const revokeCross = await call(`${API}/api/keys/${adminA.id}`, { method: 'DELETE', key: adminB.key });
    ok('C5 · key administration cannot cross organisations', !keyLeak && revokeCross.status === 404,
      `leak ${keyLeak} · delete ${revokeCross.status}`);

    const orgsB = await call(`${API}/api/orgs`, { key: adminB.key });
    ok('C6 · an organisation key sees only its own organisation',
      (orgsB.json?.orgs || []).every(o => o.id === other.id) && (orgsB.json?.orgs || []).length === 1,
      `${(orgsB.json?.orgs || []).length} org(s)`);

    const tasksB = await call(`${API}/api/tasks`, { key: adminB.key });
    const taskLeak = (tasksB.json?.tasks || []).some(t => t.id === taskA.id);
    const touchTask = await call(`${API}/api/tasks/${taskA.id}/status`, { method: 'POST', key: adminB.key, body: { status: 'done' } });
    ok('C7 · tasks are invisible and untouchable across tenants', !taskLeak && touchTask.status === 404,
      `leak ${taskLeak} · status ${touchTask.status}`);

    const msgsB = await call(`${API}/api/messages?agent=Orchestrator`, { key: adminB.key });
    ok('C8 · agent messages are scoped to the caller organisation',
      (msgsB.json?.messages || []).every(m => m.org_id === other.id), `${(msgsB.json?.messages || []).length} message(s)`);

    // ── D. kill switch ──────────────────────────────────────────
    console.log('--- D · kill switch ---');
    const off = await call(`${API}/api/swarm/writes`, { method: 'POST', body: { on: false } });
    const view = await call(`${API}/api/swarm/writes`);
    const stored = (await q(`select value from settings where key='writes'`)).rows[0]?.value;
    let assertBlocked = false, deployBlocked = false, rollbackBlocked = false;
    try { await assertWrites('probe'); } catch (e) { assertBlocked = e.code === 'WRITES_DISABLED'; }
    try { await deploy({ subject: 'orilee', sha: 'deadbeef' }); } catch (e) { deployBlocked = e.code === 'WRITES_DISABLED'; }
    try { await rollback('00000000-0000-0000-0000-000000000000', 'probe'); } catch (e) { rollbackBlocked = e.code === 'WRITES_DISABLED'; }
    ok('D1 · the kill switch turns off, mirrors to the setting and blocks writes',
      off.status === 200 && off.json?.writes === false && view.json?.writes === false && stored?.on === false,
      `post ${off.status} · read ${view.json?.writes} · stored ${JSON.stringify(stored)}`);
    ok('D2 · asserts, deploys and rollbacks all refuse while off',
      assertBlocked && deployBlocked && rollbackBlocked, `assert ${assertBlocked} · deploy ${deployBlocked} · rollback ${rollbackBlocked}`);
    const on = await call(`${API}/api/swarm/writes`, { method: 'POST', body: { on: true } });
    ok('D3 · turning it back on restores the write path', on.status === 200 && on.json?.writes === true && (await writesOn()) === true);

    // ── E. bounded retries ──────────────────────────────────────
    console.log('--- E · bounded worker retries ---');
    const staleMs = (await q(`select 1`)).rowCount; // keep pool warm
    void staleMs;
    await q(`update tasks set last_beat = now() - interval '10 minutes', claimed_at = now() - interval '10 minutes' where id = any($1::bigint[])`,
      [[staleOpen.id, staleDrop.id]]);
    await requeueStale();
    const afterOpen = (await q('select status, attempts from tasks where id=$1', [staleOpen.id])).rows[0];
    const afterDrop = (await q('select status, result from tasks where id=$1', [staleDrop.id])).rows[0];
    ok('E1 · a stale task with attempts left goes back to the queue',
      afterOpen.status === 'open' && afterOpen.attempts === 1, `status ${afterOpen.status}`);
    ok('E2 · a stale task at the attempt cap reaches a clear terminal state',
      afterDrop.status === 'dropped' && /abandoned after 3 attempts/.test(afterDrop.result || ''),
      `status ${afterDrop.status}`);

    // ── F. graceful shutdown ────────────────────────────────────
    console.log('--- F · graceful shutdown ---');
    const drain = startServer(3397, { SWARM_WORKERS: '1', SWARM_PROBE: '1', SWARM_EVERY_MS: '1000' });
    const drainUp = await waitHealth(3397);
    await sleep(500);
    const t0 = Date.now();
    drain.kill('SIGTERM');
    const drainExit = await new Promise((resolve) => {
      const timer = setTimeout(() => { drain.kill('SIGKILL'); resolve(-1); }, 8000);
      drain.on('exit', (code) => { clearTimeout(timer); resolve(code); });
    });
    ok('F1 · SIGTERM drains timers, workers and the pool, then exits 0',
      drainUp && drainExit === 0 && /drained/.test(drain.output) && Date.now() - t0 < 8000,
      `exit ${drainExit} in ${Date.now() - t0}ms`);
  } finally {
    // restore the kill-switch state and remove test rows
    await setWrites(originalWrites).catch(() => {});
    for (const k of keys) await revokeKey(k.id).catch(() => {});
    await q('delete from tasks where id = any($1::bigint[])', [[taskA.id, staleOpen.id, staleDrop.id]]).catch(() => {});
    await q('delete from approvals where id=$1', [approvalA.id]).catch(() => {});
    await q('delete from incidents where id=$1', [incidentA.id]).catch(() => {});
    await q('delete from api_keys where org_id=$1', [other.id]).catch(() => {});
    await q('delete from orgs where id=$1', [other.id]).catch(() => {});
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  return fail === 0;
}

main().then(async (g) => { await fbMock.close().catch(() => {}); await pool.end(); process.exit(g ? 0 : 1); })
  .catch(async (e) => { console.error('acceptance error:', e); await fbMock.close().catch(() => {}); await pool.end(); process.exit(2); });
