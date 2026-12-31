// Tracer · normalisation and signatures.
// The job: turn a noisy log line into a stable identity, so 500 identical errors
// are one fault and two different faults never collide.

import crypto from 'node:crypto';

const VOLATILE = [
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, // uuid
  /\b[0-9a-f]{16,}\b/gi,                                                 // hex ids, hashes
  /\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\b/g,             // iso timestamps
  /\b\d{10,13}\b/g,                                                      // epoch seconds/ms
  /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,                 // emails
  /(?:\/[\w.@-]+){2,}\/([\w.-]+)/g,                                      // long paths -> /…/file
  /\b\d+(?:\.\d+)?\s?(?:ms|s|m|h|kb|mb|gb)\b/gi,                          // durations, sizes
  /\b\d{4,}\b/g,                                                         // ids, ports, byte counts
  /\s+/g,
];

// journald frequently reports PRIORITY=6 for stderr output from shells and
// many frameworks, so severity is inferred from the message as well.
const BENIGN = /NEXT_REDIRECT|NEXT_NOT_FOUND|favicon|sourcemap|source map|DeprecationWarning|ExperimentalWarning/i;
const ERRORISH = /(\berror\b|exception|traceback|unhandled|uncaught|fatal|ETIMEDOUT|ECONNREFUSED|ECONNRESET|ENOTFOUND|EACCES|EPERM|P20\d\d|cannot read|is not a function|is not iterable|returned HTTP [45]\d\d|\b⨯\b|✗)/i;
const WARNISH = /\bwarn(ing)?\b/i;

export function classify(priority, message) {
  const p = Number(priority);
  if (p <= 3) return 'error';
  if (p === 4) return 'warning';
  const m = String(message ?? '');
  if (/^(Started|Starting|Stopped|Stopping|Created slice|Reloading)\b/.test(m)) return 'info';
  if (BENIGN.test(m)) return 'info';
  if (ERRORISH.test(m)) return 'error';
  if (WARNISH.test(m)) return 'warning';
  return 'info';
}

const RULES = [
  [/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<uuid>'],
  [/\b[0-9a-f]{16,}\b/gi, '<id>'],
  [/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?/g, '<ts>'],
  [/(?<!\w)\d{10,13}(?!\w)/g, '<epoch>'],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<email>'],
  [/(?:[A-Za-z]:)?(?:\/[\w.@+-]+){2,}(?:\.\w+)?(?::\d+){0,2}/g, '<path>'],
  [/(?<!\w)\d+(?:\.\d+)?\s?(?:ms|s|kb|mb|gb)\b/gi, '<dur>'],
  [/(?<!\w)\d{6,}(?!\w)/g, '<num>'],
  [/\s+/g, ' '],
];

export function normalise(text) {
  let t = ' ' + String(text ?? '') + ' ';
  for (const [re, with_] of RULES) t = t.replace(re, with_);
  return t.trim().slice(0, 400);
}

// top stack frame, if the message carries one
export function frameOf(text) {
  const m = String(text ?? '').match(/^\s*at\s+(.+?)(?:\s+\(|$)/m);
  return m ? m[1].trim() : '';
}

export function signature(level, message) {
  const core = [level || 'error', normalise(message), normalise(frameOf(message))].join('|');
  return crypto.createHash('sha1').update(core).digest('hex').slice(0, 20);
}

// human title from a normalised line: first clause, short enough to read on a card
export function titleOf(message) {
  const n = normalise(message).replace(/\s+/g, ' ');
  return n.length > 78 ? n.slice(0, 75) + '…' : n;
}
