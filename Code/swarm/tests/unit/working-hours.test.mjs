import test from 'node:test';
import assert from 'node:assert/strict';
import { addWorkingHours, approvalDeadlines } from '../../src/working-hours.mjs';

// local-time constructors keep the tests independent of the host timezone
const local = (y, m, d, hh, mm = 0) => new Date(y, m - 1, d, hh, mm, 0, 0);

test('Working hours: 4 hours from Monday 10:00 lands Monday 14:00', () => {
  const out = addWorkingHours(local(2026, 12, 28, 10), 4);
  assert.equal(out.getTime(), local(2026, 12, 28, 14).getTime());
});

test('Working hours: Friday 16:00 + 4h crosses the weekend to Monday 12:00', () => {
  const out = addWorkingHours(local(2026, 12, 25, 16), 4);
  assert.equal(out.getTime(), local(2026, 12, 28, 12).getTime());
});

test('Working hours: before opening counts from 09:00', () => {
  const out = addWorkingHours(local(2026, 12, 28, 7, 30), 2);
  assert.equal(out.getTime(), local(2026, 12, 28, 11, 0).getTime()); // counts from opening 09:00 → 11:00
});

test('Working hours: zero or negative returns the start', () => {
  const t = local(2026, 12, 28, 10);
  assert.equal(addWorkingHours(t, 0).getTime(), t.getTime());
  assert.equal(addWorkingHours(t, -2).getTime(), t.getTime());
});

test('Approval deadlines: 24h expiry is wall time, SLA is working time', () => {
  const created = local(2026, 12, 25, 16); // Friday
  const { slaDueAt, expiresAt } = approvalDeadlines(created, { slaHours: 4, expiryHours: 24 });
  assert.equal(new Date(slaDueAt).getTime(), local(2026, 12, 28, 12).getTime());
  assert.equal(new Date(expiresAt).getTime(), local(2026, 12, 26, 16).getTime());
});
