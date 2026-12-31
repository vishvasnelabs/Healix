// Verifier · proves the patch in a copy nobody depends on.
// It clones the repository fresh, applies the change, runs the subject's own
// commands, and reports exactly what happened. If the suite cannot run, that is
// a result too — and it is not a pass.

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';

function run(cmd, args, cwd, timeout = 180000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { cwd, timeout, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, CI: '1' } },
      (err, stdout, stderr) => resolve({
        code: err ? (err.code ?? 1) : 0,
        out: `${stdout || ''}${stderr || ''}`.slice(-6000),
      }));
  });
}

async function cloneRepo({ repoSlug, token, dir, sparsePaths = [] }) {
  const url = `https://github.com/${repoSlug}.git`;
  const auth = Buffer.from(`x-access-token:${token}`).toString('base64');
  const header = `http.https://github.com/.extraheader=AUTHORIZATION: basic ${auth}`;
  const sparse = Array.isArray(sparsePaths) ? sparsePaths.map(String).map(s => s.trim()).filter(Boolean) : [];
  const args = ['-c', header, 'clone', '--depth', '1', ...(sparse.length ? ['--filter=blob:none', '--sparse'] : []), '--quiet', url, dir];
  const res = await run('git', args, os.tmpdir(), 120000);
  if (res.code !== 0 || !sparse.length) return res;
  // Sparse checkout still needs the same auth header for lazy blob fetches.
  return run('git', ['-c', header, '-C', dir, 'sparse-checkout', 'set', '--cone', ...sparse], os.tmpdir(), 120000);
}

export async function verify({ subject, files, repoSlug, token, cmds }) {
  const started = Date.now();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'swarm-verify-'));
  try {
    const c = await cloneRepo({ repoSlug, token, dir: path.join(dir, 'repo'), sparsePaths: subject?.verify_paths || [] });
    if (c.code !== 0) return { ran: false, ok: false, reason: 'clone failed', output: c.out.slice(-800), ms: Date.now() - started };

    const root = path.join(dir, 'repo');
    for (const f of files) {
      await fs.mkdir(path.dirname(path.join(root, f.path)), { recursive: true });
      await fs.writeFile(path.join(root, f.path), f.content, 'utf8');
    }

    const results = [];
    for (const cmd of cmds || []) {
      // commands are declared by the subject, never composed from the incident;
      // they run through sh so quoting behaves the way a person expects
      const r = await run('/bin/sh', ['-c', String(cmd)], root);
      results.push({ cmd, code: r.code, output: r.out });
      if (r.code !== 0) break;
    }

    const ok = results.length > 0 && results.every(r => r.code === 0);
    return {
      ran: results.length > 0, ok,
      commands: results.map(r => ({ cmd: r.cmd, code: r.code })),
      output: results.length ? results[results.length - 1].output : 'no test command configured',
      ms: Date.now() - started,
    };
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
