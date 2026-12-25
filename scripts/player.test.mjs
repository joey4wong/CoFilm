// Runs the real lib/player.mjs against a small stand-in for the page, so these tests survive any rewrite that keeps the behaviour.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
// The real engine needs a browser; here an empty module takes its place.
registerHooks({ load: (url, context, next) => (url.includes('/vendor/movi-player/') ? { format: 'module', source: '', shortCircuit: true } : next(url, context)) });

function fakeEl(tag = 'div') {
  const classes = new Set(), listeners = {}, attrs = {};
  const el = {
    tagName: tag.toUpperCase(), id: '', hidden: false, dataset: {}, style: {}, attrs, children: [], isConnected: false, textContent: '', _html: '',
    classList: { add: (...c) => c.forEach(x => classes.add(x)), remove: (...c) => c.forEach(x => classes.delete(x)), contains: c => classes.has(c), toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) },
    addEventListener: (t, f) => (listeners[t] ||= []).push(f), removeEventListener() {},
    emit: (t, e = {}) => (listeners[t] || []).forEach(f => f(e)),
    setAttribute: (k, v) => { attrs[k] = v; }, querySelector: () => null, querySelectorAll: () => [], matches: () => false, contains: () => false, remove() {}, focus() {},
    appendChild: c => el.children.push(c), prepend: c => { c.isConnected = true; el.children.unshift(c); },
    get innerHTML() { return el._html; }, set innerHTML(v) { el._html = v; el.children.forEach(c => { c.isConnected = false; }); el.children = []; },
  };
  return el;
}
const nodes = {}, made = [], docListeners = [], winListeners = {};
const $ = id => (nodes[id] ||= Object.assign(fakeEl(), { id: id.slice(1) }));
const store = new Map();
Object.assign(globalThis, {
  document: { querySelector: $, querySelectorAll: () => [], getElementById: () => null, body: { style: {} }, activeElement: null, fullscreenElement: null, documentElement: { classList: { contains: () => false } },
    addEventListener: (t, f, capture) => docListeners.push({ t, f, capture: capture === true }), exitFullscreen: () => log.push('exit fullscreen'),
    createElement: tag => {
      const el = fakeEl(tag); made.push(el);
      if (tag === 'movi-player') Object.assign(el, { paused: true, currentTime: 0, duration: 0, volume: 1, muted: false, plays: 0, play() { el.plays++; el.paused = false; return Promise.resolve(); }, pause() { el.paused = true; }, requestFullscreen() { log.push('enter fullscreen'); return Promise.resolve(); } });
      return el;
    } },
  window: { addEventListener: (t, f) => { winListeners[t] = f; }, matchMedia: () => ({ matches: false, addEventListener() {} }) },
  location: { href: 'https://site.test/#/t/x' },
  history: { state: null, pushState(s) { this.state = s; }, replaceState(s) { this.state = s; }, back() { this.state = null; winListeners.popstate(); } },
  localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) },
  requestAnimationFrame: () => 0, cancelAnimationFrame() {},
  customElements: { define() {}, get: () => undefined, whenDefined: () => Promise.resolve() },
  HTMLElement: class {},
});
const log = [];
const player = await import('../lib/player.mjs');
const film = { id: 'f1', name: 'Film.2000.mkv', size: 10, subs: [{ id: 's1', name: 'Film.2000.srt' }] };
const item = { key: 'movie:film|2000', files: [film], meta: null };
let links = {}, renders = 0, saved = null;
const needs = { fileOf: id => (id === 'f1' ? { it: item, f: film } : null), posOf: () => saved, title: () => 'Film', seenAt: .92, setSeen: (it, on) => log.push('seen ' + on), syncSoon() {}, signOut: () => log.push('sign out'), render: () => renders++,
  download: id => new Promise((resolve, reject) => { links[id] = { resolve, reject }; }) };
player.connectPlayer(needs);
const settle = () => new Promise(r => setImmediate(() => setImmediate(r)));
const moviPlayers = () => made.filter(e => e.tagName === 'MOVI-PLAYER');
const blobs = { live: new Set() };
{ let n = 0; URL.createObjectURL = () => { const u = 'blob:' + ++n; blobs.live.add(u); return u; }; URL.revokeObjectURL = u => blobs.live.delete(u); }
globalThis.fetch = async () => new Response('1\n00:00:01,000 --> 00:00:02,000\nHello there\n');
const close = () => $('#pclose').onclick();
async function open() {
  made.length = 0; links = {};
  const done = player.play('f1'); await settle();
  links.f1.resolve('https://files.test/film'); await settle();
  links.s1.resolve('https://files.test/sub'); await done;
  return moviPlayers()[0];
}
const key = (k, extra = {}) => {
  const e = { key: k, code: k === ' ' ? 'Space' : '', target: { tagName: 'DIV', id: '' }, defaultPrevented: false, stopped: false, preventDefault() { e.defaultPrevented = true; }, stopPropagation() { e.stopped = true; }, ...extra };
  docListeners.filter(l => l.t === 'keydown' && l.capture).forEach(l => l.f(e));
  if (!e.stopped) e.handled = player.playerShortcut(e);
  return e;
};
test.beforeEach(() => { $('#player').hidden = true; log.length = 0; saved = null; film.name = 'Film.2000.mkv'; });

