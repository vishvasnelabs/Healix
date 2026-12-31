// Sentinel · probes every check of every subject, then reads the error diary.
// One fault, one incident. A failed status suppresses the marker and latency
// checks, because a 404 is not also a "missing marker" — the first fault is the
// one worth naming.

import crypto from 'node:crypto';
import { q } from './db.mjs';
import { readJournal, getCursor, setCursor } from './logs.mjs';
import { signature, titleOf } from './tracer.mjs';
import { notifyIncident } from './notifier.mjs';
import { emit } from './webhooks.mjs';

const fp = (slug, kind, key) =>
  crypto.createHash('sha1').update(`${slug}|${kind}|${key}`).digest('hex').slice(0, 24);

export function checksOf(s) {
  if (Array.isArray(s.checks) && s.checks.length)
    return s.checks.map((c, i) => ({
      label: c.label || (i === 0 ? 'health' : `check${i + 1}`),
      url: c.url, expect_status: c.expect_status ?? 200,
      marker: c.marker ?? null,
      latency_ms: c.latency_ms ?? s.latency_ms ?? 3000,
      headers: c.headers ?? null,
      // the budget is a threshold; the abort is a safety net, and must be looser,
      // otherwise a slow response is recorded as "unreachable" and never measured
      timeout_ms: c.timeout_ms ?? Math.max(3000, (c.latency_ms ?? s.latency_ms ?? 3000) * 3),
    }));
  return [{
    label: 'health', url: s.health_url, expect_status: s.expect_status ?? 200,
    marker: s.expect_marker ?? null, latency_ms: s.latency_ms ?? 3000,
    timeout_ms: Math.max(3000, (s.latency_ms ?? 3000) * 3),
  }];
}

async function runCheck(s, c) {
  const started = Date.now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), c.timeout_ms ?? 3000);
  try {
    const res = await fetch(c.url, { signal: ctl.signal, redirect: 'follow', headers: c.headers || {} });
    const body = c.marker ? await res.text() : '';
    const ms = Date.now() - started;

    // precedence matters: name one fault, not three
    if (res.status !== c.expect_status)
      return { ok: false, ms, status: res.status, fault: {
        kind: 'health',
        title: `${s.name} · ${c.label} returned HTTP ${res.status}`,
        detail: `Expected ${c.expect_status} from ${c.url}` } };

    if (c.marker && body && !body.includes(c.marker))
      return { ok: false, ms, status: res.status, fault: {
        kind: 'health',
        title: `${s.name} · ${c.label} is missing its marker`,
        detail: `Expected "${c.marker}" in the response body` } };

    if (ms > (c.latency_ms ?? 3000))
      return { ok: false, ms, status: res.status, fault: {
        kind: 'latency',
        title: `${s.name} · ${c.label} answered in ${ms}ms`,
        detail: `Above the ${c.latency_ms}ms budget` } };

    return { ok: true, ms, status: res.status, fault: null };
  } catch (e) {
    return { ok: false, ms: Date.now() - started, status: 0, fault: {
      kind: 'health',
      title: `${s.name} · ${c.label} is unreachable`,
      detail: String(e?.message || e) } };
  } finally { clearTimeout(timer); }
}

export async function openIncident(s, fault, payload) {
  const f = fp(s.slug, fault.kind, fault.title);
  const res = await q(
    `insert into incidents(subject_id,kind,severity,title,detail,fingerprint,tier)
     values ($1,$2,'high',$3,$4,$5,$6)
     on conflict (subject_id,fingerprint) do update
       set occurrences = incidents.occurrences + 1,
           last_seen = now(),
           status = case when incidents.status='resolved' then 'open' else incidents.status end
     returning id, (xmax = 0) as inserted, occurrences, status, title, kind, severity, fingerprint, first_seen`,
    [s.id, fault.kind, fault.title, fault.detail, f, s.tier]);
  const inc = res.rows[0];
  if (inc.inserted) {
    // the first sighting is a step; later sightings only bump the occurrence
    // count, or an hour of a dead endpoint would bury the timeline in noise
    await q(`insert into incident_steps(incident_id,agent,action,summary,payload)
             values ($1,'Sentinel','detected',$2,$3)`,
      [inc.id, fault.title, JSON.stringify(payload)]);
    await notifyIncident({ ...inc, subject_id: s.id }, s, { reason: 'opened' });
    await emit('incident.opened', { id: inc.id, title: inc.title, kind: inc.kind, severity: inc.severity, subject: s.slug }, s.org_id).catch(() => {});
  }
  return inc;
}

export async function resolveSubjectIncidents(s, why) {
  const closed = await q(
    `update incidents set status='resolved', resolved_at=now()
      where subject_id=$1 and status in ('open','diagnosing')
        and kind in ('health','latency')        -- a probe cannot close a code fault
        and pr_url is null                       -- nor anything that already has a patch
      returning id`, [s.id]);
  for (const c of closed.rows) {
    await q(`insert into incident_steps(incident_id,agent,action,summary)
             values ($1,'Sentinel','resolved',$2)`, [c.id, why]);
    await emit('incident.resolved', { id: c.id, reason: why, subject: s.slug }, s.org_id).catch(() => {});
  }
  return closed.rowCount;
}

