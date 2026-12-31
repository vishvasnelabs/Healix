import test from 'node:test';
import assert from 'node:assert/strict';
import { validateProposal } from '../../src/surgeon.mjs';

test('validateProposal accepts one unique complete changed line near the suspect', () => {
  const before = 'export function f(x) {\n  const items = x.items;\n  return items.length;\n}\n';
  const v = validateProposal(before, { find: '  const items = x.items;', replace: '  const items = x.items ?? [];' }, 3);
  assert.equal(v.ok, true);
  assert.equal(v.line, 2);
});

test('validateProposal refuses empty, no-op and multi-line edits', () => {
  const before = 'const a = 1;\n';
  assert.match(validateProposal(before, { find: '', replace: 'const a = 2;' }, 1).reason, /empty/);
  assert.match(validateProposal(before, { find: 'const a = 1;', replace: 'const a = 1;' }, 1).reason, /no-op/);
  assert.match(validateProposal(before, { find: 'const a = 1;\n', replace: 'const a = 2;' }, 1).reason, /one line/);
});

test('validateProposal refuses ambiguous or partial-line matches', () => {
  const duplicate = 'const items = x.items;\nconst items = x.items;\n';
  assert.match(validateProposal(duplicate, { find: 'const items = x.items;', replace: 'const items = x.items ?? [];' }, 1).reason, /ambiguous/);
  const before = 'return items.filter(Boolean);\n';
  assert.match(validateProposal(before, { find: 'items.filter', replace: 'items?.filter' }, 1).reason, /complete line/);
});

test('validateProposal refuses line-number mismatch and distant edits', () => {
  const before = 'const a = 1;\nconst b = 2;\nconst c = 3;\n';
  assert.match(validateProposal(before, { find: 'const b = 2;', replace: 'const b = 20;', line: 1 }, 2).reason, /does not match the located line/);
  const far = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n') + '\nconst target = 1;\n';
  assert.match(validateProposal(far, { find: 'const target = 1;', replace: 'const target = 2;' }, 2).reason, /max 5/);
});
