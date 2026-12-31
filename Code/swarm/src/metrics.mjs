// Prometheus metrics (stage 7.2). Bounded labels only — no incident ids,
// user input, prompts or unbounded values. API renders /metrics from this
// registry; the Temporal worker exposes its own scrape endpoint.

import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import client from 'prom-client';
import { q } from './db.mjs';
import { llmMetrics } from './llm/index.mjs';
import { limits } from './llm/policies.mjs';

const apiRegistry = new client.Registry();
const workerRegistry = new client.Registry();
client.collectDefaultMetrics({ register: apiRegistry });
client.collectDefaultMetrics({ register: workerRegistry });

const httpRequests = new client.Counter({
  name: 'healix_http_requests_total', help: 'HTTP requests by method, normalized route and status',
  labelNames: ['method', 'route', 'status'], registers: [apiRegistry],
});
const httpDuration = new client.Histogram({
  name: 'healix_http_request_duration_seconds', help: 'HTTP request latency in seconds',
  labelNames: ['method', 'route', 'status'], registers: [apiRegistry],
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30],
});
const consoleErrors = new client.Counter({
  name: 'healix_console_errors_total', help: 'Browser console errors reported by the console shell',
  labelNames: ['page'], registers: [apiRegistry],
});
const activityExec = new client.Counter({
  name: 'healix_activity_executions_total', help: 'Temporal activity executions by name and outcome',
  labelNames: ['activity', 'outcome'], registers: [workerRegistry],
});
const activityDuration = new client.Histogram({
  name: 'healix_activity_duration_seconds', help: 'Temporal activity duration in seconds',
  labelNames: ['activity', 'outcome'], registers: [workerRegistry],
  buckets: [0.01, 0.1, 0.5, 1, 5, 15, 30, 60, 120, 240],
});
const workerConc = new client.Gauge({
  name: 'healix_worker_concurrency', help: 'Configured Temporal worker concurrency slots',
  labelNames: ['kind'], registers: [workerRegistry],
});
const gauge = (name, help, labels = []) => new client.Gauge({ name, help, labelNames: labels, registers: [apiRegistry] });
const llmCircuitOpeningsApi = new client.Counter({
  name: 'healix_llm_circuit_openings_total', help: 'Cumulative provider circuit-breaker openings observed in this process',
  labelNames: ['provider'], registers: [apiRegistry],
});
const llmCircuitOpeningsWorker = new client.Counter({
  name: 'healix_llm_circuit_openings_total', help: 'Cumulative provider circuit-breaker openings observed in this process',
  labelNames: ['provider'], registers: [workerRegistry],
});
const openingsSeen = new Map();
function syncLlmCircuitOpenings() {
  const breakers = llmMetrics().breakers || {};
  for (const [key, b] of Object.entries(breakers)) {
    const provider = String(key.split(':')[0] || 'unknown').slice(0, 40);
    const value = Number(b?.openings || 0);
    const prev = openingsSeen.get(provider) || 0;
    if (value > prev) {
      llmCircuitOpeningsApi.inc({ provider }, value - prev);
      llmCircuitOpeningsWorker.inc({ provider }, value - prev);
      openingsSeen.set(provider, value);
    }
  }
}

