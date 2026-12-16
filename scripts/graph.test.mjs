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
    assert.match(url, /%40microsoft\.graph\.downloadUrl/);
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
