// Indexer · a symbol map of the repository, cheap enough to run every commit.
// No parser dependency: the repository is TypeScript, but the shapes that matter
// for diagnosis (functions, consts, classes, routes) are declarations, and a
// declaration is a line that begins in a recognisable way.

import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { q } from './db.mjs';

const SKIP_DIRS = new Set(['node_modules', '.next', '.git', 'dist', 'build', 'coverage', '.turbo', 'public', '.vercel', '.venv', 'venv', '__pycache__', '.pytest_cache', '.mypy_cache']);
const EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py']);

const RULES = [
  [/^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/, 'function'],
  [/^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\(|function\b|[A-Za-z_$][\w$]*\s*=>)/, 'const'],
  [/^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/, 'class'],
  [/^\s*(?:export\s+)?(?:type|interface|enum)\s+([A-Za-z_$][\w$]*)/, 'type'],
  [/^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/, 'function'],
  [/^\s*class\s+([A-Za-z_]\w*)\s*[(:]/, 'class'],
];

export function symbolsInFile(text) {
  const out = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length > 400) continue;
    for (const [re, kind] of RULES) {
      const m = line.match(re);
      if (m) { out.push({ name: m[1], kind, line: i + 1 }); break; }
    }
  }
  return out;
}

// Next.js app router: apps/web/src/app/api/tasks/[id]/route.ts -> /api/tasks/:id
export function routeOf(relPath) {
  const m = relPath.match(/(?:^|\/)app\/(.+)$/);
  if (!m) return null;
  let p = m[1];
  if (!/(?:^|\/)(route\.(?:t|j)sx?|page\.(?:t|j)sx?)$/.test(p)) return null;
  p = p.replace(/\/(?:route|page)\.(?:t|j)sx?$/, '');
  p = p.replace(/\[([^\]]+)\]/g, ':$1').replace(/\(([^)]+)\)\//g, '');
  return '/' + p.replace(/^\/+/, '');
}

async function walk(root, dir = '', acc = []) {
  const entries = await fs.readdir(path.join(root, dir), { withFileTypes: true });
  for (const e of entries) {
    if (e.name.startsWith('.') && e.name !== '.well-known') continue;
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      await walk(root, rel, acc);
    } else if (EXTS.has(path.extname(e.name)) && !e.name.endsWith('.d.ts')) {
      acc.push(rel);
    }
  }
  return acc;
}

export async function reindex(subject) {
  if (!subject.repo_path) return { skipped: 'no repo_path' };
  const started = Date.now();
  const root = subject.repo_path;

  let head = null;
  try {
    const { execFileSync } = await import('node:child_process');
    head = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim().slice(0, 12);
  } catch { /* index without history */ }

  const files = await walk(root);
  const known = new Map(
    (await q('select path, sha from repo_files where subject_id=$1', [subject.id])).rows.map(r => [r.path, r.sha]));

  let changed = 0, symbolCount = 0;
  for (const rel of files) {
    const abs = path.join(root, rel);
    let text;
    try { text = await fs.readFile(abs, 'utf8'); } catch { continue; }
    const sha = crypto.createHash('sha1').update(text).digest('hex').slice(0, 16);
    if (known.get(rel) === sha) continue;           // unchanged since last pass
    changed++;
    const route = routeOf(rel);
    const syms = symbolsInFile(text);

    await q(`insert into repo_files(subject_id,path,sha,lines,route,seen_at)
             values ($1,$2,$3,$4,$5,now())
             on conflict (subject_id,path) do update
               set sha=excluded.sha, lines=excluded.lines, route=excluded.route, seen_at=now()`,
      [subject.id, rel, sha, text.split('\n').length, route]);

    await q('delete from symbols where subject_id=$1 and file=$2', [subject.id, rel]);
    for (const s of syms) {
      await q('insert into symbols(subject_id,file,name,kind,line,route) values ($1,$2,$3,$4,$5,$6)',
        [subject.id, rel, s.name, s.kind, s.line, route]);
      symbolCount++;
    }
    if (route) {
      await q('insert into symbols(subject_id,file,name,kind,line,route) values ($1,$2,$3,$4,$5,$6)',
        [subject.id, rel, route, 'route', 1, route]);
      symbolCount++;
    }
  }

  // files removed since the last pass
  const gone = [...known.keys()].filter(p => !files.includes(p));
  for (const p of gone) {
    await q('delete from symbols where subject_id=$1 and file=$2', [subject.id, p]);
    await q('delete from repo_files where subject_id=$1 and path=$2', [subject.id, p]);
  }

  const ms = Date.now() - started;
  await q(`insert into index_runs(subject_id,head_sha,files,changed,symbols,ms)
           values ($1,$2,$3,$4,$5,$6)`, [subject.id, head, files.length, changed, symbolCount, ms]);
  return { head, files: files.length, changed, symbols: symbolCount, removed: gone.length, ms };
}
