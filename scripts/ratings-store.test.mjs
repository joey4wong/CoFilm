import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRatings, mergeRatings, ratingDue } from './ratings-store.mjs';
test('a missing file starts empty, an unreadable one stops the job',()=>{
  assert.deepEqual(parseRatings(null).items,{});
  for(const bad of ['','broken','[]','{"items":[]}'])assert.throws(()=>parseRatings(bad),/refusing to overwrite/);
});
test('refreshed films replace their record; all others and the manual lists survive',()=>{
  const prev=parseRatings(JSON.stringify({items:{tt1:{t:1},tt2:{t:1}},overrides:{erotic:['tt2'],notErotic:[]}}));
  const next=mergeRatings(prev,{tt1:{t:2}},'now');
  assert.deepEqual(next.items,{tt1:{t:2},tt2:{t:1}});assert.deepEqual(next.overrides.erotic,['tt2']);assert.equal(next.updated,'now');
  assert.throws(()=>mergeRatings(prev,null),/Invalid/);
});
test('new films at once, incomplete recent ones twice a day, recent daily, older weekly',()=>{
  const now=Date.parse('2026-12-25T12:00:00Z'),H=36e5,full={imdb:{v:'7'},rt:{v:'80%'},db:{v:'7.1',status:'rated'}};
  assert.equal(ratingDue(undefined,2026,now),true);assert.equal(ratingDue({imdb:{v:'7'}},1980,now),true);   // never stamped
  const at=(h,rec=full)=>({...rec,t:now-h*H});
  assert.equal(ratingDue(at(13),2026,now),false);assert.equal(ratingDue(at(24),2026,now),true);
  assert.equal(ratingDue(at(6,{imdb:{v:'7'}}),2026,now),false);assert.equal(ratingDue(at(12,{imdb:{v:'7'}}),2026,now),true);
  assert.equal(ratingDue(at(48),1980,now),false);assert.equal(ratingDue(at(168),1980,now),true);
});
