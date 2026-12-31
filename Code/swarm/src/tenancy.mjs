// Tenancy · whose data is this.
// A key identifies an organisation; every read is filtered by it, and the filter
// lives in the query, not in the caller's good intentions.

import crypto from 'node:crypto';
import { q } from './db.mjs';

export const hashKey = (k) => crypto.createHash('sha256').update(String(k)).digest('hex');

export async function defaultOrg() {
  return (await q(`select * from orgs order by created_at limit 1`)).rows[0];
}

export async function createOrg({ slug, name }) {
  const r = await q(`insert into orgs(slug,name) values ($1,$2)
                     on conflict (slug) do update set name=excluded.name returning *`, [slug, name]);
  return r.rows[0];
}

// the plaintext key is returned once and never stored
export async function createApiKey({ orgId, name, scopes = ['read'] }) {
  const raw = `swk_${crypto.randomBytes(24).toString('base64url')}`;
  const prefix = raw.slice(0, 12);
  const r = await q(`insert into api_keys(org_id,name,prefix,key_hash,scopes)
                     values ($1,$2,$3,$4,$5) returning id, org_id, name, prefix, scopes, created_at`,
    [orgId, name, prefix, hashKey(raw), JSON.stringify(scopes)]);
  return { ...r.rows[0], key: raw };
}

export async function resolveKey(header) {
  const m = String(header || '').match(/^Bearer\s+(swk_\S+)$/);
  if (!m) return null;
  const r = await q(`select k.*, o.slug as org_slug, o.name as org_name
                       from api_keys k join orgs o on o.id=k.org_id
                      where k.key_hash=$1 and k.revoked_at is null`, [hashKey(m[1])]);
  const key = r.rows[0];
  if (!key) return null;
  await q('update api_keys set last_used_at=now() where id=$1', [key.id]);
  return key;
}

export async function revokeKey(id, orgId = null) {
  const r = orgId
    ? await q('update api_keys set revoked_at=now() where id=$1 and org_id=$2 returning id', [id, orgId])
    : await q('update api_keys set revoked_at=now() where id=$1 returning id', [id]);
  if (!r.rows[0]) return { revoked: null, notFound: true };
  return { revoked: r.rows[0].id };
}

// scopes: 'read' | 'write' | 'admin'
export function can(key, scope) {
  if (!key) return false;
  const s = key.scopes || [];
  if (s.includes('admin')) return true;
  if (scope === 'read') return s.includes('read') || s.includes('write');
  if (scope === 'write') return s.includes('write');
  return false;
}

// the org a request acts for: a key wins; a presented-but-invalid credential
// never falls back to the default org; only a genuinely anonymous request in
// non-strict mode may use the default org (the local console).
export async function contextFor(req) {
  const header = String(req.headers.authorization || '');
  const key = await resolveKey(header);
  if (key) return { org: { id: key.org_id, slug: key.org_slug, name: key.org_name }, key, via: 'key' };
  if (/^Bearer\s+\S+/i.test(header)) {
    return { org: null, key: null, via: 'invalid' };
  }
  const org = await defaultOrg();
  return { org, key: null, via: 'default' };
}

export async function subjectsFor(orgId) {
  return (await q('select * from subjects where org_id=$1 order by name', [orgId])).rows;
}
