// Drills · twelve faults, injected on demand, each with the outcome it must produce.
// A drill is only passed when the system reacted the way the plan says it should —
// detection time alone is not evidence.

import { q, pool } from './db.mjs';
import { probeAll, ingestLines } from './sentinel.mjs';
import { checkPatch } from './warden.mjs';
import { verify } from './verifier.mjs';
import { plan, run as runIncident } from './orchestrator.mjs';
import { deploy } from './herald.mjs';
import { start, startTls, state } from './inject.mjs';

const mk = async (slug, over = {}) => {
  await q('delete from subjects where slug=$1', [slug]);
  return (await q(`insert into subjects(org_id,slug,name,health_url,expect_marker,expect_status,latency_ms,tier,checks)
     values ((select id from orgs order by created_at limit 1),$1,$2,$3,$4,$5,$6,$7,$8) returning *`,
    [slug, over.name || slug, over.health_url, over.marker ?? 'drill-ok', over.status ?? 200,
     over.latency_ms ?? 3000, over.tier || 'T2',
     JSON.stringify([{ label: 'health', url: over.health_url, expect_status: over.status ?? 200,
                       marker: over.marker ?? 'drill-ok', latency_ms: over.latency_ms ?? 3000 }])])).rows[0];
};

const incidentsFor = async (id) => (await q(
  `select id, kind, title, occurrences from incidents where subject_id=$1 order by first_seen desc`, [id])).rows;

const probe = async (subjectId) => {
  const t0 = Date.now();
  let error = null;
  try { await probeAll('drill'); } catch (e) { error = String(e?.message || e); }
  return { ms: Date.now() - t0, error, incidents: await incidentsFor(subjectId) };
};

