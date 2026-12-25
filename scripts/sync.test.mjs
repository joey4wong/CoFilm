import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeState, sameState, pruneState, createSync, libraryRecord, staleRecords } from '../lib/sync.mjs';
import { videoHeight, byQuality, imdbIdIn, filterMovieFacts, moviesFlowActive } from '../lib/catalog.mjs';
import { createGraph } from '../lib/graph.mjs';
// One shared remote file with ETags, and any number of devices.
function cloud(data=null){let etag=data?1:0;const c={data,writes:0,read:async(n,known)=>c.data?(known?.etag===String(etag)?known:{data:structuredClone(c.data),etag:String(etag)}):null,
  write:async(n,d,tag)=>{if(c.before){const f=c.before;c.before=null;await f()}if((tag??'0')!==String(etag))return null;c.data=structuredClone(d);c.writes++;etag++;return{data:structuredClone(d),etag:String(etag)}},put:d=>{c.data=d;etag++}};return c}
function device(c,initial={}){const d={state:mergeState(initial)};d.sync=createSync({store:c,read:()=>d.state,apply:m=>{d.state=mergeState(d.state,m)}});return d}
test('the newest entry wins and a tombstone beats an older value',()=>{
  const m=mergeState({pos:{a:{t:10,at:5},b:{t:1,at:1}}},{pos:{a:{t:20,at:9},b:{x:1,at:2}},seen:{k:{on:true,at:1}}});
  assert.equal(m.pos.a.t,20);assert.equal(m.pos.b.x,1);assert.equal(m.seen.k.on,true);
  assert.ok(sameState({pos:{a:{t:1,at:1}}},{pos:{a:{at:1,t:1}}}));
  assert.deepEqual(mergeState({pos:{bad:5}},null).pos,{});
});
test('two devices end up with the same state',async()=>{
  const c=cloud(),a=device(c,{pos:{f:{t:100,d:200,at:1}}}),b=device(c,{seen:{m:{on:true,at:2}}});
  await a.sync.sync();await b.sync.sync();await a.sync.sync();
  assert.ok(sameState(a.state,b.state));assert.equal(b.state.pos.f.t,100);assert.equal(a.state.seen.m.on,true);
  const w=c.writes;await a.sync.sync();await b.sync.sync();assert.equal(c.writes,w);                       // nothing new: no write
});
test('losing a write race re-reads and merges instead of overwriting',async()=>{
  const c=cloud({v:1,pos:{},subd:{},seen:{},fix:{}}),a=device(c,{seen:{mine:{on:true,at:1}}});
  c.before=async()=>c.put(mergeState({seen:{theirs:{on:true,at:1}}}));
  await a.sync.sync();assert.deepEqual(Object.keys(c.data.seen).sort(),['mine','theirs']);
});
test('an unexpected remote file is left alone',async()=>{const c=cloud({hello:1}),a=device(c,{seen:{m:{on:true,at:1}}});await assert.rejects(a.sync.sync(),/left untouched/);assert.deepEqual(c.data,{hello:1});});
test('flush writes once the remote is known, never before',async()=>{
  const c=cloud(),a=device(c,{seen:{m:{on:true,at:1}}});await a.sync.flush();assert.equal(c.writes,0);
  await a.sync.sync();a.state=mergeState(a.state,{seen:{n:{on:true,at:2}}});await a.sync.flush();assert.equal(c.data.seen.n.on,true);
});
test('a later request never postpones an earlier save',()=>{
  const set=[],timers={setTimeout:(f,ms)=>{set.push(ms);return set.length},clearTimeout:()=>{}},s=createSync({store:cloud(),read:()=>({}),apply:()=>{},timers});
  s.touch(60000);s.touch(1500);s.touch(60000);assert.deepEqual(set,[60000,1500]);
});
test('positions of files gone for 60 days are dropped; watched marks stay',()=>{
  const now=100*864e5,s=pruneState({pos:{old:{t:1,at:1},live:{t:1,at:1},fresh:{t:1,at:now}},seen:{gone:{on:true,at:1}}},id=>id==='live',now);
  assert.deepEqual(Object.keys(s.pos).sort(),['fresh','live']);assert.equal(s.seen.gone.on,true);
});
test('app folder files: 404 is empty, unchanged files are not downloaded, a changed ETag returns null',async()=>{
  const log=[];let status=200;
  const g=createGraph(async()=>'tok',async(u,o)=>{log.push([o.method||'GET',u,o.headers]);
    if(u==='https://dl.example/x')return{ok:true,status:200,json:async()=>({v:1})};
    if(o.method==='PUT')return{ok:status===200,status,json:async()=>({eTag:'e2'})};
    return u.includes('missing')?{ok:false,status:404}:{ok:true,status:200,json:async()=>({eTag:'e1','@microsoft.graph.downloadUrl':'https://dl.example/x'})}});
  assert.equal(await g.readApp('missing.json'),null);
  const f=await g.readApp('state.json');assert.deepEqual(f,{data:{v:1},etag:'e1'});assert.equal(log.at(-1)[2],undefined);   // no token sent to the download host
  const n=log.length;assert.equal(await g.readApp('state.json',f),f);assert.equal(log.length,n+1);
  assert.equal((await g.writeApp('state.json',{v:1},'e1')).etag,'e2');assert.equal(log.at(-1)[2]['If-Match'],'e1');assert.match(log.at(-1)[1],/special\/approot:\/state\.json:\/content$/);
  status=412;assert.equal(await g.writeApp('state.json',{v:1},'e1'),null);
});
test('ratings list: Chinese aliases are kept, and a device without a TMDB key only adds films',()=>{
  const it={key:'movie:a|2020',parsed:{title:'A',year:2020},meta:{id:'tt1234567',name:'A',year:'2020'}};
  const rec=libraryRecord(it,{original_title:'Ä',translations:{translations:[{iso_639_1:'zh',data:{title:'甲'}},{iso_639_1:'fr',data:{title:'B'}}]},alternative_titles:{titles:[{iso_3166_1:'HK',title:'乙'}]},keywords:{keywords:[{name:'Erotica'}]}});
  assert.deepEqual(rec.aliases,['甲','乙']);assert.deepEqual(rec.kw,['erotica']);
  assert.equal(staleRecords([it],{},false).length,1);assert.equal(staleRecords([it],{[it.key]:{id:'tt9'}},false).length,0);assert.equal(staleRecords([it],{[it.key]:{id:'tt9'}},true).length,1);assert.equal(staleRecords([it],{[it.key]:rec},true).length,0);
});
test('versions: the best picture leads and an explicit resolution beats "4K scan"',()=>{
  assert.equal(videoHeight({name:'The.Devils.1971.35mm.4K.Scan.1080P.mkv'}),1080);assert.equal(videoHeight({name:'Clue.1985.UHD.mkv'}),2160);assert.equal(videoHeight({name:'x.mkv',video:{width:1920}}),1080);
  assert.deepEqual([{name:'a.1080p.mkv',size:9},{name:'b.2160p.mkv',size:1},{name:'c.1080p.mkv',size:10}].sort(byQuality).map(f=>f.name[0]),['b','c','a']);
});
test('IMDb IDs are read from links and bare text only',()=>{
  assert.equal(imdbIdIn('https://www.imdb.com/title/tt0083658/?ref_=x'),'tt0083658');assert.equal(imdbIdIn(' TT38503727 '),'tt38503727');
  for(const bad of ['','blade runner','tt123','xtt0083658'])assert.equal(imdbIdIn(bad),'');
});
test('Unwatched is a filter that switches Movies to the grid',()=>{
  assert.equal(moviesFlowActive({unwatched:true}),true);assert.deepEqual(filterMovieFacts([{seen:true,id:1},{seen:false,id:2}],{unwatched:true}).map(f=>f.id),[2]);
});
