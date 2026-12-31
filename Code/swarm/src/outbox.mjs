// Transactional outbox (stage 4.5).
// State changes and their events are written in the same database transaction;
// delivery happens afterwards (immediately on a best-effort kick, and durably
// from the outbox-dispatch schedule). Deliveries carry an HMAC signature and
// an outbox id so retries and receivers can de-duplicate.

import crypto from 'node:crypto';
import { randomUUID } from 'node:crypto';
import { q } from './db.mjs';

const MAX_ATTEMPTS = () => Number(process.env.SWARM_OUTBOX_MAX_ATTEMPTS || 5);
const TIMEOUT_MS = () => Number(process.env.SWARM_OUTBOX_TIMEOUT_MS || 6000);
const dbq = (client, text, params) => (client ? client.query(text, params) : q(text, params));

export function sign(secret, body) {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');
}

export async function enqueueOutbox({ orgId = null, kind = 'webhook', event, payload = {}, dedupeKey = null, availableAt = null } = {}, client = null) {
  if (!event) throw new Error('outbox: event required');
  const key = dedupeKey || `auto:${event}:${randomUUID()}`;
  const r = await dbq(client, `insert into outbox(org_id,kind,event,payload,dedupe_key,available_at)
        values ($1,$2,$3,$4::jsonb,$5, coalesce($6::timestamptz, now()))
        on conflict (dedupe_key) do nothing
        returning *`, [orgId, kind, event, JSON.stringify(payload || {}), key, availableAt]);
  if (r.rows && r.rows[0]) return r.rows[0];
  const ex = await dbq(client, 'select * from outbox where dedupe_key=$1', [key]);
  return ex.rows?.[0] || null;
}

export const enqueueNotification = ({ orgId = null, event, payload = {}, dedupeKey = null } = {}, client = null) =>
  enqueueOutbox({ orgId, kind: 'notification', event, payload, dedupeKey }, client);

async function post(url, body, headers = {}) {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS()),
    });
    const ok = res.status >= 200 && res.status < 300;
    return { ok, status: res.status, error: ok ? null : `HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, status: 0, error: String(e?.message || e).slice(0, 300) };
  }
}

async function deliverWebhook(row, attemptNo) {
  const hooks = (await q(`select * from webhooks where active and ($1::uuid is null or org_id=$1)`, [row.org_id])).rows
    .filter(h => (h.events || []).includes(row.event) || (h.events || []).length === 0);
  if (!hooks.length) return { ok: true, deliveries: [], channel: 'none' };

  const body = JSON.stringify({ event: row.event, at: new Date().toISOString(), data: row.payload });
  const deliveries = [];
  let allOk = true;
  for (const h of hooks) {
    const done = (await q(`select 1 from webhook_deliveries
                            where outbox_id=$1 and webhook_id=$2 and status between 200 and 299 limit 1`,
      [row.id, h.id])).rows[0];
    if (done) { deliveries.push({ hook: h.id, ok: true, status: 200, error: null, attempts: attemptNo, replayed: true }); continue; }
    const pf = await post(h.url, body, {
      'x-swarm-event': row.event,
      'x-swarm-signature': sign(h.secret, body),
      'x-swarm-outbox-id': String(row.id),
      'x-swarm-attempt': String(attemptNo),
    });
    await q(`insert into webhook_deliveries(webhook_id,event,payload,status,attempts,error,outbox_id)
             values ($1,$2,$3,$4,$5,$6,$7)`, [h.id, row.event, body, pf.status, attemptNo, pf.error, row.id]);
    deliveries.push({ hook: h.id, ok: pf.ok, status: pf.status, error: pf.error, attempts: attemptNo });
    if (!pf.ok) allOk = false;
  }
  return { ok: allOk, deliveries, error: allOk ? null : (deliveries.find(d => !d.ok)?.error || 'webhook delivery failed') };
}

async function deliverNotification(row, attemptNo) {
  const p = row.payload || {};
  const url = p.url || process.env.SWARM_NOTIFY_WEBHOOK || '';
  let res = { ok: true, status: 0, error: null };
  if (url) {
    res = await post(url, JSON.stringify({
      event: row.event, outbox_id: row.id, attempt: attemptNo, at: new Date().toISOString(), data: p,
    }), {
      'x-swarm-event': row.event,
      'x-swarm-outbox-id': String(row.id),
      'x-swarm-attempt': String(attemptNo),
    });
  }
  let channel = url ? 'webhook' : 'ledger';
  let target = null;
  try { target = url ? new URL(url).host : null; } catch { /* malformed URL behaves as no target */ }

  // exactly one notifications row per outbox row; later attempts update its outcome
  const existing = (await q('select id from notifications where outbox_id=$1 limit 1', [row.id])).rows[0];
  if (existing) {
    await q('update notifications set ok=$2, error=$3, at=now() where id=$1', [existing.id, res.ok, res.error]);
  } else {
    await q(`insert into notifications(incident_id,fingerprint,channel,target,ok,error,outbox_id)
             values ($1,$2,$3,$4,$5,$6,$7)`,
      [p.incident_id || null, p.fingerprint || `outbox:${row.id}`, channel, target, res.ok, res.error, row.id]);
  }
  return { ok: res.ok, deliveries: url ? [{ hook: 'notification', ...res }] : [], channel, error: res.error };
}

export async function deliverOutboxRow(row) {
  if (!row || row.status !== 'pending') return { ok: true, skipped: true, deliveries: [], attempts: row?.attempts || 0 };
  const attemptNo = Number(row.attempts || 0) + 1;
  const out = row.kind === 'notification' ? await deliverNotification(row, attemptNo) : await deliverWebhook(row, attemptNo);
  if (out.ok) {
    await q(`update outbox set status='delivered', attempts=$2, delivered_at=now(), last_error=null where id=$1`, [row.id, attemptNo]);
    return { ok: true, outboxId: row.id, attempts: attemptNo, deliveries: out.deliveries || [], channel: out.channel, error: null };
  }
  const exhausted = attemptNo >= MAX_ATTEMPTS();
  const backoffSec = Math.min(300, Math.pow(2, attemptNo) * 5);
  await q(`update outbox set attempts=$2, status=$3, last_error=$4,
             available_at = now() + ($5::int * interval '1 second') where id=$1`,
    [row.id, attemptNo, exhausted ? 'failed' : 'pending', out.error || 'delivery failed', backoffSec]);
  return { ok: false, outboxId: row.id, attempts: attemptNo, status: exhausted ? 'failed' : 'pending', error: out.error, deliveries: out.deliveries || [] };
}

export async function dispatchOutboxBatch({ limit = 25, id = null } = {}) {
  const rows = id
    ? (await q(`select * from outbox where id=$1 and status='pending'`, [id])).rows
    : (await q(`select * from outbox where status='pending' and available_at <= now() order by id limit $1`, [limit])).rows;
  const results = [];
  for (const row of rows) results.push(await deliverOutboxRow(row));
  return {
    processed: results.length,
    delivered: results.filter(r => r.ok).length,
    failed: results.filter(r => !r.ok).length,
    results,
  };
}

/** Legacy emitters call this: write the row, then attempt delivery now. */
export async function emitOutboxNow(event, payload, orgId = null, { dedupeKey = null, kind = 'webhook' } = {}) {
  const row = await enqueueOutbox({ orgId, kind, event, payload, dedupeKey });
  if (!row || row.status !== 'pending') return [];
  const out = await deliverOutboxRow(row);
  return (out.deliveries || []).map(d => ({ hook: d.hook, ok: d.ok, status: d.status, error: d.error, attempts: d.attempts }));
}
