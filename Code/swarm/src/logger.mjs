// Structured JSON logger (stage 7.1).
// Fields: ts, level, category, msg, request_id, org_id, incident_id,
// workflow_id, activity, attempt. Values are redacted (secrets/PII) and
// truncated; prompts are never passed here. One JSON object per line.

import { AsyncLocalStorage } from 'node:async_hooks';
import { redactValue, redactText } from './llm/redact.mjs';

const als = new AsyncLocalStorage();
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const threshold = () => LEVELS[String(process.env.SWARM_LOG_LEVEL || 'info').toLowerCase()] ?? 20;

export function runWithContext(ctx, fn) {
  return als.run({ ...(ctx || {}) }, fn);
}
export function currentContext() {
  return als.getStore() || {};
}
export function setContextValues(patch) {
  const store = als.getStore();
  if (store) Object.assign(store, patch || {});
}

function trimValue(v, depth = 0) {
  if (typeof v === 'string') return v.length > 1800 ? v.slice(0, 1800) + '…' : v;
  if (v === null || v === undefined) return v;
  if (typeof v !== 'object') return v;
  if (depth > 3) return '[truncated]';
  if (Array.isArray(v)) return v.slice(0, 30).map(x => trimValue(x, depth + 1));
  const out = {};
  for (const [k, val] of Object.entries(v).slice(0, 60)) out[k] = trimValue(val, depth + 1);
  return out;
}

function safeClean(v) {
  try { return trimValue(redactValue(v)); }
  catch { return trimValue(String(v)); }
}

export function logEvent(level, category, fields = {}, msg = '') {
  if ((LEVELS[level] ?? 20) < threshold()) return;
  const ctx = currentContext();
  const record = {
    ts: new Date().toISOString(),
    level,
    category: redactText(String(category || 'app')),
    msg: redactText(String(msg || category || '')),
  };
  for (const key of ['request_id', 'org_id', 'incident_id', 'workflow_id', 'activity', 'attempt']) {
    if (ctx[key] !== undefined && ctx[key] !== null && ctx[key] !== '') record[key] = trimValue(redactValue(ctx[key]));
  }
  const clean = safeClean(fields || {});
  if (clean && typeof clean === 'object' && !Array.isArray(clean)) {
    for (const [k, v] of Object.entries(clean)) if (v !== undefined && record[k] === undefined) record[k] = v;
  } else if (clean !== undefined) {
    record.details = clean;
  }
  process.stdout.write(JSON.stringify(record) + '\n');
}

export const log = {
  debug: (category, fields, msg) => logEvent('debug', category, fields, msg),
  info: (category, fields, msg) => logEvent('info', category, fields, msg),
  warn: (category, fields, msg) => logEvent('warn', category, fields, msg),
  error: (category, fields, msg) => logEvent('error', category, fields, msg),
};

/** Make existing console.* calls emit structured, redacted JSON lines. */
export function installConsoleBridge() {
  if (globalThis.__healixConsoleBridge) return;
  globalThis.__healixConsoleBridge = true;
  const bridge = (level) => (...args) => {
    let msg = '';
    const extra = [];
    for (const a of args) {
      if (!msg && typeof a === 'string') msg = a;
      else if (a instanceof Error) extra.push({ name: a.name, message: a.message, stack: process.env.SWARM_LOG_STACK === '1' ? a.stack : undefined });
      else extra.push(a);
    }
    logEvent(level, 'console', extra.length ? { details: extra } : {}, msg);
  };
  console.log = bridge('info');
  console.info = bridge('info');
  console.warn = bridge('warn');
  console.error = bridge('error');
  console.debug = bridge('debug');
}
