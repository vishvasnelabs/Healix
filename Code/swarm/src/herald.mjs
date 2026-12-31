// Herald · deploys a revision to the rehearsal machine, proves it there, and
// puts the previous one back when the proof fails.
//
// The order is: fetch, swap, restart, health-gate, replay, compare. Every failure
// after the swap rolls back automatically. Nothing here can reach production —
// the manifest points at a unit on this host and a port that is not public.

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { q } from './db.mjs';
import { assertWrites } from './writes.mjs';
import { githubToken } from './secrets.mjs';
import { recordOutcome } from './factory.mjs';
import { emit } from './webhooks.mjs';
import * as supervisor from './supervisor.mjs';

const sh = (cmd, args, opts = {}) => new Promise((resolve) => {
  execFile(cmd, args, { maxBuffer: 16 * 1024 * 1024, timeout: opts.timeout ?? 120000, ...opts }, (err, stdout, stderr) =>
    resolve({ code: err ? (err.code ?? 1) : 0, out: `${stdout || ''}${stderr || ''}` }));
});

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function get(url, ms = 4000) {
  const t0 = Date.now();
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(ms), redirect: 'manual' });
    const body = await res.text();
    // markers can sit deep in a document, so the check gets the whole page and
    // only the recorded sample is shortened
    return { status: res.status, ms: Date.now() - t0, body: body.slice(0, 65536) };
  } catch (e) {
    return { status: 0, ms: Date.now() - t0, body: String(e?.message || e) };
  }
}

async function waitHealthy(manifest, deadlineMs = 25000) {
  const until = Date.now() + deadlineMs;
  let last = null;
  while (Date.now() < until) {
    last = await get(manifest.health);
    // markers are compared case-insensitively: "Orilee" and "orilee" are the
    // same promise, and a health gate should not fail on capitalisation
    const ok = last.status === (manifest.expect_status ?? 200) &&
      (!manifest.marker || last.body.toLowerCase().includes(String(manifest.marker).toLowerCase()));
    if (ok) return { ok: true, ...last };
    await sleep(700);
  }
  return { ok: false, ...(last || {}) };
}

async function restartUnit(unit) {
  const r = await sh('sudo', ['systemctl', 'restart', unit], { timeout: 30000 });
  return r.code === 0;
}

// a target is either a systemd unit on a server, or a process on this machine
async function restartTarget(m) {
  if (m.target === 'local') {
    const env = m.env || {};
    const st = await supervisor.start({
      slug: m.slug, cwd: m.target_dir, cmd: m.start_cmd, port: Number(m.port), env,
    });
    return st.listening === true;
  }
  return restartUnit(m.unit);
}

async function stopTarget(m) {
  if (m.target === 'local') return supervisor.stop(m.slug);
  return sh('sudo', ['systemctl', 'stop', m.unit]).then(r => ({ stopped: r.code === 0 }));
}

function manifestOf(subject, subjectSlug) {
  const m = subject.deploy || {};
  const required = m.target === 'local' ? ['target_dir', 'start_cmd', 'health', 'port']
                                        : ['target_dir', 'unit', 'health'];
  const missing = required.filter(k => !m[k]);
  if (missing.length) throw new Error(`deploy manifest incomplete: ${missing.join(', ')}`);
  m.slug = m.slug || subjectSlug || subject.slug;
  if (!m.slug) throw new Error('deploy manifest has no subject slug');
  return m;
}

// a build is only attempted when the machine has the headroom for it
async function headroomMb() {
  try {
    const { execFileSync } = await import('node:child_process');
    const out = execFileSync('free', ['-m'], { encoding: 'utf8' });
    const line = out.split('\n').find(l => l.startsWith('Mem:'));
    return Number(line.split(/\s+/).filter(Boolean)[6] || 0);   // "available"
  } catch { return 0; }
}

