import test from 'node:test';
import assert from 'node:assert/strict';
import { PURPOSES, limits } from '../../src/llm/policies.mjs';

test('purpose tiers route strong/standard/fast as declared', () => {
  assert.equal(PURPOSES['diagnosis.patch'].tier, 'strong');
  assert.equal(PURPOSES['worker.think'].tier, 'standard');
  assert.equal(PURPOSES['chat.reply'].tier, 'fast');
  assert.equal(PURPOSES['log.classify'].tier, 'fast');
  assert.equal(PURPOSES['summary'].tier, 'fast');
  assert.equal(PURPOSES['settings.test'].tier, 'fast');
});

test('purpose contracts keep bounds and finite budgets', () => {
  assert.ok(PURPOSES['diagnosis.patch'].maxTokens > 0 && PURPOSES['diagnosis.patch'].timeoutMs > 0);
  const lim = limits();
  for (const k of ['incidentPatchCalls', 'taskModelSteps', 'orgDailyCalls', 'orgDailyUsd', 'provider5hCalls', 'retries', 'breakerThreshold']) {
    assert.ok(Number.isFinite(lim[k]) && lim[k] > 0, `${k} should be a positive number`);
  }
  assert.ok(lim.incidentPatchCalls <= 10, 'per-incident model budget must stay bounded');
});
