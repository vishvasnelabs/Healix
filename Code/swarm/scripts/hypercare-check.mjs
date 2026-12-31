#!/usr/bin/env node
// Phase 9.1 hypercare daily stability check / report.
// Usage:
//   node scripts/hypercare-check.mjs --start   initialise the 2-week window and run Day 1
//   node scripts/hypercare-check.mjs           daily check (scheduled agent)
//   node scripts/hypercare-check.mjs --weekly  weekly stability report from daily JSON files
//   node scripts/hypercare-check.mjs --start --reports  also write Day 1 markdown under Reports/
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { q, pool } from '../src/db.mjs';
import { scheduleStates } from '../src/schedules.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROJECT = path.resolve(ROOT, '..', '..');
const HOME = os.homedir();
const BASE = path.join(HOME, '.local/share/healix-hypercare');
const WINDOW = path.join(BASE, 'window.json');
const DAILY = path.join(BASE, 'daily');
const OUT_MD = path.join(DAILY, 'day-latest.md');
const REPORTS_DIR = path.join(PROJECT, 'Reports');
const START = process.argv.includes('--start');
const WEEKLY = process.argv.includes('--weekly');
const WRITE_REPORT = process.argv.includes('--reports');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const n = (v) => Number(v || 0);
const pct = (a, b) => b ? Math.round((a / b) * 1000) / 10 : null;
const dateKey = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

