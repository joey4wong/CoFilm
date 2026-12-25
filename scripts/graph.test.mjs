import test from 'node:test';
import assert from 'node:assert/strict';
import { createGraph, GRAPH } from '../lib/graph.mjs';
const ok = val => ({ status: 200, ok: true, json: async () => val });
test('uses the owner’s Films folder, follows Graph pagination, and retains paths', async () => {
  const requests = [];
  const g = createGraph(async () => 'fake', async (url, opts) => {
    requests.push(url); assert.equal(opts.headers.Authorization, 'Bearer fake');
    if (url.includes('/root:/Films')) return ok({ id: 'root', folder: {} });
    if (url.endsWith('page2')) return ok({value:[{id:'3', file:{}}]});
    if (url.includes('/items/root/')) return ok({value:[{id:'f', name:'Sub', folder:{}}, {id:'2', file:{}}], '@odata.nextLink':GRAPH+'/page2'});
    if (url.includes('/items/f/')) return ok({value:[{id:'1', file:{}}]});
    throw Error(url);
  });
  assert.deepEqual((await g.listFilms()).map(x => [x.id, x.__path]), [['1',['Sub']],['2',[]],['3',[]]]);
  assert.ok(requests.every(x => !x.includes('/shares/')));
});
test('refreshes on a 401 and only returns an HTTPS download URL', async () => {
  const flags = [];
  const g = createGraph(async ({force}) => { flags.push(force); return 'fake'; }, async url => {
    assert.ok(url.endsWith("/items/item"));
    return flags.length === 1 ? {status:401,ok:false} : ok({'@microsoft.graph.downloadUrl':'https://files.example/movie'});
  });
  assert.equal(await g.download('item'), 'https://files.example/movie'); assert.deepEqual(flags,[false,true]);
});
test('will not send an account authorization token to a different origin', async () => {
  let requested = false;
  const g = createGraph(async () => 'fake', async () => { requested = true; });
  await assert.rejects(() => g.get('https://example.net/v1.0/page2'), /Unexpected Graph endpoint/);
  assert.equal(requested,false);
});
const busy = (status, after) => ({ status, ok: false, headers: new Headers(after ? { 'Retry-After': String(after) } : {}) });
function busyFixture(answers) {
  const waits = [], sent = [];
  const g = createGraph(async () => 'fake', async (url, init) => { sent.push(init); return answers.shift(); }, async ms => { waits.push(ms); });
  return { g, waits, sent };
}
test('a busy OneDrive is asked again after the time it names, or after 1, 2, 4 seconds', async () => {
  const f = busyFixture([busy(429, 7), busy(503), ok({ fine: true })]);
  assert.deepEqual(await f.g.get('/me'), { fine: true }); assert.deepEqual(f.waits, [7000, 2000]);
});
test('it gives up after three retries, and never waits longer than a viewer would', async () => {
  const f = busyFixture([1, 2, 3, 4, 5].map(() => busy(429)));
  await assert.rejects(f.g.get('/me'), e => e.status === 429 && /OneDrive is busy. Try again in a moment/.test(e.message)); assert.deepEqual(f.waits, [1000, 2000, 4000]);
  const long = busyFixture([busy(429, 300)]);
  await assert.rejects(long.g.get('/me'), /Try again in 5 minutes/); assert.deepEqual(long.waits, []);
});
test('errors that waiting cannot cure are not retried', async () => {
  const f = busyFixture([busy(404)]);
  await assert.rejects(f.g.get('/me'), e => e.status === 404 && e.message === 'OneDrive returned 404'); assert.deepEqual(f.waits, []);
});
test('saving waits its turn too, except the last save while the page closes', async () => {
  const f = busyFixture([busy(429, 2), ok({ eTag: 'b' })]);
  assert.equal((await f.g.writeApp('state.json', {}, 'a')).etag, 'b'); assert.deepEqual(f.waits, [2000]);
  const last = busyFixture([busy(429, 2)]);
  await assert.rejects(last.g.writeApp('state.json', {}, 'a', { keepalive: true })); assert.deepEqual(last.waits, []);
});
