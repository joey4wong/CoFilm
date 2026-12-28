import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createSheet, coverMap, createCloth } from '../lib/cloth.mjs';

const run = (s, n) => { for (let i = 0; i < n; i++) s.step(); };
const most = a => a.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
const steep = s => { let sum = 0; for (let i = 0; i < s.n - 1; i++) sum += (s.z[i + 1] - s.z[i]) ** 2; return sum; };

test('cloth: the wind moves it without shifting the picture sideways, and its hidden border stays put', () => {
  const s = createSheet(1440, 640); run(s, 600);
  assert.ok(most(s.z) > 1.5 && most(s.z) < 8); assert.equal(most(s.u), 0); assert.equal(most(s.v), 0);
  for (let c = 0; c < s.cols; c++) { assert.ok(s.z[c] === 0 && s.z[s.n - 1 - c] === 0); }
});
test('cloth: pushing it makes folds, and they fall flat again after letting go', () => {
  const s = createSheet(1440, 640), calm = createSheet(1440, 640); run(s, 300); run(calm, 300);
  s.grab(600, 300); for (let i = 1; i <= 60; i++) { s.drag(600 + i * 4, 300); s.step(); calm.step(); }
  assert.ok(most(s.u) > 8); assert.ok(steep(s) > steep(calm) * 1.25, 'no folds');
  s.release(); run(s, 60); assert.ok(most(s.u) > 3, 'folds must not snap away');
  run(s, 840); assert.ok(most(s.u) < .5);
});
test('cloth: ten seconds of wild pulling never tears it, blows it up or folds it through itself', () => {
  for (const [w, h, p] of [[1440, 640], [390, 700, 2600]]) {
    const s = createSheet(w, h, p); s.grab(w / 2, h / 2);
    for (let i = 0; i < 600; i++) { s.drag(w / 2 + w * .6 * Math.sin(i * .35), h / 2 + h * .6 * Math.cos(i * .27)); s.step(); }
    assert.ok(s.z.every(Number.isFinite) && s.u.every(Number.isFinite)); assert.ok(most(s.z) <= 9);
    for (let i = 0; i < s.n; i++) if (i % s.cols < s.cols - 1) assert.ok(1 + s.u[i + 1] - s.u[i] > 0);
  }
});
test('cloth: the printed picture sits exactly where background-size: cover puts it', () => {
  const at = (m, x, y) => [x * m[0] + m[2], y * m[1] + m[3]].map(v => +v.toFixed(4));
  const wide = coverMap(1600, 600, 1280, 720, .2);                         // 1600x900 on screen, 300px too tall, 20% of that above
  assert.deepEqual(at(wide, 0, 0), [0, .0667]); assert.deepEqual(at(wide, 1600, 600), [1, .7333]);
  assert.deepEqual(at(coverMap(400, 800, 500, 750, .18), 200, 0), [.5, 0]);
});
test('cloth: without WebGL the page keeps its still picture', () => { assert.doesNotThrow(() => { const c = createCloth(); c.attach(null); c.detach(); }); });
test('cloth: wired to the home page only, waits behind search and the player, and the still picture is the fallback', () => {
  const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8'), css = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8'), src = fs.readFileSync(new URL('../lib/cloth.mjs', import.meta.url), 'utf8');
  assert.match(app, /cloth\.attach\(r\.name === 'home' \? \$\('\.hero'\) : null\)/); assert.match(app, /paused: \(\) => \['#search', '#player', '#setup', '#trailer'\]\.some/); assert.match(app, /onGrab: stopHero/);
  assert.match(css, /\.cloth-on \.slide \.bg\{visibility:hidden\}/); assert.match(css, /\.cloth\{[^}]*pointer-events:none/);
  assert.match(src, /matchMedia\('\(prefers-reduced-motion: reduce\), \(hover: none\), \(pointer: coarse\), \(max-width: 820px\)'\)/);   // phones keep the still picture
  assert.match(src, /e\.pointerType === 'touch'/);
});
