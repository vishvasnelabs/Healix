import test from 'node:test';
import assert from 'node:assert/strict';
import { canTransition, TRANSITIONS } from '../../src/state.mjs';
import { classify, normalise, signature, frameOf, titleOf } from '../../src/tracer.mjs';
import { framesOf, resolvePath } from '../../src/cartographer.mjs';
import { nextTierState, PROBATION_RUNS, PROMOTE_ACCURACY, RETIRE_AFTER } from '../../src/factory.mjs';
import { WritesDisabledError, isWritesRefusal } from '../../src/writes.mjs';

test('State: lifecycle transitions are allow-listed', () => {
  assert.equal(canTransition('open', 'diagnosing'), true);
  assert.equal(canTransition('diagnosing', 'patching'), true);
  assert.equal(canTransition('patching', 'verifying'), true);
  assert.equal(canTransition('verifying', 'staged'), true);
  assert.equal(canTransition('staged', 'rolled_back'), true);
  assert.equal(canTransition('rolled_back', 'diagnosing'), true);
  assert.equal(canTransition('needs_human', 'diagnosing'), true);
  assert.equal(canTransition('resolved', 'open'), true);
  // the illegal ones we must never take
  assert.equal(canTransition('open', 'staged'), false);
  assert.equal(canTransition('diagnosing', 'resolved_done'), false);
  assert.equal(canTransition('patching', 'resolved'), false);
  assert.equal(canTransition('wontfix', 'open'), false);
  // release is human-only, and represented as a guard, not a free transition
  assert.equal(TRANSITIONS.staged.released, 'human_only');
});

test('Tracer: classify, normalise, signature and title behave deterministically', () => {
  assert.equal(classify(3, 'anything'), 'error');
  assert.equal(classify(4, 'anything'), 'warning');
  assert.equal(classify(6, 'TypeError: x is not a function'), 'error');
  assert.equal(classify(6, 'GET /api/health 200 OK'), 'info');
  assert.equal(classify(6, 'DeprecationWarning: old api'), 'info');
  assert.equal(normalise('Error at 2026-12-26T10:00:00Z id 550e8400-e29b-41d4-a716-446655440000 took 123 ms'),
    'Error at <ts> id <uuid> took <dur>');
  const a = signature('error', 'TypeError: x is not a function');
  const b = signature('error', 'TypeError: x is not a function');
  const c = signature('error', 'RangeError: out of bounds');
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.equal(a.length, 20);
  assert.equal(frameOf('Error: boom\n    at handler (src/app.js:10:2)'), 'handler');
  assert.ok(titleOf('x'.repeat(100)).endsWith('…'));
});

test('Cartographer: stack frames map to files without guessing', () => {
  const frames = framesOf('Error: boom\n    at render (/app/src/orders/page.tsx:44:9)\n    at src/lib/sum.js:3:1');
  assert.ok(frames.length >= 1);
  assert.equal(frames[0].file, '/app/src/orders/page.tsx');
  assert.equal(frames[0].line, 44);

  const files = ['src/orders/sum.js', 'src/lib/db.js', 'src/app/page.tsx', 'a/index.js', 'b/index.js'];
  assert.equal(resolvePath('/app/src/orders/sum.js', files), 'src/orders/sum.js');
  assert.equal(resolvePath('/app/src/app/page.tsx', files), 'src/app/page.tsx');
  assert.equal(resolvePath('sum.js', files), 'src/orders/sum.js');          // unique bare name
  assert.equal(resolvePath('index.js', files), null);                        // ambiguous: refuse
  assert.equal(resolvePath('missing.js', files), null);
});

test('Factory: promotion and retirement thresholds', () => {
  assert.equal(PROBATION_RUNS, 10);
  assert.equal(PROMOTE_ACCURACY, 0.70);
  assert.equal(RETIRE_AFTER, 20);

  const promote = nextTierState({ tier: 'T0', status: 'probation', runs: 12, good: 10 });
  assert.equal(promote.tier, 'T1');
  assert.equal(promote.status, 'active');
  assert.equal(promote.promoted, true);
  assert.equal(promote.accuracy, 0.833);

  const noPromoteAcc = nextTierState({ tier: 'T0', status: 'probation', runs: 20, good: 10 });
  assert.equal(noPromoteAcc.tier, 'T0');
  assert.equal(noPromoteAcc.retired, true);   // 20 runs at 50%: retired, not promoted

  const noPromoteCount = nextTierState({ tier: 'T0', status: 'probation', runs: 11, good: 9 });
  assert.equal(noPromoteCount.tier, 'T0');
  assert.equal(noPromoteCount.promoted, false);
  assert.equal(noPromoteCount.retired, false);

  const stable = nextTierState({ tier: 'T1', status: 'active', runs: 21, good: 20 });
  assert.equal(stable.tier, 'T1');
  assert.equal(stable.retired, false);

  const demoted = nextTierState({ tier: 'T1', status: 'active', runs: 21, good: 10 });
  assert.equal(demoted.tier, 'T0');       // sustained accuracy below 70% retires any tier
  assert.equal(demoted.status, 'retired');
  assert.equal(demoted.retired, true);

  const already = nextTierState({ tier: 'T0', status: 'retired', runs: 25, good: 25 });
  assert.equal(already.status, 'retired');   // retired is terminal
});

test('Write gate refusal carries a typed code', () => {
  const e = new WritesDisabledError('deploy');
  assert.equal(e.code, 'WRITES_DISABLED');
  assert.equal(isWritesRefusal(e), true);
  assert.equal(isWritesRefusal(new Error('other')), false);
});
