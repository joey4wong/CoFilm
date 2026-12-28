import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { coverRect, sheetSize, newTable, createCloth } from '../lib/cloth.mjs';
const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const dir = 'vendor/html-in-canvas-polyfill/1.1.22/';

test('cloth: the open-source plugin is the published file, unchanged, with its license', async () => {
  const src = JSON.parse(read(dir + 'SOURCE.json'));
  assert.equal(createHash('sha256').update(read(dir + 'cloth.esm.js')).digest('hex'), src.sha256);
  assert.match(read(dir + 'LICENSE'), /MIT License[\s\S]*Giuseppe Scotto Lavina/);
  const { plugin, meta } = await import('../' + dir + 'cloth.esm.js');
  assert.equal(typeof plugin.create, 'function'); assert.equal(plugin.apiVersion, 2); assert.equal(meta.defaults.pins, 'top');
  assert.ok(read('lib/cloth.mjs').includes(dir + 'cloth.esm.js')); assert.match(read('lib/cloth.mjs'), /\{ \.\.\.meta\.defaults, wind: BREEZE \}/);
});
test('cloth: the printed picture sits exactly where background-size: cover puts it', () => {
  assert.deepEqual(coverRect(1600, 600, 1280, 720, .2).map(v => +v.toFixed(3)), [0, -60, 1600, 900]);
  assert.deepEqual(coverRect(400, 800, 500, 750, 0).map(v => +v.toFixed(3)), [-66.667, 0, 533.333, 800]);
  assert.deepEqual(coverRect(1494, 976, 1280, 720, .2, .9).map(v => Math.round(v)), [-217, 0, 1735, 976]);   // filling a tall window: cut on the left, where the text is
  const s = sheetSize(1500, 700); assert.ok(s.x > 0 && s.y > 0 && s.w === 1500 + 2 * s.x && s.h > 700 + s.y);
});
test('cloth: the picture fills the window on a computer and fades out, never ends in an edge, where the page scrolls', () => {
  const css = read('style.css');
  assert.match(css, /\.home\.fit :is\(\.slide \.bg,\.cloth-box\),\.home\.fit \.slide::after\{bottom:auto;height:100vh;height:100dvh;-webkit-mask-image:none;mask-image:none\}/);
  assert.match(css, /\.film-tint \.cloth-box\{-webkit-mask-image:var\(--fade\)/);
  assert.match(css, /\.home\.fit \.hero\{[^}]*overflow:visible\}/);
});
test('cloth: without WebGPU the page keeps its still picture', () => { assert.doesNotThrow(() => { const c = createCloth(); c.attach(null); c.detach(); }); });
test('cloth: wired to the home page and film pages, waits behind search and the player, and the still picture is the fallback', () => {
  const app = read('app.js'), css = read('style.css'), src = read('lib/cloth.mjs');
  assert.match(app, /cloth\.attach\(r\.name === 'home' \? \$\('\.hero'\) : r\.name === 'detail' \? \$\('\.detail'\) : null\)/); assert.match(app, /paused: \(\) => \['#search', '#player', '#setup', '#trailer'\]\.some/); assert.match(app, /onGrab: stopHero/);
  assert.match(css, /\.cloth-on \.slide \.bg,\.cloth-on > \.bg\{visibility:hidden\}\n\.cloth-on > \.bg::after\{visibility:visible\}/); assert.match(css, /\.cloth\{[^}]*pointer-events:none/);
  assert.match(src, /const still = \(\) => calm\.matches \|\| \(small\.matches && !phone\.matches\);/);
  assert.match(src, /e\.pointerType === 'touch'/); assert.match(src, /closest\?\.\('a:not\(\.hero-link\),button,\.desc'\)/);
  assert.match(src, /addEventListener\('click', e => \{ if \(performance\.now\(\) - pulledAt < 300/);       // letting go of the cloth is not a click
  assert.match(css, /\.film-tint \.detail\.cloth-on > \.bg::after\{-webkit-mask-image:var\(--fade\)/);
  assert.match(css, /\.film-tint \.detail\.fit > :is\(\.bg,\.cloth-box\)\{height:100%;-webkit-mask-image:none;mask-image:none\}/);
});
test('cloth: on a film page the empty space of the cast row can be pulled, and a pull is not lost on the way', () => {
  const src = read('lib/cloth.mjs'), css = read('style.css');
  assert.match(src, /closest\?\.\('\.person,\.fileinfo span'\)/); assert.doesNotMatch(src, /'\.cast-section/);
  assert.match(src, /over = e\.pointerType !== 'touch' && \(hand\?\.id === e\.pointerId \|\| onCloth\(e\)\);/);
  assert.match(src, /^ +if \(!w \|\| !h\) return;$/m);                                            // code, not the tail of a comment
  assert.match(css, /\.cloth-on :is\(\.desc,\.fileinfo span,div\.person\)\{cursor:auto\}/);
});
test('cloth: a window made narrow and wide again gets its cloth back, on Home and on a film page', async () => {
  const saved = Object.getOwnPropertyDescriptors(globalThis), names = ['window', 'navigator', 'document', 'matchMedia', 'addEventListener', 'ResizeObserver', 'MutationObserver', 'IntersectionObserver', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle'];
  const set = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  const node = () => ({ classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, style: {}, setAttribute() {}, append() {}, remove() {}, clientWidth: 1000, clientHeight: 800 });
  try {
    for (const page of ['.hero', '.detail']) {
      const changed = [], narrow = { matches: false, addEventListener: (_, f) => changed.push(f) }, no = { matches: false, addEventListener() {} }; let hung = 0;
      const el = { ...node(), querySelector: () => null, prepend() { hung++; } };
      set('window', globalThis); set('navigator', { gpu: { requestAdapter: () => new Promise(() => {}) } }); set('matchMedia', q => q.startsWith('(hover: none)') ? narrow : no); set('addEventListener', () => {});
      for (const name of ['ResizeObserver', 'MutationObserver', 'IntersectionObserver']) set(name, class { observe() {} disconnect() {} });
      set('requestAnimationFrame', () => 1); set('cancelAnimationFrame', () => {}); set('getComputedStyle', () => ({ backgroundImage: 'none' }));
      set('document', { createElement: node, documentElement: node(), querySelector: s => s.split(',').includes(page) ? el : null });
      createCloth().attach(el); assert.equal(hung, 1);
      narrow.matches = true; changed.forEach(f => f()); assert.equal(hung, 1);
      narrow.matches = false; changed.forEach(f => f()); assert.equal(hung, 2, page);
    }
  } finally { for (const n of names) if (saved[n]) Object.defineProperty(globalThis, n, saved[n]); else delete globalThis[n]; }
});
test('cloth: a release that never arrives does not leave the cloth pulled aside', () => {
  const names = ['window', 'navigator', 'document', 'matchMedia', 'addEventListener', 'ResizeObserver', 'MutationObserver', 'IntersectionObserver', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle', 'PointerEvent'];
  const saved = Object.getOwnPropertyDescriptors(globalThis), set = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  const node = () => ({ classList: { add() {}, remove() {}, toggle() {}, contains: () => true }, style: {}, setAttribute() {}, append() {}, remove() {}, clientWidth: 1000, clientHeight: 800 });
  try {
    const on = {}, sent = [], el = { ...node(), querySelector: () => null, prepend() {} };
    set('window', globalThis); set('navigator', { gpu: { requestAdapter: () => new Promise(() => {}) } }); set('matchMedia', () => ({ matches: false, addEventListener() {} }));
    set('addEventListener', (type, f) => (on[type] ||= []).push(f));
    for (const name of ['ResizeObserver', 'MutationObserver', 'IntersectionObserver']) set(name, class { observe() {} disconnect() {} });
    set('requestAnimationFrame', () => 1); set('cancelAnimationFrame', () => {}); set('getComputedStyle', () => ({ backgroundImage: 'none' }));
    set('PointerEvent', class { constructor(type, o) { Object.assign(this, { type }, o); } });
    set('document', { createElement: node, documentElement: node(), querySelector: () => el, dispatchEvent: e => sent.push([e.type, e.pointerId]) });
    const cloth = createCloth(); cloth.attach(el);
    const fire = (type, o = {}) => (on[type] || []).forEach(f => f({ type, pointerId: 7, button: 0, buttons: 1, clientX: 0, clientY: 0, target: {}, composedPath: () => [el], ...o }));
    const pull = () => { sent.length = 0; fire('pointerdown'); fire('pointermove', { clientX: 90 }); assert.deepEqual(sent, []); };
    pull(); fire('blur'); assert.deepEqual(sent, [['pointercancel', 7]], 'another window in front');
    pull(); fire('pointermove', { clientX: 95, buttons: 0 }); assert.deepEqual(sent, [['pointercancel', 7]], 'the mouse comes back with no button down');
    pull(); cloth.detach(); assert.deepEqual(sent, [['pointercancel', 7]], 'another page');
    sent.length = 0; fire('blur'); fire('pointermove', { buttons: 0 }); assert.deepEqual(sent, [], 'nothing held, nothing to let go');
  } finally { for (const n of names) if (saved[n]) Object.defineProperty(globalThis, n, saved[n]); else delete globalThis[n]; }
});
test('cloth: a nearly square window made narrower or wider keeps its picture whole', async () => {
  const { plugin, meta } = await import('../' + dir + 'cloth.esm.js'), had = Object.getOwnPropertyDescriptor(globalThis, 'GPUBufferUsage');
  Object.defineProperty(globalThis, 'GPUBufferUsage', { value: { UNIFORM: 64, COPY_DST: 8 }, configurable: true });
  try {
    const tables = [], thing = () => ({ createView: () => ({}), destroy() {} });
    const device = new Proxy({}, { get: (_, name) => name === 'then' ? undefined : name === 'queue' ? { writeBuffer() {}, writeTexture() {} } : name === 'createShaderModule' ? () => ({ getCompilationInfo: async () => ({ messages: [] }) })
      : d => { if (d?.label === 'hic-cloth-points') tables.push([d.size.width, d.size.height]); return thing(); } });
    const pass = { setPipeline() {}, setBindGroup() {}, draw() {}, end() {} }, document = { addEventListener() {}, removeEventListener() {}, documentElement: {}, defaultView: {} };
    const cloth = await plugin.create({ device, format: 'bgra8unorm', canvas: { ownerDocument: document, clientWidth: 1, clientHeight: 1 }, source: {}, viewport: () => ({}), requestRender() {}, listen() {} }, { ...meta.defaults, wind: .14 });
    let now = 0;
    const at = (w, fresh) => { const s = sheetSize(w, 986), view = {}; if (fresh) newTable(cloth, now, view); cloth.render({ now: now += 16, width: 100, height: 100, cssWidth: s.w, cssHeight: s.h, sourceReady: true, encoder: { beginRenderPass: () => pass }, sourceView: view, destinationView: {} }); return tables.at(-1); };
    assert.deepEqual(at(1000), [36, 35]);
    assert.deepEqual(at(972), [36, 35], 'the engine still has this fault; without it newTable() can go');
    assert.deepEqual(at(1000, true), [36, 35]);
    assert.deepEqual(at(972, true), [35, 36]);
    assert.deepEqual(at(1000, true), [36, 35]);
    cloth.destroy();
  } finally { if (had) Object.defineProperty(globalThis, 'GPUBufferUsage', had); else delete globalThis.GPUBufferUsage; }
  assert.match(read('lib/cloth.mjs'), /if \(gpu\.size !== size\) \{ if \(gpu\.size\) newTable\(gpu\.cloth, time, gpu\.view\); gpu\.size = size; \}/);
});
test('cloth: on a phone it only sways: fingers never reach the cloth, and it rests while the page scrolls', () => {
  const src = read('lib/cloth.mjs'), css = read('style.css');
  assert.match(src, /matchMedia\('\(pointer: coarse\) and \(max-width: 820px\) and \(max-aspect-ratio: 1\/1\)'\)/);
  assert.match(css, /@media \(max-width:820px\) and \(max-aspect-ratio:1\/1\)\{[\s\S]*?\.cloth-box\.tall\{position:fixed[\s\S]*?\.cloth-box:not\(\.tall\)\{[^}]*height:56\.25vw/);   // the same screens as the phone layout
  assert.match(src, /if \(!type\.startsWith\('touch'\)\) document\.addEventListener/);
  assert.match(src, /over = e\.pointerType !== 'touch' && /);
  assert.match(src, /mode === PHONE && now - scrolled < 160/);
});