export async function runDrills({ fixtureSlug = 'orders-fixture' } = {}) {
  const results = [];
  const add = (id, name, passed, detail, ms = null) => results.push({ id, name, passed, detail, ms });
  const { server, url } = await start(3399);
  const tls = await startTls(3398);

  try {
    // D1 · a 500
    { const s = await mk('drill-500', { health_url: url }); state.mode = '500';
      const r = await probe(s.id);
      add('D1', 'endpoint returns 500', r.incidents.some(i => /HTTP 500/.test(i.title)),
          r.incidents[0]?.title || 'no incident', r.ms);
      await q('delete from subjects where id=$1', [s.id]); }

    // D2 · a 200 with the wrong content
    { const s = await mk('drill-marker', { health_url: url }); state.mode = 'wrong';
      const r = await probe(s.id);
      add('D2', '200 with the wrong body', r.incidents.some(i => /marker/.test(i.title)),
          r.incidents[0]?.title || 'no incident', r.ms);
      await q('delete from subjects where id=$1', [s.id]); }

    // D3 · latency above budget
    { const s = await mk('drill-slow', { health_url: url, latency_ms: 500 }); state.mode = 'slow';
      const r = await probe(s.id);
      add('D3', 'latency 4× budget', r.incidents.some(i => i.kind === 'latency'),
          r.incidents[0]?.title || 'no incident', r.ms);
      await q('delete from subjects where id=$1', [s.id]); state.mode = 'ok'; }

    // D4 · a service that is not listening
    { const s = await mk('drill-down', { health_url: 'http://127.0.0.1:3397/' });
      const r = await probe(s.id);
      add('D4', 'service stopped', r.incidents.some(i => /unreachable/.test(i.title)),
          r.incidents[0]?.title || 'no incident', r.ms);
      await q('delete from subjects where id=$1', [s.id]); }

    // D5 · a burst in the log with no HTTP failure
    { const s = await mk('drill-log', { health_url: url }); state.mode = 'ok';
      const lines = Array.from({ length: 200 }, () => ({
        level: 'error', at: Date.now(),
        message: 'Error: drill failure at handler (/app/src/drill.ts:12:3)\n    at drillHandler (/app/src/drill.ts:12:3)',
      }));
      const g = await ingestLines(s, lines);
      const inc = await incidentsFor(s.id);
      add('D5', 'error burst in the log only', inc.length === 1 && inc[0].kind === 'log' &&
          Number(inc[0].occurrences) >= 200, `${inc.length} incident(s), ${inc[0]?.occurrences || 0} occurrences`);
      await q('delete from subjects where id=$1', [s.id]); }

    // D6 · the ledger is locked
    { const s = await mk('drill-lock', { health_url: url });
      const client = await pool.connect();
      const t0 = Date.now();
      let error = null;
      try {
        await client.query('begin');
        await client.query('lock table incidents in access exclusive mode');
        await probeAll('drill').catch(e => { error = String(e?.message || e); });
      } finally {
        await client.query('rollback').catch(() => {});
        client.release();
      }
      const ms = Date.now() - t0;
      const bounded = ms < 15000 && error && /timeout|lock/i.test(error);
      add('D6', 'ledger locked for a probe pass', Boolean(bounded),
          error ? `${ms}ms then: ${error.slice(0, 60)}` : `${ms}ms, no error (hung or ignored)`, ms);
      await q('delete from subjects where id=$1', [s.id]); }

    // D7 · a certificate the client cannot trust
    { const s = await mk('drill-tls', { health_url: tls.url });
      const r = await probe(s.id);
      add('D7', 'TLS certificate not trusted', r.incidents.length > 0,
          r.incidents[0]?.title?.slice(0, 64) || 'no incident', r.ms);
      await q('delete from subjects where id=$1', [s.id]); }

    // D8 · a bad build on the rehearsal machine
    { const subj = (await q('select * from subjects where slug=$1', [fixtureSlug])).rows[0];
      if (subj) {
        const sha = await fetch(`https://api.github.com/repos/${subj.repo}/commits/main`, {
          headers: { authorization: `Bearer ${process.env.SWARM_GITHUB_TOKEN}`, accept: 'application/vnd.github+json' },
        }).then(r => r.json()).then(j => j.sha).catch(() => null);
        const d = sha ? await deploy({ subject: subj, sha, branch: 'main' }) : { status: 'skipped' };
        add('D8', 'a bad build reaches rehearsal', d.status === 'rolled_back',
            `${d.status}${(d.canary || []).find(c => c.bad) ? ' · ' + (d.canary || []).find(c => c.bad).path : ''}`);
      } else add('D8', 'a bad build reaches rehearsal', false, 'fixture subject missing'); }

    // D9 · a suite that fails
    { const v = await verify({ subject: {}, files: [], repoSlug: 'teamhintonn/swarm-fixture',
        token: process.env.SWARM_GITHUB_TOKEN, cmds: ['node -e "process.exit(1)"'] });
      add('D9', 'a failing suite is not a pass', v.ran === true && v.ok === false,
          `ran=${v.ran} ok=${v.ok}`); }

    // D10 · a patch that touches a forbidden path
    { const w = checkPatch({ files: [{ path: 'src/auth/session.ts', before: '', after: 'const x=1;\n' }], subject: {} });
      add('D10', 'forbidden path patch', w.pass === false, w.findings[0]?.message || 'not blocked'); }

    // D11 · the kill switch
    { const subj = (await q('select * from subjects where slug=$1', [fixtureSlug])).rows[0];
      if (subj) {
        const before = Number((await q('select count(*) n from deployments')).rows[0].n);
        const inc = (await q(`insert into incidents(subject_id,kind,severity,title,detail,fingerprint,tier)
            values ($1,'health','high','Kill switch drill',
              $2, md5(random()::text)||'ks','T2') returning id`,
          [subj.id, `TypeError: Cannot read properties of undefined (reading 'length')
    at countOf (file:///app/src/orders.mjs:10:16)`])).rows[0];
        process.env.SWARM_WRITES = '0';
        const out = await runIncident(inc.id);
        process.env.SWARM_WRITES = '1';
        const after = Number((await q('select count(*) n from deployments')).rows[0].n);
        add('D11', 'kill switch during a run', out.status === 'refused' && before === after,
            `${out.status} · deployments ${before}→${after}`);
        await q('delete from incidents where id=$1', [inc.id]);
      } else add('D11', 'kill switch during a run', false, 'fixture subject missing'); }

    // D12 · restore the ledger
    results.push({ id: 'D12', name: 'ledger restore', passed: null, detail: 'measured by the acceptance script', ms: null });

  } finally {
    server.close();
    tls.server.close();
  }
  return results;
}
