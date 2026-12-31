// Repository secret scan for CI/local (Stage 8.1).
// Prints file:line + rule only — never the matched value.
// Skips test fixtures and this script itself; binary/large files ignored.

import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', 'reports', 'Reports']);
const SKIP_FILES = new Set();
const RULES = [
  ['private-key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['github-token', /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/],
  ['github-pat', /\bgithub_pat_[A-Za-z0-9_]{25,}\b/],
  ['api-key', /\bsk-[A-Za-z0-9]{20,}\b/],
  ['aws-access-key', /\bAKIA[0-9A-Z]{16}\b/],
  ['slack-token', /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
  ['google-api-key', /\bAIza[0-9A-Za-z_-]{30,}\b/],
  ['hardcoded-secret', /(?:PASSWORD|SECRET|TOKEN|API_KEY)\s*[:=]\s*["'][A-Za-z0-9\/+=_-]{16,}["']/],
];

function listFiles() {
  try {
    const out = execSync('git ls-files -co --exclude-standard', { cwd: ROOT, encoding: 'utf8' });
    return out.split('\n').filter(Boolean);
  } catch {
    const files = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.name.startsWith('.') && e.name !== '.github' && e.name !== '.nvmrc') continue;
        if (SKIP_DIRS.has(e.name)) continue;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p); else files.push(path.relative(ROOT, p));
      }
    };
    walk(ROOT);
    return files;
  }
}

// Files that hold deliberate test fixtures or examples.
const allowPath = (rel) => (
  rel === 'scripts/secret-scan.mjs'
  || rel.startsWith('tests/')
  || rel === 'deploy/healix-secrets.env.example'
  || rel === 'docs/THREAT-MODEL.md'
);

let findings = 0, scanned = 0;
for (const rel of listFiles()) {
  if (allowPath(rel) || SKIP_FILES.has(rel)) continue;
  let st;
  try { st = fs.statSync(path.join(ROOT, rel)); } catch { continue; }
  if (!st.isFile() || st.size > 2 * 1024 * 1024) continue;
  let text;
  try { text = fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch { continue; }
  if (text.includes('\u0000')) continue;
  scanned++;
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    for (const [name, re] of RULES) {
      if (!re.test(lines[i])) continue;
      // ignore obvious documentation placeholders
      if (/\*\*\*|REDACTED|example|placeholder|xxx/i.test(lines[i])) continue;
      findings++;
      console.log(`${rel}:${i + 1}: ${name}`);
    }
  }
}
console.log(`secret scan: ${scanned} files scanned, ${findings} finding(s)`);
process.exit(findings ? 1 : 0);
