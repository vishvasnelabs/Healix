// LLM policies · one table for purpose contracts, models and limits.
// Nothing outside src/llm may know a model name or call a provider.

import { z } from 'zod';

const anyArgs = z.record(z.string(), z.any());

export const PURPOSES = {
  'diagnosis.patch': {
    tier: 'strong',
    timeoutMs: 60000,
    maxTokens: 1500,
    temperature: 0,
    schema: z.object({
      find: z.string().max(400),
      replace: z.string().max(600),
      explanation: z.string().max(300).optional().default(''),
    }),
  },
  'worker.think': {
    tier: 'standard',
    timeoutMs: 45000,
    maxTokens: 700,
    temperature: 0.2,
    schema: z.object({
      thought: z.string().min(1).max(1200),
      action: z.union([
        z.null(),
        z.object({ name: z.enum(['delegate', 'report']), args: anyArgs }),
      ]).optional().default(null),
    }),
  },
  'chat.reply': {
    tier: 'fast',
    timeoutMs: 20000,
    maxTokens: 900,
    temperature: 0.3,
    schema: z.object({
      say: z.string().max(3000).optional().default(''),
      action: z.union([
        z.null(),
        z.object({
          name: z.enum(['check_everything', 'list_problems', 'diagnose_incident', 'assign_task', 'create_agent']),
          args: anyArgs,
        }),
      ]).optional().default(null),
    }),
  },
  'log.classify': {
    tier: 'fast',
    timeoutMs: 15000,
    maxTokens: 200,
    temperature: 0,
    schema: z.object({
      kind: z.string().min(1).max(80),
      severity: z.enum(['error', 'warning', 'info']),
    }),
  },
  summary: {
    tier: 'fast',
    timeoutMs: 15000,
    maxTokens: 300,
    temperature: 0,
    schema: z.object({ summary: z.string().min(1).max(1200) }),
  },
  'settings.test': {
    tier: 'fast',
    timeoutMs: 15000,
    maxTokens: 16,
    temperature: 0,
    schema: null,
  },
};

export const providerName = (url) => {
  const u = String(url || '').toLowerCase();
  if (u.includes('opencode.ai')) return 'opencode';
  if (u.includes('11434') || u.includes('ollama')) return 'ollama';
  return 'openai-compatible';
};

export const isLocalUrl = (url) => {
  try {
    const h = new URL(url).hostname;
    return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '0.0.0.0';
  } catch { return false; }
};

/** Local-development models (stage 5.4) — used only for a loopback provider URL. */
export const LOCAL_MODELS = {
  strong: 'gemma4:12b',
  standard: 'gemma4:12b',
  fast: 'qwen3.5:9b',
  worker: 'ministral-3:14b',
};

export function resolveModel({ purpose, tier, config }) {
  const env = process.env;
  const prefix = config?.envPrefix || 'SWARM_LLM';
  const key = (t) => env[`${prefix}_MODEL_${t.toUpperCase()}`] || '';
  let model = '';
  if (purpose === 'worker.think') model = env[`${prefix}_MODEL_WORKER`] || key(tier);
  if (!model) model = key(tier);
  if (!model && config.model) model = config.model;            // legacy single-model setting
  if (!model && isLocalUrl(config.url)) model = purpose === 'worker.think' ? LOCAL_MODELS.worker : LOCAL_MODELS[tier];
  return model || '';
}

export function allowedModels(config) {
  const prefix = config?.envPrefix || 'SWARM_LLM';
  const fromEnv = String(process.env[`${prefix}_MODELS`] || '').split(',').map(s => s.trim()).filter(Boolean);
  if (fromEnv.length) return Array.from(new Set(fromEnv));
  if (Array.isArray(config.models) && config.models.length) return Array.from(new Set(config.models));
  if (isLocalUrl(config.url)) return Array.from(new Set(Object.values(LOCAL_MODELS)));
  return [];
}

export function endpointOf(url) {
  const s = String(url || '').trim().replace(/\/+$/, '');
  return /\/chat\/completions$/.test(s) ? s : `${s}/chat/completions`;
}

export const limits = () => ({
  incidentPatchCalls: Number(process.env.SWARM_LLM_INCIDENT_PATCH_MAX || 3),
  taskModelSteps: Number(process.env.SWARM_LLM_TASK_STEP_MAX || process.env.SWARM_TASK_STEPS || 8),
  orgDailyCalls: Number(process.env.SWARM_LLM_ORG_DAILY_CALLS || 300),
  orgDailyUsd: Number(process.env.SWARM_LLM_ORG_DAILY_USD || 15),
  orgMonthlyCalls: Number(process.env.SWARM_LLM_ORG_MONTHLY_CALLS || 6000),
  orgMonthlyUsd: Number(process.env.SWARM_LLM_ORG_MONTHLY_USD || 300),
  provider5hCalls: Number(process.env.SWARM_LLM_PROVIDER_5H_CALLS || 200),
  providerWeekCalls: Number(process.env.SWARM_LLM_PROVIDER_WEEK_CALLS || 1000),
  providerMonthCalls: Number(process.env.SWARM_LLM_PROVIDER_MONTH_CALLS || 3000),
  retries: Number(process.env.SWARM_LLM_RETRIES ?? 2),
  breakerThreshold: Number(process.env.SWARM_LLM_BREAKER_THRESHOLD || 5),
  breakerMs: Number(process.env.SWARM_LLM_BREAKER_MS || 60000),
  backoffMs: Number(process.env.SWARM_LLM_BACKOFF_MS ?? 500),
  timeoutScale: Number(process.env.SWARM_LLM_TIMEOUT_SCALE || 1),
  retentionDays: Number(process.env.SWARM_LLM_RETENTION_DAYS || 30),
});
