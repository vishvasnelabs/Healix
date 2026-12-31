// Phase 6 acceptance · productisation
// A. an API key identifies an organisation, and another tenant cannot read its data
// B. scopes are enforced
// C. the wizard validates before it watches anything
// D. webhooks are signed and delivery is recorded
// E. reports carry denominators
// F. the kill switch is on the surface and survives

import http from 'node:http';
import crypto from 'node:crypto';
import { q, pool } from '../src/db.mjs';
import { createOrg, createApiKey, revokeKey } from '../src/tenancy.mjs';
import { createHook, emit } from '../src/webhooks.mjs';
import { sla } from '../src/reports.mjs';

let pass = 0, fail = 0;
const ok = (n, c, d = '') => { c ? (pass++, console.log(`PASS  ${n}${d ? ' — ' + d : ''}`)) : (fail++, console.log(`FAIL  ${n}${d ? ' — ' + d : ''}`)); };
const API = 'http://127.0.0.1:3300';

const BASIC = process.env.SWARM_UI_USER
  ? 'Basic ' + Buffer.from(`${process.env.SWARM_UI_USER}:${process.env.SWARM_UI_PASS}`).toString('base64')
  : null;

const call = async (path, { method = 'GET', body, key } = {}) => {
  const authorization = key ? `Bearer ${key}` : BASIC;
  const r = await fetch(`${API}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(authorization ? { authorization } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: await r.json().catch(() => null) };
};

const slug = (p) => `${p}-${crypto.randomBytes(3).toString('hex')}`;

async function main() {
  const home = (await q(`select * from orgs order by created_at limit 1`)).rows[0];
  const other = await createOrg({ slug: slug('tenant'), name: 'Second tenant' });

  // ── A. tenant isolation ────────────────────────────────────
  const keyA = await createApiKey({ orgId: home.id, name: 'test-a', scopes: ['read', 'write'] });
  const keyB = await createApiKey({ orgId: other.id, name: 'test-b', scopes: ['read'] });

  const subB = await call('/api/subjects', {
    method: 'POST', key: keyB.key,
    body: { slug: slug('b'), name: 'Tenant B service', health_url: 'https://example.com/health', tier: 'T0' },
  });
  // key B is read-only, so creation must be refused; create it with a write key instead
  const keyBw = await createApiKey({ orgId: other.id, name: 'test-bw', scopes: ['read', 'write'] });
  const subB2 = await call('/api/subjects', {
    method: 'POST', key: keyBw.key,
    body: { slug: slug('b2'), name: 'Tenant B service', health_url: 'https://example.com/health', tier: 'T0' },
  });
  ok('A · a read-only key cannot create a subject', subB.status === 403, `status ${subB.status}`);
  ok('A · a write key can', subB2.json?.ok === true, subB2.json?.subject?.slug || JSON.stringify(subB2.json));

  const listA = await call('/api/subjects', { key: keyA.key });
  const listB = await call('/api/subjects', { key: keyB.key });
  const namesA = (listA.json.subjects || []).map(s => s.slug);
  const namesB = (listB.json.subjects || []).map(s => s.slug);
  ok('A · tenant A cannot see tenant B\'s subject', !namesA.includes(subB2.json.subject.slug),
    `A sees ${namesA.length} · B sees ${namesB.length}`);
  ok('A · tenant B sees only its own', namesB.length === 1 && namesB[0] === subB2.json.subject.slug, namesB.join(', '));

  // cross-tenant incident read
  const inc = (await q(`insert into incidents(subject_id,kind,severity,title,detail,fingerprint,tier)
      values ($1,'health','high','Tenant B incident','detail',md5(random()::text),'T0') returning id`,
    [subB2.json.subject.id])).rows[0];
  const peek = await call(`/api/incidents/${inc.id}`, { key: keyA.key });
  const own = await call(`/api/incidents/${inc.id}`, { key: keyBw.key });
  ok('A · an incident is invisible to another tenant', peek.status === 404 && own.status === 200,
    `A ${peek.status} · B ${own.status}`);

  // ── B. scopes ───────────────────────────────────────────────
  const ro = await createApiKey({ orgId: home.id, name: 'test-ro', scopes: ['read'] });
  const writeAttempt = await call('/api/swarm/writes', { method: 'POST', key: ro.key, body: { on: false } });
  ok('B · a read key cannot press the kill switch', writeAttempt.status === 403, `status ${writeAttempt.status}`);

  // ── C. the wizard ───────────────────────────────────────────
  const bad = await call('/api/subjects', { method: 'POST', key: keyA.key,
    body: { slug: 'Bad Slug', name: '', health_url: 'ftp://x', tier: 'T9' } });
  const badErrs = bad.json?.errors || [];
  ok('C · invalid input is refused with reasons', bad.status === 400 && badErrs.length >= 4, badErrs.join(' · ').slice(0, 120));

  const good = await call('/api/subjects', { method: 'POST', key: keyA.key,
    body: { slug: slug('wiz'), name: 'Wizard subject', health_url: 'https://example.com/health',
            tier: 'T1', checks: [{ label: 'health', url: 'https://example.com/health', expect_status: 200 }] } });
  const dupe = await call('/api/subjects', { method: 'POST', key: keyA.key,
    body: { slug: good.json?.subject?.slug, name: 'Again', health_url: 'https://example.com/health' } });
  ok('C · a valid subject is created', good.status === 200 && good.json.ok, good.json?.subject?.slug || '');
  ok('C · a duplicate slug is refused', dupe.status === 400 && /already watched/.test(dupe.json?.errors?.[0] || ''),
    dupe.json?.errors?.[0]);

  // ── D. webhooks ─────────────────────────────────────────────
  let received = null, signature = null;
  const hookSrv = http.createServer((req, res) => {
    let b = '';
    req.on('data', c => b += c);
    req.on('end', () => { received = b; signature = req.headers['x-swarm-signature']; res.writeHead(204); res.end(); });
  });
  await new Promise(r => hookSrv.listen(3998, '127.0.0.1', r));

  const hook = await createHook({ orgId: home.id, url: 'http://127.0.0.1:3998/hook' });
  const res1 = await emit('incident.opened', { id: 'test', title: 'signed payload' }, home.id);
  await new Promise(r => setTimeout(r, 150));
  hookSrv.close();

  const expected = 'sha256=' + crypto.createHmac('sha256', hook.secret).update(received || '').digest('hex');
  ok('D · the webhook fires', Boolean(received) && res1.length === 1, `${res1.length} delivery attempt(s)`);
  ok('D · the payload is signed and verifies', signature === expected, signature?.slice(0, 22) + '…');
  const dv = Number((await q(`select count(*) n from webhook_deliveries where webhook_id=$1`, [hook.id])).rows[0].n);
  ok('D · the delivery is recorded', dv >= 1, `${dv} row(s)`);

  // ── E. reports ──────────────────────────────────────────────
  const r = await sla({ orgId: home.id, days: 30 });
  ok('E · the SLA report carries denominators',
    typeof r.totals.incidents === 'number' && Array.isArray(r.subjects) && 'cost_per_incident_usd' in r.totals,
    `${r.totals.incidents} incidents · ${r.subjects.length} subject(s) · cost/incident ${r.totals.cost_per_incident_usd}`);

  // ── F. the kill switch ──────────────────────────────────────
  const off = await call('/api/swarm/writes', { method: 'POST', key: keyA.key, body: { on: false } });
  const view = await call('/api/swarm');
  const stored = (await q(`select value from settings where key='writes'`)).rows[0];
  const on = await call('/api/swarm/writes', { method: 'POST', key: keyA.key, body: { on: true } });
  ok('F · the kill switch is on the surface and persisted',
    off.json?.writes === false && view.json?.writes === false && stored?.value?.on === false && on.json?.writes === true,
    `off → writes ${view.json?.writes} · stored ${JSON.stringify(stored?.value)} → back on`);

  // cleanup
  for (const k of [keyA, keyB, keyBw, ro]) await revokeKey(k.id).catch(() => {});
  await q(`delete from webhooks where org_id=$1`, [home.id]);
  await q(`delete from api_keys where org_id=$1`, [other.id]);
  await q(`delete from subjects where org_id=$1`, [other.id]);
  await q(`delete from orgs where id=$1`, [other.id]);
  await q(`delete from subjects where slug like 'wiz-%'`);

  console.log(`\n${pass} passed, ${fail} failed`);
  return fail === 0;
}

main().then(async g => { await pool.end(); process.exit(g ? 0 : 1); })
      .catch(async e => { console.error('acceptance error:', e); await pool.end(); process.exit(2); });
