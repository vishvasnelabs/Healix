// Surgeon · the smallest change that plausibly addresses the cause.
// Two strategies, in order:
//   1. an LLM, if one is configured, constrained to one file and a find/replace
//   2. a recipe library, for fault shapes we have already learned are safe
// A recipe is narrow on purpose. A wrong small patch is still a wrong patch, and
// the gates downstream cannot tell intent from accident.

import fs from 'node:fs/promises';
import path from 'node:path';
import { ask } from './llm/index.mjs';
import { condenseTestOutput, renderContext } from './evidence.mjs';

const ARRAY_METHODS = ['reduce', 'length', 'map', 'filter', 'forEach', 'find', 'some', 'every', 'sort', 'join', 'flat', 'slice', 'includes'];

async function readSuspectFile(root, rel) {
  try { return await fs.readFile(path.join(root, rel), 'utf8'); }
  catch { return null; }
}

// recipe: `const items = order.items;` immediately before a reduce/length read
export function recipeOptionalArray(before, suspectLine, faultText) {
  const m = String(faultText || '').match(/Cannot read properties of (?:undefined|null) \(reading '(\w+)'\)/);
  if (!m || !ARRAY_METHODS.includes(m[1])) return null;

  const lines = String(before).split('\n');
  const from = Math.max(0, suspectLine - 18);
  for (let i = suspectLine - 1; i >= from; i--) {
    const line = lines[i];
    const decl = line.match(/^(\s*)(const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*([A-Za-z_$][\w$.]*)\s*;\s*$/);
    if (!decl) continue;
    const [, indent, kind, name, source] = decl;
    // the failing read must be on the next few lines and must use this name
    const window = lines.slice(i + 1, i + 6).join('\n');
    if (!new RegExp(`\\b${name}\\s*\\.\\s*(${ARRAY_METHODS.join('|')})\\b`).test(window)) continue;
    if (/=\s*.+\?\?\s*\[/.test(line)) continue;          // already guarded
    const after = line.replace(/;\s*$/, ` ?? [];`);
    return {
      find: line,
      replace: after,
      line: i + 1,
      explanation: `${source} may be undefined; default it to an empty array before it is read as a list`,
    };
  }
  return null;
}

// recipe: Python `return [e for e in events if ... e.start ...]` raising
// AttributeError because one item in the iterable is None. Narrow on purpose:
// one-line comprehension, the failing attribute must be read from the loop
// item, and an existing `is not None` guard is left alone.
export function recipePythonNoneList(before, suspectLine, faultText) {
  const m = String(faultText || '').match(/AttributeError:\s*'NoneType' object has no attribute '(\w+)'/);
  if (!m) return null;
  const attr = m[1];
  const lines = String(before).split('\n');
  const from = Math.max(0, suspectLine - 10);
  for (let i = suspectLine - 1; i >= from; i--) {
    const line = lines[i];
    const lm = line.match(/^(\s*)return\s+\[(\w+)\s+for\s+\2\s+in\s+([^\]]+?)\s+if\s+(.+)\]\s*$/);
    if (!lm) continue;
    const [, indent, item, , cond] = lm;
    if (!new RegExp(`\\b${item}\\.${attr}\\b`).test(cond)) continue;
    if (new RegExp(`\\b${item}\\s+is\\s+not\\s+None\\b`).test(cond)) continue; // already guarded
    const marker = `if `;
    const at = line.indexOf(marker);
    if (at < 0) continue;
    const after = line.slice(0, at) + marker + `${item} is not None and ` + line.slice(at + marker.length);
    return {
      find: line,
      replace: after,
      line: i + 1,
      explanation: `${item} may be None; skip None entries before reading ${item}.${attr}`,
    };
  }
  return null;
}

// recipe: Python list comprehension over a value that may be None. Narrow:
// a single return-comprehension line with a simple identifier iterable, and
// the fault must be TypeError: 'NoneType' object is not iterable. The guard is
// `(iterable or [])` so an existing value is never replaced.
export function recipePythonNoneIterable(before, suspectLine, faultText) {
  if (!/TypeError:\s*'NoneType' object is not iterable/.test(String(faultText || ''))) return null;
  const lines = String(before).split('\n');
  const from = Math.max(0, suspectLine - 10);
  for (let i = suspectLine - 1; i >= from; i--) {
    const line = lines[i];
    const lm = line.match(/^(\s*)return\s+\[(.+?)\s+for\s+(\w+)\s+in\s+([A-Za-z_]\w*)((?:\s+if\s+.+)?)\]\s*$/);
    if (!lm) continue;
    const [, indent, itemExpr, item, iterable, cond] = lm;
    const findFor = `for ${item} in ${iterable}`;
    if (!line.includes(findFor) || line.includes(`for ${item} in (${iterable} or [])`)) continue;
    const replace = `${indent}return [${itemExpr} for ${item} in (${iterable} or [])${cond}]`;
    return {
      find: line,
      replace,
      line: i + 1,
      explanation: `${iterable} may be None; iterate an empty list when it is`,
    };
  }
  return null;
}

// kept as an export for callers/tests; the cross-language implementation lives
// in evidence.mjs
export function condense(output, limit = 1000) {
  return condenseTestOutput(output, limit);
}

async function llmPropose({ hypothesis, before, file, line, faultText, testOutput, testSource, subject, incident }) {
  const prompt = [
    'You are repairing a single function. Return JSON only.',
    'Shape: {"find": "<exact existing line>", "replace": "<replacement line>", "explanation": "<one sentence>"}',
    'Rules: one line replaced by one line; the find string must appear exactly once; no imports, no new files, no reformatting;',
    'prefer a guard or a default over a restructure. If you cannot be certain, return {"find":"","replace":"","explanation":"unsure"}.',
    '',
    `File: ${file}`,
    `Cause: ${hypothesis.cause}`,
    `Fault: ${faultText}`,
    testOutput ? `What the suite reports right now:\n${condense(testOutput)}` : '',
    testSource ? `The contract — the tests this change must satisfy:\n${String(testSource).slice(0, 2200)}` : '',
    (testOutput || testSource) ? 'The change must make these assertions pass. Use the exact literal values they expect.' : '',
    '',
    'File contents:',
    renderContext(before, line, 10000),
  ].join('\n');

  const res = await ask({
    purpose: 'diagnosis.patch', agent: 'Surgeon', orgId: subject?.org_id || null, incidentId: incident?.id || null,
    messages: [{ role: 'user', content: prompt }],
  });
  if (!res.ok) {
    const err = new Error(res.error.message);
    err.code = res.error.code;
    throw err;
  }
  return {
    find: res.data.find, replace: res.data.replace, explanation: res.data.explanation || '',
    __transcript: {
      model: res.meta.model, provider: res.meta.provider, tokensIn: res.meta.tokensIn, tokensOut: res.meta.tokensOut,
      reasoning: res.meta.reasoningTokens, ms: res.meta.ms,
    },
  };
}

// A proposal is only applied when it is a single complete line that occurs
// exactly once, actually changes something, and stays close to the diagnosed
// line. This turns malformed/model-guessed changes into explicit refusals
// instead of letting them reach Warden/Verifier.
export function validateProposal(before, prop, suspectLine = 0) {
  const find = String(prop?.find ?? '');
  const replace = String(prop?.replace ?? '');
  if (!find.trim() || !replace.trim()) return { ok: false, reason: 'proposed change is empty' };
  if (find === replace) return { ok: false, reason: 'proposed change is a no-op' };
  if (find.includes('\n') || replace.includes('\n')) return { ok: false, reason: 'proposed change must replace one line with one line' };
  const text = String(before ?? '');
  const matches = text.split('\n').map((l, i) => (l === find ? i + 1 : 0)).filter(Boolean);
  if (!matches.length) {
    const occ = text.split(find).length - 1;
    if (occ > 1) return { ok: false, reason: `the change is ambiguous: the target appears ${occ} times` };
    return { ok: false, reason: 'the proposed change does not match a complete line exactly' };
  }
  if (matches.length > 1) return { ok: false, reason: `the change is ambiguous: the target line appears ${matches.length} times` };
  const targetLine = matches[0];
  if (prop?.line != null && Number(prop.line) > 0 && Number(prop.line) !== targetLine) {
    return { ok: false, reason: `proposed line ${prop.line} does not match the located line ${targetLine}` };
  }
  const suspect = Number(suspectLine || 0);
  if (suspect > 0 && Math.abs(targetLine - suspect) > 5) {
    return { ok: false, reason: `proposed line is ${Math.abs(targetLine - suspect)} lines from the diagnosed line (max 5)` };
  }
  return { ok: true, line: targetLine, find, replace };
}

export async function propose({ subject, incident, hypothesis, testOutput = null, testSource = null }) {
  const call = {};
  const started = Date.now();
  if (hypothesis?.verdict && hypothesis.verdict !== 'actionable') {
    return { ok: false, reason: `diagnosis verdict is ${hypothesis.verdict}, not actionable`, ms: Date.now() - started };
  }
  if (hypothesis && typeof hypothesis.confidence === 'number' && typeof hypothesis.floor === 'number' && hypothesis.confidence < hypothesis.floor) {
    return { ok: false, reason: `diagnosis confidence ${hypothesis.confidence} is below floor ${hypothesis.floor}`, ms: Date.now() - started };
  }
  const file = hypothesis?.suspect?.file;
  const line = Number(hypothesis?.suspect?.line || 0);
  if (!file) return { ok: false, reason: 'no suspect file in the hypothesis', ms: Date.now() - started };

  const before = await readSuspectFile(subject.repo_path, file);
  if (before == null) return { ok: false, reason: `cannot read ${file} from the index clone` };

  const faultText = `${incident.title}\n${incident.detail || ''}`;
  let prop = null, strategy = null, modelError = null;

  // a known shape is repaired deterministically; the model handles what is left
  let r = recipeOptionalArray(before, line, faultText);
  let recipeName = r ? 'recipe:optional-array' : null;
  if (!r) { r = recipePythonNoneList(before, line, faultText); if (r) recipeName = 'recipe:python-none-list'; }
  if (!r) { r = recipePythonNoneIterable(before, line, faultText); if (r) recipeName = 'recipe:python-none-iterable'; }
  if (r) { prop = r; strategy = recipeName; }

  if (!prop) {
    try {
      const llm = await llmPropose({ hypothesis, before, file, line, faultText, testOutput, testSource, subject, incident });
      if (llm && llm.find && llm.replace) {
        prop = llm;
        strategy = `llm:${llm.__transcript?.model || 'model'}`;
        Object.assign(call, llm.__transcript || {});
      } else if (llm) {
        modelError = llm.explanation || 'model returned no change';
      }
    } catch (e) { modelError = String(e?.message || e); }
  }

  if (!prop) return { ok: false, reason: 'no safe change found for this fault shape',
                     modelError, ms: Date.now() - started };

  const valid = validateProposal(before, prop, line);
  if (!valid.ok) return { ok: false, reason: valid.reason, modelError, ms: Date.now() - started };

  const after = before.replace(valid.find, valid.replace);
  return {
    ok: true, strategy, path: file, before, after,
    explanation: prop.explanation || '', line: valid.line,
    find: valid.find, replace: valid.replace,
    transcript: call, ms: Date.now() - started,
  };
}
