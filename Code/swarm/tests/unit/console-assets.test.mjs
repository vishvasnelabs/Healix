import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('console pages load app.js once and have no inline script bodies', () => {
  const dir = 'public';
  const pages = fs.readdirSync(dir).filter(f => f.endsWith('.html'));
  assert.ok(pages.length >= 15, `pages ${pages.length}`);
  for (const f of pages) {
    const html = fs.readFileSync(path.join(dir, f), 'utf8');
    const appRefs = (html.match(/src="\/assets\/app\.js"/g) || []).length;
    assert.ok(appRefs <= 1, `${f} has ${appRefs} app.js references`);
    // a script with src must be empty (inline body with src is ignored by browsers and hides bugs)
    for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      if (/\bsrc=/.test(m[1])) assert.equal(m[2].trim(), '', `${f} has inline body inside external script`);
    }
  }
});