test('closing while OneDrive prepares the link: no hidden film starts afterwards', async () => {
  made.length = 0; links = {};
  const done = player.play('f1'); await settle();
  assert.equal($('#player').hidden, false);
  close(); assert.equal($('#player').hidden, true);
  links.f1.resolve('https://files.test/film'); await done; await settle();
  assert.deepEqual(moviPlayers(), []); assert.equal($('#player').hidden, true);
});
test('closing while the subtitles download: no hidden film, and no subtitle left in memory', async () => {
  made.length = 0; links = {};
  const done = player.play('f1'); await settle();
  links.f1.resolve('https://files.test/film'); await settle();
  close(); links.s1.resolve('https://files.test/sub'); await done; await settle();
  assert.deepEqual(moviPlayers(), []); assert.equal(blobs.live.size, 0);
});
test('a link that fails after closing says nothing; one that fails while waiting closes the player', async () => {
  links = {}; const renderedBefore = renders;
  let done = player.play('f1'); await settle(); close();
  const rendered = renders; links.f1.reject(new Error('late')); await done; assert.equal(renders, rendered);
  assert.notEqual($('#toast').textContent, 'late');
  done = player.play('f1'); await settle(); links.f1.reject(Object.assign(new Error('OneDrive is busy.'), { status: 429 })); await done;
  assert.equal($('#player').hidden, true); assert.equal($('#toast').textContent, 'OneDrive is busy.'); assert.ok(renders > renderedBefore);
  done = player.play('f1'); await settle(); links.f1.reject(Object.assign(new Error('x'), { status: 401 })); await done; assert.ok(log.includes('sign out')); close();
});
test('close, then PLAY again at once: only the second one opens', async () => {
  made.length = 0; links = {};
  const first = player.play('f1'); await settle(); const firstLink = links.f1; close();
  const second = player.play('f1'); await settle();
  firstLink.resolve('https://files.test/old'); await first; assert.equal(moviPlayers().length, 0);
  links.f1.resolve('https://files.test/new'); await settle(); links.s1.resolve('https://files.test/sub'); await second;
  assert.equal(moviPlayers().length, 1); close(); assert.equal(moviPlayers()[0].isConnected, false);
});
test('a film opens with its subtitle, plays, and closing stops it and frees the subtitle', async () => {
  const el = await open();
  assert.equal(el.isConnected, true); assert.equal(el.children[0].kind, 'subtitles'); assert.equal(el.children[0].srclang, 'en'); assert.equal(blobs.live.size, 1);
  await new Promise(r => setTimeout(r, 330)); assert.equal(el.plays, 1);
  close(); assert.equal(el.paused, true); assert.equal(el.isConnected, false); assert.equal(blobs.live.size, 0);
});
test('closed within the first moment: the delayed start never plays it', async () => {
  const el = await open(); close();
  await new Promise(r => setTimeout(r, 330)); assert.equal(el.plays, 0);
});
const wait = ms => new Promise(r => setTimeout(r, ms));
test('an MKV opens just after 0, so the engine never searches the whole file for its first picture', async () => {
  const el = await open(); assert.equal(el.attrs.startat, '0.10'); close();
});
test('a resumed MKV opens at the start, jumps to the saved spot, and only then plays', async () => {
  saved = { t: 600, d: 5000 };
  const el = await open(); assert.equal(el.attrs.startat, '0.10');
  Object.assign(el, { duration: 5000 }); el.emit('loadedmetadata'); el.emit('loadeddata'); await wait(330);
  assert.equal(el.currentTime, 0); assert.equal(el.plays, 0);                      // too early: the engine would drop the jump
  el.currentTime = .1; el.emit('seeked'); assert.equal(el.currentTime, 600); assert.equal(el.plays, 0);
  el.emit('seeked'); assert.equal(el.plays, 1);
  el.pause(); el.emit('seeked'); assert.equal(el.plays, 1); assert.equal(el.paused, true);   // a later jump keeps the viewer's pause
  close();
});
test('closing a resumed MKV before it reaches the saved spot keeps that spot', async () => {
  store.set('pos:f1', JSON.stringify({ t: 600, d: 5000 })); saved = { t: 600, d: 5000 };
  const el = await open(); Object.assign(el, { duration: 5000, currentTime: .1 }); close(); el.emit('seeked');
  assert.equal(JSON.parse(store.get('pos:f1')).t, 600); assert.equal(el.plays, 0); assert.equal(el.currentTime, .1);
});
test('a silent engine cannot keep a resumed MKV waiting forever', async t => {
  saved = { t: 600, d: 5000 };
  const el = await open(); t.mock.timers.enable({ apis: ['setTimeout'] }); el.emit('loadeddata');
  t.mock.timers.tick(8000); assert.equal(el.currentTime, 600); t.mock.timers.tick(8000); assert.equal(el.plays, 1);
  t.mock.timers.reset(); close();
});
test('an MP4 still opens straight at the saved spot', async () => {
  film.name = 'Film.2000.mp4'; saved = { t: 600, d: 5000 };
  const el = await open(); assert.equal(el.attrs.startat, '600.00'); await wait(330); assert.equal(el.plays, 1); close();
  saved = null; assert.equal((await open()).attrs.startat, undefined); close();
});
test('arrow keys skip 10 seconds inside the film, and do nothing before it has loaded', async () => {
  const el = await open();
  key('ArrowRight'); assert.equal(el.currentTime, 0);
  Object.assign(el, { duration: 100, currentTime: 50 });
  key('ArrowRight'); assert.equal(el.currentTime, 60); key('ArrowLeft'); assert.equal(el.currentTime, 50);
  el.currentTime = 4; key('ArrowLeft'); assert.equal(el.currentTime, 0); el.currentTime = 95; key('ArrowRight'); assert.equal(el.currentTime, 100);
  assert.equal(key('ArrowRight', { shiftKey: true }).handled, false); close();
});
test('Space, M, F and Up/Down work and say what they did', async () => {
  const el = await open(), said = () => $('#toast').textContent;
  el.paused = false; key(' '); assert.equal(el.paused, true); key(' '); assert.equal(el.paused, false);
  el.volume = .5; key('m'); assert.equal(el.muted, true); assert.equal(said(), 'Muted'); key('M'); assert.equal(el.muted, false); assert.equal(said(), 'Volume 50%');
  el.volume = .95; el.muted = true; key('ArrowUp'); assert.equal(el.volume, 1); assert.equal(el.muted, false); key('ArrowUp'); assert.equal(el.volume, 1);
  el.volume = .05; key('ArrowDown'); assert.equal(el.volume, 0); el.volume = .3; key('ArrowDown'); assert.equal(el.volume, .2); assert.equal(said(), 'Volume 20%');
  key('f'); document.fullscreenElement = {}; key('f'); document.fullscreenElement = null; assert.deepEqual(log, ['enter fullscreen', 'exit fullscreen']);
  el.paused = false; assert.equal(key(' ', { repeat: true }).handled, true); assert.equal(el.paused, false); close();
});
test('shortcuts leave typing, Close, browser combinations and keys the player already handled alone', async () => {
  const el = await open(); el.paused = false;
  assert.equal(key('f', { target: { tagName: 'INPUT' } }).handled, false);
  for (const mod of ['metaKey', 'ctrlKey', 'altKey']) { const e = key('f', { [mod]: true }); assert.equal(e.stopped, true); assert.equal(e.defaultPrevented, false); }
  assert.equal(key(' ', { target: { tagName: 'BUTTON', id: 'pclose' } }).handled, false);
  assert.equal(key('', { code: 'Space', target: { tagName: 'BUTTON', id: 'pclose' } }).handled, false);
  assert.equal(key(' ', { defaultPrevented: true }).handled, false); assert.equal(el.paused, false);
  assert.equal(key('', { code: 'Space' }).handled, true); assert.equal(el.paused, true);
  close(); assert.equal(key('f').handled, false);
});
test('Z and X move the subtitles half a second, a tenth with Shift, and the film remembers it', async () => {
  const el = await open();
  key('x'); assert.equal(el.subtitleDelay, .5); key('Z', { shiftKey: true }); assert.equal(el.subtitleDelay, .4);
  assert.equal(JSON.parse(store.get('subd:f1')).d, .4); player.setSubDelay(0); assert.equal(JSON.parse(store.get('subd:f1')).x, 1); close();
});
test('leaving a film saves its place; a finished film loses its place', async () => {
  const el = await open(); Object.assign(el, { duration: 1000, currentTime: 400 });
  close(); assert.equal(JSON.parse(store.get('pos:f1')).t, 400);
  (await open()).emit('ended'); assert.equal(JSON.parse(store.get('pos:f1')).x, 1); assert.ok(log.includes('seen true')); close();
});
test('the header hides after 3 s of playing, never while paused, hovered or when Close has focus', async t => {
  const el = await open(), box = $('#player'), bar = fakeEl(); let hover = false, focused = false;
  bar.matches = () => hover; box.querySelector = () => bar; box.contains = () => focused;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const idleAfter = () => { box.emit('pointermove'); assert.equal(box.classList.contains('idle'), false); t.mock.timers.tick(2999); assert.equal(box.classList.contains('idle'), false); t.mock.timers.tick(1); return box.classList.contains('idle'); };
  el.paused = false; assert.equal(idleAfter(), true);
  el.paused = true; assert.equal(idleAfter(), false); el.paused = false;
  hover = true; assert.equal(idleAfter(), false); hover = false;
  focused = true; document.activeElement = $('#pclose'); assert.equal(idleAfter(), false); focused = false; document.activeElement = null;
  t.mock.timers.reset(); close();
});
