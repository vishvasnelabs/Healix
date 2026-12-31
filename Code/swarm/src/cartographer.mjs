// Cartographer · from a stack trace to a file, a function and a commit.
// It does not guess from prose. Every claim in the hypothesis points at a line
// in the repository, and the confidence is built from what was actually found.

import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { q } from './db.mjs';

const FILE_RE = String.raw`[A-Za-z0-9_./@\-\[\]()$]+?\.(?:tsx?|jsx?|mjs|cjs|py)`;

// at handler (/app/src/orders.ts:88:17)
// at /app/src/orders.ts:88:17
// src/app/join/[token]/page.tsx:44:9
const FILE_END = String.raw`\.(?:tsx?|jsx?|mjs|cjs|py)`;

// at handler (/app/src/orders.ts:88:17)
const FRAME_WITH_FN = new RegExp(
  String.raw`at\s+([^()\s]+)\s*\(((?:file:\/\/)?[^()\s]+?${FILE_END}):(\d+)(?::(\d+))?\)`, 'g');
// src/app/join/[token]/page.tsx:44:9   or   /app/src/x.ts:12:3
const FRAME_BARE = new RegExp(
  String.raw`((?:file:\/\/)?(?:\.{0,2}\/)?[^\s()'"]+?${FILE_END}):(\d+)(?::(\d+))?`, 'g');

