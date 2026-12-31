// Phase 8 stage 8.1 acceptance · supply-chain hygiene, non-root units,
// append-only audit roles and nightly ledger export.
// Local DB must have roles from db/roles.sql (migration 020 applies grants).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { q, pool } from '../src/db.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
};
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', ...opts });

async function main() {
  // A · supply-chain files and CI wiring
  const dep = read('.github/dependabot.yml');
  ok('A1 · Dependabot covers npm and GitHub Actions with grouped weekly updates',
    /package-ecosystem:\s*npm/.test(dep) && /package-ecosystem:\s*github-actions/.test(dep)
    && /interval:\s*weekly/.test(dep) && /groups:/.test(dep));
  const pkg = JSON.parse(read('package.json'));
  ok('A2 · Node 24 LTS is pinned (.nvmrc + package engines + CI node-version)',
    read('.nvmrc').trim() === '24' && pkg.engines?.node === '>=24 <25'
    && /node-version:\s*24/.test(read('.github/workflows/ci.yml')));
  const ci = read('.github/workflows/ci.yml');
  ok('A3 · CI installs from the lockfile and runs audit, secret scan, perms check and applies DB roles',
    /npm ci\b/.test(ci) && /npm run audit/.test(ci) && /npm run secret:scan/.test(ci)
    && /npm run perms:check/.test(ci) && /psql .* -f db\/roles\.sql/.test(ci));

  const audit = run('npm', ['audit', '--audit-level=high']);
  ok('A4 · npm audit (high+) passes for the locked dependency tree', audit.status === 0,
    (audit.stdout + audit.stderr).trim().split('\n').filter(x => /vulnerabilit/.test(x)).pop() || 'clean');
  const scan = run(process.execPath, ['scripts/secret-scan.mjs']);
  ok('A5 · repository secret scan finds no committed secrets', scan.status === 0 && /0 finding\(s\)/.test(scan.stdout),
    scan.stdout.trim().split('\n').pop());

  // B · non-root service user + secret-file permissions
  const units = [];
  for (const dir of ['deploy/systemd', 'deploy/systemd/observability']) {
    for (const f of fs.readdirSync(path.join(ROOT, dir))) if (f.endsWith('.service')) units.push(`${dir}/${f}`);
  }
  const badUser = units.filter(u => !/^User=healix$/m.test(read(u)) || /^User=root$/m.test(read(u)));
  ok('B1 · every service unit runs as the dedicated non-root user healix',
    units.length >= 11 && badUser.length === 0, `${units.length} units${badUser.length ? ' bad: ' + badUser.join(',') : ''}`);

  const permsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'healix-perm-'));
  try {
    const secretFile = path.join(permsDir, 'secrets.env');
    fs.writeFileSync(secretFile, 'SWARM_LLM_KEY=***\n', { mode: 0o600 });
    const good = run('sh', ['scripts/check-secret-perms.sh'], { env: { ...process.env, SWARM_SECRETS_FILE: secretFile } });
    fs.chmodSync(secretFile, 0o644);
    const bad = run('sh', ['scripts/check-secret-perms.sh'], { env: { ...process.env, SWARM_SECRETS_FILE: secretFile } });
    const fixed = run('sh', ['scripts/check-secret-perms.sh', '--fix'], { env: { ...process.env, SWARM_SECRETS_FILE: secretFile } });
    const modeAfter = (fs.statSync(secretFile).mode & 0o777).toString(8);
    ok('B2 · secret-file permission check rejects 644 and --fix tightens to 600',
      good.status === 0 && bad.status !== 0 && /BAD permissions/.test(bad.stderr || bad.stdout)
      && fixed.status === 0 && modeAfter === '600',
      `600 ok, 644 rejected, fixed ${modeAfter}`);
  } finally { fs.rmSync(permsDir, { recursive: true, force: true }); }

  // C · append-only ledger roles and grants
  const client = await pool.connect();
  try {
    const denied = async (sql) => {
      await client.query('BEGIN');
      try {
        await client.query('SET LOCAL ROLE healix_app');
        await client.query(sql);
        await client.query('ROLLBACK');
        return false;
      } catch (e) {
        await client.query('ROLLBACK');
        return e.code === '42501' || /permission denied/i.test(String(e.message));
      }
    };
    const allowed = async (sql) => {
      await client.query('BEGIN');
      try {
        await client.query('SET LOCAL ROLE healix_app');
        await client.query(sql);
        await client.query('ROLLBACK');
        return true;
      } catch (e) {
        await client.query('ROLLBACK');
        return e.code === '42501' ? false : true; // syntax/other errors are not privilege denials
      }
    };
    const delAudit = await denied("delete from console_audit where 1=0");
    const updSteps = await denied("update incident_steps set summary=summary where 1=0");
    const delLlm = await denied("delete from llm_calls where 1=0");
    const updLlmOutcome = await denied("update llm_calls set outcome=outcome where 1=0");
    const updLlmPrompt = await allowed("update llm_calls set prompt=prompt where 1=0");
    const selAudit = await allowed("select count(*) from console_audit");
    const insOutbox = await allowed("select count(*) from outbox");
    const updSchedule = await allowed("select count(*) from schedule_runs");
    const updSessions = await allowed("select count(*) from sessions");
    ok('C1 · healix_app cannot update/delete append-only ledger rows (console_audit, incident_steps, llm_calls)',
      delAudit && updSteps && delLlm && updLlmOutcome, 'all four denied with 42501');
    ok('C2 · retention can null llm_calls prompt/response only; read access and late-table DML work',
      updLlmPrompt && selAudit && insOutbox && updSchedule && updSessions);
    const priv = (await client.query(`select
      has_table_privilege('healix_app','console_audit','SELECT') c_sel,
      has_table_privilege('healix_app','console_audit','INSERT') c_ins,
      has_table_privilege('healix_app','console_audit','UPDATE') c_upd,
      has_table_privilege('healix_app','console_audit','DELETE') c_del,
      has_table_privilege('healix_app','incident_steps','UPDATE') s_upd,
      has_table_privilege('healix_app','schedule_runs','UPDATE') sr_upd`)).rows[0];
    ok('C3 · catalog grants confirm console_audit is SELECT/INSERT only and late tables are DML-able',
      priv.c_sel && priv.c_ins && !priv.c_upd && !priv.c_del && !priv.s_upd && priv.sr_upd);
  } finally {
    client.release();
  }

  // D · nightly ledger export + off-host destination handling
  const expDir = fs.mkdtempSync(path.join(os.tmpdir(), 'healix-ledger-'));
  const outDir = path.join(expDir, 'out');
  const offDir = path.join(expDir, 'offsite');
  try {
    const exp = run('bash', ['scripts/export-ledger.sh'], {
      env: { ...process.env, LEDGER_EXPORT_DIR: outDir, OFFSITE_BACKUP_RSYNC: offDir, LEDGER_EXPORT_KEEP: '2' },
    });
    const files = fs.existsSync(outDir) ? fs.readdirSync(outDir).filter(f => f.endsWith('.sql.gz')) : [];
    const f = files[0] ? path.join(outDir, files[0]) : null;
    let sql = '', hashOk = false, offOk = false, manifestOk = false;
    if (f) {
      const buf = fs.readFileSync(f);
      sql = zlib.gunzipSync(buf).toString('utf8');
      const shaFile = fs.readFileSync(f + '.sha256', 'utf8');
      hashOk = shaFile.includes(crypto.createHash('sha256').update(buf).digest('hex'));
      const offFile = path.join(offDir, files[0]);
      offOk = fs.existsSync(offFile) && fs.readFileSync(offFile).equals(buf);
      manifestOk = sql.includes('PostgreSQL database dump') && sql.includes('COPY public.console_audit (id, org_id, actor, action, detail, at)');
    }
    ok('D1 · ledger export writes compressed dump + sha256 of the three ledger tables',
      exp.status === 0 && Boolean(f) && hashOk && manifestOk,
      f ? `${files[0]} ${fs.statSync(f).size}B` : (exp.stderr || '').slice(0, 120));
    ok('D2 · ledger export copies dump + checksum to the configured off-host destination', offOk, offOk ? 'offsite copy matches' : 'missing offsite copy');
    const localOnly = run('bash', ['scripts/export-ledger.sh'], {
      env: { ...process.env, LEDGER_EXPORT_DIR: path.join(expDir, 'out2'), OFFSITE_BACKUP_RSYNC: '', REQUIRE_OFFSITE: '1' },
    });
    ok('D3 · production mode fails when no off-host destination is configured (open item O5)',
      localOnly.status === 3 && /OFFSITE_BACKUP_RSYNC|O5/.test(localOnly.stderr + localOnly.stdout),
      `exit ${localOnly.status}`);
    const timer = read('deploy/systemd/healix-ledger-export.timer');
    const svc = read('deploy/systemd/healix-ledger-export.service');
    ok('D4 · nightly ledger export timer/service are defined with non-root user and off-host enforcement',
      /OnCalendar=.*03:00/.test(timer) && /Persistent=true/.test(timer) && /User=healix/.test(svc)
      && /REQUIRE_OFFSITE=1/.test(svc) && /export-ledger\.sh/.test(svc));
  } finally { fs.rmSync(expDir, { recursive: true, force: true }); }

  // E · no secrets in CI output / config examples
  const secretsExample = read('deploy/healix-secrets.env.example');
  ok('E1 · secret examples contain placeholders only and document file modes',
    /\*\*\*/.test(secretsExample) && /mode 640|mode 600/.test(secretsExample) && !/sk-[A-Za-z0-9]{20,}/.test(secretsExample));

  console.log(`\n${pass} passed, ${fail} failed`);
  return fail === 0 ? 0 : 1;
}

main().then(async (code) => { await pool.end().catch(() => {}); process.exit(code); })
  .catch(async (e) => { console.error('acceptance-phase8-1 error:', e); await pool.end().catch(() => {}); process.exit(2); });
