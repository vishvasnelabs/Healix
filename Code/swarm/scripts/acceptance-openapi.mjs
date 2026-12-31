#!/usr/bin/env node
// Stage 9.4 OpenAPI contract check against a running HEALIX API.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const API = (process.env.SWARM_API || 'http://127.0.0.1:3300').replace(/\/$/, '');
const OUT = path.join(os.homedir(), '.local/share/healix-eval/openapi-last.json');
let pass = 0, fail = 0; const results = [];
const ok = (id, name, cond, detail = '') => { results.push({ id, name, pass: Boolean(cond), detail }); if (cond) { pass++; console.log(`PASS  ${id} · ${name}${detail ? ' — ' + detail : ''}`); } else { fail++; console.log(`FAIL  ${id} · ${name}${detail ? ' — ' + detail : ''}`); } };

async function main() {
  const r = await fetch(`${API}/openapi.json`, { signal: AbortSignal.timeout(5000) }).catch(e => ({ ok: false, status: 0, statusText: String(e?.message || e) }));
  let spec = null; let text = '';
  if (r.text) { const tr = r.clone ? r : r; text = await tr.text().catch(() => ''); try { spec = JSON.parse(text); } catch { /* invalid */ } }
  ok('O1', 'GET /openapi.json serves an OpenAPI 3 JSON document', r.status === 200 && spec?.openapi?.startsWith('3.'), `HTTP ${r.status} · openapi ${spec?.openapi || 'invalid'}`);
  const paths = spec?.paths ? Object.keys(spec.paths) : [];
  ok('O2', 'contract covers API routes (>= 60 paths, core routes present)',
    paths.length >= 60 && ['/api/health', '/ready', '/api/auth/login', '/api/auth/register', '/api/auth/google', '/api/auth/config', '/api/auth/forgot-password', '/api/incidents', '/api/thread/{id}', '/api/approvals/{id}/{action}', '/api/deploy', '/api/keys', '/api/hooks', '/api/swarm/writes', '/openapi.json'].every(p => paths.includes(p)),
    `${paths.length} paths · ${Object.values(spec?.paths || {}).reduce((n, x) => n + Object.keys(x).length, 0)} operations`);
  ok('O3', 'security schemes and scopes documented',
    Boolean(spec?.components?.securitySchemes?.cookieAuth) && Boolean(spec?.components?.securitySchemes?.bearerAuth) && /read.*write.*admin|scopes/.test(JSON.stringify(spec?.components?.securitySchemes?.bearerAuth || {}) + JSON.stringify(spec?.info || {})),
    Object.keys(spec?.components?.securitySchemes || {}).join(', '));
  ok('O4', 'Error envelope and webhook signature contract documented',
    Array.isArray(spec?.components?.schemas?.Error?.required) && spec.components.schemas.Error.required.includes('error')
      && /x-swarm-signature/.test(spec?.info?.description || '') && /sha256=/.test(spec?.info?.description || '')
      && Boolean(spec?.components?.schemas?.WebhookEnvelope),
    'Error{error,code?,scope?} · WebhookEnvelope · x-swarm-signature sha256=HMAC');
  const report = { generated_at: new Date().toISOString(), api: API, pass, fail, ok: fail === 0, results };
  await fsp.mkdir(path.dirname(OUT), { recursive: true });
  await fsp.writeFile(OUT, JSON.stringify(report, null, 2) + '\n');
  console.log(`\n${pass} passed, ${fail} failed · report ${OUT}`);
  return fail === 0 ? 0 : 1;
}
main().then(code => process.exit(code)).catch(e => { console.error('openapi acceptance error:', e?.stack || e); process.exit(2); });
