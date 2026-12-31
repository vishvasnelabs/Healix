// Secrets · model keys, GitHub tokens and the database URL live in the
// environment or in a mode-600 secret file, never in the settings table.
//
// File format: KEY=VALUE per line, # comments allowed. Default path:
//   ~/.config/healix/secrets.env   (override with SWARM_SECRETS_FILE)

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const filePath = () => process.env.SWARM_SECRETS_FILE || path.join(os.homedir(), '.config', 'healix', 'secrets.env');

let cache = { path: '', mtimeMs: 0, values: {} };

function fileValues() {
  const p = filePath();
  let st;
  try { st = fs.statSync(p); } catch { return {}; }
  if (cache.path === p && cache.mtimeMs === st.mtimeMs) return cache.values;
  const values = {};
  try {
    for (const raw of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
      if (!m) continue;
      let v = m[2].trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      values[m[1]] = v;
    }
  } catch { /* unreadable file behaves as absent */ }
  cache = { path: p, mtimeMs: st.mtimeMs, values };
  return values;
}

/** Read one secret: environment first, then the secret file. */
export function secret(name, fallback = '') {
  if (process.env[name]) return process.env[name];
  const v = fileValues()[name];
  return v !== undefined && v !== '' ? v : fallback;
}

export const llmKey = () => secret('SWARM_LLM_KEY') || secret('OPENCODE_GO_API_KEY') || '';
export const githubToken = () => secret('SWARM_GITHUB_TOKEN') || secret('GITHUB_TOKEN') || '';
export const databaseUrl = () => secret('DATABASE_URL') || '';

/** The variable names the secret file may hold (also used by the example file). */
export const SECRET_NAMES = ['DATABASE_URL', 'SWARM_LLM_KEY', 'OPENCODE_GO_API_KEY', 'SWARM_GITHUB_TOKEN', 'SWARM_GH_APP_KEY', 'SWARM_UI_PASS', 'SWARM_FIREBASE_WEB_API_KEY', 'SWARM_FIREBASE_PROJECT_ID', 'SWARM_OPERATOR_EMAILS', 'SWARM_GOOGLE_CLIENT_ID', 'SWARM_OWNER_EMAILS'];
export const secretsPath = filePath;
