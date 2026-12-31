// Evidence selection for the Surgeon: pick the lines around the suspect line,
// condense failing test output across JS and Python conventions, and locate the
// failing test source inside the local index clone (never outside repo_root).

import fs from 'node:fs/promises';
import path from 'node:path';

const USEFUL = [
  /^not ok\b/,
  /^(?:Error|TypeError|AssertionError|RangeError)\b/,
  /^\s*(?:expected|actual|error|name|operator|code):/,
  /^\s*[+-]\s/,
  /Expected values to be strictly equal/,
  // Python unittest / pytest shaped output
  /^(?:FAIL|ERROR):\s+/,
  /^FAILED\s+/,
  /^[A-Za-z_][\w.]*(?:Error|Exception):/,
  /^\s*E\s{2,}\S/,
  /^\s*>\s+/,
  /^\s*assert\b/,
  /^AssertionError\b/,
  /^#\s*FAIL/,
];

export function condenseTestOutput(output, limit = 1000) {
  const keep = [];
  for (const raw of String(output || '').split('\n')) {
    const line = raw.trimEnd();
    if (USEFUL.some(re => re.test(line))) keep.push(line.trim());
  }
  const text = keep.join('\n').slice(0, limit);
  return text || String(output || '').slice(-limit);
}

// Keep the suspect line in view even when the file is much larger than the
// prompt budget. Returns numbered lines with explicit omission markers.
export function renderContext(text, focusLine = 1, maxChars = 10000) {
  const lines = String(text || '').split('\n');
  if (!lines.length) return '';
  const numbered = lines.map((l, i) => `${i + 1}: ${l}`);
  const all = numbered.join('\n');
  if (all.length <= maxChars) return all;
  const idx = Math.max(0, Math.min(lines.length - 1, Number(focusLine || 1) - 1));
  const selected = new Map([[idx, numbered[idx]]]);
  let size = numbered[idx].length;
  let lo = idx - 1, hi = idx + 1;
  while (lo >= 0 || hi < lines.length) {
    let added = false;
    if (lo >= 0) {
      const cost = numbered[lo].length + 1;
      if (size + cost <= maxChars) { selected.set(lo, numbered[lo]); size += cost; lo--; added = true; }
      else lo = -1;
    }
    if (hi < lines.length) {
      const cost = numbered[hi].length + 1;
      if (size + cost <= maxChars) { selected.set(hi, numbered[hi]); size += cost; hi++; added = true; }
      else hi = lines.length;
    }
    if (!added) break;
  }
  const out = [];
  let prev = -2;
  for (const i of [...selected.keys()].sort((a, b) => a - b)) {
    if (i > prev + 1) out.push(`... (${i - prev - 1} line${i - prev - 1 === 1 ? '' : 's'} omitted)`);
    out.push(selected.get(i));
    prev = i;
  }
  if (prev < lines.length - 1) out.push(`... (${lines.length - prev - 1} line${lines.length - prev - 1 === 1 ? '' : 's'} omitted)`);
  return out.join('\n');
}

function candidateSuffixes(raw) {
  let s = String(raw || '').trim().replace(/^file:\/\//, '').replace(/\\/g, '/');
  if (!s) return [];
  s = s.replace(/^["']|["']$/g, '').replace(/^\.\//, '');
  const parts = s.split('/').filter(Boolean);
  if (parts.some(p => p === '..')) return [];
  const out = [];
  const add = (segs) => { if (segs.length) { const v = segs.join('/'); if (!out.includes(v)) out.push(v); } };
  if (!s.startsWith('/')) add(parts);
  // For absolute clone paths, strip at conventional repo/test roots.
  for (let i = 0; i < parts.length; i++) {
    if (['tests', 'test', 'src', 'spec', '__tests__'].includes(parts[i])) add(parts.slice(i));
  }
  // A last-resort basename is ignored unless the output itself names a test path.
  return out;
}

export function testPathCandidates(output) {
  const s = String(output || '').replace(/file:\/\//g, '');
  const out = [];
  const add = (raw) => {
    for (const c of candidateSuffixes(raw)) if (!out.includes(c)) out.push(c);
  };
  const pushMatches = (re) => { let m; while ((m = re.exec(s))) add(m[1]); };
  // JS/TS test runners: tests/foo.test.mjs, src/a.spec.ts
  pushMatches(/([A-Za-z0-9_./@-]+\.(?:test|spec)\.[cm]?[jt]sx?)/g);
  // pytest: FAILED tests/test_x.py::Test::case - ...
  pushMatches(/FAILED\s+([^\s:]+\.py)(?:::| -|\s|$)/g);
  pushMatches(/ERROR\s+([^\s:]+\.py)(?:::| -|\s|$)/g);
  // Python tracebacks (pytest or unittest): File ".../tests/test_x.py", line N
  pushMatches(/File\s+"([^"]+\.py)",\s+line\s+\d+/g);
  pushMatches(/((?:^|\s)(?:tests?\/)[A-Za-z0-9_./-]+\.py)(?::|\s|$)/g);
  return out;
}

export async function readTestSource(output, repoRoot) {
  if (!repoRoot) return null;
  const root = path.resolve(String(repoRoot));
  const candidates = testPathCandidates(output);
  for (const rel of candidates) {
    const abs = path.resolve(root, rel);
    if (!(abs === root || abs.startsWith(root + path.sep))) continue;
    try {
      const stat = await fs.stat(abs);
      if (!stat.isFile()) continue;
      const source = await fs.readFile(abs, 'utf8');
      const convention = rel.endsWith('.py')
        ? (/^FAILED\s+\S+\.py(?:::| -|\s|$)/m.test(String(output)) ? 'python-pytest' : 'python-unittest')
        : 'js-test';
      return { path: rel.split(path.sep).join('/'), source, convention };
    } catch { /* keep looking for a suffix that exists in the clone */ }
  }
  return null;
}