export function framesOf(text) {
  const src = String(text ?? '');
  const out = [], seen = new Set();
  const add = (file, line, col, fn) => {
    const clean = file.replace(/^file:\/\//, '');
    if (!clean || !line) return;
    const key = `${clean}:${line}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ file: clean, line: Number(line), col: Number(col || 0), fn: fn || '' });
  };

  let m;
  FRAME_WITH_FN.lastIndex = 0;
  while ((m = FRAME_WITH_FN.exec(src))) add(m[2], m[3], m[4], m[1].replace(/^at\s+/, ''));
  FRAME_BARE.lastIndex = 0;
  while ((m = FRAME_BARE.exec(src))) add(m[1], m[2], m[3], '');
  // Python traceback: File "/app/app/calendar_sync.py", line 106, in sync
  const PY_FRAME = /File\s+"([^"]+\.py)",\s+line\s+(\d+)(?:,\s+in\s+([^\s]+))?/g;
  while ((m = PY_FRAME.exec(src))) add(m[1], m[2], 0, m[3] || '');
  return out;
}

// map a stack path onto a path that exists in the index, by longest suffix;
// a bare filename resolves only when exactly one file carries it
export function resolvePath(candidate, files) {
  if (!candidate) return null;
  const norm = candidate.replace(/^file:\/\//, '').replace(/^\.\//, '');
  const segs = norm.split('/').filter(Boolean);
  if (!segs.length) return null;

  let best = null, bestLen = 0;
  for (const f of files) {
    const parts = f.split('/');
    let i = 1;
    while (i <= Math.min(segs.length, parts.length) &&
           segs[segs.length - i] === parts[parts.length - i]) i++;
    if (i - 1 > bestLen) { best = f; bestLen = i - 1; }
  }
  if (bestLen >= 2) return best;

  const base = segs[segs.length - 1];
  const sameName = files.filter(f => f === base || f.endsWith('/' + base));
  if (sameName.length === 1) return sameName[0];
  return null;                       // one segment and ambiguous: refuse rather than guess
}

// /api/tasks/abc-123 matches the stored route /api/tasks/:id
export function matchRoute(token, files) {
  const segs = (r) => r.split('/').filter(Boolean);
  const want = segs(token);
  const exact = files.find(f => f.route === token);
  if (exact) return exact;
  for (const f of files) {
    if (!f.route) continue;
    const have = segs(f.route);
    if (have.length !== want.length) continue;
    if (have.every((h, i) => h === want[i] || (h.startsWith(':') && want[i]))) return f;
  }
  return null;
}

export function pickSymbol(symbols, line) {
  let best = null;
  for (const s of symbols) {
    if (s.kind === 'route') continue;
    if (s.line <= line && (!best || s.line > best.line)) best = s;
  }
  return best;
}

function git(args, cwd) {
  try { return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', timeout: 8000 }).trim(); }
  catch { return null; }
}

function blameAt(root, file, line) {
  const out = git(['blame', '-L', `${line},${line}`, '--porcelain', '--', file], root);
  if (!out) return null;
  const sha = out.split('\n')[0].split(' ')[0];
  if (!sha || /^0+$/.test(sha)) return null;
  const meta = git(['show', '-s', '--format=%h|%an|%ad|%s', '--date=short', sha], root);
  if (!meta) return { sha, author: null, date: null, summary: null };
  const [short, author, date, ...rest] = meta.split('|');
  return { sha: short, author, date, summary: rest.join('|') };
}

async function snippet(root, file, line, span = 6) {
  try {
    const text = await fs.readFile(path.join(root, file), 'utf8');
    const lines = text.split('\n');
    const from = Math.max(1, line - span), to = Math.min(lines.length, line + span);
    const body = [];
    for (let i = from; i <= to; i++)
      body.push({ n: i, text: lines[i - 1].slice(0, 200), hit: i === line });
    return body;
  } catch { return []; }
}

function firstErrorLine(text) {
  const line = String(text || '').split('\n').find(l => /error|exception|failed|refused|timed out|cannot/i.test(l));
  return (line || String(text || '')).trim().slice(0, 140);
}

export async function diagnose(incidentId) {
  const started = Date.now();
  const inc = (await q(
    `select i.*, s.slug, s.name as subject, s.repo_path, s.confidence_floor
       from incidents i join subjects s on s.id=i.subject_id where i.id=$1`, [incidentId])).rows[0];
  if (!inc) throw new Error('no such incident');

  const steps = (await q('select agent, action, summary, payload from incident_steps where incident_id=$1 order by created_at desc limit 8', [incidentId])).rows;
  const haystack = [inc.title, inc.detail, ...steps.map(s => `${s.summary || ''} ${JSON.stringify(s.payload || {})}`)].join('\n');
  const files = (await q('select path, route from repo_files where subject_id=$1', [inc.subject_id])).rows;
  const evidence = [];
  let confidence = 0.0;
  let suspect = null, commit = null, cause = null, route = null;

  if (!inc.repo_path || !files.length) {
    evidence.push({ kind: 'index', text: 'no repository indexed for this subject' });
    confidence = 0.05;
  } else {
    const frames = framesOf(haystack);
    evidence.push({ kind: 'frames', text: `${frames.length} stack frame(s) found` });

    let chosen = null;
    for (const f of frames) {
      const rel = resolvePath(f.file, files.map(x => x.path));
      if (rel) { chosen = { ...f, rel }; break; }
    }

    // a route mentioned in the incident body is weaker evidence, but still evidence
    if (!chosen) {
      const tokens = (haystack.match(/\/api\/[^\s"'`)\],;]+/g) || [])
        .map(t => t.replace(/[.,;:)]+$/, '').replace(/\?.*$/, '').replace(/\/$/, ''));
      for (const token of tokens) {
        const hit = matchRoute(token, files);
        if (hit) { chosen = { file: hit.path, rel: hit.path, line: 0, fn: '', viaRoute: true }; route = hit.route; break; }
      }
    }

    if (!chosen) {
      evidence.push({ kind: 'match', text: 'no frame resolved to a file in the index' });
      confidence = 0.2;
    } else {
      route = chosen.viaRoute ? route : (files.find(f => f.path === chosen.rel)?.route || null);
      const syms = (await q('select file,name,kind,line,route from symbols where subject_id=$1 and file=$2 order by line', [inc.subject_id, chosen.rel])).rows;
      const sym = pickSymbol(syms, chosen.line || 1);

      confidence += 0.45;                                     // a frame that resolves
      if (sym) confidence += 0.15;
      if (chosen.fn && sym && chosen.fn.includes(sym.name)) confidence += 0.10;
      if (route) confidence += 0.05;

      if (chosen.line) {
        commit = blameAt(inc.repo_path, chosen.rel, chosen.line);
        if (commit) {
          confidence += 0.10;
          const days = commit.date ? Math.round((Date.now() - new Date(commit.date)) / 86400000) : null;
          if (days !== null && days <= 14) confidence += 0.05;
          evidence.push({ kind: 'blame', text: `${chosen.rel}:${chosen.line} last changed by ${commit.author} on ${commit.date} (${commit.sha})` });
        }
      }
      if (route) evidence.push({ kind: 'route', text: `serves ${route}` });

      suspect = {
        file: chosen.rel,
        line: chosen.line || (sym?.line ?? 1),
        symbol: sym?.name || null,
        kind: sym?.kind || null,
        snippet: await snippet(inc.repo_path, chosen.rel, chosen.line || sym?.line || 1),
      };
      evidence.push({ kind: 'symbol', text: sym ? `${sym.kind} ${sym.name}() at ${chosen.rel}:${sym.line}` : `no declaration found above line ${chosen.line}` });
      cause = `${sym ? sym.name + '()' : 'code'} in ${chosen.rel}${chosen.line ? ':' + chosen.line : ''} — ${firstErrorLine(inc.detail || inc.title)}`;
    }
  }

  confidence = Math.max(0.05, Math.min(0.95, Number(confidence.toFixed(2))));
  const floor = Number(inc.confidence_floor ?? 0.55);
  const verdict = confidence >= floor ? 'actionable' : 'insufficient';

  const hypothesis = {
    cause, confidence, verdict, floor,
    suspect, commit, route,
    evidence,
    generated_at: new Date().toISOString(),
    ms: Date.now() - started,
  };

  await q('update incidents set hypothesis=$2 where id=$1', [incidentId, JSON.stringify(hypothesis)]);
  await q(`insert into incident_steps(incident_id,agent,action,summary,payload)
           values ($1,'Cartographer','diagnosed',$2,$3)`,
    [incidentId,
     verdict === 'actionable' ? `cause: ${cause}` : `insufficient evidence (${confidence} < ${floor})`,
     JSON.stringify({ confidence, verdict, file: suspect?.file, symbol: suspect?.symbol, commit: commit?.sha })]);
  await q(`insert into runs(agent,incident_id,action,ms,ok) values ('Cartographer',$1,'diagnose',$2,$3)`,
    [incidentId, Date.now() - started, verdict === 'actionable']);

  return hypothesis;
}
