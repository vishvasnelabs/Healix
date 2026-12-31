import test from 'node:test';
import assert from 'node:assert/strict';
import { orchestrationMode } from '../../src/orchestration-mode.mjs';

test('Orchestration mode: default is workflow, legacy is the explicit rollback', () => {
  assert.equal(orchestrationMode({}), 'workflow');
  assert.equal(orchestrationMode({ SWARM_TEMPORAL: '0' }), 'legacy');
  assert.equal(orchestrationMode({ SWARM_ORCHESTRATION_MODE: 'legacy' }), 'legacy');
  assert.equal(orchestrationMode({ SWARM_ORCHESTRATION_MODE: 'workflow' }), 'workflow');
  assert.equal(orchestrationMode({ SWARM_ORCHESTRATION_MODE: 'bogus' }), 'workflow');
  assert.equal(orchestrationMode({ SWARM_ORCHESTRATION_MODE: 'LEGACY', SWARM_TEMPORAL: '1' }), 'legacy');
});
