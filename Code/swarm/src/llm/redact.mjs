// Redactor · nothing leaves for a model, or is stored from one, without this.
// Patterns cover keys, tokens, DSNs, emails, phone numbers and any configured
// secret values. Structured messages are deep-copied before redaction.

import { llmKey, githubToken, databaseUrl } from '../secrets.mjs';

const RULES = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED:private-key]'],
  [/\bsk-[A-Za-z0-9_-]{16,}\b/g, '[REDACTED:api-key]'],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, '[REDACTED:github-token]'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, '[REDACTED:github-token]'],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, '[REDACTED:slack-token]'],
  [/\bnvapi-[A-Za-z0-9_-]{16,}\b/g, '[REDACTED:api-key]'],
  [/\bAIza[0-9A-Za-z_-]{30,}\b/g, '[REDACTED:api-key]'],
  [/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED:aws-key]'],
  [/\bBearer\s+[A-Za-z0-9._~+\/-]{12,}=*/g, 'Bearer [REDACTED:token]'],
  [/\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s:@/]+:[^\s@/]+@/gi, '[REDACTED:dsn]@'],
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED:email]'],
];

const PHONE = /(?<![\w])\+?\(?\d[\d\s().-]{7,}\d(?![\w])/g;

function extraSecrets() {
  const out = [];
  for (const v of [llmKey(), githubToken()]) if (v && v.length >= 8) out.push(v);
  const dsn = databaseUrl();
  const m = String(dsn).match(/:\/\/[^:@/]+:([^@/]+)@/);
  if (m && m[1] && m[1].length >= 4) out.push(m[1]);
  return out;
}

function extraPatterns() {
  const raw = process.env.SWARM_REDACT_PATTERNS || '';
  const out = [];
  for (const part of raw.split('|').map(s => s.trim()).filter(Boolean)) {
    try { out.push(new RegExp(part, 'g')); } catch { /* ignore an invalid configured pattern */ }
  }
  return out;
}

export function redactText(input) {
  let text = String(input ?? '');
  if (!text) return text;
  for (const [re, with_] of RULES) text = text.replace(re, with_);
  // phone-like runs only when they carry enough digits (9+): dates, ports and
  // line numbers are not phone numbers
  text = text.replace(PHONE, (m) => (m.replace(/\D/g, '').length >= 9 ? '[REDACTED:phone]' : m));
  for (const secretValue of extraSecrets()) text = text.split(secretValue).join('[REDACTED:secret]');
  for (const re of extraPatterns()) text = text.replace(re, '[REDACTED:pattern]');
  // (address rule runs before the secret-value pass; nothing further needed)
  return text;
}

export function redactMessages(messages) {
  return (Array.isArray(messages) ? messages : []).map((m) => ({
    ...m,
    content: typeof m?.content === 'string' ? redactText(m.content) : redactText(JSON.stringify(m?.content ?? '')),
  }));
}

export function redactValue(value) {
  if (typeof value === 'string') return redactText(value);
  if (Array.isArray(value)) return value.map(redactValue);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = redactValue(v);
    return out;
  }
  return value;
}
