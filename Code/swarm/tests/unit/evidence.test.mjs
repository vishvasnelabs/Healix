import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { condenseTestOutput, renderContext, testPathCandidates, readTestSource } from '../../src/evidence.mjs';

test('condenseTestOutput keeps Node/TAP evidence and drops stack noise', () => {
  const out = [
    'TAP version 13',
    '# Subtest: total',
    'not ok 1 - adds values',
    '  ---',
    '    error: Expected values to be strictly equal',
    '    expected: 3',
    '    actual: 2',
    '  ...',
    '    at TestContext.<anonymous> (/app/test/order.test.mjs:12:5)',
  ].join('\n');
  const c = condenseTestOutput(out);
  assert.match(c, /not ok 1 - adds values/);
  assert.match(c, /expected: 3/);
  assert.match(c, /actual: 2/);
  assert.doesNotMatch(c, /TAP version/);
  assert.doesNotMatch(c, /at TestContext/);
});

test('condenseTestOutput understands pytest failure lines', () => {
  const out = [
    '============================= test session starts ==============================',
    'collected 3 items',
    'tests/test_ics.py F..',
    '=================================== FAILURES ===================================',
    '_______________________ WindowEventsTest.test_ignores_none_entries _______________________',
    'tests/test_ics.py:15: in test_ignores_none_entries',
    '    out = window_events(events, 0, 10)',
    "E       AttributeError: 'NoneType' object has no attribute 'start'",
    'tests/test_ics.py:3: AttributeError',
    '=========================== short test summary info ============================',
    'FAILED tests/test_ics.py::WindowEventsTest::test_ignores_none_entries - AttributeError',
    '1 failed, 2 passed in 0.10s',
  ].join('\n');
  const c = condenseTestOutput(out);
  assert.match(c, /FAILED tests\/test_ics\.py::WindowEventsTest/);
  assert.match(c, /AttributeError: 'NoneType'/);
  assert.doesNotMatch(c, /test session starts/);
  assert.doesNotMatch(c, /collected 3 items/);
});

test('condenseTestOutput understands unittest failure lines', () => {
  const out = [
    'F',
    '======================================================================',
    'FAIL: test_ignores_none_entries (test_ics.WindowEventsTest)',
    '----------------------------------------------------------------------',
    'Traceback (most recent call last):',
    '  File "/tmp/repo/tests/test_ics.py", line 15, in test_ignores_none_entries',
    '    out = window_events(events, 0, 10)',
    "AttributeError: 'NoneType' object has no attribute 'start'",
    'Ran 1 test in 0.001s',
    'FAILED (failures=1)',
  ].join('\n');
  const c = condenseTestOutput(out);
  assert.match(c, /FAIL: test_ignores_none_entries/);
  assert.match(c, /AttributeError: 'NoneType'/);
  assert.match(c, /FAILED \(failures=1\)/);
});

test('renderContext returns a full small file and is bounded for a large file', () => {
  const small = 'line one\nline two';
  assert.equal(renderContext(small, 2, 1000), '1: line one\n2: line two');
  const big = Array.from({ length: 1500 }, (_, i) => `line ${i + 1} ${'x'.repeat(120)}`).join('\n');
  const ctx = renderContext(big, 900, 5000);
  assert.match(ctx, /900: line 900/);
  assert.ok(ctx.length <= 5200, `context length ${ctx.length}`);
  assert.doesNotMatch(ctx, /1: line 1 /);
  assert.doesNotMatch(ctx, /1500: line 1500/);
  assert.match(ctx, /lines omitted/);
});

test('testPathCandidates handles JS and Python paths across clone prefixes', () => {
  assert.ok(testPathCandidates('FAILED /var/folders/x/repo/tests/test_ics.py::Test::case - AttributeError').includes('tests/test_ics.py'));
  assert.ok(testPathCandidates('File "/tmp/repo/tests/test_ics.py", line 15, in test_x').includes('tests/test_ics.py'));
  assert.ok(testPathCandidates('at TestContext.<anonymous> (file:///tmp/repo/src/a.test.mjs:12:5)').includes('src/a.test.mjs'));
  assert.deepEqual(testPathCandidates('FAILED /etc/passwd.py'), []);
  assert.deepEqual(testPathCandidates('FAILED ../../tests/test_ics.py'), []);
});

test('readTestSource reads only files inside the local repo root', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'healix-evidence-'));
  try {
    await fs.mkdir(path.join(root, 'tests'), { recursive: true });
    await fs.mkdir(path.join(root, 'src'), { recursive: true });
    await fs.writeFile(path.join(root, 'tests', 'test_ics.py'), 'def test_x():\n    pass\n');
    await fs.writeFile(path.join(root, 'src', 'a.test.mjs'), 'test("x", () => {});\n');

    const py = await readTestSource('FAILED /var/tmp/clone/repo/tests/test_ics.py::Test::case - AttributeError', root);
    assert.equal(py.path, 'tests/test_ics.py');
    assert.equal(py.convention, 'python-pytest');
    assert.match(py.source, /def test_x/);

    const unittestOut = 'File "/var/tmp/clone/repo/tests/test_ics.py", line 15, in test_x';
    const py2 = await readTestSource(unittestOut, root);
    assert.equal(py2.convention, 'python-unittest');

    const js = await readTestSource('not ok 1\n  at /var/tmp/clone/repo/src/a.test.mjs:3:1', root);
    assert.equal(js.path, 'src/a.test.mjs');
    assert.equal(js.convention, 'js-test');

    assert.equal(await readTestSource('FAILED /etc/passwd.py', root), null);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
