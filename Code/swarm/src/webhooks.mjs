// Webhooks · signed, retried once, and recorded whether they land or not.
// A delivery that silently fails is worse than no webhook at all, so every
// attempt is written down with its status.

import crypto from 'node:crypto';
import { q } from './db.mjs';
import { emitOutboxNow } from './outbox.mjs';

export const EVENTS = ['incident.opened', 'incident.resolved', 'patch.opened', 'deployment.staged', 'deployment.rolled_back'];

export function sign(secret, body) {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');
}

export async function createHook({ orgId, url, events = EVENTS, secret = null }) {
  const s = secret || `whsec_${crypto.randomBytes(18).toString('base64url')}`;
  const r = await q(`insert into webhooks(org_id,url,secret,events) values ($1,$2,$3,$4)
                     returning id, org_id, url, events, active, created_at`, [orgId, url, s, JSON.stringify(events)]);
  return { ...r.rows[0], secret: s };
}

export async function emit(event, payload, orgId = null, opts = {}) {
  // every webhook event goes through the transactional outbox: signed, retried,
  // recorded per attempt, and de-duplicated by its outbox id
  return emitOutboxNow(event, payload, orgId, opts);
}

export async function deliveries(orgId = null) {
  return (await q(`select d.*, w.url from webhook_deliveries d join webhooks w on w.id=d.webhook_id
                    where ($1::uuid is null or w.org_id=$1) order by d.at desc limit 30`, [orgId])).rows;
}