const g = {
  dbUp: gauge('healix_db_up', '1 when the database query for metrics succeeded'),
  incidentsOpen: gauge('healix_incidents_open', 'Open incidents by level (1-4)', ['level']),
  approvalsPending: gauge('healix_approvals_pending', 'Approvals waiting for a person'),
  approvalsBreached: gauge('healix_approvals_sla_breached', 'Pending approvals past SLA or escalated'),
  approvalsOldest: gauge('healix_approvals_oldest_waiting_seconds', 'Age of the oldest pending approval'),
  tasksOpen: gauge('healix_tasks_open', 'Tasks waiting for a worker'),
  tasksOldestAge: gauge('healix_tasks_oldest_open_age_seconds', 'Age of the oldest open task'),
  pgConnections: gauge('healix_pg_connections', 'PostgreSQL connections by state', ['state']),
  pgMax: gauge('healix_pg_connections_max', 'PostgreSQL max_connections'),
  pgLong: gauge('healix_pg_long_running_queries', 'Active queries running longer than 5 minutes'),
  pgSize: gauge('healix_pg_database_size_bytes', 'Current database size in bytes'),
  hostMemTotal: gauge('healix_host_memory_total_bytes', 'Host total memory'),
  hostMemFree: gauge('healix_host_memory_free_bytes', 'Host free memory'),
  hostLoad1: gauge('healix_host_load1', 'Host 1-minute load average'),
  llmOrgCost: gauge('healix_llm_org_cost_today_usd', "Today's LLM cost by organisation", ['org']),
  llmOrgCalls: gauge('healix_llm_org_calls_today', "Today's LLM calls by organisation", ['org']),
  llmOrgBudget: gauge('healix_llm_org_daily_budget_usd', 'Daily LLM cost budget by organisation', ['org']),
  llmOrgCostMonth: gauge('healix_llm_org_cost_month_usd', 'Calendar-month LLM cost by organisation', ['org']),
  llmOrgMonthBudget: gauge('healix_llm_org_month_budget_usd', 'Monthly LLM cost budget by organisation', ['org']),
  llmCallsByPurpose: gauge('healix_llm_calls_today', "Today's LLM calls by purpose and outcome", ['purpose', 'outcome']),
  llmLatencyByPurpose: gauge('healix_llm_avg_latency_ms', "Today's average LLM latency ms by purpose", ['purpose']),
  llmProviderWindow: gauge('healix_llm_provider_window_calls', 'LLM calls in the provider rolling window', ['window']),
  llmProviderWindowLimit: gauge('healix_llm_provider_window_limit_calls', 'Configured provider rolling-window call limits', ['window']),
  llmCircuit: gauge('healix_llm_circuit_open', '1 when the in-process circuit breaker is open', ['provider']),
  scheduleLastSuccess: gauge('healix_schedule_last_success_timestamp_seconds', 'Last successful run of each schedule', ['schedule']),
  scheduleStale: gauge('healix_schedule_stale', '1 when a schedule has missed more than 3 intervals', ['schedule']),
  scheduleLastStatus: gauge('healix_schedule_last_run_ok', '1 when the last schedule run succeeded', ['schedule']),
  backupLast: gauge('healix_backup_last_success_timestamp_seconds', 'Newest database backup file timestamp'),
  backupOverdue: gauge('healix_backup_overdue', '1 when no backup is newer than the allowed age'),
};

const PAGE_ROUTES = new Set(['/', '/projects', '/chat', '/tasks', '/problems', '/approvals', '/activity', '/settings', '/keys', '/staging', '/incident', '/task', '/project', '/connect', '/agents', '/runs', '/rehearsal', '/room', '/login']);

export function normalizeRoute(method, pathname) {
  const p = String(pathname || '/');
  if (p === '/ready' || p === '/metrics' || p === '/login') return p;
  if (p.startsWith('/assets/')) return '/assets';
  if (!p.startsWith('/api/')) {
    if (p.startsWith('/p/') && p.endsWith('/chat')) return '/p/:slug/chat';
    return PAGE_ROUTES.has(p) ? p : '/other';
  }
  const parts = p.split('/').filter(Boolean); // ['api', ...]
  const clean = parts.map(x => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x) ? ':id' : x);
  if (clean[1] === 'incidents' && clean[2]) return `/api/incidents/:id${clean[3] ? '/' + clean[3] : ''}`;
  if (clean[1] === 'approvals' && clean[2]) return `/api/approvals/:id/${clean[3] || ''}`;
  if (clean[1] === 'keys' && clean[2]) return '/api/keys/:id';
  if (clean[1] === 'deployments' && clean[2]) return `/api/deployments/:id/${clean[3] || ''}`;
  if (clean[1] === 'thread' && clean[2]) return '/api/thread/:id';
  if (clean[1] === 'tasks' && clean[2]) return `/api/tasks/:id${clean[3] ? '/' + clean[3] : ''}`;
  if (clean[1] === 'project' && clean[2]) return '/api/project';
  if (clean.length <= 4) return '/api/' + clean.slice(1).join('/');
  return '/api/' + clean[1] + '/*';
}

export function consolePageLabel(raw) {
  let p = String(raw || '').split('?')[0];
  if (p.length > 80) p = p.slice(0, 80);
  if (p.startsWith('/p/') && p.endsWith('/chat')) return '/chat';
  return PAGE_ROUTES.has(p) ? p : '/other';
}

export function observeRequest({ method, route, status, ms }) {
  const labels = { method: String(method || 'GET').toUpperCase(), route: route || '/other', status: String(status || 0) };
  httpRequests.inc(labels);
  httpDuration.observe(labels, Math.max(0, Number(ms) || 0) / 1000);
}
export function recordConsoleError(page) {
  consoleErrors.inc({ page: consolePageLabel(page) });
}
export function setWorkerGauges({ activityConcurrency, workflowConcurrency }) {
  workerConc.set({ kind: 'activity' }, Number(activityConcurrency) || 0);
  workerConc.set({ kind: 'workflow' }, Number(workflowConcurrency) || 0);
}
export function recordActivity(activity, outcome, ms) {
  const labels = { activity: String(activity || 'unknown'), outcome: outcome === 'error' ? 'error' : 'ok' };
  activityExec.inc(labels);
  activityDuration.observe(labels, Math.max(0, Number(ms) || 0) / 1000);
}

