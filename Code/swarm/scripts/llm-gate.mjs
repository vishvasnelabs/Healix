#!/usr/bin/env node
// CI guard (stage 5.1): providers are called only from src/llm/.
// Checks:
//   1. no chat/completions, opencode.ai or local Ollama port references outside src/llm
//   2. no legacy hard-coded free model constant anywhere
//   3. no LLM imports in the deterministic gate agents (Warden, Verifier)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      walk(p, out);
    } else if (/\.(mjs|js|cjs|ts)$/.test(e.name)) out.push(p);
  }
  return out;
}

export function scanLlmGate(root = ROOT) {
  const violations = [];
  const src = path.join(root, 'src');
  for (const file of walk(src)) {
    const rel = path.relative(root, file);
    const text = fs.readFileSync(file, 'utf8');
    const inLlm = rel.startsWith(path.join('src', 'llm') + path.sep);
    if (!inLlm && /chat\/completions|opencode\.ai|:11434|localhost:11434/.test(text)) {
      violations.push({ rule: 'provider-outside-llm', file: rel, detail: 'provider endpoint reference outside src/llm/' });
    }
    if (/hy4-flash-free/.test(text)) {
      violations.push({ rule: 'hardcoded-model', file: rel, detail: 'hard-coded default model remains' });
    }
    if (/(^|\/)(warden|verifier)[^/]*\.m?js$/.test(rel.replace(/\\/g, '/')) && /from\s+['"][^'"]*\/llm\/|from\s+['"]\.\/llm/.test(text)) {
      violations.push({ rule: 'gate-llm-import', file: rel, detail: 'deterministic gate agent imports the LLM layer' });
    }
  }
  return violations;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const v = scanLlmGate();
  if (v.length) {
    console.error('LLM gate failed:');
    for (const x of v) console.error(`  [${x.rule}] ${x.file}: ${x.detail}`);
    process.exit(1);
  }
  console.log('LLM gate OK: no provider calls, hard-coded models or gate LLM imports outside src/llm/');
}
