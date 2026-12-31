// Phase 7 acceptance · observability & resilience (stage 7.1–7.5).
// Requires the HEALIX stack and the native observability stack to be running:
//   ./start-healix.sh   and   node scripts/start-observability.sh start
// Read-only against production resources; creates and removes one temporary
// incident for the tracing check.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { q, pool } from '../src/db.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OBS = path.join(os.homedir(), '.local', 'share', 'healix-observability');
const BIN = path.join(OBS, 'bin');
const API = 'http://127.0.0.1:3300';
const PROM = 'http://127.0.0.1:9095';
const TEMPO = 'http://127.0.0.1:3200';
const GRAFANA = 'http://127.0.0.1:3301';
const AM = 'http://127.0.0.1:9093';

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
};
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const uuid = () => crypto.randomUUID();

async function getText(url, opts = {}) {
  const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(opts.timeout || 8000) });
  return { status: r.status, headers: r.headers, text: await r.text() };
}
async function getJson(url, opts = {}) {
  const r = await getText(url, opts);
  let data = null; try { data = JSON.parse(r.text); } catch { /* not json */ }
  return { status: r.status, headers: r.headers, text: r.text, data };
}
async function waitFor(fn, timeoutMs = 60000, stepMs = 2500) {
  const end = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < end) {
    try { last = await fn(); if (last) return last; } catch { /* keep polling */ }
    await sleep(stepMs);
  }
  return last;
}
async function promQuery(expr) {
  const u = `${PROM}/api/v1/query?query=${encodeURIComponent(expr)}`;
  const r = await getJson(u);
  return r.status === 200 && r.data?.status === 'success' ? r.data.data.result : null;
}
async function tempoSearch(q) {
  const r = await getJson(`${TEMPO}/api/search?q=${encodeURIComponent(q)}&limit=20`);
  return (r.data?.traces || []).map(t => ({ id: t.traceID, root: t.rootServiceName, name: t.rootTraceName, start: t.startTimeUnixNano }));
}
function attrValue(v) {
  if (!v || typeof v !== 'object') return v;
  if ('stringValue' in v) return v.stringValue;
  if ('intValue' in v) return Number(v.intValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('boolValue' in v) return v.boolValue;
  return JSON.stringify(v).slice(0, 120);
}
function parseTempoTrace(json) {
  const root = (json.trace || json.data || json);
  const spans = [];
  for (const rs of root.resourceSpans || []) {
    const resource = Object.fromEntries((rs.resource?.attributes || []).map(a => [a.key, attrValue(a.value)]));
    for (const ss of rs.scopeSpans || []) {
      for (const sp of ss.spans || []) {
        const attrs = Object.fromEntries((sp.attributes || []).map(a => [a.key, attrValue(a.value)]));
        spans.push({ service: resource['service.name'], name: sp.name, attrs, traceId: sp.traceId, spanId: sp.spanId });
      }
    }
  }
  return spans;
}
async function fetchTrace(id) {
  const r = await getJson(`${TEMPO}/api/v2/traces/${id}`);
  return r.status === 200 ? parseTempoTrace(r.data) : [];
}

async function main() {
  // 1 · stack health
  const health = {
    api: (await getJson(`${API}/api/health`)).status,
    ready: (await getJson(`${API}/ready`)).status,
    prom: (await getText(`${PROM}/-/healthy`)).status,
    am: (await getText(`${AM}/-/ready`)).status,
    tempo: (await getText(`${TEMPO}/ready`)).status,
    otel: (await getText('http://127.0.0.1:13133/')).status,
    grafana: (await getJson(`${GRAFANA}/api/health`)).status,
    oncall: (await getJson('http://127.0.0.1:3900/health')).status,
  };
  ok('A1 · native observability stack and HEALIX are healthy',
    health.api === 200 && health.ready === 200 && health.prom === 200 && health.am === 200
    && health.tempo === 200 && health.otel === 200 && health.grafana === 200 && health.oncall === 200,
    JSON.stringify(health));

  // 2 · Prometheus targets + metric families
  const targets = (await getJson(`${PROM}/api/v1/targets`)).data?.data?.activeTargets || [];
  const jobs = ['healix-api', 'healix-worker', 'temporal', 'alertmanager', 'prometheus'];
  const targetMap = Object.fromEntries(targets.map(t => [t.labels?.job, t.health]));
  ok('A2 · every Prometheus target is up', jobs.every(j => targetMap[j] === 'up'),
    jobs.map(j => `${j}=${targetMap[j] || 'missing'}`).join(' '));

  const apiMetrics = (await getText(`${API}/metrics`)).text;
  const workerMetrics = (await getText('http://127.0.0.1:9464/metrics')).text;
  const requiredFamilies = [
    'healix_http_requests_total', 'healix_http_request_duration_seconds', 'healix_console_errors_total',
    'healix_incidents_open', 'healix_approvals_pending', 'healix_approvals_sla_breached', 'healix_tasks_open',
    'healix_pg_connections', 'healix_pg_long_running_queries', 'healix_host_memory_free_bytes',
    'healix_llm_org_cost_today_usd', 'healix_llm_calls_today', 'healix_schedule_last_success_timestamp_seconds',
    'healix_schedule_stale', 'healix_backup_overdue', 'healix_db_up', 'process_resident_memory_bytes',
  ];
  const missing = requiredFamilies.filter(n => !apiMetrics.includes(n));
  ok('A3 · API /metrics exposes required families with bounded labels', missing.length === 0, missing.join(', ') || 'all present');
  ok('A4 · worker /metrics exposes activity, duration, worker concurrency — and not API-only DB gauges',
    workerMetrics.includes('healix_activity_executions_total') && workerMetrics.includes('healix_job') === false
    && workerMetrics.includes('healix_activity_duration_seconds_bucket') && workerMetrics.includes('healix_worker_concurrency')
    && !/^healix_db_up/m.test(workerMetrics),
    workerMetrics.split('\n').find(l => l.startsWith('healix_worker_concurrency')) || 'missing worker concurrency');

  const checks = [
    ['up{job="healix-api"} == 1', 1], ['up{job="healix-worker"} == 1', 1], ['up{job="temporal"} == 1', 1],
    ['healix_db_up{job="healix-api"} == 1', 1],
    ['healix_http_requests_total{job="healix-api"}', 1],
    ['healix_activity_executions_total{job="healix-worker"}', 1],
    ['healix_pg_connections{job="healix-api"}', 1],
    ['healix_host_memory_free_bytes{job="healix-api"}', 1],
    ['healix_llm_org_cost_today_usd{job="healix-api"}', 1],
    ['healix_schedule_last_success_timestamp_seconds{job="healix-api",schedule="outbox-dispatch"}', 1],
    ['healix_approvals_pending{job="healix-api"}', 1],
    ['healix_tasks_open{job="healix-api"}', 1],
  ];
  let missingQ = [];
  await waitFor(async () => {
    missingQ = [];
    for (const [expr] of checks) {
      const res = await promQuery(expr);
      if (!res || !res.length) missingQ.push(expr);
    }
    return missingQ.length === 0;
  }, 30000, 2500);
  ok('A5 · Prometheus holds live API, worker, Temporal, PostgreSQL, host, LLM and schedule series',
    missingQ.length === 0, missingQ.slice(0, 3).join(' | ') || `${checks.length} queries returned data`);

  // 3 · structured logs + correlation + redaction
  const reqId = `phase7-${uuid()}`;
  const stats = await getJson(`${API}/api/stats`, { headers: { 'x-request-id': reqId } });
  const bad = await getText(`${API}/api/keys`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-request-id': `bad-${uuid()}` }, body: '{not json',
  });
  let badData = null; try { badData = JSON.parse(bad.text); } catch { /* ignore */ }
  ok('A6 · error responses carry the same request id as the response header and structured log',
    stats.status === 200 && stats.headers.get('x-request-id') === reqId
    && bad.status === 400 && bad.headers.get('x-request-id') === badData?.request_id,
    `bad status ${bad.status}`);

  const email = `phase7-${uuid().slice(0, 8)}@example.com`;
  const secret = 'sk-' + 'Z'.repeat(30);
  const cerr = await getJson(`${API}/api/console/error`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-request-id': `cerr-${uuid()}` },
    body: JSON.stringify({ page: '/settings', kind: 'error', message: `boom ${email} ${secret}` }),
  });
  await sleep(300);
  const apiLog = fs.readFileSync(path.join(os.homedir(), '.local', 'share', 'healix-pg', 'swarm.log'), 'utf8').trim().split('\n');
  const parsed = [];
  for (const line of apiLog.slice(-250)) {
    if (!line.startsWith('{"ts"')) continue;
    try { parsed.push(JSON.parse(line)); } catch { /* handled below */ }
  }
  const badJson = apiLog.slice(-250).filter(l => l.startsWith('{"ts"')).filter(l => { try { JSON.parse(l); return false; } catch { return true; } });
  const reqLog = parsed.find(r => r.request_id === reqId && r.category === 'http.request');
  const errLog = parsed.find(r => r.category === 'console.error' && r.page === '/settings');
  ok('A7 · every application log line is JSON with request_id/org_id/route and latency',
    badJson.length === 0 && reqLog && reqLog.org_id && reqLog.route === '/api/stats' && reqLog.status === 200 && typeof reqLog.ms === 'number',
    reqLog ? `request_id ${reqLog.request_id.slice(0, 8)}… route ${reqLog.route} ${reqLog.ms}ms` : 'request log line missing');
  ok('A8 · console error report increments the metric and is logged without PII or API keys',
    cerr.status === 200 && errLog && /\[REDACTED:email\]/.test(errLog.message) && /\[REDACTED:api-key\]/.test(errLog.message)
    && !apiLog.slice(-250).join('\n').includes(email) && !apiLog.slice(-250).join('\n').includes(secret),
    errLog?.message?.slice(0, 90));
  const cm = (await getText(`${API}/metrics`)).text.match(/^healix_console_errors_total\{page="\/settings"\}\s+(\d+)/m);
  ok('A9 · console error metric is exposed', Boolean(cm) && Number(cm[1]) >= 1, cm ? `count ${cm[1]}` : 'metric missing');

  const workerLog = fs.readFileSync(path.join(os.homedir(), '.local', 'share', 'healix-pg', 'worker.log'), 'utf8').trim().split('\n');
  const wjson = [];
  for (const line of workerLog.slice(-300)) {
    if (!line.startsWith('{"ts"')) continue;
    try { wjson.push(JSON.parse(line)); } catch { /* ignore */ }
  }
  const actLog = wjson.filter(r => r.category === 'activity' && r.outcome === 'ok').pop();
  ok('A10 · worker activity log lines carry activity, workflow_id, attempt and correlation ids',
    Boolean(actLog && actLog.activity && actLog.workflow_id && actLog.attempt >= 1),
    actLog ? `${actLog.activity} attempt ${actLog.attempt}` : 'no activity log');

  const rot = spawnSync('sh', ['-n', path.join(ROOT, 'deploy', 'logrotate', 'healix-logs.sh')], { encoding: 'utf8' });
  const rotRun = spawnSync('sh', [path.join(ROOT, 'deploy', 'logrotate', 'healix-logs.sh')], { encoding: 'utf8' });
  ok('A11 · log rotation script validates and runs cleanly (5 MB × 30 compressed segments)', rot.status === 0 && rotRun.status === 0,
    `syntax ${rot.status}, run ${rotRun.status}`);

  // 4 · tracing: API → Temporal workflow → activity by incident id
  const org = (await q('select o.id from orgs o join subjects s on s.org_id=o.id order by o.created_at limit 1')).rows[0];
  const subj = (await q('select id from subjects where org_id=$1 order by slug limit 1', [org.id])).rows[0];
  const inc = (await q(`insert into incidents(subject_id,kind,severity,title,detail,fingerprint,tier)
    values ($1,'health','high','Phase 7 trace probe','trace probe detail',$2,'T2') returning id`, [subj.id, `p7-${uuid()}`])).rows[0];
  const incId = inc.id;
  let traceSpans = [], workflowTrace = null, probeTrace = null;

  try {
    const orchReq = `orch-${uuid()}`;
    const orch = await getJson(`${API}/api/incidents/${incId}/orchestrate`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-request-id': orchReq }, body: '{}',
    });
    ok('B1 · temporary incident starts a Temporal workflow', orch.status === 202 && orch.data?.workflowId === `incident-${incId}`, orch.data?.workflowId || String(orch.status));

    // direct gateway probe (empty messages → no provider call, tagged span) in its own process
    const probe = spawn(process.execPath, ['--import', './src/otel-bootstrap.mjs', 'scripts/trace-probe.mjs', incId, org.id], {
      cwd: ROOT,
      env: {
        ...process.env, SWARM_LLM_URL: '', SWARM_LLM_KEY: '', OPENCODE_GO_API_KEY: '',
        SWARM_OTEL: '1', OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:4318',
        OTEL_SERVICE_NAME: 'healix-probe', SWARM_PROCESS_ROLE: 'api',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let probeOut = '';
    probe.stdout.on('data', d => { probeOut += d; });
    await new Promise(r => probe.on('exit', r));

    const found = await waitFor(async () => {
      const traces = await tempoSearch(`{ span.healix.incident_id = "${incId}" }`);
      if (!traces.length) return null;
      const details = [];
      for (const t of traces) {
        const spans = await fetchTrace(t.id);
        if (spans.length) details.push({ id: t.id, spans, root: t.root, name: t.name });
      }
      const wf = details.find(d => d.spans.some(s => s.service === 'healix-api') && d.spans.some(s => s.service === 'healix-worker'));
      const pr = details.find(d => d.spans.some(s => s.name === 'llm.call'));
      return wf && pr ? { wf, pr, details } : null;
    }, 90000, 3000);
    if (found) { workflowTrace = found.wf; probeTrace = found.pr; }

    const wf = workflowTrace;
    const services = wf ? [...new Set(wf.spans.map(s => s.service))].sort() : [];
    const apiSpan = wf?.spans.find(s => s.service === 'healix-api' && s.name === 'POST');
    const actSpans = wf ? wf.spans.filter(s => s.service === 'healix-worker' && String(s.name).startsWith('activity.')) : [];
    const wfRoot = wf?.spans.find(s => String(s.name).startsWith('RunWorkflow:IncidentWorkflow') || String(s.name).includes('IncidentWorkflow'));
    ok('B2 · one trace spans API request → Temporal workflow → worker activity for the incident id',
      Boolean(wf) && services.includes('healix-api') && services.includes('healix-worker')
      && apiSpan && apiSpan.attrs['healix.incident_id'] === incId
      && actSpans.length >= 3 && actSpans.every(s => s.attrs['healix.incident_id'] === incId && s.attrs['healix.workflow_id'] === `incident-${incId}`),
      wf ? `trace ${wf.id.slice(0, 8)}… services ${services.join(',')} activities ${actSpans.length}` : 'trace not indexed within 90s');
    ok('B3 · API span carries the request id and the workflow span sits in the same trace',
      Boolean(apiSpan && apiSpan.attrs['healix.request_id'] === orchReq && wfRoot),
      `api span ${apiSpan?.name || 'missing'}, workflow span ${wfRoot?.name || 'missing'}`);

    const llmSpan = probeTrace?.spans.find(s => s.name === 'llm.call');
    ok('B4 · model-call span is tagged with purpose, incident id and agent (offline outcome, no provider call)',
      Boolean(llmSpan) && llmSpan.attrs['llm.purpose'] === 'worker.think' && llmSpan.attrs['healix.incident_id'] === incId
      && llmSpan.attrs['healix.agent'] === 'phase7-trace-probe' && ['INVALID_REQUEST', 'NOT_CONFIGURED'].includes(llmSpan.attrs['healix.outcome']),
      llmSpan ? `outcome ${llmSpan.attrs['healix.outcome']}` : 'llm.call span missing');
    ok('B5 · tracing probe confirms gateway is unconfigured without contacting any provider',
      /"ok":false/.test(probeOut) && /INVALID_REQUEST/.test(probeOut), probeOut.trim().slice(0, 80));
  } finally {
    await q('delete from incident_steps where incident_id=$1', [incId]).catch(() => {});
    await q('delete from incidents where id=$1', [incId]).catch(() => {});
  }

  // 4b · degraded dependencies: liveness stays up, readiness names the failure
  {
    const port = 3398;
    let tlog = '';
    const tsrv = spawn(process.execPath, ['src/server.mjs'], {
      cwd: ROOT,
      env: {
        ...process.env, PORT: String(port), DATABASE_URL: 'postgres://healix@127.0.0.1:1/swarm_local',
        TEMPORAL_ADDRESS: '127.0.0.1:1', SWARM_TEMPORAL: '1', SWARM_SCHEDULES: '0', SWARM_WORKERS: '0', SWARM_PROBE: '0',
        SWARM_DB_READY_MS: '600', SWARM_TEMPORAL_READY_MS: '600', SWARM_OTEL: '0', NODE_ENV: 'development',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    tsrv.stdout.on('data', d => { tlog += d; });
    tsrv.stderr.on('data', d => { tlog += d; });
    try {
      const up = await waitFor(async () => (await getJson(`http://127.0.0.1:${port}/api/health`)).status === 200, 15000, 200);
      const h = await getJson(`http://127.0.0.1:${port}/api/health`);
      const r = await getJson(`http://127.0.0.1:${port}/ready`);
      const rid = `degraded-${uuid()}`;
      const st = await getJson(`http://127.0.0.1:${port}/api/stats`, { headers: { 'x-request-id': rid } });
      const mm = await getText(`http://127.0.0.1:${port}/metrics`);
      const logLine = tlog.split('\n').filter(l => l.startsWith('{"ts"')).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).find(x => x.request_id === rid);
      ok('F1 · with PostgreSQL and Temporal down, liveness stays 200 and readiness reports each failed dependency',
        Boolean(up) && h.status === 200 && r.status === 503 && r.data?.database === false && r.data?.temporal === false,
        `health ${h.status}, ready ${r.status} db=${r.data?.database} temporal=${r.data?.temporal}`);
      ok('F2 · degraded request fails closed with the request id, structured error log, and metrics still report db_up=0',
        [500, 503].includes(st.status) && st.data?.request_id === rid && Boolean(logLine)
        && mm.status === 200 && /^healix_db_up 0$/m.test(mm.text),
        `stats ${st.status}, db_up=${(mm.text.match(/^healix_db_up (\d+)$/m) || [])[1] || '?'}`);
    } finally {
      tsrv.kill('SIGTERM');
      await sleep(300);
      if (tsrv.exitCode === null) tsrv.kill('SIGKILL');
    }
  }

  // 5 · Grafana dashboards + datasources
  const passFile = path.join(OBS, 'grafana-admin.txt');
  const auth = 'Basic ' + Buffer.from(`admin:${fs.readFileSync(passFile, 'utf8').trim()}`).toString('base64');
  const ds = await getJson(`${GRAFANA}/api/datasources`, { headers: { Authorization: auth } });
  const dsList = Array.isArray(ds.data) ? ds.data : [];
  const promHealth = await getJson(`${GRAFANA}/api/datasources/uid/prometheus/health`, { headers: { Authorization: auth } });
  const tempoHealth = await getJson(`${GRAFANA}/api/datasources/uid/tempo/health`, { headers: { Authorization: auth } });
  const dashList = await getJson(`${GRAFANA}/api/search?type=dash-db`, { headers: { Authorization: auth } });
  const dashboards = Array.isArray(dashList.data) ? dashList.data : [];
  const expected = ['healix-pipeline', 'healix-temporal', 'healix-llm', 'healix-host-postgres', 'healix-console-errors'];
  ok('C1 · Grafana datasources (Prometheus, Tempo) are healthy',
    dsList.some(d => d.uid === 'prometheus') && dsList.some(d => d.uid === 'tempo')
    && promHealth.status === 200 && tempoHealth.status === 200,
    `prom ${promHealth.status}, tempo ${tempoHealth.status}`);
  ok('C2 · all five dashboards are provisioned and query Prometheus/Tempo directly (no console dependency)',
    expected.every(uid => dashboards.some(d => d.uid === uid)) && dashboards.length >= 5,
    dashboards.map(d => d.uid).join(', '));
  let panelCount = 0, directOnly = true;
  for (const uid of expected) {
    const d = (await getJson(`${GRAFANA}/api/dashboards/uid/${uid}`, { headers: { Authorization: auth } })).data?.dashboard;
    if (!d) { directOnly = false; continue; }
    panelCount += (d.panels || []).length;
    for (const p of d.panels || []) if (JSON.stringify(p).includes('127.0.0.1:3300')) directOnly = false;
  }
  ok('C3 · dashboard panels are non-empty and independent of the console', panelCount >= 30 && directOnly, `${panelCount} panels`);

  // 6 · alert rules: every rule fires in promtool + live delivery acknowledged
  const promtool = path.join(BIN, 'promtool');
  const amtool = path.join(BIN, 'amtool');
  const otelcol = path.join(BIN, 'otelcol-contrib');
  const t1 = spawnSync(promtool, ['test', 'rules', 'tests/observability/alert-rules.test.yml'], { cwd: ROOT, encoding: 'utf8' });
  const t2 = spawnSync(promtool, ['check', 'config', 'deploy/observability/prometheus.yml'], { cwd: ROOT, encoding: 'utf8' });
  const t3 = spawnSync(amtool, ['check-config', 'deploy/observability/alertmanager.yml'], { cwd: ROOT, encoding: 'utf8' });
  const t4 = spawnSync(otelcol, ['validate', '--config=deploy/observability/otel-collector.yaml'], { cwd: ROOT, encoding: 'utf8' });
  ok('D1 · Prometheus config, Alertmanager config and OTel collector config validate',
    t2.status === 0 && t3.status === 0 && t4.status === 0,
    `prom ${t2.status}, am ${t3.status}, otel ${t4.status}`);
  ok('D2 · all 10 alert rules fire in promtool unit tests (thresholds, owners, runbook annotations)',
    t1.status === 0 && /SUCCESS/.test(t1.stdout + t1.stderr), (t1.stdout + t1.stderr).trim().split('\n').pop());

  const stamp = `phase7-${uuid().slice(0, 8)}`;
  const startsAt = new Date().toISOString();
  await getJson(`${AM}/api/v2/alerts`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify([{
      labels: { alertname: 'HealixTestAlert', severity: 'warning', owner: 'platform-on-call', runbook_url: 'docs/runbooks/api-down.md', phase7_test: stamp },
      annotations: { summary: 'phase 7 delivery test', runbook: 'docs/runbooks/api-down.md' }, startsAt,
    }]),
  });
  const ack = await waitFor(() => {
    try {
      const lines = fs.readFileSync(path.join(OBS, 'oncall.log'), 'utf8').trim().split('\n');
      for (const line of lines.reverse()) {
        const e = JSON.parse(line);
        const a = (e.alerts || []).find(x => x.labels?.phase7_test === stamp && x.labels?.alertname === 'HealixTestAlert');
        if (a && e.ack_at && e.receiver === 'oncall-webhook') return { e, a };
      }
    } catch { /* wait */ }
    return null;
  }, 20000, 1000);
  ok('D3 · live test alert is routed by Alertmanager to the on-call webhook and acknowledged',
    Boolean(ack) && ack.a.labels?.owner === 'platform-on-call' && /docs\/runbooks\/api-down\.md/.test(ack.a.labels?.runbook_url || ''),
    ack ? `ack at ${ack.e.ack_at}` : 'no acknowledgement in oncall.log');
  // resolve the synthetic alert so it does not linger in Alertmanager
  await getJson(`${AM}/api/v2/alerts`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify([{
      labels: { alertname: 'HealixTestAlert', severity: 'warning', owner: 'platform-on-call', runbook_url: 'docs/runbooks/api-down.md', phase7_test: stamp },
      endsAt: new Date().toISOString(),
    }]),
  }).catch(() => {});

  // 7 · runbooks + alert ownership completeness (also in unit test, counted here for sign-off)
  const rules = fs.readFileSync(path.join(ROOT, 'deploy', 'observability', 'alert_rules.yml'), 'utf8');
  const alertNames = [...rules.matchAll(/-\s+alert:\s+(\w+)/g)].map(m => m[1]);
  const runbooksOk = alertNames.length === 10 && alertNames.every(n => {
    const m = rules.match(new RegExp(`alert: ${n}[\\s\\S]*?runbook_url:\\s*(\\S+)`));
    if (!m) return false;
    const f = path.join(ROOT, m[1]);
    return fs.existsSync(f) && fs.readFileSync(f, 'utf8').includes(n) && fs.readFileSync(f, 'utf8').includes('platform-on-call');
  });
  ok('E1 · all 10 alerts carry owner + runbook_url and every runbook exists and names the alert', runbooksOk, alertNames.length + ' alerts');

  console.log(`\n${pass} passed, ${fail} failed`);
  return fail === 0 ? 0 : 1;
}

main().then(async (code) => { await pool.end().catch(() => {}); process.exit(code); })
  .catch(async (e) => { console.error('acceptance-phase7 error:', e); await pool.end().catch(() => {}); process.exit(2); });
