#!/usr/bin/env node
// R2 actionable-path profile + real-provider accuracy/latency evaluation.
// Requires an explicitly configured provider (SWARM_LLM_URL from secrets/env);
// refuses to run without one (no default provider). Uses one fixture case
// outside the deterministic recipe set and optional fresh-clone verifier check.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { q, pool } from '../src/db.mjs';
import { reindex } from '../src/indexer.mjs';
import { diagnose } from '../src/cartographer.mjs';
import { propose } from '../src/surgeon.mjs';
import { checkPatch } from '../src/warden.mjs';
import { verify } from '../src/verifier.mjs';
import { githubToken } from '../src/secrets.mjs';
import { condenseTestOutput } from '../src/evidence.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = path.join(ROOT, 'tests', 'eval', 'fixture-repo');
const SLUG = `live-prof-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
const OUT = path.join(os.homedir(), '.local', 'share', 'healix-eval', 'live-provider-last.json');
const WITH_VERIFIER = process.argv.includes('--verifier');
const TEST_CMD = 'node --test test/shipping.test.mjs';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function runTest(cwd, cmd = TEST_CMD) {
  const r = spawnSync('/bin/sh', ['-c', cmd], { cwd, encoding: 'utf8', timeout: 30000 });
  return { code: r.status ?? -1, output: `${r.stdout || ''}${r.stderr || ''}`.trim(), ms: 0 };
}

async function main() {
  if (!process.env.SWARM_LLM_URL) {
    console.error('eval-live-provider refuses to run without an explicitly configured SWARM_LLM_URL (no default provider)');
    return 2;
  }
  const org = (await q('select id from orgs order by created_at limit 1')).rows[0];
  const sid = (await q(`insert into subjects(org_id,slug,name,health_url,expect_status,tier,repo_path,confidence_floor,require_tests,test_cmds)
      values ($1,$2,'Live provider probe fixture','http://127.0.0.1:3300/api/health',200,'T2',$3,0.55,false,'[]'::jsonb) returning id`,
    [org.id, SLUG, FIXTURE])).rows[0].id;
  const subject = (await q('select * from subjects where id=$1', [sid])).rows[0];
  let incId = null;
  const report = { generated_at: new Date().toISOString(), provider: { configured: true, host: (() => { try { return new URL(process.env.SWARM_LLM_URL).hostname; } catch { return null; } })() }, phases_ms: {}, case: {}, verifier: null, margins: {}, pass: false };
  try {
    // baseline tests (local fixture; fails before patch)
    let t = Date.now();
    const base = await runTest(FIXTURE);
    report.phases_ms.baseline_tests = Date.now() - t;
    report.case.baseline_exit = base.code;
    const testSource = await fsp.readFile(path.join(FIXTURE, 'test', 'shipping.test.mjs'), 'utf8');

    // diagnosis phase
    await reindex(subject);
    const detail = "TypeError: Cannot read properties of undefined (reading 'cost')\n    at shippingFee (file:///app/src/shipping.mjs:2:20)";
    const inc = (await q(`insert into incidents(subject_id,kind,severity,title,detail,fingerprint,tier)
        values ($1,'health','medium','Shipping fee throws when shipping is missing',$2,$3,'T2') returning *`,
      [sid, detail, `live-${SLUG}`])).rows[0];
    incId = inc.id;
    t = Date.now();
    const h = await diagnose(inc.id);
    report.phases_ms.diagnose = Date.now() - t;
    report.case.diagnosis = { verdict: h.verdict, confidence: h.confidence, file: h.suspect?.file, line: h.suspect?.line, symbol: h.suspect?.symbol };
    if (h.verdict !== 'actionable') throw new Error(`fixture incident was not actionable: ${JSON.stringify(report.case.diagnosis)}`);

    // proposal phase (real provider; no recipe matches shipping.cost)
    t = Date.now();
    const prop = await propose({ subject, incident: inc, hypothesis: h, testOutput: base.output, testSource });
    report.phases_ms.propose = Date.now() - t;
    report.case.proposal = {
      ok: prop.ok, strategy: prop.strategy || null, reason: prop.reason || null,
      model: prop.transcript?.model || null, tokens_in: prop.transcript?.tokensIn || 0, tokens_out: prop.transcript?.tokensOut || 0,
      reasoning_tokens: prop.transcript?.reasoning || 0, provider_ms: prop.transcript?.ms || null,
      cost_usd: prop.transcript?.costUsd ?? null,
    };
    if (prop.ok) {
      // Warden + local test proof
      t = Date.now();
      const w = checkPatch({ files: [{ path: prop.path, before: prop.before, after: prop.after }], subject });
      report.phases_ms.warden = Date.now() - t;
      report.case.warden = { pass: w.pass, changed: w.changed, findings: w.findings.map(f => f.gate + ':' + f.severity) };
      const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'healix-live-patch-'));
      try {
        await fsp.cp(FIXTURE, tmp, { recursive: true });
        await fsp.writeFile(path.join(tmp, prop.path), prop.after, 'utf8');
        t = Date.now();
        const fixed = await runTest(tmp);
        report.phases_ms.patch_test = Date.now() - t;
        report.case.patch_test = { exit: fixed.code, passed: fixed.code === 0 };
      } finally { await fsp.rm(tmp, { recursive: true, force: true }); }
    }

    // optional fresh-clone verifier phase (Nemeets backend, no file changes)
    if (WITH_VERIFIER) {
      const ns = (await q("select * from subjects where slug='nemeets-mobile'")).rows[0];
      if (ns) {
        t = Date.now();
        const v = await verify({ subject: ns, files: [], repoSlug: ns.repo, token: githubToken(), cmds: ns.test_cmds });
        report.verifier = { ms: Date.now() - t, ok: v.ok, ran: v.ran, commands: (v.commands || []).map(c => ({ code: c.code })) };
        report.phases_ms.verifier = report.verifier.ms;
      } else report.verifier = { skipped: 'nemeets-mobile subject absent' };
    }
    const allPhases = Object.values(report.phases_ms).reduce((a, b) => a + b, 0);
    report.case.total_measured_phases_ms = allPhases;
    report.margins = {
      verify_activity_start_to_close_s: 210, verify_heartbeat_timeout_s: 30, beat_while_interval_s: 10,
      measured_verifier_ms: report.verifier?.ms ?? null,
      verifier_headroom_vs_activity_s: report.verifier ? Math.round((210 - report.verifier.ms / 1000) * 10) / 10 : null,
      verifier_headroom_vs_heartbeat_s: report.verifier ? Math.round((30 - report.verifier.ms / 1000) * 10) / 10 : null,
      model_activity_start_to_close_s: 150, model_heartbeat_timeout_s: 30,
      measured_propose_ms: report.phases_ms.propose ?? null,
    };
    report.pass = Boolean(report.case.proposal?.ok && report.case.warden?.pass && report.case.patch_test?.passed);
  } finally {
    if (incId) {
      await q('delete from incident_steps where incident_id=$1', [incId]).catch(() => {});
      await q('delete from runs where incident_id=$1', [incId]).catch(() => {});
      await q('delete from incidents where id=$1', [incId]).catch(() => {});
    }
    await q('delete from symbols where subject_id=$1', [sid]).catch(() => {});
    await q('delete from repo_files where subject_id=$1', [sid]).catch(() => {});
    await q('delete from index_runs where subject_id=$1', [sid]).catch(() => {});
    await q('delete from subjects where id=$1', [sid]).catch(() => {});
  }
  await fsp.mkdir(path.dirname(OUT), { recursive: true });
  await fsp.writeFile(OUT, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
  console.log(`report: ${OUT}`);
  return report.pass ? 0 : 1;
}
main().then(async code => { await pool.end().catch(() => {}); process.exit(code); }).catch(async e => { console.error('eval-live-provider error:', e?.stack || e); await pool.end().catch(() => {}); process.exit(1); });
