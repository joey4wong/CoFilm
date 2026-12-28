import test from 'node:test';
import assert from 'node:assert/strict';
import { letterboxdRecord, createLetterboxd } from '../lib/letterboxd.mjs';
import { createKeys } from '../lib/keys.mjs';
const film = (value, extra = {}) => ({ ratings: [{ source: 'imdb', value: 6.5, score: 65 }, { source: 'letterboxd', value, ...extra }] });
const settle = () => new Promise(r => setTimeout(r, 5));
function setup({ key = 'k1', status = 200, body = film(3.4, { score: 68, url: '/film/antichrist/' }) } = {}) {
  const s = { calls: [], cache: new Map(), files: key === null ? {} : { 'keys.json': { data: { v: 1, mdblist: key, other: 'x' }, etag: 'e1' } }, time: 1e12, status, body, done: 0 };
  s.lb = createLetterboxd({
    keys: createKeys({ readApp: async n => s.files[n] || null, writeApp: async (n, data) => (s.files[n] = { data, etag: 'e2' }) }),
    cache: { get: k => s.cache.get(k) || null, set: (k, v) => s.cache.set(k, v) }, now: () => s.time,
    request: async url => { s.calls.push(url); return { ok: s.status === 200, status: s.status, json: async () => s.body }; },
  });
  s.of = () => s.lb.of('tt0870984', () => s.done++);
  return s;
}
test('Letterboxd rating is out of five, with the film page', () => {
  assert.deepEqual(letterboxdRecord(film(3.4, { url: '/film/antichrist/' })), { v: '3.4', u: 'https://letterboxd.com/film/antichrist/' });
  assert.deepEqual(letterboxdRecord(film(4, { url: 'https://letterboxd.com/film/x-2009/' })), { v: '4.0', u: 'https://letterboxd.com/film/x-2009/' });
  assert.equal(letterboxdRecord(film(6.8, { score: 68 })).v, '3.4');
});
test('no rating and foreign links are never shown', () => {
  for (const j of [film(null), film(0), {}, null, { ratings: 'x' }]) assert.equal(letterboxdRecord(j).v, null);
  assert.equal(letterboxdRecord(film(3, { url: 'javascript:alert(1)' })).u, null);
  assert.equal(letterboxdRecord(film(3, { url: 'https://evil.example/film/x/' })).u, null);
});
test('one request per film, then a week from the device', async () => {
  const s = setup(); assert.equal(s.of(), null); assert.equal(s.of(), null); await settle();
  assert.equal(s.calls.length, 1); assert.equal(s.done, 1); assert.equal(s.of().v, '3.4');
  s.time += 6 * 864e5; assert.equal(s.of().v, '3.4');
  s.time += 2 * 864e5; assert.equal(s.of(), null); await settle(); assert.equal(s.calls.length, 2);
});
test('without a key nothing is asked', async () => {
  const s = setup({ key: null }); s.of(); await settle(); s.of(); await settle();
  assert.equal(s.calls.length, 0); assert.equal(s.done, 0);
});
test('a film MDBList does not know is remembered; a spent quota stops every request', async () => {
  const a = setup({ status: 404 }); a.of(); await settle(); assert.equal(a.of().v, null); assert.equal(a.calls.length, 1);
  const b = setup({ status: 429 }); b.of(); await settle(); b.lb.of('tt0083658'); await settle(); assert.equal(b.calls.length, 1); assert.equal(b.cache.size, 0);
});
test('a key is checked before it is saved, and never kept in the browser', async () => {
  const s = setup({ key: null, status: 401 });
  await assert.rejects(s.lb.saveKey('bad'), /did not accept/); assert.equal(s.files['keys.json'], undefined);
  s.status = 200; await s.lb.saveKey(' good '); assert.equal(s.files['keys.json'].data.mdblist, 'good');
  s.of(); await settle(); assert.equal(s.of().v, '3.4'); assert.doesNotMatch(JSON.stringify([...s.cache]), /good/);
});
test('removing the key keeps whatever else is in the file', async () => {
  const s = setup(); await s.lb.saveKey(''); assert.deepEqual(s.files['keys.json'].data, { v: 1, mdblist: '', other: 'x' });
});
