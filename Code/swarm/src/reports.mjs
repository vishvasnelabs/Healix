// Reports · the numbers the pilot is judged on, computed from the ledger.
// Every figure carries its denominator; nothing is blended across tiers.

import { q } from './db.mjs';

const median = (xs) => {
  const v = xs.filter(x => x != null && !Number.isNaN(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : Math.round((v[m - 1] + v[m]) / 2);
};

export async function sla({ orgId, days = 30 } = {}) {
  const rows = (await q(`
    select i.id, i.status, i.kind, i.first_seen, i.resolved_at,
           s.slug, s.name as subject,
           (select min(created_at) from incident_steps st where st.incident_id=i.id and st.action='diagnosed') as diagnosed_at,
           (select min(created_at) from incident_steps st where st.incident_id=i.id and st.action='opened-pr') as pr_at,
           (select min(finished_at) from deployments d where d.incident_id=i.id and d.status='deployed') as staged_at,
           (select coalesce(sum(ms),0) from runs r where r.incident_id=i.id) as agent_ms,
           (select coalesce(sum(cost_usd),0) from runs r where r.incident_id=i.id) as cost_usd,
           (select count(*) from incident_steps st where st.incident_id=i.id) as steps
      from incidents i join subjects s on s.id=i.subject_id
     where s.org_id=$1 and i.first_seen > now() - ($2 || ' days')::interval
     order by i.first_seen desc`, [orgId, days])).rows;

  const secs = (a, b) => (a && b) ? Math.max(0, Math.round((new Date(b) - new Date(a)) / 1000)) : null;

  const per = rows.map(r => ({
    id: r.id, subject: r.slug, kind: r.kind, status: r.status, steps: Number(r.steps),
    to_diagnose_s: secs(r.first_seen, r.diagnosed_at),
    to_patch_s: secs(r.first_seen, r.pr_at),
    to_stage_s: secs(r.first_seen, r.staged_at),
    cost_usd: Number(r.cost_usd), agent_ms: Number(r.agent_ms),
  }));

  const bySubject = {};
  for (const r of per) {
    const b = bySubject[r.subject] ||= { subject: r.subject, incidents: 0, diagnosed: 0, patched: 0, staged: 0, cost_usd: 0, to_diagnose: [], to_patch: [], to_stage: [] };
    b.incidents++;
    if (r.to_diagnose_s != null) { b.diagnosed++; b.to_diagnose.push(r.to_diagnose_s); }
    if (r.to_patch_s != null) { b.patched++; b.to_patch.push(r.to_patch_s); }
    if (r.to_stage_s != null) { b.staged++; b.to_stage.push(r.to_stage_s); }
    b.cost_usd += r.cost_usd;
  }

  const subjects = Object.values(bySubject).map(b => ({
    subject: b.subject, incidents: b.incidents,
    diagnosed: b.diagnosed, patched: b.patched, staged: b.staged,
    median_to_diagnose_s: median(b.to_diagnose),
    median_to_patch_s: median(b.to_patch),
    median_to_stage_s: median(b.to_stage),
    cost_usd: Number(b.cost_usd.toFixed(4)),
    cost_per_incident_usd: b.incidents ? Number((b.cost_usd / b.incidents).toFixed(4)) : null,
  })).sort((a, b) => b.incidents - a.incidents);

  const total = {
    incidents: per.length,
    diagnosed: per.filter(p => p.to_diagnose_s != null).length,
    patched: per.filter(p => p.to_patch_s != null).length,
    staged: per.filter(p => p.to_stage_s != null).length,
    resolved: per.filter(p => p.status === 'resolved').length,
    cost_usd: Number(per.reduce((a, p) => a + p.cost_usd, 0).toFixed(4)),
  };

  return {
    window_days: days,
    generated_at: new Date().toISOString(),
    totals: { ...total, cost_per_incident_usd: total.incidents ? Number((total.cost_usd / total.incidents).toFixed(4)) : null },
    subjects,
    incidents: per.slice(0, 50),
  };
}

export async function cost({ orgId, days = 30 } = {}) {
  const rows = (await q(`
    select agent, count(*) runs, coalesce(sum(ms),0) ms, coalesce(sum(cost_usd),0) cost_usd
      from runs r
     where ($1::uuid is null or exists (select 1 from incidents i join subjects s on s.id=i.subject_id
                                         where i.id=r.incident_id and s.org_id=$1))
       and at > now() - ($2 || ' days')::interval
     group by agent order by runs desc`, [orgId, days])).rows;
  return { window_days: days, agents: rows.map(r => ({ ...r, runs: Number(r.runs), ms: Number(r.ms), cost_usd: Number(r.cost_usd) })) };
}
