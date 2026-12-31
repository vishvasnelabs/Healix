import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPatch, DEFAULT_FORBIDDEN } from '../../src/warden.mjs';

const file = (path, before = 'const a = 1;', after = 'const a = 2;') => ({ path, before, after });

test('Warden: a clean one-line patch passes', () => {
  const r = checkPatch({ files: [file('src/orders/sum.js')], subject: {} });
  assert.equal(r.pass, true);
  assert.equal(r.findings.filter(f => f.severity === 'block').length, 0);
});

test('Warden: default forbidden paths are refused', () => {
  for (const p of ['src/auth/login.js', 'src/billing/invoice.js', 'db/migrations/015-x.sql',
    'config/.env.production', 'src/secrets/keys.js', 'src/session/store.js', 'src/permissions.js', 'lib/tenancy/org.js']) {
    const r = checkPatch({ files: [file(p)], subject: {} });
    assert.equal(r.pass, false, `${p} must be blocked`);
    assert.ok(r.findings.some(f => f.gate === 'forbidden'), `${p} should report forbidden`);
  }
  assert.ok(DEFAULT_FORBIDDEN.includes('**/auth*'));
});

test('Warden: secret patterns in a changed line are refused', () => {
  const line = "const k = 'sk-" + 'a'.repeat(40) + "';";
  const r = checkPatch({ files: [file('src/util.js', 'const k = 0;', line)], subject: {} });
  assert.equal(r.pass, false);
  assert.ok(r.findings.some(f => f.gate === 'secret'));

  const gh = "const t = 'ghp_" + 'b'.repeat(36) + "';";
  const r2 = checkPatch({ files: [file('src/util.js', 'const t = 0;', gh)], subject: {} });
  assert.equal(r2.pass, false);
  assert.ok(r2.findings.some(f => f.gate === 'secret'));
});

test('Warden: dependency and lockfile edits are refused', () => {
  for (const p of ['package.json', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock']) {
    const r = checkPatch({ files: [file(p, '{"a":1}', '{"a":2}')], subject: {} });
    assert.equal(r.pass, false, `${p} must be blocked`);
    assert.ok(r.findings.some(f => f.gate === 'dependency'));
  }
});

test('Warden: diff size limits (files, lines) and shape are enforced', () => {
  const four = ['a.js', 'b.js', 'c.js', 'd.js'].map(p => file(`src/${p}`));
  const rFiles = checkPatch({ files: four, subject: {} });
  assert.equal(rFiles.pass, false);
  assert.ok(rFiles.findings.some(f => f.gate === 'size' && /files changed/.test(f.message)));

  const before = Array.from({ length: 25 }, (_, i) => `const v${i} = ${i};`).join('\n');
  const after = Array.from({ length: 25 }, (_, i) => `const v${i} = ${i + 1};`).join('\n');
  const rLines = checkPatch({ files: [{ path: 'src/big.js', before, after }], subject: {} });
  assert.equal(rLines.pass, false);
  assert.ok(rLines.findings.some(f => f.gate === 'size' && /changed lines/.test(f.message)));

  assert.equal(checkPatch({ files: [], subject: {} }).pass, false);
});

test('Warden: a project can tighten its own rules', () => {
  const subject = { forbidden_paths: ['**/checkout*'], max_diff_lines: 2, max_files: 1 };
  const r = checkPatch({ files: [file('src/checkout/pay.js')], subject });
  assert.equal(r.pass, false);
  assert.ok(r.findings.some(f => f.gate === 'forbidden' && /checkout/.test(f.message)));
});
