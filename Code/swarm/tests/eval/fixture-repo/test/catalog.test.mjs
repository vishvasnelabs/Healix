import test from 'node:test';
import assert from 'node:assert/strict';
import { featuredNames } from '../src/catalog.mjs';

test('featuredNames handles a catalog with null items', () => {
  assert.deepEqual(featuredNames({ items: null }), []);
});