const SCHEDULE_INTERVALS = {
  'probe-subjects': 60, 'log-scan': 600, 'settle-drift': 300, 'reindex': 600,
  'autopilot': 900, 'outbox-dispatch': 5, 'llm-retention': 86400,
};

async function collectDbMetrics() {
  const lim = limits();
  try {
    await q('select 1');
    g.dbUp.set(1);
  } catch {
    g.dbUp.set(0);
    return;
  }
  try {
    const inc = (await q(`select level, count(*)::int n from incidents
      where status not in ('resolved','wontfix') group by level`)).rows;
    g.incidentsOpen.reset();
    for (const lv of [1, 2, 3, 4]) {
      const row = inc.find(x => Number(x.level) === lv);
      g.incidentsOpen.set({ level: String(lv) }, Number(row?.n || 0));
    }

    const ap = (await q(`select count(*) filter (where status='pending')::int pending,
      count(*) filter (where status='pending' and (escalated_at is not null or sla_due_at < now()))::int breached,
      coalesce(extract(epoch from now() - min(created_at) filter (where status='pending')), 0)::float8 oldest
      from approvals`)).rows[0];
    g.approvalsPending.set(Number(ap?.pending || 0));
    g.approvalsBreached.set(Number(ap?.breached || 0));
    g.approvalsOldest.set(Number(ap?.oldest || 0));

    const tk = (await q(`select count(*) filter (where status='open')::int open,
      coalesce(extract(epoch from now() - min(created_at) filter (where status='open')), 0)::float8 oldest
      from tasks`)).rows[0];
    g.tasksOpen.set(Number(tk?.open || 0));
    g.tasksOldestAge.set(Number(tk?.oldest || 0));

    const pgStates = (await q(`select coalesce(state,'unknown') as state, count(*)::int n
      from pg_stat_activity where datname = current_database() group by 1`)).rows;
    g.pgConnections.reset();
    for (const r of pgStates) g.pgConnections.set({ state: String(r.state).slice(0, 30) }, Number(r.n));
    const pg = (await q(`select current_setting('max_connections')::int max,
      (select count(*)::int from pg_stat_activity where datname = current_database() and state='active' and query_start < now() - interval '5 minutes') longq,
      pg_database_size(current_database())::float8 size`)).rows[0];
    g.pgMax.set(Number(pg?.max || 0));
    g.pgLong.set(Number(pg?.longq || 0));
    g.pgSize.set(Number(pg?.size || 0));

    const orgRows = (await q(`select o.slug, count(c.id)::int calls, coalesce(sum(c.cost_usd),0)::float8 cost
      from orgs o left join llm_calls c on c.org_id=o.id and c.at >= date_trunc('day', now()) and c.outcome <> 'denied'
      group by o.slug order by o.slug limit 100`)).rows;
    const monthRows = (await q(`select o.slug, count(c.id)::int calls, coalesce(sum(c.cost_usd),0)::float8 cost
      from orgs o left join llm_calls c on c.org_id=o.id and c.at >= date_trunc('month', now()) and c.outcome <> 'denied'
      group by o.slug order by o.slug limit 100`)).rows;
    g.llmOrgCalls.reset(); g.llmOrgCost.reset(); g.llmOrgBudget.reset(); g.llmOrgCostMonth.reset(); g.llmOrgMonthBudget.reset();
    for (const r of orgRows) {
      const slug = String(r.slug || 'unknown').slice(0, 40);
      g.llmOrgCalls.set({ org: slug }, Number(r.calls || 0));
      g.llmOrgCost.set({ org: slug }, Number(r.cost || 0));
      g.llmOrgBudget.set({ org: slug }, lim.orgDailyUsd);
      g.llmOrgMonthBudget.set({ org: slug }, lim.orgMonthlyUsd);
    }
    for (const r of monthRows) g.llmOrgCostMonth.set({ org: String(r.slug || 'unknown').slice(0, 40) }, Number(r.cost || 0));
    const purposeRows = (await q(`select coalesce(purpose,'unknown') purpose, coalesce(outcome,'unknown') outcome,
      count(*)::int n, coalesce(avg(ms),0)::float8 avg_ms
      from llm_calls where at >= date_trunc('day', now()) group by 1,2`)).rows;
    g.llmCallsByPurpose.reset(); g.llmLatencyByPurpose.reset();
    for (const r of purposeRows) {
      g.llmCallsByPurpose.set({ purpose: String(r.purpose).slice(0, 40), outcome: String(r.outcome).slice(0, 20) }, Number(r.n || 0));
      g.llmLatencyByPurpose.set({ purpose: String(r.purpose).slice(0, 40) }, Number(r.avg_ms || 0));
    }
    const windows = (await q(`select
      count(*) filter (where at > now() - interval '5 hours')::int h5,
      count(*) filter (where at > now() - interval '7 days')::int d7,
      count(*) filter (where at > now() - interval '30 days')::int d30
      from llm_calls where outcome <> 'denied'`)).rows[0];
    g.llmProviderWindow.set({ window: '5h' }, Number(windows?.h5 || 0));
    g.llmProviderWindow.set({ window: '7d' }, Number(windows?.d7 || 0));
    g.llmProviderWindow.set({ window: '30d' }, Number(windows?.d30 || 0));
    g.llmProviderWindowLimit.set({ window: '5h' }, lim.provider5hCalls);
    g.llmProviderWindowLimit.set({ window: '7d' }, lim.providerWeekCalls);
    g.llmProviderWindowLimit.set({ window: '30d' }, lim.providerMonthCalls);
    const breakers = llmMetrics().breakers || {};
    g.llmCircuit.reset();
    for (const [key, b] of Object.entries(breakers)) {
      const provider = key.split(':')[0] || 'unknown';
      g.llmCircuit.set({ provider: String(provider).slice(0, 40) }, b.openedUntil && b.openedUntil > Date.now() ? 1 : 0);
    }
    syncLlmCircuitOpenings();

    const sched = (await q('select schedule_id, kind, last_status, last_success_at from schedule_runs')).rows;
    g.scheduleLastSuccess.reset(); g.scheduleStale.reset(); g.scheduleLastStatus.reset();
    const nowMs = Date.now();
    for (const [id, interval] of Object.entries(SCHEDULE_INTERVALS)) {
      const row = sched.find(r => r.schedule_id === id);
      if (!row) continue; // never observed: do not fire a false stale alert
      const lastMs = row.last_success_at ? new Date(row.last_success_at).getTime() : 0;
      g.scheduleLastSuccess.set({ schedule: id }, lastMs / 1000);
      g.scheduleStale.set({ schedule: id }, lastMs && nowMs - lastMs > interval * 3000 ? 1 : 0);
      g.scheduleLastStatus.set({ schedule: id }, row.last_status === 'ok' ? 1 : 0);
    }

    const backupDir = process.env.SWARM_BACKUP_DIR || path.join(os.homedir(), '.local', 'share', 'healix-backups');
    let newest = 0;
    try {
      for (const f of fs.readdirSync(backupDir)) {
        if (!/^swarm_local-.*\.dump$/.test(f)) continue;
        const st = fs.statSync(path.join(backupDir, f));
        if (st.mtimeMs > newest) newest = st.mtimeMs;
      }
    } catch { /* no backup dir yet */ }
    const maxAgeH = Number(process.env.SWARM_BACKUP_MAX_AGE_HOURS || 36);
    g.backupLast.set(newest / 1000);
    g.backupOverdue.set(newest && nowMs - newest <= maxAgeH * 3600000 ? 0 : 1);
  } catch {
    // a query failure must not take down the scrape handler; db_up already set
    g.dbUp.set(0);
  }
}

function collectHostMetrics() {
  g.hostMemTotal.set(os.totalmem());
  g.hostMemFree.set(os.freemem());
  g.hostLoad1.set(os.loadavg()[0] || 0);
}

export async function renderMetrics() {
  collectHostMetrics();
  await collectDbMetrics();
  return apiRegistry.metrics();
}

/** Worker process scrape endpoint (loopback). */
export function startMetricsServer(port = Number(process.env.SWARM_WORKER_METRICS_PORT || 9464), host = '127.0.0.1') {
  const srv = http.createServer(async (req, res) => {
    if (req.url && req.url.split('?')[0] === '/metrics' && req.method === 'GET') {
      try {
        syncLlmCircuitOpenings();
        const text = await workerRegistry.metrics();
        res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(text);
      } catch (e) {
        res.writeHead(500, { 'content-type': 'text/plain' });
        return res.end('metrics error\n');
      }
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found\n');
  });
  srv.listen(port, host);
  return srv;
}

export { apiRegistry as register, workerRegistry };