export async function probeAll(triggeredBy = 'sentinel', orgId = null) {
  const subs = (await q('select * from subjects where enabled and ($1::uuid is null or org_id=$1) order by name', [orgId])).rows;
  const out = [];
  for (const s of subs) {
    const checks = checksOf(s);
    const results = [];
    for (const c of checks) results.push({ check: c, ...(await runCheck(s, c)) });

    for (const r of results) {
      await q(`insert into slo_samples(subject_id,metric,value,label) values
               ($1,'latency_ms',$2,$3),($1,'up',$4,$3),($1,'check_ms',$2,$3)`,
        [s.id, r.ms, r.check.label, r.ok ? 1 : 0]);
    }

    const faults = results.filter(r => r.fault);
    let opened = 0, resolved = 0;
    if (!faults.length) {
      resolved = await resolveSubjectIncidents(s, 'All checks healthy on this probe');
    } else {
      for (const r of faults) {
        const inc = await openIncident(s, r.fault, {
          check: r.check.label, url: r.check.url, ms: r.ms, status: r.status, by: triggeredBy,
        });
        if (inc.inserted) opened++;
      }
    }
    out.push({
      subject: s.slug, ok: faults.length === 0, checks: results.length,
      ms: Math.round(results.reduce((a, r) => a + r.ms, 0) / Math.max(1, results.length)),
      opened, resolved,
    });
  }
  return out;
}

// ── log ingestion ────────────────────────────────────────────────
export async function ingestLines(subject, entries) {
  const threshold = Number(subject.log_threshold || process.env.SWARM_LOG_THRESHOLD || 5);
  let opened = 0, touched = 0;
  const seen = new Map();

  for (const e of entries) {
    if (e.level !== 'error' && e.level !== 'warning') continue;
    const sig = signature(e.level, e.message);
    const g = await q(
      `insert into log_signatures(subject_id,signature,level,sample,normalised,count)
       values ($1,$2,$3,$4,$5,1)
       on conflict (subject_id,signature) do update
         set count = log_signatures.count + 1, last_seen = now(), sample = excluded.sample
       returning id, count, (xmax = 0) as inserted`,
      [subject.id, sig, e.level, String(e.message).slice(0, 500), titleOf(e.message)]);
    const row = g.rows[0];
    seen.set(sig, row.count);

    if (row.count >= threshold) {
      const title = `${subject.name} · ${titleOf(e.message)}`;
      const f = fp(subject.slug, 'log', sig);
      const ins = await q(
        `insert into incidents(subject_id,kind,severity,title,detail,fingerprint,tier,occurrences)
         values ($1,'log','medium',$2,$3,$4,$5,$6)
         on conflict (subject_id,fingerprint) do update
           set occurrences = greatest(incidents.occurrences, excluded.occurrences),
               last_seen = now(),
               status = case when incidents.status='resolved' then 'open' else incidents.status end
         returning id, (xmax = 0) as inserted, occurrences, status, title, kind, severity, fingerprint, first_seen`,
        [subject.id, title, `Signature ${sig} seen ${row.count} times\n${String(e.message).slice(0, 300)}`,
         f, subject.tier, row.count]);
      touched++;
      if (ins.rows[0].inserted) {
        opened++;
        await q(`insert into incident_steps(incident_id,agent,action,summary,payload)
                 values ($1,'Tracer','grouped',$2,$3)`,
          [ins.rows[0].id, `${row.count} occurrences of one signature`,
           JSON.stringify({ signature: sig, level: e.level, threshold })]);
        await notifyIncident({ ...ins.rows[0], subject_id: subject.id }, subject, { reason: 'log-burst' });
      }
    }
  }
  return { opened, touched, signatures: seen.size };
}

export async function scanLogs(orgId = null) {
  const subs = (await q(`select * from subjects where enabled and coalesce(log_source,'') <> '' and ($1::uuid is null or org_id=$1)`, [orgId])).rows;
  const out = [];
  for (const s of subs) {
    const cursor = await getCursor(s.log_source);
    const { entries, cursor: next, unavailable } = await readJournal(s.log_source, cursor);
    if (unavailable) { out.push({ subject: s.slug, skipped: 'journal unavailable' }); continue; }
    const res = await ingestLines(s, entries);
    await setCursor(s.log_source, next);
    out.push({ subject: s.slug, lines: entries.length, ...res });
  }
  return out;
}

// log incidents close themselves when the signature stops appearing
export async function settleLogIncidents(orgId = null) {
  const quiet = Number(process.env.SWARM_LOG_QUIET_MIN || 15);
  const closed = await q(
    `update incidents i set status='resolved', resolved_at=now()
       from subjects s
      where s.id=i.subject_id and i.kind='log' and i.status in ('open','diagnosing')
        and i.last_seen < now() - ($1 || ' minutes')::interval
        and ($2::uuid is null or s.org_id=$2)
      returning i.id`, [quiet, orgId]);
  for (const c of closed.rows)
    await q(`insert into incident_steps(incident_id,agent,action,summary)
             values ($1,'Archivist','resolved',$2)`,
      [c.id, `No occurrence for ${quiet} minutes`]);
  return closed.rowCount;
}
