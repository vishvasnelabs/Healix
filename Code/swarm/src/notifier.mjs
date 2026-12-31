// Notifier · one message per fault, not one per occurrence.
// Channel is configured by environment; with no channel, the decision is still
// recorded in the notifications table so the quiet window is observable.

import { q } from './db.mjs';
import { enqueueOutbox, deliverOutboxRow } from './outbox.mjs';

export async function notifyIncident(incident, subject, { reason = 'opened' } = {}) {
  const quietMin = Number(process.env.SWARM_QUIET_MIN || 30);
  const recent = await q(
    `select id, at from notifications
      where fingerprint=$1 and at > now() - ($2 || ' minutes')::interval
      order by at desc limit 1`, [incident.fingerprint, quietMin]);
  if (recent.rowCount) return { sent: false, quiet: true, since: recent.rows[0].at };

  const url = process.env.SWARM_NOTIFY_WEBHOOK || '';
  const row = await enqueueOutbox({
    orgId: subject?.org_id || null, kind: 'notification', event: 'incident.notification',
    payload: {
      url: url || null, reason, incident_id: incident.id, fingerprint: incident.fingerprint,
      incident: {
        id: incident.id, title: incident.title, kind: incident.kind,
        severity: incident.severity, occurrences: incident.occurrences,
        subject: subject?.slug, first_seen: incident.first_seen,
      },
    },
  });
  const out = await deliverOutboxRow(row);
  const channel = url ? 'webhook' : 'ledger';
  return { sent: Boolean(url), ok: out.ok, channel, error: out.error || null };
}
