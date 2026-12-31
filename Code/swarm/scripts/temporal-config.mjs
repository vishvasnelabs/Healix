#!/usr/bin/env node
// Render the Temporal server config and install the Web UI config (stage 4.1).
// Values come from the environment first, then the HEALIX secret file.
//
//   TEMPORAL_SERVER_CONFIG  output path for the rendered server config
//                           (default ~/.local/share/healix-temporal/config/temporal.yaml)
//   TEMPORAL_UI_ROOT        UI server root; config/development.yaml is written under it
//                           (default ~/.local/share/healix-temporal/ui)
//   TEMPORAL_SHARDS         history shard count (default 512 — fixed before first start)
//   TEMPORAL_DB_HOST/PORT   default 127.0.0.1:5432
//   TEMPORAL_DB_USER        default healix_temporal
//   TEMPORAL_VIS_DB_USER    default healix_temporal_vis
//   TEMPORAL_DB_PASSWORD / TEMPORAL_VIS_DB_PASSWORD   empty on trust auth

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { secret } from '../src/secrets.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const TEMPLATE = path.join(ROOT, 'deploy', 'temporal', 'config.yaml.template');
const DYNAMIC = path.join(ROOT, 'deploy', 'temporal', 'dynamicconfig.yaml');
const UI_TEMPLATE = path.join(ROOT, 'deploy', 'temporal', 'ui-development.yaml');

const base = path.join(os.homedir(), '.local', 'share', 'healix-temporal');
const serverConfig = process.env.TEMPORAL_SERVER_CONFIG || path.join(base, 'config', 'temporal.yaml');
const uiRoot = process.env.TEMPORAL_UI_ROOT || path.join(base, 'ui');

const shards = Number(process.env.TEMPORAL_SHARDS || 512);
if (!Number.isInteger(shards) || shards <= 0) {
  console.error('temporal-config: TEMPORAL_SHARDS must be a positive integer');
  process.exit(1);
}

const values = {
  TEMPORAL_LOG_LEVEL: process.env.TEMPORAL_LOG_LEVEL || 'info',
  TEMPORAL_SHARDS: String(shards),
  TEMPORAL_DB_HOST: secret('TEMPORAL_DB_HOST') || '127.0.0.1',
  TEMPORAL_DB_PORT: secret('TEMPORAL_DB_PORT') || '5432',
  TEMPORAL_DB_USER: secret('TEMPORAL_DB_USER') || 'healix_temporal',
  TEMPORAL_VIS_DB_USER: secret('TEMPORAL_VIS_DB_USER') || 'healix_temporal_vis',
  TEMPORAL_DB_PASSWORD: secret('TEMPORAL_DB_PASSWORD') || '',
  TEMPORAL_VIS_DB_PASSWORD: secret('TEMPORAL_VIS_DB_PASSWORD') || '',
  TEMPORAL_DYNAMIC_CONFIG: secret('TEMPORAL_DYNAMIC_CONFIG') || DYNAMIC,
};

let rendered = fs.readFileSync(TEMPLATE, 'utf8');
for (const [key, value] of Object.entries(values)) {
  rendered = rendered.split('${' + key + '}').join(String(value));
}
const leftover = rendered.match(/\$\{[A-Z0-9_]+\}/);
if (leftover) { console.error(`temporal-config: unresolved placeholder ${leftover[0]}`); process.exit(1); }

fs.mkdirSync(path.dirname(serverConfig), { recursive: true, mode: 0o700 });
fs.writeFileSync(serverConfig, rendered, { mode: 0o600 });
fs.chmodSync(serverConfig, 0o600);

fs.mkdirSync(path.join(uiRoot, 'config'), { recursive: true });
const uiDest = path.join(uiRoot, 'config', 'development.yaml');
fs.copyFileSync(UI_TEMPLATE, uiDest);
fs.chmodSync(uiDest, 0o644);

console.log(`temporal-config: server config -> ${serverConfig}`);
console.log(`temporal-config: ui config     -> ${uiDest}`);
console.log(`temporal-config: shards=${shards} db=${values.TEMPORAL_DB_HOST}:${values.TEMPORAL_DB_PORT} dynamic=${values.TEMPORAL_DYNAMIC_CONFIG}`);
