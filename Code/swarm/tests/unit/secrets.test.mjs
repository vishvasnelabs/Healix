import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Each test points the loader at its own temporary secret file and cleans up.
const saved = { file: process.env.SWARM_SECRETS_FILE, key: process.env.SWARM_LLM_KEY, gh: process.env.SWARM_GITHUB_TOKEN, writes: process.env.SWARM_WRITES };

async function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'healix-sec-'));
  const file = path.join(dir, 'secrets.env');
  return { dir, file };
}

test.afterEach(() => {
  if (saved.file === undefined) delete process.env.SWARM_SECRETS_FILE; else process.env.SWARM_SECRETS_FILE = saved.file;
  if (saved.key === undefined) delete process.env.SWARM_LLM_KEY; else process.env.SWARM_LLM_KEY = saved.key;
  if (saved.gh === undefined) delete process.env.SWARM_GITHUB_TOKEN; else process.env.SWARM_GITHUB_TOKEN = saved.gh;
  if (saved.writes === undefined) delete process.env.SWARM_WRITES; else process.env.SWARM_WRITES = saved.writes;
});

test('Secrets: environment wins, the 600-style file is the fallback, comments are ignored', async () => {
  const { dir, file } = await fresh();
  try {
    fs.writeFileSync(file, '# comment\nSWARM_LLM_KEY=file-key\nOPENCODE_GO_API_KEY=alt-key\nSWARM_GITHUB_TOKEN="ghp_file"\n', { mode: 0o600 });
    delete process.env.SWARM_LLM_KEY;
    delete process.env.SWARM_GITHUB_TOKEN;
    process.env.SWARM_SECRETS_FILE = file;
    const sec = await import(`../../src/secrets.mjs?t=${Date.now()}`);
    assert.equal(sec.secret('SWARM_GITHUB_TOKEN'), 'ghp_file');
    assert.equal(sec.llmKey(), 'file-key');
    process.env.SWARM_LLM_KEY = 'env-key';
    assert.equal(sec.secret('SWARM_LLM_KEY'), 'env-key');
    assert.equal(sec.llmKey(), 'env-key');
    assert.equal(sec.secret('MISSING', 'fallback'), 'fallback');
    assert.equal(sec.githubToken(), 'ghp_file');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Secrets: OPENCODE_GO_API_KEY is accepted as the provider key alias', async () => {
  const { dir, file } = await fresh();
  try {
    fs.writeFileSync(file, 'OPENCODE_GO_API_KEY=alias-key\n', { mode: 0o600 });
    delete process.env.SWARM_LLM_KEY;
    process.env.SWARM_SECRETS_FILE = file;
    const sec = await import(`../../src/secrets.mjs?alias=${Date.now()}`);
    assert.equal(sec.llmKey(), 'alias-key');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Writes: an explicit env off-switch is honoured without touching the database', async () => {
  process.env.SWARM_WRITES = '0';
  const { writesOn } = await import('../../src/writes.mjs');
  assert.equal(await writesOn(), false);
  process.env.SWARM_WRITES = 'false';
  assert.equal(await writesOn(), false);
});