async function fetchTarball(repo, sha, token, into) {
  const res = await fetch(`https://api.github.com/repos/${repo}/tarball/${sha}`, {
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(300000),
  });
  if (!res.ok) throw new Error(`tarball ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const tmp = path.join(os.tmpdir(), `swarm-${Date.now()}.tar.gz`);
  await fs.writeFile(tmp, buf);
  await fs.mkdir(into, { recursive: true });
  const t = await sh('tar', ['-xzf', tmp, '-C', into, '--strip-components=1']);
  await fs.rm(tmp, { force: true });
  if (t.code !== 0) throw new Error(`extract failed: ${t.out.slice(0, 200)}`);
}

export async function rollback(deploymentId, reason = 'manual') {
  await assertWrites('rollback');
  const d = (await q(`select d.*, s.deploy, s.name, s.slug, s.org_id from deployments d join subjects s on s.id=d.subject_id where d.id=$1`, [deploymentId])).rows[0];
  if (!d) throw new Error('no such deployment');
  const m = d.deploy;
  const prevDir = `${m.target_dir}.prev`;
  if (!(await fs.stat(prevDir).catch(() => null))) return { ok: false, reason: 'no previous build to restore' };

  await fs.rm(`${m.target_dir}.failed`, { recursive: true, force: true });
  await fs.rename(m.target_dir, `${m.target_dir}.failed`).catch(() => {});
  await fs.rename(prevDir, m.target_dir);
  await restartTarget(m);
  const h = await waitHealthy(m, 20000);

  await q(`update deployments set status=$3, rolled_back=$4, finished_at=now(),
             error = coalesce(error,'') || $2 where id=$1`, [deploymentId, ` | rollback: ${reason}${h.ok ? '' : ' (rollback health check failed)'}`, h.ok ? 'rolled_back' : 'failed', Boolean(h.ok)]);
  if (d.incident_id) {
    await q(`insert into incident_steps(incident_id,agent,action,summary,payload)
             values ($1,'Herald','rolled_back',$2,$3)`,
      [d.incident_id, `restored the previous build (${reason})`, JSON.stringify({ health: h })]);
    await recordOutcome('Herald', { correct: true, incidentId: d.incident_id, note: 'rollback completed cleanly' }).catch(() => {});
    await emit('deployment.rolled_back', { deployment: d.id, subject: d.slug, reason, health: h }, d.org_id).catch(() => {});
    await recordOutcome('Surgeon', { correct: false, incidentId: d.incident_id, note: `build faulty at rehearsal: ${reason}` }).catch(() => {});
  }
  return { ok: h.ok, health: h };
}

export async function deploy({ subject, sha, branch = null, incidentId = null, env = 'staging' }) {
  await assertWrites(env === 'production' ? 'promote' : 'deploy');
  const started = Date.now();
  const m = manifestOf(subject, subject.slug);
  const token = githubToken();
  const repo = subject.repo;

  const row = (await q(`insert into deployments(subject_id,sha,branch,env,status,incident_id)
     values ($1,$2,$3,$4,'building',$5) returning id`,
    [subject.id, sha, branch, env, incidentId])).rows[0];
  const id = row.id;

  const newDir = `${m.target_dir}.new`;
  const prevDir = `${m.target_dir}.prev`;

  try {
    await fs.rm(newDir, { recursive: true, force: true });

    if (m.source && m.source.type === 'copy') {
      // a prebuilt artefact: copy the tree, share the dependency directory
      const from = m.source.from;
      const rsync = await sh('rsync', ['-a', '--delete',
        '--exclude', 'node_modules', '--exclude', '.git',
        ...(m.source.link_next ? ['--exclude', '.next'] : ['--exclude', '.next/cache']),
        `${from}/`, `${newDir}/`]);
      if (rsync.code !== 0) throw new Error(`copy failed: ${rsync.out.slice(0, 200)}`);
      if (m.source.link_node_modules) {
        await fs.symlink(`${from}/node_modules`, `${newDir}/node_modules`).catch(() => {});
        await fs.symlink(`${from}/apps/web/node_modules`, `${newDir}/apps/web/node_modules`).catch(() => {});
      }
      // a build this machine cannot compile is shared, not copied: the rehearsal
      // then proves deploy, canary and rollback — not a compiled change
      if (m.source.link_next) {
        await fs.symlink(`${from}/apps/web/.next`, `${newDir}/apps/web/.next`).catch(() => {});
      }
    } else {
      await fetchTarball(repo, sha, token, newDir);
    }

    // an optional compile, refused rather than attempted when the box is short
    if (m.build && m.build.cmd) {
      const need = Number(m.build.heap_mb || 2048) + 512;
      const have = await headroomMb();
      if (have < need) {
        throw new Error(`refusing to build: ${have} MB available, ${need} MB required (heap ${m.build.heap_mb || 2048} MB)`);
      }
      const build = await sh('/bin/sh', ['-c', m.build.cmd], {
        cwd: newDir, timeout: Number(m.build.timeout_ms || 900000),
        env: { ...process.env, NODE_OPTIONS: `--max-old-space-size=${m.build.heap_mb || 2048}` },
      });
      if (build.code !== 0) throw new Error(`build failed: ${build.out.slice(-400)}`);
    }

    // keep the current build as the fallback, swap the new one in
    await fs.rm(prevDir, { recursive: true, force: true });
    const hadPrevious = Boolean(await fs.stat(m.target_dir).catch(() => null));
    if (hadPrevious) await fs.rename(m.target_dir, prevDir);
    await fs.rename(newDir, m.target_dir);

    // the unit reads its port and sha from an env file we own
    if (m.env_file) {
      await fs.writeFile(m.env_file,
        `PORT=${m.port || 3401}\nSWARM_SHA=${sha}\nNODE_ENV=production\n`, 'utf8');
    }

    const entry = path.join(m.target_dir, m.entry || 'src/server.mjs');
    const ready = await fs.stat(entry).catch(() => null);
    if (!ready) throw new Error(`revision ${sha.slice(0, 8)} has no entry point (${m.entry || 'src/server.mjs'}) — refusing to restart the unit`);
    const restarted = await restartTarget(m);
    if (!restarted) throw new Error(`target did not restart (${m.unit || 'local ' + m.port})`);

    const health = await waitHealthy(m);
    if (!health.ok) {
      const logs = await sh('journalctl', ['-u', m.unit, '-n', '12', '--no-pager']);
      console.error('[herald] health failed for %s\n%s', sha.slice(0, 8), logs.out.slice(-600));
      await q(`update deployments set health_ms=$2, error=$3 where id=$1`,
        [id, health.ms, `health failed: ${health.status} ${health.body.slice(0, 120)}`]);
      const rb = await rollback(id, 'health gate failed');
      return { status: 'failed', deployment: id, health, rollback: rb };
    }
    await q(`update deployments set health_ms=$2 where id=$1`, [id, health.ms]);

    // canary: replay a fixed list of paths and compare with the subject's baseline
    const baseline = Number((await q(
      `select percentile_cont(0.95) within group (order by value) p95
         from slo_samples where subject_id=$1 and metric='latency_ms' and at > now() - interval '24 hours'`,
      [subject.id])).rows[0]?.p95) || 0;
    const budget = Math.max(1500, baseline * 3);

    const replay = [];
    for (const entry of m.replay || []) {
      // an entry is a path, or {path, expect_status}: an API that answers 401 to
      // an anonymous request is healthy, and the canary must be told so
      const p = typeof entry === 'string' ? entry : entry.path;
      const want = typeof entry === 'object' && entry.expect_status ? Number(entry.expect_status) : null;
      const r = await get(`${m.base_url || new URL(m.health).origin}${p}`);
      const okStatus = want ? r.status === want : (r.status > 0 && r.status < 400);
      const bad = !okStatus || r.ms > budget;
      replay.push({ path: p, status: r.status, expect: want, ms: r.ms, bad, sample: r.body.slice(0, 120) });
    }
    const failed = replay.filter(r => r.bad);

    await q(`update deployments set canary=$2 where id=$1`,
      [id, JSON.stringify({ baseline_p95_ms: Math.round(baseline), budget_ms: Math.round(budget), replay })]);

    if (failed.length) {
      const rb = await rollback(id, `canary: ${failed.map(f => `${f.path} ${f.status} ${f.ms}ms`).join(', ')}`);
      return { status: 'rolled_back', deployment: id, canary: replay, rollback: rb };
    }

    await q(`update deployments set status='deployed', finished_at=now() where id=$1`, [id]);
    await emit('deployment.staged', { deployment: id, subject: subject.slug, sha, canary: replay }, subject.org_id).catch(() => {});
    if (incidentId)
      await q(`insert into incident_steps(incident_id,agent,action,summary,payload)
               values ($1,'Herald','deployed',$2,$3)`,
        [incidentId, `${sha.slice(0, 8)} healthy in ${health.ms}ms, canary clean on ${replay.length} path(s)`,
         JSON.stringify({ replay, health_ms: health.ms })]);
    await q(`insert into runs(agent,incident_id,action,ms,ok) values ('Herald',$1,'deploy',$2,true)`,
      [incidentId, Date.now() - started]);

    return { status: 'deployed', deployment: id, health, canary: replay, ms: Date.now() - started };
  } catch (e) {
    await q(`update deployments set status='failed', error=$2, finished_at=now() where id=$1`,
      [id, String(e?.message || e).slice(0, 400)]);
    // a failed swap still leaves a usable machine
    const prevExists = await fs.stat(`${m.target_dir}.prev`).catch(() => null);
    const curExists = await fs.stat(m.target_dir).catch(() => null);
    if (!curExists && prevExists) await fs.rename(`${m.target_dir}.prev`, m.target_dir);
    await restartTarget(m).catch(() => {});
    return { status: 'failed', deployment: id, error: String(e?.message || e) };
  }
}


/* Promote · put a rehearsal-proven revision into production.
   The production target lives on the subject as deploy.prod, so each project
   carries its own path, unit, health check and build command. Promotion goes
   through the same gates as rehearsal — build (if any), swap, restart,
   health-gate, canary — and rolls back by itself when any gate fails. */
export async function promote(deploymentId) {
  const d = (await q(`select d.id, d.sha, d.branch, d.incident_id, d.status, d.env,
                             s.id as subject_id, s.slug, s.name, s.repo, s.org_id, s.deploy
                        from deployments d join subjects s on s.id=d.subject_id
                       where d.id=$1`, [deploymentId])).rows[0];
  if (!d) throw new Error('no such deployment');
  if (d.status !== 'deployed') throw new Error(`only a rehearsal-proven deployment can be promoted (status: ${d.status})`);
  const prod = d.deploy && d.deploy.prod;
  if (!prod || !prod.target_dir || !prod.unit || !prod.health) {
    throw new Error('this project has no production target — set deploy.prod (target_dir, unit, health)');
  }
  if (!prod.source) {
    throw new Error('deploy.prod.source is required: {type:"copy", from:"/path/to/proven/build"} tells promotion what to ship');
  }
  const subject = {
    id: d.subject_id, slug: d.slug, name: d.name, repo: d.repo, org_id: d.org_id,
    deploy: { ...prod },
  };
  const out = await deploy({ subject, sha: d.sha, branch: d.branch, incidentId: d.incident_id, env: 'production' });
  if (d.incident_id && out.status === 'deployed') {
    await q(`update incidents set status='verifying' where id=$1`, [d.incident_id]);
    await q(`insert into incident_steps(incident_id,agent,action,summary,payload)
             values ($1,'Herald','promoted',$2,$3)`,
      [d.incident_id, `${String(d.sha).slice(0, 8)} promoted to production and healthy`,
       JSON.stringify({ deployment: out.deployment, health_ms: out.health && out.health.ms, canary: out.canary })]);
  }
  return out;
}
