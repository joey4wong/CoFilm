import test from 'node:test';
import assert from 'node:assert/strict';
import { createKeys, syncTmdbKey, saveTmdbKey } from '../lib/keys.mjs';
function drive(data) {
  const d = { file: data ? { data, etag: 1 } : null, reads: 0, writes: 0 };
  d.readApp = async () => { d.reads++; return d.file && { ...d.file }; };
  d.writeApp = async (n, next, etag) => { if (d.file && etag !== d.file.etag) return null; d.writes++; return (d.file = { data: next, etag: (d.file?.etag || 0) + 1 }); };
  return d;
}
const device = (key = null) => ({ key, get() { return this.key; }, set(k) { this.key = k || null; } });
const answer = status => async () => ({ status, ok: status === 200 });
test('the key already on this device is uploaded once, next to the other key', async () => {
  const d = drive({ v: 1, mdblist: 'm' }), keys = createKeys(d), mine = device('t');
  assert.equal(await syncTmdbKey(keys, mine), false); await syncTmdbKey(keys, mine);
  assert.deepEqual(d.file.data, { v: 1, mdblist: 'm', tmdb: 't' }); assert.equal(d.writes, 1); assert.equal(d.reads, 1);
});
test('a new device gets the saved key; a removed key disappears everywhere', async () => {
  const fresh = device(); assert.equal(await syncTmdbKey(createKeys(drive({ tmdb: 't' })), fresh), true); assert.equal(fresh.key, 't');
  const old = device('t'); assert.equal(await syncTmdbKey(createKeys(drive({ tmdb: '' })), old), true); assert.equal(old.key, null);
  const none = drive(null); assert.equal(await syncTmdbKey(createKeys(none), device()), false); assert.equal(none.writes, 0);
});
test('when OneDrive cannot be read, the key on this device stays', async () => {
  const mine = device('t'); await assert.rejects(syncTmdbKey(createKeys({ readApp: async () => { throw Error('offline'); } }), mine)); assert.equal(mine.key, 't');
});
test('two devices saving at once keep both changes', async () => {
  const d = drive({ v: 1 }), a = createKeys(d), b = createKeys(d); await a.read(); await b.read();
  await a.save({ tmdb: 't' }); await b.save({ mdblist: 'm' }); assert.deepEqual(d.file.data, { v: 1, tmdb: 't', mdblist: 'm' });
});
test('a refused TMDB key changes nothing; an unchanged one is not checked again', async () => {
  const d = drive({ v: 1, tmdb: 't' }), keys = createKeys(d), mine = device('t');
  await assert.rejects(saveTmdbKey('bad', keys, mine, answer(401)), /did not accept/); assert.equal(mine.key, 't'); assert.equal(d.writes, 0);
  await saveTmdbKey('t', keys, mine, () => { throw Error('asked'); });
  await saveTmdbKey(' new ', keys, mine, answer(200)); assert.equal(mine.key, 'new'); assert.equal(d.file.data.tmdb, 'new');
  await saveTmdbKey('', keys, mine, () => { throw Error('asked'); }); assert.equal(mine.key, null); assert.equal(d.file.data.tmdb, '');
});
test('saving an empty field that was never filled does not remove the key other devices still hold', async () => {
  const d = drive({ v: 1, mdblist: 'm' }); await saveTmdbKey('', createKeys(d), device(), answer(200)); assert.equal(d.writes, 0);
});
