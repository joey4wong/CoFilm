import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { coverRect, sheetSize, pulled, createCloth } from '../lib/cloth.mjs';
import * as sim from '../vendor/cloth/1.1.22/sim.js';
const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');

function hang() { const s = sheetSize(1505, 723), c = sim.createCloth(s.w, s.h); Object.assign(c, { wind: .16, gather: .6, rope: .1, bend: 3540, dragN: 4.1, dragT: 3.98 }); sim.wake(c); return c; }
const run = (c, n) => { for (let i = 0; i < n; i++) sim.step(c); };
function pull(c, x, y, dx, dy, n = 420) {
  sim.take(c, x / c.lx, y / c.ly, 0, 0, 0); const o = sim.heldPoint(c, [0, 0, 0]);
  for (let i = 0; i < n; i++) { const k = Math.min(1, i / 160); sim.holdAt(c, o[0] + dx * k, o[1] + dy * k, o[2] + 60 * k); sim.step(c); }
  return o;
}

test('cloth: in the wind it moves a little, for ever, and stays in shape', () => {
  const c = hang(); run(c, 1500); assert.ok(c.away > 5 && c.away < 90, c.away); assert.equal(c.asleep, false); assert.ok(sim.stretch(c) < .02);
});
test('cloth: a pull takes the cloth along and leaves folds; let go, it swings back', () => {
  const c = hang(); run(c, 400); const before = pull(c, 1150, 330, 190, -30), now = sim.heldPoint(c, [0, 0, 0]);
  assert.ok(now[0] - before[0] > 150, now[0] - before[0]);
  const row = Math.round(420 / c.ly); let turns = 0, up = 0;
  for (let i = 1; i < c.nx; i++) { const d = c.x[3 * (row * c.nx + i) + 2] - c.x[3 * (row * c.nx + i - 1) + 2]; if (Math.abs(d) > 1.5) { if (up && Math.sign(d) !== up) turns++; up = Math.sign(d); } }
  assert.ok(turns >= 2, 'folds: ' + turns);
  sim.letGo(c); run(c, 4000); assert.ok(c.away < 100, c.away);
});
test('cloth: hard pulls near the sides never break it, and its edge stays out of the picture', () => {
  const c = hang(), s = sheetSize(1505, 723);
  for (const [x, dx, dy] of [[260, 188, 0], [1660, -188, 40], [900, 0, 188], [900, 100, -200]]) {
    pull(c, x, 400, dx, dy); assert.ok(c.x.every(Number.isFinite)); assert.ok(sim.stretch(c) < .3, sim.stretch(c));
    for (let j = 1; j < c.ny; j++) { assert.ok(c.x[3 * j * c.nx] < s.x); assert.ok(c.x[3 * (j * c.nx + c.nx - 1)] > s.w - s.x); }
    sim.letGo(c); run(c, 600);
  }
});
test('cloth: the hand is followed closely at first and then grows tight', () => {
  assert.deepEqual(pulled(0, 0), [0, 0]); assert.ok(pulled(40, 0)[0] > 38); assert.ok(pulled(2000, 0)[0] <= 190); const [x, y] = pulled(-300, 300); assert.ok(x < 0 && Math.abs(x + y) < 1e-9);
});
test('cloth: the printed picture sits exactly where background-size: cover puts it', () => {
  assert.deepEqual(coverRect(1600, 600, 1280, 720, .2).map(v => +v.toFixed(3)), [0, -60, 1600, 900]);
  assert.deepEqual(coverRect(400, 800, 500, 750, 0).map(v => +v.toFixed(3)), [-66.667, 0, 533.333, 800]);
});
test('cloth: without WebGPU the page keeps its still picture', () => { assert.doesNotThrow(() => { const c = createCloth(); c.attach(null); c.detach(); }); });
test('cloth: wired to the home page only, waits behind search and the player, and the still picture is the fallback', () => {
  const app = read('app.js'), css = read('style.css'), src = read('lib/cloth.mjs');
  assert.match(app, /cloth\.attach\(r\.name === 'home' \? \$\('\.hero'\) : null\)/); assert.match(app, /paused: \(\) => \['#search', '#player', '#setup', '#trailer'\]\.some/); assert.match(app, /onGrab: stopHero/);
  assert.match(css, /\.cloth-on \.slide \.bg\{visibility:hidden\}/); assert.match(css, /\.cloth\{[^}]*pointer-events:none/);
  assert.match(src, /matchMedia\('\(prefers-reduced-motion: reduce\), \(hover: none\), \(pointer: coarse\), \(max-width: 820px\)'\)/);   // phones keep the still picture
  assert.match(src, /e\.pointerType === 'touch'/);
});
test('cloth: the open-source engine is complete, with its license', () => {
  const dir = 'vendor/cloth/1.1.22/', src = read('lib/cloth.mjs'); assert.ok(src.includes(dir + 'index.js'));
  assert.match(read(dir + 'LICENSE'), /MIT License[\s\S]*Giuseppe Scotto Lavina/); assert.match(read(dir + 'cloth.wgsl'), /room : f32/);
  for (const [, f] of read(dir + 'index.js').matchAll(/from '\.\/([^']+)'/g)) assert.ok(fs.existsSync(new URL('../' + dir + f, import.meta.url)), f);
});
