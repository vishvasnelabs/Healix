// Temporal worker process (stage 4.2) · owns the task queue, not HTTP.
// systemd: healix-worker.service. Locally: npm run worker (or start-healix.sh).

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NativeConnection, Worker, Runtime } from '@temporalio/worker';
import { Context } from '@temporalio/activity';
import * as activities from './activities/index.mjs';
import { pool } from './db.mjs';
import { installConsoleBridge, runWithContext, logEvent } from './logger.mjs';
import { recordActivity, setWorkerGauges, startMetricsServer } from './metrics.mjs';
import { getOtelPlugin, withSpan, shutdownTelemetry } from './telemetry.mjs';

installConsoleBridge();

// Route Temporal SDK logs through the same structured JSON logger.
try {
  const tmpLogger = {
    log(level, message, meta) {
      const lv = ['trace', 'debug', 'info', 'warn', 'error'].includes(String(level)) ? String(level) : 'info';
      logEvent(lv === 'trace' ? 'debug' : lv, 'temporal', meta ? { details: meta } : {}, String(message || ''));
    },
    trace(message, meta) { this.log('debug', message, meta); },
    debug(message, meta) { this.log('debug', message, meta); },
    info(message, meta) { this.log('info', message, meta); },
    warn(message, meta) { this.log('warn', message, meta); },
    error(message, meta) { this.log('error', message, meta); },
  };
  Runtime.install({ logger: tmpLogger });
} catch (e) {
  logEvent('warn', 'temporal.logger', { error: String(e?.message || e) });
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ADDRESS = process.env.TEMPORAL_ADDRESS || '127.0.0.1:7233';
const NAMESPACE = process.env.TEMPORAL_NAMESPACE || 'default';
const TASK_QUEUE = process.env.SWARM_TASK_QUEUE || 'swarm-default';

function wrapActivity(name, fn) {
  if (typeof fn !== 'function') return fn;
  return async (...args) => {
    let info = null;
    try { info = Context.current().info; } catch { /* not inside an activity */ }
    const input = args[0] && typeof args[0] === 'object' ? args[0] : {};
    const workflowId = info?.workflowExecution?.workflowId || null;
    const attempt = info?.attempt || 1;
    const incidentId = input.incidentId || input.incident_id || (input.incident && input.incident.id) || null;
    const orgId = input.orgId || input.org_id || null;
    const attrs = {
      'healix.activity': name, 'healix.workflow_id': workflowId || '',
      'healix.attempt': attempt, 'healix.incident_id': incidentId || '', 'healix.org_id': orgId || '',
    };
    return runWithContext({ activity: name, workflow_id: workflowId, attempt, incident_id: incidentId, org_id: orgId }, () =>
      withSpan(`activity.${name}`, attrs, async (span) => {
        const started = Date.now();
        logEvent('info', 'activity', { activity: name, outcome: 'start' });
        try {
          const out = await fn(...args);
          const ms = Date.now() - started;
          recordActivity(name, 'ok', ms);
          span.setAttribute('healix.outcome', 'ok');
          logEvent('info', 'activity', { activity: name, outcome: 'ok', ms });
          return out;
        } catch (e) {
          const ms = Date.now() - started;
          recordActivity(name, 'error', ms);
          span.setAttribute('healix.outcome', 'error');
          logEvent('error', 'activity', { activity: name, outcome: 'error', ms, error: String(e?.message || e).slice(0, 200) });
          throw e;
        }
      })
    );
  };
}
const wrappedActivities = Object.fromEntries(Object.entries(activities).map(([name, fn]) => [name, wrapActivity(name, fn)]));

export async function runWorker() {
  const activityConcurrency = Number(process.env.SWARM_ACTIVITY_CONCURRENCY || 8);
  const workflowConcurrency = Number(process.env.SWARM_WORKFLOW_CONCURRENCY || 4);
  setWorkerGauges({ activityConcurrency, workflowConcurrency });
  let metricsServer = null;
  if (process.env.SWARM_WORKER_METRICS_PORT !== '0') {
    try { metricsServer = startMetricsServer(Number(process.env.SWARM_WORKER_METRICS_PORT || 9464)); }
    catch (e) { logEvent('warn', 'worker.metrics', { error: String(e?.message || e) }); }
  }
  const connection = await NativeConnection.connect({ address: ADDRESS });
  let worker;
  try {
    const plugin = getOtelPlugin();
    worker = await Worker.create({
      connection,
      namespace: NAMESPACE,
      taskQueue: TASK_QUEUE,
      workflowsPath: path.join(HERE, 'workflows', 'index.js'),
      activities: wrappedActivities,
      ...(plugin ? { plugins: [plugin] } : {}),
      maxConcurrentActivityTaskExecutions: activityConcurrency,
      maxConcurrentWorkflowTaskExecutions: workflowConcurrency,
    });
  } catch (e) {
    await connection.close().catch(() => {});
    throw e;
  }

  console.log(`[temporal-worker] polling task queue ${TASK_QUEUE} on ${ADDRESS} (namespace ${NAMESPACE})`);
  let stopping = false;
  const stop = (signal) => {
    if (stopping) return;
    stopping = true;
    console.log(`[temporal-worker] ${signal} received — draining`);
    worker.shutdown();
  };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));

  try {
    await worker.run();
    console.log('[temporal-worker] drained');
  } finally {
    await connection.close().catch(() => {});
    await shutdownTelemetry().catch(() => {});
    if (metricsServer) try { metricsServer.close(); } catch { /* ignore */ }
    await pool.end().catch(() => {});
  }
  return true;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  runWorker()
    .then(() => process.exit(0))
    .catch((e) => { console.error('[temporal-worker] fatal:', e?.message || e); process.exit(1); });
}
