// Warden · four gates between a proposed diff and a branch.
// Every gate is a refusal. A gate that cannot run blocks, because every other
// control assumes Warden looked.

const SECRET_PATTERNS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'private key material'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'AWS access key id'],
  [/\bsk-[A-Za-z0-9]{32,}\b/, 'OpenAI-style secret key'],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}\b/, 'GitHub token'],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/, 'Slack token'],
  [/\bnvapi-[A-Za-z0-9_-]{20,}\b/, 'NVIDIA API key'],
  [/\bAIza[0-9A-Za-z_-]{35}\b/, 'Google API key'],
  [/(api[_-]?key|secret|password|passwd|token)\s*[:=]\s*['"][^'"]{12,}['"]/i, 'hard-coded credential'],
];

export const DEFAULT_FORBIDDEN = [
  '**/auth*', '**/billing*', '**/migrations/**', '**/*.pem', '**/*.key',
  '**/.env*', '**/secrets*/**', '**/session*', '**/permissions*', '**/tenan*',
];

function globToRe(g) {
  // placeholders first: the inserted pattern must not be rewritten by later rules
  const SLASH = '\u0000S\u0000', ANY = '\u0000A\u0000';
  let body = g.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  body = body
    .replace(/\*\*\//g, SLASH)
    .replace(/\*\*/g, ANY)
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '.');
  body = body.split(SLASH).join('(?:.*/)?').split(ANY).join('.*');
  // a pattern ending in * also covers anything beneath a matching directory,
  // so `**/auth*` refuses src/auth/login.js as well as src/auth.js
  const under = g.endsWith('*') ? '(?:/.*)?' : '';
  return new RegExp(`^${body}${under}$`);
}

function changedLines(before, after) {
  const b = String(before ?? '').split('\n');
  const a = String(after ?? '').split('\n');
  const bSet = new Map();
  for (const l of b) bSet.set(l, (bSet.get(l) || 0) + 1);
  let added = 0, removed = 0;
  for (const l of a) {
    const n = bSet.get(l) || 0;
    if (n > 0) bSet.set(l, n - 1); else added++;
  }
  for (const n of bSet.values()) removed += n;
  return { added, removed, total: added + removed };
}

export function checkPatch({ files, subject = {} }) {
  const findings = [];
  const forbidden = Array.isArray(subject.forbidden_paths) && subject.forbidden_paths.length
    ? subject.forbidden_paths : DEFAULT_FORBIDDEN;
  const maxLines = Number(subject.max_diff_lines ?? 40);
  const maxFiles = Number(subject.max_files ?? 3);

  if (!Array.isArray(files) || files.length === 0)
    findings.push({ gate: 'shape', severity: 'block', message: 'no files in the patch' });
  if (files.length > maxFiles)
    findings.push({ gate: 'size', severity: 'block', message: `${files.length} files changed, limit is ${maxFiles}` });

  let total = 0;
  for (const f of files) {
    for (const g of forbidden) {
      if (globToRe(g).test(f.path))
        findings.push({ gate: 'forbidden', severity: 'block', message: `${f.path} matches forbidden pattern ${g}` });
    }
    const diff = changedLines(f.before, f.after);
    total += diff.total;
    const addedLines = String(f.after ?? '').split('\n').filter(l => !String(f.before ?? '').split('\n').includes(l));
    for (const line of addedLines) {
      for (const [re, what] of SECRET_PATTERNS) {
        if (re.test(line)) findings.push({ gate: 'secret', severity: 'block', message: `${what} in ${f.path}` });
      }
    }
    if (/(^|\/)(package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$/.test(f.path))
      findings.push({ gate: 'dependency', severity: 'block', message: `${f.path} changed: dependency changes need a person` });
  }

  if (total > maxLines)
    findings.push({ gate: 'size', severity: 'block', message: `${total} changed lines, limit is ${maxLines}` });

  // fail closed: an empty result is a result only because every gate ran
  const pass = findings.every(f => f.severity !== 'block');
  return { pass, findings, changed: total };
}
