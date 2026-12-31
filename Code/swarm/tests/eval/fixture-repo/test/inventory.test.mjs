import test from 'node:test';
import assert from 'node:assert/strict';
import { lowStock } from '../src/inventory.mjs';

test('lowStock handles an order with no items', () => {
  assert.deepEqual(lowStock({}), []);
});
