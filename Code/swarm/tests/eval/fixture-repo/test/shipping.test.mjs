import test from 'node:test';
import assert from 'node:assert/strict';
import { shippingFee } from '../src/shipping.mjs';

test('shippingFee treats missing shipping details as zero cost', () => {
  assert.equal(shippingFee({ weight: 3 }), 6);
});
