// Map console operator emails to isolated workspaces.
// Owner emails keep the existing development workspace; every other allowed
// operator gets a fresh organisation created on first sign-in.
import crypto from 'node:crypto';
import { q } from './db.mjs';
import { defaultOrg, createOrg } from './tenancy.mjs';
import { secret } from './secrets.mjs';
import { firebaseOperators } from './firebase-auth.mjs';

export function ownerEmails() {
  const raw = process.env.SWARM_OWNER_EMAILS || secret('SWARM_OWNER_EMAILS') || '';
  const list = raw.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  if (list.length) return list;
  const first = firebaseOperators()[0];
  return first ? [first] : [];
}

export async function userOrgForLogin(emailInput, displayName = '') {
  const email = String(emailInput || '').trim().toLowerCase();
  const display = String(displayName || '').trim().slice(0, 80);
  if (!email) throw new Error('userOrgForLogin requires an email');
  const owners = ownerEmails();
  if (owners.includes(email)) {
    const org = await defaultOrg();
    if (!org) throw new Error('default workspace is missing');
    await q(`insert into console_users(email, org_id, role, display_name, last_login_at)
             values ($1,$2,'owner',nullif($3,''),now())
             on conflict(email) do update
               set org_id=excluded.org_id, role='owner', last_login_at=now(),
                   display_name=coalesce(nullif(excluded.display_name,''), console_users.display_name)`, [email, org.id, display]);
    return { org, role: 'owner' };
  }
  const existing = await q(`select cu.org_id, cu.role, o.id, o.slug, o.name
                              from console_users cu join orgs o on o.id=cu.org_id
                             where cu.email=$1`, [email]);
  if (existing.rows[0]) {
    const row = existing.rows[0];
    await q("update console_users set last_login_at=now(), display_name=coalesce(nullif($2,''), display_name) where email=$1", [email, display]);
    return { org: { id: row.id, slug: row.slug, name: row.name }, role: row.role || 'operator' };
  }
  const slug = 'user-' + crypto.createHash('sha256').update(email).digest('hex').slice(0, 12);
  const org = await createOrg({ slug, name: display || `${email.split('@')[0]}'s workspace` });
  const row = await q(`insert into console_users(email, org_id, role, display_name, last_login_at)
                       values ($1,$2,'operator',nullif($3,''),now())
                       on conflict(email) do update set last_login_at=now(), display_name=coalesce(nullif(excluded.display_name,''), console_users.display_name)
                       returning org_id, role`, [email, org.id, display]);
  return { org, role: row.rows[0]?.role || 'operator', fresh: true };
}

export async function userInfoForSession(email, orgId = null) {
  const row = (await q(`select cu.role, coalesce(cu.org_id, $2) as org_id, o.slug, o.name
                          from (select 1) x
                          left join console_users cu on cu.email=$1
                          left join orgs o on o.id=coalesce(cu.org_id, $2)
                         limit 1`, [String(email || '').toLowerCase(), orgId])).rows[0];
  if (!row) return { org: null, role: null };
  return { org: row.org_id ? { id: row.org_id, slug: row.slug, name: row.name } : null, role: row.role || null };
}
