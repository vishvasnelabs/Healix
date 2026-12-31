// Working hours · the approval SLA counts working time, not wall time.
// Default window: Mon–Fri 09:00–17:00 local time.

export function addWorkingHours(from, hours, { start = 9, end = 17 } = {}) {
  const d = new Date(from);
  let remaining = Number(hours);
  if (!Number.isFinite(remaining) || remaining <= 0) return d;
  let guard = 0;
  while (remaining > 1e-9 && guard++ < 400) {
    const day = d.getDay(); // 0 Sun .. 6 Sat
    const dayStart = new Date(d); dayStart.setHours(start, 0, 0, 0);
    const dayEnd = new Date(d); dayEnd.setHours(end, 0, 0, 0);
    if (day === 0 || day === 6 || d >= dayEnd) {
      d.setDate(d.getDate() + 1);
      d.setHours(start, 0, 0, 0);
      continue;
    }
    if (d < dayStart) d.setTime(dayStart.getTime());
    const avail = (dayEnd.getTime() - d.getTime()) / 3600000;
    const take = Math.min(avail, remaining);
    d.setTime(d.getTime() + take * 3600000);
    remaining -= take;
    if (remaining > 1e-9) {
      d.setDate(d.getDate() + 1);
      d.setHours(start, 0, 0, 0);
    }
  }
  return d;
}

export function approvalDeadlines(createdAt = new Date(), { slaHours, expiryHours } = {}) {
  const created = new Date(createdAt);
  const sla = Number(slaHours || process.env.SWARM_APPROVAL_SLA_HOURS || 4);
  const expiry = Number(expiryHours || process.env.SWARM_APPROVAL_EXPIRY_HOURS || 24);
  const slaDue = addWorkingHours(created, sla);
  const expires = new Date(created.getTime() + expiry * 3600000);
  return { slaDueAt: slaDue.toISOString(), expiresAt: expires.toISOString() };
}
