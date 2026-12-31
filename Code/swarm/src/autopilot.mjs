// Autopilot · the swarm runs the loop itself.
// Detect is the sentinel's job; this decides whether an open incident has enough
// evidence to act on, writes the patch as a pull request, and never merges.

import { q } from './db.mjs';
import { diagnose } from './cartographer.mjs';
import { patchIncident } from './pipeline.mjs';
import { writesOn } from './writes.mjs';

const LIMIT = Number(process.env.SWARM_AUTOPILOT_LIMIT || 2);
const EVERY = Number(process.env.SWARM_AUTOPILOT_EVERY_MS || 15 * 60 * 1000);

const step = (incidentId, summary, payload) => q(
  `insert into incident_steps(incident_id,agent,action,summary,payload)
   values ($1,'Orchestrator','autopilot',$2,$3)`,
  [incidentId, summary, JSON.stringify(payload || {})]);

export async function tick({ dryRun = false } = {}) {
  const out = { looked: [], prepared: [], prs: [], skipped: [] };
  const rows = (await q(
    `select id, title, severity, status, pr_url from incidents
      where status in ('open','diagnosed') and pr_url is null and coalesce(needs_human, 'false') <> 'true'
      order by case severity when 'high' then 0 when 'medium' then 1 else 2 end, first_seen desc
      limit $1`, [LIMIT])).rows;

  for (const inc of rows) {
    const d = await diagnose(inc.id);
    const h = d.hypothesis || {};
    out.looked.push({ id: inc.id, title: inc.title, verdict: h.verdict, confidence: h.confidence });
    if (h.verdict === 'insufficient' || Number(h.confidence) < 0.55) {
      out.skipped.push({ id: inc.id, why: 'not enough evidence to name a cause' });
      await step(inc.id, `Autopilot looked and stopped: ${h.verdict} (${h.confidence})`, { verdict: h.verdict }).catch(() => {});
      continue;
    }
    if (dryRun || !(await writesOn())) {
      out.skipped.push({ id: inc.id, why: 'writes are off' });
      continue;
    }
    try {
      const p = await patchIncident(inc.id);
      const pr = p.pr?.url || p.pr_url || null;
      const good = ['pr_opened', 'staged'].includes(p.status);
      out.prepared.push({ id: inc.id, status: p.status, reason: p.reason || null });
      if (pr) out.prs.push({ id: inc.id, pr });
      await step(inc.id, good
        ? `Autopilot prepared a patch${pr ? ' and opened a pull request' : ''} — waiting for a person`
        : `Autopilot stopped at the gate: ${p.reason || p.status}`, { pr, status: p.status }).catch(() => {});
    } catch (e) {
      out.skipped.push({ id: inc.id, why: e.message });
    }
  }
  return out;
}

let timer = null, bootTimer = null, busy = false;
export function startAutopilot() {
  if (timer || bootTimer) return { running: true, every: EVERY };
  const run = async () => {
    if (busy) return;                       // one pass at a time: a slow pass never piles up
    busy = true;
    try { await tick(); } catch (e) { console.error('[autopilot]', e.message); }
    finally { busy = false; }
  };
  bootTimer = setTimeout(run, 45_000);      // let the first probe land
  timer = setInterval(run, EVERY);
  return { running: true, every: EVERY };
}
export function stopAutopilot() {
  if (bootTimer) { clearTimeout(bootTimer); bootTimer = null; }
  if (timer) { clearInterval(timer); timer = null; }
}
export const autopilotStatus = () => ({ running: Boolean(timer || bootTimer), busy, every: EVERY, limit: LIMIT });
