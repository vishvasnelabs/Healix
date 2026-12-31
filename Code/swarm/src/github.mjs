// GitHub · the only module allowed to write to a repository.
// Two rules live here, in code, because the account cannot enforce them on a
// free private repository: the swarm never writes to the base branch, and it
// never merges. Everything else is a branch and a pull request.

import crypto from 'node:crypto';
import { githubToken } from './secrets.mjs';

const API = 'https://api.github.com';
export const repo = () => process.env.SWARM_GH_REPO || '';
export const baseBranch = () => process.env.SWARM_GH_BASE || 'main';

export function assertNotBase(ref) {
  const b = baseBranch();
  const clean = String(ref || '').replace(/^refs\/heads\//, '');
  if (clean === b) throw new Error(`policy: the swarm may not write to ${b}; open a pull request instead`);
}

let cachedToken = null, cachedAt = 0;

async function appToken() {
  const id = process.env.SWARM_GH_APP_ID;
  const key = process.env.SWARM_GH_APP_KEY;          // PEM, newlines escaped in env
  const inst = process.env.SWARM_GH_INSTALLATION_ID;
  if (!id || !key || !inst) return null;
  if (cachedToken && Date.now() - cachedAt < 45 * 60 * 1000) return cachedToken;

  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ iat: now - 60, exp: now + 540, iss: String(id) })).toString('base64url');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${payload}`);
  const jwt = `${header}.${payload}.${signer.sign(key.replace(/\\n/g, '\n'), 'base64url')}`;

  const res = await fetch(`${API}/app/installations/${inst}/access_tokens`, {
    method: 'POST', headers: { authorization: `Bearer ${jwt}`, accept: 'application/vnd.github+json' },
  });
  if (!res.ok) throw new Error(`github app token failed: ${res.status} ${await res.text()}`);
  const json = await res.json();
  cachedToken = json.token; cachedAt = Date.now();
  return cachedToken;
}

async function token() {
  return (await appToken()) || githubToken();
}

async function gh(path, { method = 'GET', body, accept = 'application/vnd.github+json' } = {}) {
  const t = await token();
  if (!t) throw new Error('no GitHub credential configured');
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${t}`,
      accept,
      'x-github-api-version': '2022-11-28',
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not json */ }
  if (!res.ok) {
    const msg = json?.message || text.slice(0, 200);
    const err = new Error(`github ${method} ${path} → ${res.status} ${msg}`);
    err.status = res.status;
    throw err;
  }
  return json;
}

const R = (opts) => (opts && opts.repo) || repo();

export async function headSha(branch = baseBranch(), opts = {}) {
  const r = await gh(`/repos/${R(opts)}/git/ref/heads/${branch}`);
  return r.object.sha;
}

export async function createBranch(name, from = baseBranch(), opts = {}) {
  assertNotBase(name);
  const sha = await headSha(from, opts);
  await gh(`/repos/${R(opts)}/git/refs`, { method: 'POST', body: { ref: `refs/heads/${name}`, sha } });
  return { branch: name, sha };
}

export async function getFile(pathOnRepo, ref = baseBranch(), opts = {}) {
  try {
    const r = await gh(`/repos/${R(opts)}/contents/${encodeURIComponent(pathOnRepo)}?ref=${ref}`);
    return { text: Buffer.from(r.content, 'base64').toString('utf8'), sha: r.sha };
  } catch (e) {
    if (e.status === 404) return null;
    throw e;
  }
}

export async function putFile({ path, content, message, branch, repo: r }) {
  const opts = r ? { repo: r } : {};
  assertNotBase(branch);
  const existing = await getFile(path, branch, opts);
  const body = {
    message,
    content: Buffer.from(content, 'utf8').toString('base64'),
    branch,
    ...(existing ? { sha: existing.sha } : {}),
  };
  const res = await gh(`/repos/${R(opts)}/contents/${encodeURIComponent(path)}`, { method: 'PUT', body });
  return { commit: res.commit?.sha, path };
}

export async function openPR({ title, body, head, base = baseBranch(), draft = false, repo: r }) {
  assertNotBase(head);
  const res = await gh(`/repos/${r || repo()}/pulls`, {
    method: 'POST', body: { title, body, head, base, draft },
  });
  return { number: res.number, url: res.html_url, state: res.state };
}

export async function closePR(number, opts = {}) {
  return gh(`/repos/${R(opts)}/pulls/${number}`, { method: 'PATCH', body: { state: 'closed' } });
}

export async function deleteBranch(name, opts = {}) {
  assertNotBase(name);
  return gh(`/repos/${R(opts)}/git/refs/heads/${name}`, { method: 'DELETE' });
}

export async function listChecks(sha) {
  try { return await gh(`/repos/${repo()}/commits/${sha}/check-runs`); }
  catch { return { check_runs: [] }; }
}

export async function repoInfo() {
  return gh(`/repos/${repo()}`);
}