async function get(url, opts = {}) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(5000), ...opts });
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
    return { ok: r.ok, status: r.status, text, json };
  } catch (e) { return { ok: false, status: 0, text: String(e?.message || e), json: null }; }
}
function sh(cmd, args) { const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 10000 }); return { code: r.status, out: String(r.stdout || '').trim(), err: String(r.stderr || '').trim() }; }
function latestFile(dir, prefix, suffix) {
  if (!fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir).filter(f => f.startsWith(prefix) && f.endsWith(suffix) && !f.endsWith('.tmp'))
    .map(f => ({ f, p: path.join(dir, f), mtime: fs.statSync(path.join(dir, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  return files[0] || null;
}
function ageHours(ms) { return ms ? Math.round(((Date.now() - ms) / 3600000) * 10) / 10 : null; }
function dayNumber(startIso) {
  const start = new Date(startIso);
  const now = new Date();
  const startDay = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(1, Math.floor((today - startDay) / 86400000) + 1);
}

async function loadWindow() {
  if (!START && fs.existsSync(WINDOW)) return JSON.parse(fs.readFileSync(WINDOW, 'utf8'));
  const start = new Date();
  const end = new Date(start.getTime() + 14 * 86400000 - 1000);
  const w = { started_at: start.toISOString(), ends_at: end.toISOString(), days: 14, status: 'active', created_at: new Date().toISOString() };
  await fsp.mkdir(BASE, { recursive: true });
  await fsp.writeFile(WINDOW, JSON.stringify(w, null, 2) + '\n');
  return w;
}

async function collect(window) {
  const now = new Date();
  const winStart = window.started_at;
  const day = dayNumber(winStart);
  const services = {};
  for (const [name, url] of [
    ['api_health', 'http://127.0.0.1:3300/api/health'], ['api_ready', 'http://127.0.0.1:3300/ready'],
    ['https_health', 'https://127.0.0.1:8443/api/health'], ['staging_health', 'http://127.0.0.1:8000/health'],
    ['prodsim_health', 'http://127.0.0.1:8001/health'], ['temporal_ui', 'http://127.0.0.1:8233/'],
    ['prometheus', 'http://127.0.0.1:9095/-/healthy'], ['alertmanager', 'http://127.0.0.1:9093/-/ready'],
    ['tempo', 'http://127.0.0.1:3200/ready'], ['grafana', 'http://127.0.0.1:3301/api/health'], ['otel', 'http://127.0.0.1:13133/'],
  ]) {
    const extra = name === 'https_health' ? { ca: fs.readFileSync(path.join(HOME, '.config/healix/tls/ca.pem')) } : {};
    if (name === 'https_health') {
      const r = spawnSync('curl', ['-s', '-o', '/dev/null', '-m', '5', '-w', '%{http_code}', '--noproxy', '*', '--cacert', path.join(HOME, '.config/healix/tls/ca.pem'), '--resolve', 'healix.localhost:8443:127.0.0.1', 'https://healix.localhost:8443/api/health'], { encoding: 'utf8' });
      const code = Number(String(r.stdout || 0).trim());
      services[name] = { status: code, ok: code >= 200 && code < 400 };
    } else {
      const r = await get(url);
      services[name] = { status: r.status, ok: r.ok };
    }
  }
  const uid = String(process.getuid());
  const agents = {};
  for (const label of ['api', 'worker', 'tls', 'aux', 'backup', 'ledger', 'hypercare']) {
    const r = sh('launchctl', ['print', `gui/${uid}/com.nelabs.healix.${label}`]);
    agents[label] = r.code === 0;
  }
  // backups and restore freshness
  const bdir = path.join(HOME, '.local/share/healix-backups');
  const latestBackup = latestFile(bdir, 'swarm_local-', '.dump');
  const backupShaOk = latestBackup ? fs.existsSync(latestBackup.p + '.sha256') : false;
  const ldir = path.join(HOME, '.local/share/healix-ledger-exports');
  const latestLedger = latestFile(ldir, 'ledger-', '.sql.gz');
  let rest = null; try { rest = JSON.parse(fs.readFileSync(path.join(HOME, '.local/share/healix-bench/restore-drill-last.json'), 'utf8')); } catch { /* none */ }
  const cert = sh('openssl', ['x509', '-in', path.join(HOME, '.config/healix/tls/fullchain.pem'), '-noout', '-enddate']);
  let certDays = null;
  if (cert.code === 0) { const m = cert.out.match(/notAfter=(.+)/); const t = m ? new Date(m[1]).getTime() : NaN; if (!Number.isNaN(t)) certDays = Math.round((t - Date.now()) / 86400000); }

  // operational analytics scoped to the hypercare window
  const inc = (await q(`select count(*)::int total,
      count(*) filter (where status='needs_human')::int needs_human,
      count(*) filter (where status='open')::int open,
      count(*) filter (where status='resolved')::int resolved,
      count(*) filter (where status='closed')::int closed,
      count(*) filter (where status='promoted')::int promoted,
      count(*) filter (where status='wontfix')::int wontfix,
      count(*) filter (where pr_url is not null)::int repairs_opened,
      count(*) filter (where resolved_at is not null)::int resolved_with_time,
      avg(extract(epoch from (resolved_at - first_seen))) filter (where resolved_at is not null)::float8 avg_resolve_s
      from incidents where first_seen >= $1`, [winStart])).rows[0];
  const openList = (await q(`select id, severity, status, title, first_seen from incidents where status in ('open','needs_human') order by first_seen desc limit 10`)).rows;
  const appr = (await q(`select count(*)::int total,
      count(*) filter (where status='pending')::int pending,
      count(*) filter (where status='approved')::int approved,
      count(*) filter (where status='rejected')::int rejected,
      count(*) filter (where decided_at is not null and decided_at <= sla_due_at)::int within_sla,
      count(*) filter (where decided_at is not null)::int decided,
      count(*) filter (where status='pending' and sla_due_at < now())::int overdue_pending
      from approvals where created_at >= $1`, [winStart])).rows[0];
  const dep = (await q(`select count(*)::int total,
      count(*) filter (where rolled_back)::int rolled_back,
      count(*) filter (where status='failed')::int failed,
      count(*) filter (where status='deployed')::int deployed
      from deployments where started_at >= $1`, [winStart])).rows[0];
  const llm = (await q(`select count(*)::int calls,
      count(*) filter (where not ok)::int errors,
      coalesce(sum(tokens_in),0)::int tokens_in, coalesce(sum(tokens_out),0)::bigint::int tokens_out,
      coalesce(sum(reasoning_tokens),0)::int reasoning_tokens,
      coalesce(sum(cost_usd),0)::float8 cost_usd,
      count(distinct model)::int models
      from llm_calls where at >= $1`, [winStart])).rows[0];
  const llmByModel = (await q(`select coalesce(model,'unknown') model, count(*)::int calls, coalesce(sum(tokens_in+tokens_out),0)::int tokens, coalesce(sum(cost_usd),0)::float8 cost
      from llm_calls where at >= $1 group by 1 order by calls desc`, [winStart])).rows;
  const outbox = (await q(`select count(*)::int pending, count(*) filter (where attempts>0 and status<>'delivered')::int retrying,
      min(available_at) filter (where status='pending') oldest_pending
      from outbox where status <> 'delivered'`)).rows[0];
  const audits = (await q(`select count(*)::int n, count(*) filter (where action='login-failed')::int login_failed,
      count(*) filter (where action='writes.paused')::int writes_paused from console_audit where at >= $1`, [winStart])).rows[0];

  // alerts / targets
  const alerts = await get('http://127.0.0.1:9093/api/v2/alerts?active=true&silenced=false&inhibited=false');
  const activeAlerts = Array.isArray(alerts.json) ? alerts.json : [];
  const targets = await get('http://127.0.0.1:9095/api/v1/targets?state=active');
  let targetsUp = null, targetsTotal = null;
  if (targets.json?.data?.activeTargets) {
    targetsTotal = targets.json.data.activeTargets.length;
    targetsUp = targets.json.data.activeTargets.filter(t => t.health === 'up').length;
  }
  let schedules = [];
  try { schedules = (await scheduleStates()).map(s => ({ id: s.id, missing: Boolean(s.missing) })); } catch { /* optional */ }
  const core = ['api_health', 'api_ready', 'https_health', 'staging_health', 'prodsim_health', 'temporal_ui', 'prometheus', 'alertmanager', 'tempo', 'grafana'];
  const servicesOk = core.every(k => services[k]?.ok);
  const backupOk = Boolean(latestBackup && backupShaOk && ageHours(latestBackup.mtime) <= 30);
  const dailyDrillOk = Boolean(rest?.pass);
  const restorationOk = Boolean(backupOk && rest?.pass && ageHours(new Date(rest.generated_at || 0).getTime()) <= 72);
  const warnings = [];
  if (!servicesOk) warnings.push('one or more core services unhealthy');
  if (!backupOk) warnings.push('latest backup missing/stale/>30h or checksum missing');
  if (!rest?.pass) warnings.push('latest restore drill failed/missing');
  if (n(appr.overdue_pending) > 0) warnings.push(`${appr.overdue_pending} approval(s) overdue pending SLA`);
  if (n(outbox.pending) > 0) warnings.push(`${outbox.pending} outbox event(s) pending`);
  if (n(llm.errors) > 0) warnings.push(`${llm.errors} provider call error(s) since window start`);
  if (n(inc.needs_human) > 0) warnings.push(`${inc.needs_human} incident(s) awaiting human decision`);
  if (n(agents.api) === 0 || !agents.worker) warnings.push('launchd API/worker agents not loaded');
  return {
    generated_at: now.toISOString(), day, window,
    verdict: warnings.length ? 'WARN' : 'HEALTHY', warnings,
    services, agents, certificates: { tls_days_left: certDays },
    backups: { latest_swarm_dump: latestBackup?.f || null, age_hours: latestBackup ? ageHours(latestBackup.mtime) : null, sha256_present: backupShaOk, latest_ledger: latestLedger?.f || null, ledger_age_hours: latestLedger ? ageHours(latestLedger.mtime) : null, restore_last: rest ? { pass: rest.pass, rto_ms: rest.restore?.rto_ms, rpo_seconds: rest.rpo_seconds, generated_at: rest.generated_at } : null, restoration_ok: restorationOk },
    incidents: inc, incident_open_list: openList,
    approvals: appr, approval_sla_pct: pct(n(appr.within_sla), n(appr.decided)),
    deployments: dep,
    llm: llm, llm_by_model: llmByModel,
    outbox, console_audit: audits,
    alerts: { active: activeAlerts.length, names: activeAlerts.slice(0, 10).map(a => a.labels?.alertname || 'alert') },
    prometheus: { targets_up: targetsUp, targets_total: targetsTotal },
    schedules,
  };
}

function renderDaily(r) {
  const L = [];
  L.push(`# HEALIX Hypercare — Day ${r.day} Stability Report`, '', `Generated: ${r.generated_at}`, '');
  L.push(`**Window:** ${r.window.started_at} → ${r.window.ends_at} (day ${r.day}/${r.window.days})`, '');
  L.push(`**Verdict:** **${r.verdict}**${r.warnings.length ? ' — ' + r.warnings.join('; ') : ' — no warnings'}`, '');
  L.push('## Services and agents', '', '| Check | Status |', '|---|---|');
  for (const [k, v] of Object.entries(r.services)) L.push(`| ${k} | ${v.ok ? 'OK' : 'FAIL'} (${v.status}) |`);
  L.push(`| launchd agents | ${Object.entries(r.agents).map(([k, v]) => `${k}:${v ? 'yes' : 'NO'}`).join(' · ')} |`);
  L.push(`| TLS cert days left | ${r.certificates.tls_days_left ?? '—'} |`);
  L.push('', '## Incidents / repairs (since window start)', '', '| Metric | Value |', '|---|---:|');
  for (const [k, v] of Object.entries({ 'total incidents': r.incidents.total, 'needs_human': r.incidents.needs_human, open: r.incidents.open, resolved: r.incidents.resolved, closed: r.incidents.closed, promoted: r.incidents.promoted, wontfix: r.incidents.wontfix, 'repairs opened (PR)': r.incidents.repairs_opened, 'avg resolve s': r.incidents.avg_resolve_s })) L.push(`| ${k} | ${v ?? 0} |`);
  if (r.incident_open_list.length) L.push('', 'Open / needs-human incidents (all current — including backlog before window):', ...r.incident_open_list.map(i => `- ${i.id} · ${i.severity} · ${i.status} · ${i.title}`));
  L.push('', '## Approvals, deploys, spend, queues', '', '| Metric | Value |', '|---|---:|');
  L.push(`| Approvals total / pending / approved / rejected | ${r.approvals.total} / ${r.approvals.pending} / ${r.approvals.approved} / ${r.approvals.rejected} |`);
  L.push(`| Decisions within SLA | ${r.approvals.within_sla}/${r.approvals.decided} (${r.approval_sla_pct ?? '—'}%) · overdue pending: ${r.approvals.overdue_pending} |`);
  L.push(`| Deployments total / deployed / failed / rolled back | ${r.deployments.total} / ${r.deployments.deployed} / ${r.deployments.failed} / ${r.deployments.rolled_back} |`);
  L.push(`| LLM calls / errors / models | ${r.llm.calls} / ${r.llm.errors} / ${r.llm.models} |`);
  L.push(`| LLM tokens in / out / reasoning | ${r.llm.tokens_in} / ${r.llm.tokens_out} / ${r.llm.reasoning_tokens} |`);
  L.push(`| LLM cost (USD) | ${r.llm.cost_usd} |`);
  L.push(`| Outbox pending / retrying | ${r.outbox.pending} / ${r.outbox.retrying} |`);
  L.push(`| Console audit rows / login-failed / writes paused | ${r.console_audit.n} / ${r.console_audit.login_failed} / ${r.console_audit.writes_paused} |`);
  L.push(`| Active alerts | ${r.alerts.active}${r.alerts.names.length ? ' — ' + r.alerts.names.join(', ') : ''} |`);
  L.push(`| Prometheus targets up/total | ${r.prometheus.targets_up ?? '—'}/${r.prometheus.targets_total ?? '—'} |`);
  L.push('', '## Backups and restoration', '', '| Check | Result |', '|---|---|');
  L.push(`| Latest swarm backup | ${r.backups.latest_swarm_dump || '—'} · age ${r.backups.age_hours ?? '—'} h · sha256 ${r.backups.sha256_present ? 'yes' : 'NO'} |`);
  L.push(`| Latest ledger export | ${r.backups.latest_ledger || '—'} · age ${r.backups.ledger_age_hours ?? '—'} h |`);
  L.push(`| Restore drill | ${r.backups.restore_last ? (r.backups.restore_last.pass ? 'PASS' : 'FAIL') + ' · RTO ' + r.backups.restore_last.rto_ms + ' ms · RPO ' + r.backups.restore_last.rpo_seconds + ' s · ' + r.backups.restore_last.generated_at : 'no record'} · current ${r.backups.restoration_ok ? 'YES' : 'NO'} |`);
  L.push(`| Schedules present | ${r.schedules.filter(s => !s.missing).length}/${r.schedules.length}${r.schedules.some(s => s.missing) ? ' · missing: ' + r.schedules.filter(s => s.missing).map(s => s.id).join(',') : ''} |`);
  L.push('', '## Daily operator review checklist', '', '- [ ] Dashboards reviewed (Grafana `:3301`), alerts reviewed (`:9093`)', '- [ ] Ledger / console audit reviewed', '- [ ] Open and needs-human incidents triaged', '- [ ] Approvals and SLA countdown checked', '- [ ] Backup and restore drill current', '- [ ] Operator feedback / new faults logged for the evaluation set', '');
  return L.join('\n') + '\n';
}

function renderWeekly(window, days) {
  const L = [];
  L.push('# HEALIX Hypercare — Weekly Stability Report', '', `Window: ${window.started_at} → ${window.ends_at}`, `Generated: ${new Date().toISOString()}`, '');
  L.push('| Day | Verdict | Warnings | Incidents | Repairs | Approvals within SLA | Rollbacks | LLM tokens | Backup age h | Restore |', '|---|---|---|---:|---:|---|---:|---:|---:|---|');
  for (const d of days) {
    L.push(`| ${d.day} | ${d.verdict} | ${d.warnings.join('; ') || '—'} | ${d.incidents.total} | ${d.incidents.repairs_opened} | ${d.approvals.within_sla}/${d.approvals.decided} | ${d.deployments.rolled_back} | ${n(d.llm.tokens_in) + n(d.llm.tokens_out)} | ${d.backups.age_hours ?? '—'} | ${d.backups.restore_last?.pass ? 'pass' : 'no'} |`);
  }
  L.push('', '## Week summary', '');
  const last = days[days.length - 1];
  if (last) {
    L.push(`- Latest verdict: **${last.verdict}**${last.warnings.length ? ' — ' + last.warnings.join('; ') : ''}`);
    L.push(`- Incidents (window): ${last.incidents.total}, repairs opened: ${last.incidents.repairs_opened}, needs-human: ${last.incidents.needs_human}`);
    L.push(`- Approvals within SLA: ${last.approvals.within_sla}/${last.approvals.decided}; overdue pending: ${last.approvals.overdue_pending}`);
    L.push(`- Rollbacks: ${last.deployments.rolled_back}; LLM calls errors: ${last.llm.errors}; spend USD: ${last.llm.cost_usd}`);
    L.push(`- Backup current: ${last.backups.restoration_ok ? 'yes' : 'NO'}; active alerts: ${last.alerts.active}`);
  }
  L.push('', '## Actions / follow-ups', '', '- [ ] Review warnings and assign owners', '- [ ] Add new real faults to golden evaluation set', '- [ ] Confirm restore drill scheduled/current', '- [ ] Carry open risks to monthly review pack', '');
  return L.join('\n') + '\n';
}

async function main() {
  await fsp.mkdir(DAILY, { recursive: true });
  await fsp.mkdir(BASE, { recursive: true });
  const window = await loadWindow();
  if (WEEKLY) {
    const files = fs.existsSync(DAILY) ? fs.readdirSync(DAILY).filter(f => /^day-\d+-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort() : [];
    const days = files.map(f => JSON.parse(fs.readFileSync(path.join(DAILY, f), 'utf8')));
    const md = renderWeekly(window, days);
    const out = path.join(BASE, `weekly-${dateKey()}.md`);
    await fsp.writeFile(out, md);
    if (WRITE_REPORT) await fsp.writeFile(path.join(REPORTS_DIR, `HEALIX-Hypercare-Weekly-${dateKey()}.md`), md);
    console.log(md); console.log(`weekly report: ${out}`);
    return 0;
  }
  const r = await collect(window);
  const md = renderDaily(r);
  await fsp.writeFile(path.join(DAILY, `day-${r.day}-${dateKey()}.json`), JSON.stringify(r, null, 2) + '\n');
  await fsp.writeFile(OUT_MD, md);
  const dayMd = path.join(DAILY, `day-${r.day}-${dateKey()}.md`);
  await fsp.writeFile(dayMd, md);
  if (WRITE_REPORT) {
    await fsp.mkdir(REPORTS_DIR, { recursive: true });
    await fsp.writeFile(path.join(REPORTS_DIR, `HEALIX-Hypercare-Day-${r.day}-${dateKey()}.md`), md);
  }
  console.log(`Hypercare Day ${r.day}/${window.days} · ${r.verdict}${r.warnings.length ? ' · ' + r.warnings.join('; ') : ''}`);
  console.log(`report: ${dayMd}`);
  return r.verdict === 'HEALTHY' ? 0 : 0; // warnings are reported, not support-window failure
}
main().then(async code => { await pool.end().catch(() => {}); process.exit(code); }).catch(async e => { console.error('hypercare error:', e?.stack || e); await pool.end().catch(() => {}); process.exit(1); });
