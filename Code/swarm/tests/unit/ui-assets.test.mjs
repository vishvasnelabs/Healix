import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('console pages load the shared UI system last', () => {
  const dir = 'public';
  const served = fs.readdirSync(dir).filter(f => f.endsWith('.html') && f !== 'room.html');
  for (const f of served) {
    const html = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.ok(html.includes('/assets/ui.css'), `${f} missing ui.css`);
    const lastCss = [...html.matchAll(/href="\/assets\/([^"]+\.css)"/g)].map(m => m[1]).at(-1);
    assert.equal(lastCss, 'ui.css', `${f} ui.css must be the last stylesheet`);
  }
  const css = fs.readFileSync(path.join(dir, 'assets/ui.css'), 'utf8');
  assert.match(css, /@media \(max-width: 1080px\)/);
  assert.match(css, /@media \(max-width: 640px\)/);
  assert.match(css, /\.table-scroll/);
  assert.match(css, /:focus-visible/);
  assert.match(fs.readFileSync(path.join(dir, 'index.html'), 'utf8'), /<h1[^>]*id="hero-v"/);
});
