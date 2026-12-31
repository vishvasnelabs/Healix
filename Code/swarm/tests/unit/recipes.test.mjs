import test from 'node:test';
import assert from 'node:assert/strict';
import { recipeOptionalArray, recipePythonNoneList, recipePythonNoneIterable } from '../../src/surgeon.mjs';

test('recipeOptionalArray: narrow optional-array shape is guarded one line', () => {
  const before = 'export function total(order) {\n  const items = order.items;\n  return items.reduce((a, b) => a + b.price, 0);\n}\n';
  const r = recipeOptionalArray(before, 3, "TypeError: Cannot read properties of undefined (reading 'reduce')\n at total (/app/src/order.mjs:3:1)");
  assert.ok(r);
  assert.equal(r.line, 2);
  assert.equal(r.find, '  const items = order.items;');
  assert.equal(r.replace, '  const items = order.items ?? [];');
});

test('recipeOptionalArray: already guarded or unrelated fault is refused', () => {
  const guarded = 'export function total(order) {\n  const items = order.items ?? [];\n  return items.reduce((a, b) => a + b.price, 0);\n}\n';
  assert.equal(recipeOptionalArray(guarded, 3, "TypeError: Cannot read properties of undefined (reading 'reduce')"), null);
  const before = 'export function total(order) {\n  const items = order.items;\n  return items.reduce((a, b) => a + b.price, 0);\n}\n';
  assert.equal(recipeOptionalArray(before, 3, 'Error: something else'), null);
});

test('recipePythonNoneList: adds None guard to matching Python comprehension', () => {
  const before = 'def window_events(events, floor, ceiling):\n    """doc"""\n    return [e for e in events if floor <= e.start <= ceiling]\n';
  const fault = "Traceback (most recent call last):\n  File \"/app/app/ics.py\", line 3, in window_events\n    return [e for e in events if floor <= e.start <= ceiling]\nAttributeError: 'NoneType' object has no attribute 'start'";
  const r = recipePythonNoneList(before, 3, fault);
  assert.ok(r);
  assert.equal(r.line, 3);
  assert.equal(r.replace, '    return [e for e in events if e is not None and floor <= e.start <= ceiling]');
});

test('recipePythonNoneList: refuses unrelated or already-guarded Python', () => {
  const before = 'def window_events(events, floor, ceiling):\n    return [e for e in events if floor <= e.start <= ceiling]\n';
  assert.equal(recipePythonNoneList(before, 2, "AttributeError: 'NoneType' object has no attribute 'missing'"), null);
  const guarded = 'def window_events(events, floor, ceiling):\n    return [e for e in events if e is not None and floor <= e.start <= ceiling]\n';
  assert.equal(recipePythonNoneList(guarded, 2, "AttributeError: 'NoneType' object has no attribute 'start'"), null);
});

test('recipeOptionalArray: null optional array gets the same guard', () => {
  const before = 'export function names(order) {\n  const items = order.items;\n  return items.filter(Boolean);\n}\n';
  const r = recipeOptionalArray(before, 3, "TypeError: Cannot read properties of null (reading 'filter')\n at names (/app/src/order.mjs:3:1)");
  assert.ok(r);
  assert.equal(r.replace, '  const items = order.items ?? [];');
});

test('recipePythonNoneIterable: guards a simple iterable in a return comprehension', () => {
  const before = 'def job_rows(rows):\n    return [row.id for row in rows]\n';
  const fault = "Traceback (most recent call last):\n  File \"/app/app/jobs.py\", line 2, in job_rows\n    return [row.id for row in rows]\nTypeError: 'NoneType' object is not iterable";
  const r = recipePythonNoneIterable(before, 2, fault);
  assert.ok(r);
  assert.equal(r.line, 2);
  assert.equal(r.replace, '    return [row.id for row in (rows or [])]');
  const cond = 'def active(rows):\n    return [row.id for row in rows if row.active]\n';
  const r2 = recipePythonNoneIterable(cond, 2, fault);
  assert.equal(r2.replace, '    return [row.id for row in (rows or []) if row.active]');
});

test('recipePythonNoneIterable: refuses wrong fault, complex iterables and already-guarded lines', () => {
  const before = 'def job_rows(rows):\n    return [row.id for row in rows]\n';
  assert.equal(recipePythonNoneIterable(before, 2, 'KeyError: rows'), null);
  const complex = 'def job_rows(rows):\n    return [row.id for row in response.rows]\n';
  assert.equal(recipePythonNoneIterable(complex, 2, "TypeError: 'NoneType' object is not iterable"), null);
  const guarded = 'def job_rows(rows):\n    return [row.id for row in (rows or [])]\n';
  assert.equal(recipePythonNoneIterable(guarded, 2, "TypeError: 'NoneType' object is not iterable"), null);
});
