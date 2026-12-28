import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { libraryMatches, lifeLine } from '../lib/catalog.mjs';
// The page and the helpers it is made of, as one text.
const source=['app','lib/player','lib/glass','lib/rails'].map(f=>fs.readFileSync(new URL('../'+f+(f==='app'?'.js':'.mjs'),import.meta.url),'utf8').replace(/^export /gm,'')).join('\n');
function fn(name,next,context) { const start=source.indexOf(name),end=source.indexOf(next,start); assert.ok(start>=0&&end>start); return vm.runInNewContext('('+source.slice(start,end).trim()+')',context); }
function libraryFixture(entry) {
  const calls={renders:0,lookups:0},state={items:[]};
  const context={state,LS:{get:()=>123},buildItems:()=>[{key:'movie:test|2000',parsed:{title:'Test'},files:[]}],cachedMetadata:()=>entry,render:()=>calls.renders++,findMeta:async()=>{calls.lookups++;return{id:'tt1'}},pool:async(arr,n,work)=>{for(const x of arr)await work(x)},scheduleRender:()=>{},applyErotic:()=>{}};
  return{calls,state,apply:fn('async function applyFiles(','async function load(',context)};
}
test('cached startup paints immediately without awaiting remote metadata',async()=>{const f=libraryFixture({entry:{ok:true,m:{id:'cached'}},fresh:false});await f.apply([],{refreshMetadata:false});assert.equal(f.calls.lookups,0);assert.equal(f.calls.renders,1);assert.equal(f.state.items[0].meta.id,'cached');});
test('fresh metadata is not processed for a second time after OneDrive refresh',async()=>{const f=libraryFixture({entry:{ok:true,m:{id:'cached'}},fresh:true});await f.apply([]);assert.equal(f.calls.lookups,0);assert.equal(f.calls.renders,1);});
test('stale metadata still refreshes with the existing worker pool',async()=>{const f=libraryFixture({entry:{ok:true,m:{id:'cached'}},fresh:false});await f.apply([]);assert.equal(f.calls.lookups,1);assert.equal(f.state.items[0].meta.id,'tt1');});
test('player engine loads only on viewing intent (PLAY, a film page, a touch on PLAY), never at startup',()=>{
  const calls=[...source.matchAll(/(?<!function )loadPlayerLib\(/g)].length, warms=[...source.matchAll(/(?<!function )warmPlayer\(/g)].map(m=>source.slice(Math.max(0,m.index-160),m.index));
  assert.equal(calls,2); assert.match(source,/const lib = loadPlayerLib\(\)/);                       // play() + warmPlayer()
  assert.equal(warms.length,2); assert.ok(warms.some(c=>c.includes("r.name === 'detail'"))); assert.ok(warms.some(c=>c.includes("addEventListener('pointerdown'")));
  assert.match(source,/function warmPlayer\(\) \{\n  if \(navigator\.connection\?\.saveData\) return;/);  // respects data saver
  assert.doesNotMatch(source,/requestIdleCallback/);
});
test('a pending carousel destination survives repeated renders',()=>{const start=source.indexOf('function posterRailIndex('),end=source.indexOf('function fitPosterRail(',start),f=vm.runInNewContext('('+source.slice(start,end).trim()+')',{getComputedStyle:()=>({gap:'20px'})});const list={firstElementChild:{getBoundingClientRect:()=>({width:160})},scrollLeft:0,dataset:{railRestoreIndex:'13'}};assert.equal(f(list),13);delete list.dataset.railRestoreIndex;list.dataset.railTargetIndex='7';assert.equal(f(list),7);});
function ratingFixture() {const legacyImdbRatings=new Map(),state={ratings:{}},calls={fetch:0};const context={legacyImdbRatings,state,META:'https://example.invalid',fetch:async()=>{calls.fetch++;return{ok:true,json:async()=>({meta:{imdbRating:'7.2'}})}},location:{hash:''},enc:encodeURIComponent,scheduleRender:()=>{},inHero:()=>false,console};return{context,calls,f:fn('function imdbRatingOf(','function ratingsHtml(',context)};}
test('a TMDB fallback never appears under the IMDb logo',()=>{const{f,calls}=ratingFixture();const it={meta:{id:'tt1',rating:'8.9',imdbRating:null},parsed:{kind:'movie'}};assert.equal(f(it,{}),null);assert.equal(f(it,{imdb:{v:'6.1'}}),'6.1');assert.equal(calls.fetch,0);});
test('legacy metadata supplements only the actual IMDb source, once',async()=>{const{f,calls,context}=ratingFixture(),it={key:'test',meta:{id:'tt1',rating:'8.9'},parsed:{kind:'movie'}};assert.equal(f(it,{}),null);for(let i=0;i<5;i++)await Promise.resolve();assert.equal(f(it,{}),'7.2');assert.equal(calls.fetch,1);assert.equal(context.legacyImdbRatings.get('tt1'),'7.2');});

function fnMany(names,context){const code=names.map(n=>{const s=source.indexOf('function '+n+'(');const e=source.indexOf('\n}\n',s)+2;return source.slice(s,e)}).join('\n');return vm.runInNewContext('(()=>{'+code+';return {'+names.join(',')+'}})()',context)}
test('rail positions are remembered when the page redraws',()=>{
  assert.match(source,/railIndex = keepScroll \? new Map\(\[\.\.\.document\.querySelectorAll\(railSections\)\]/);
  assert.doesNotMatch(source,/id="related-list"/);
});

test('Genres lives in the Movies toolbar; the nav has no Genres tab and old links are redirected',()=>{
  const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
  assert.doesNotMatch(html,/data-route="genres"/);assert.match(source,/movieChoice\('genre', 'Genre'/);
  assert.match(source,/startsWith\('#\/genres'\)/);assert.match(source,/history\.replaceState\(null, '', location\.pathname \+ location\.search \+ '#\/movies'\)/);
  assert.doesNotMatch(source,/function viewGenres/);
});

test('the genre list shows plain names in A to Z order, without counts',()=>{
  assert.match(source,/genres\.map\(g => \[g, g\]\)/);assert.doesNotMatch(source,/g \+ ' \\u00b7 ' \+ n/);assert.match(source,/localeCompare\(y\)\);   \/\/ A to Z, no counts/);
});

test('player header never uses the frosted overlay layer',()=>{
  const css=fs.readFileSync(new URL('../style.css',import.meta.url),'utf8');
  assert.match(css,/#player::before\{display:none\}/);
  assert.match(css,/\.ptop\{position:absolute/);assert.match(css,/#player\.idle \.ptop\{opacity:0\}/);
  const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');assert.match(html,/id="pclose" class="pclose lg"[^>]*aria-label="Close player"/);assert.doesNotMatch(html,/Close<\/button>/);
});

test('the player close button uses the shared Liquid Glass lens',()=>{
  const css=fs.readFileSync(new URL('../style.css',import.meta.url),'utf8');
  assert.match(css,/#player \.pclose\.lg,#trailer \.pclose\.lg\{background:rgba\(255,255,255,\.1\)!important;box-shadow:/);
  assert.doesNotMatch(css,/\.pclose[^{]*\{[^}]*backdrop-filter/);                                          // the lens comes from .lg, not a private blur
  assert.match(source,/wakePlayerBar\(\); requestAnimationFrame\(applyGlass\)/);
});

test('player controls and menus get the shared glass lens, watched without per-frame work',()=>{
  for(const c of ['.movi-play-pause','.movi-controls-right','.movi-volume-container','.movi-time','.movi-center-play-pause'])assert.ok(source.includes(c),c);
  for(const c of ['.movi-settings-menu','.movi-subtitle-track-menu','.movi-audio-track-menu','.movi-speed-menu','.movi-quality-menu','.movi-context-menu'])assert.ok(source.includes(c),c);
  assert.match(source,/attributeFilter: \['class', 'hidden'\]/);assert.doesNotMatch(source,/attributeFilter: \[[^\]]*'style'/);
  assert.match(source,/wrap\.prepend\(player\);\n  watchPlayerGlass\(player\);/);assert.match(source,/unwatchPlayerGlass\(\);/);
  assert.match(source,/glassPlayerControls\(activeFilters\);/);           // player lenses are kept alive by the shared cache cleanup
});
test('a player control only gets its lens rewritten when its size actually changes',()=>{
  const writes=[];const mk=(w,h)=>({offsetWidth:w,offsetHeight:h,style:{setProperty:(k,v)=>writes.push(k+'='+v)}});
  const els=[mk(162,42)];const root={getElementById:()=>({}),querySelectorAll:sel=>sel.includes('play-pause')?els:[]};
  const ctx={glassPlayer:{shadowRoot:root},GLASS_ON:true,document:{},getComputedStyle:()=>({borderTopLeftRadius:'21px'}),glassFilter:(W,H,R)=>`lg-${W}x${H}-${R}`,playerGlassMO:null,playerGlassRO:null,playerGlassValue:new WeakMap(),
    PLAYER_GLASS_CHROME:'.movi-play-pause',PLAYER_GLASS_PANELS:'.none',PLAYER_GLASS_CSS:''};
  const {glassPlayerControls}=fnMany(['lensFor','glassPlayerControls'],ctx);
  glassPlayerControls(new Set());assert.equal(writes.length,2);assert.match(writes[0],/url\(#lg-162x42-21\) blur\(\.6px\)/);
  glassPlayerControls(new Set());assert.equal(writes.length,2);                    // unchanged size: no rewrite
  els[0].offsetWidth=200;glassPlayerControls(new Set());assert.equal(writes.length,4);assert.match(writes[2],/lg-200x42-21/);
  els[0].offsetWidth=0;const active=new Set();glassPlayerControls(active);assert.equal(active.size,0);   // hidden controls are skipped
});

test('player control groups use the corner glint rim, not a uniform white outline',()=>{
  const css=source.slice(source.indexOf('const PLAYER_GLASS_CSS'),source.indexOf('const playerGlassValue'));
  assert.doesNotMatch(css,/inset 0 0 0 \.5px rgba\(255,255,255,\.18\),inset 0 1px 0 rgba\(255,255,255,\.3\),inset 0 -12px/);
  assert.match(css,/::after\{content:"";position:absolute;inset:0;border-radius:inherit;padding:1px/);
  assert.match(css,/linear-gradient\(140deg,rgba\(255,255,255,\.7\) 0%/);   // identical to the site's .lg rim
});

test('the site has one look: nothing of the light theme or the old ring is left',()=>{
  const css=fs.readFileSync(new URL('../style.css',import.meta.url),'utf8'),html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
  for(const t of [css,html,source])assert.doesNotMatch(t,/data-theme|themeLock|cofilmthemechange|LightArtwork|galaxy/i);
  assert.match(css,/:root\{[^}]*color-scheme:dark/);
});

test('trailer opens in a window with a safe YouTube embed, and closing removes it',()=>{
  const frame={innerHTML:''},close={focus:()=>{}},box={hidden:true,querySelector:s=>s==='.trailer-frame'?frame:close};
  const ret={focused:false,focus(){this.focused=true}};const body={style:{overflow:''}};
  const ctx={$:()=>box,esc:s=>String(s).replace(/"/g,'&quot;'),document:{body,activeElement:ret},requestAnimationFrame:f=>f(),applyGlass:()=>{},trailerReturnFocus:null};
  const {openTrailer,closeTrailer}=fnMany(['openTrailer','closeTrailer'],ctx);
  assert.equal(openTrailer('P8xLgg-MNKw','Troy'),true);assert.equal(box.hidden,false);assert.equal(body.style.overflow,'hidden');
  assert.match(frame.innerHTML,/youtube-nocookie\.com\/embed\/P8xLgg-MNKw\?autoplay=1/);assert.match(frame.innerHTML,/referrerpolicy="strict-origin-when-cross-origin"/);assert.match(frame.innerHTML,/allowfullscreen/);
  assert.equal(closeTrailer(),true);assert.equal(frame.innerHTML,'');assert.equal(box.hidden,true);assert.equal(body.style.overflow,'');assert.equal(ret.focused,true);
  assert.equal(closeTrailer(),false);
  assert.equal(openTrailer('bad"key><script>',''),false);assert.equal(box.hidden,true);
});
test('trailer wiring: Cmd/Ctrl-click keeps YouTube, Escape and navigation close it',()=>{
  assert.match(source,/data-trailer="\$\{esc\(tr\.key\)\}"/);assert.match(source,/!e\.metaKey && !e\.ctrlKey && !e\.shiftKey && !e\.altKey && e\.button === 0/);
  assert.match(source,/if \(e\.key !== 'Escape'\) return;\n  if \(closeTrailer\(\)\) return;/);assert.match(source,/function render\(\) \{[\s\S]*?closeTrailer\(\);/);
  const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');assert.match(html,/id="trailer" class="trailer-modal" role="dialog" aria-modal="true"/);
});
test('home and film pages take the film colours like the reference: one blurred layer, long fade, no solid bottom',()=>{
  const css=fs.readFileSync(new URL('../style.css',import.meta.url),'utf8');
  assert.match(css,/\.film-tint body\{background:transparent\}/);
  assert.match(css,/\.film-tint #ambient \.amb\{transform:translate\(-44%,-44%\) scale\(4\.88\);filter:blur\(31px\) saturate\(\.96\)/);
  assert.match(css,/\.film-tint :is\(\.detail \.bg,\.hero \.slide \.bg\)\{-webkit-mask-image:linear-gradient\(to bottom,#000 0,#000 44%,rgba\(0,0,0,\.72\) 68%,transparent 94%\)/);
  assert.doesNotMatch(css,/page-detail/);
  assert.match(source,/const tinted = r\.name === 'detail' \|\| r\.name === 'home'/);
});

test('cast cards link to the person page when the TMDB person id is known; credits cache is v3',()=>{
  assert.match(source,/href=\"#\/person\/\$\{p\.i\}\"/);assert.match(source,/c\?\.v === 3 && Date\.now\(\)/);assert.doesNotMatch(source,/v: 2, cast/);
  assert.match(source,/\{ i: p\.id, n: p\.name, r: p\.character/);assert.match(source,/\{ i: p\.id, n: p\.name, r: 'Director'/);
});
test('person route, tinted look, remembered scroll, and cache clearing are wired in',()=>{
  assert.match(source,/startsWith\('\/person\/'\)\) return \{ name: 'person'/);assert.match(source,/else if \(r\.name === 'person'\) html = viewPerson\(r\.arg\)/);
  assert.match(source,/r\.name === 'detail' \|\| r\.name === 'home' \|\| r\.name === 'person'/);assert.match(source,/cameFromPerson/);assert.match(source,/tmdbc\|tmdbp\|tmdbt/);
});
function personPageFixture(over={}) {
  const store={},shown={bg:null};
  const ctx={LS:{get:k=>k==='tmdb:key'?(over.noKey?null:'key'):(store[k]??null)},personOf:id=>over.person??null,personFailed:new Set(over.failed||[]),bioOpen:new Set(over.open||[]),state:{items:over.items||[]},
    esc:s=>String(s),yearOf:it=>String(it.year||''),card:(it,o)=>'<card '+it.key+' '+o.caption+'>',bgOf:it=>'bg-'+it.key,setAmbient:u=>{shown.bg=u},castPlaceholder:n=>'<placeholder '+n+'>',
    libraryMatches,lifeLine,tmdbKey:()=>over.noKey?null:'key',itemOf:k=>(over.items||[]).find(it=>it.key===k)};
  return{ctx,shown,view:fnMany(['viewPerson'],ctx).viewPerson};
}
test('person page: bio, library films with their role, and graceful empty states',()=>{
  const items=[{key:'movie:queen|2017',year:2016,parsed:{kind:'movie'},meta:{tmdbId:402637}},{key:'movie:other|2000',year:2000,parsed:{kind:'movie'},meta:{tmdbId:1}}];
  const person={v:1,name:'Silke Bodenbender',bio:'Short bio.',birth:'1974-01-12',place:'Bonn',photo:'/a.jpg',cast:[['movie',402637,'Inga']],crew:[]};
  const f=personPageFixture({person,items});const html=f.view('123');
  assert.match(html,/Silke Bodenbender/);assert.match(html,/Born January 12, 1974/);assert.match(html,/Short bio\./);assert.match(html,/<card movie:queen\|2017 2016 \u00b7 Inga>/);assert.doesNotMatch(html,/movie:other/);assert.equal(f.shown.bg,'bg-movie:queen|2017');
  assert.doesNotMatch(html,/bio-toggle/);                                                   // short bio: no Read more
  const none=personPageFixture({person:{...person,bio:'',cast:[]},items}).view('123');assert.doesNotMatch(html.replace(/Short bio\./,''),/person-bio.*undefined/);assert.doesNotMatch(none,/person-bio/);assert.match(none,/None of this person/);   // no bio: section omitted
});
test('person page: long bios collapse with Read more, bad ids and missing key are handled',()=>{
  const long={v:1,name:'A',bio:'x'.repeat(800),birth:'',place:'',photo:'',cast:[],crew:[]};
  const closed=personPageFixture({person:long}).view('5'),open=personPageFixture({person:long,open:['5']}).view('5');
  assert.match(closed,/person-bio clamped/);assert.match(closed,/Read more/);assert.match(open,/Show less/);assert.doesNotMatch(open,/clamped/);
  assert.match(personPageFixture().view('abc'),/Person not found/);
  assert.match(personPageFixture({noKey:true}).view('5'),/Add a TMDB key/);
  assert.match(personPageFixture({failed:['5']}).view('5'),/Try again/);
  assert.match(personPageFixture().view('5'),/Loading/);
});

function ambientFixture() {
  const mk=()=>({cls:new Set(),style:{},classList:{add(c){this.s.add(c)},remove(c){this.s.delete(c)},s:null}});
  const layers=[mk(),mk()];layers.forEach(l=>{l.classList.s=l.cls});
  const timers=[],decodes=[];
  const ctx={$:()=>({querySelectorAll:()=>layers}),Image:function(){this.decode=()=>new Promise(r=>decodes.push(r))},setTimeout:(f)=>{timers.push(f)},ambientFront:0,ambientSrc:'',ambientToken:0};
  const api=fnMany(['setAmbient'],Object.assign(ctx,{ambientSource:s=>s?String(s).replace(/\/t\/p\/(?:w\d+|original)\//,'/t/p/w300/'):''}));
  return{layers,timers,decodes,setAmbient:api.setAmbient};
}
test('ambient layer: small image, decoded before it fades in, cross-fades by opacity, newest request wins',async()=>{
  const f=ambientFixture();
  f.setAmbient('https://image.tmdb.org/t/p/w1280/abc.jpg');assert.equal(f.layers[0].cls.size+f.layers[1].cls.size,0);   // nothing visible until decoded
  f.decodes[0]();await Promise.resolve();await Promise.resolve();
  assert.match(f.layers[1].style.backgroundImage,/\/t\/p\/w300\/abc\.jpg/);assert.ok(f.layers[1].cls.has('on'));
  f.setAmbient('https://image.tmdb.org/t/p/w1280/def.jpg');f.setAmbient('https://image.tmdb.org/t/p/w1280/ghi.jpg');   // two quick changes
  f.decodes[1]();f.decodes[2]();await Promise.resolve();await Promise.resolve();
  assert.match(f.layers[0].style.backgroundImage,/ghi\.jpg/);assert.doesNotMatch(f.layers[0].style.backgroundImage,/def\.jpg/);   // the superseded image never shows
  f.setAmbient('https://image.tmdb.org/t/p/w1280/ghi.jpg');assert.equal(f.decodes.length,3);                                    // same image: no work
  f.setAmbient('');assert.equal(f.layers[0].cls.size+f.layers[1].cls.size,0);
});
test('ambient layer is built at a quarter size and fades by opacity only',()=>{
  const css=fs.readFileSync(new URL('../style.css',import.meta.url),'utf8');
  assert.match(css,/#ambient \.amb\{[^}]*width:25%;height:25%[^}]*transition:opacity \.9s ease;will-change:opacity/);
  assert.doesNotMatch(css,/#ambient\{[^}]*transition:background-image/);assert.doesNotMatch(css,/\.film-tint #ambient\{[^}]*filter/);
  assert.match(fs.readFileSync(new URL('../index.html',import.meta.url),'utf8'),/<div id="ambient" aria-hidden="true"><div class="amb"><\/div><div class="amb"><\/div><\/div>/);
});

test('hero: the next picture is decoded before the slide changes; the newest request wins; slow decodes do not stall',async()=>{
  const applied=[],decodes=new Map(),timers=[];
  const ctx={hero:{list:[{},{},{}],idx:0},heroSwitch:0,decodedImages:new Map(),slideImage:i=>'img'+i,decodeImage:u=>new Promise(r=>decodes.set(u,r)),applySlide:i=>applied.push(i),setTimeout:(f,ms)=>{timers.push({f,ms});return timers.length}};
  const {showSlide}=fnMany(['showSlide'],ctx);
  showSlide(1);assert.equal(ctx.hero.idx,1);assert.deepEqual(applied,[]);                 // not shown until decoded
  const flush=()=>new Promise(r=>setImmediate(r));decodes.get('img1')();await flush();assert.deepEqual(applied,[1]);
  showSlide(2);showSlide(0);decodes.get('img2')();decodes.get('img0')();await flush();assert.deepEqual(applied,[1,0]);   // slide 2 was superseded
  showSlide(5);assert.equal(ctx.hero.idx,2);                                              // wraps around
  assert.equal(timers.at(-1).ms,700);                                                      // never waits more than 0.7 s for a decode
});
test('decodeImage decodes each hero picture once and tolerates failures',async()=>{
  let made=0;const ctx={decodedImages:new Map(),Image:function(){made++;this.decode=()=>Promise.reject(new Error('bad'))}};
  const {decodeImage}=fnMany(['decodeImage'],ctx);
  await decodeImage('a');await decodeImage('a');assert.equal(made,1);await decodeImage('');assert.equal(made,1);
});
test('home warms the other hero pictures one by one',()=>{assert.match(source,/if \(r\.name === 'home'\) \{ startHero\(\); warmHero\(\);/);assert.match(source,/for \(let i = 0; i < hero\.list\.length; i\+\+\) await decodeImage\(slideImage\(i\)\)/);});

test('phones held upright: textless poster or poster fallback as the full wall, else the whole 16:9 backdrop',()=>{
  const css=fs.readFileSync(new URL('../style.css',import.meta.url),'utf8');
  const block=css.slice(css.indexOf('@media (max-width:820px) and (max-aspect-ratio:1/1){'));
  assert.match(block,/\.has-wall\{background-image:var\(--wall\)!important;background-size:cover/);
  assert.match(block,/:not\(\.art-tall\):not\(\.has-wall\)\{inset:0 0 auto 0;height:56\.25vw;background-size:100% auto/);
  assert.match(block,/\.detail:not\(:has\(> \.bg:is\(\.art-tall,\.has-wall\)\)\) \.dtop\{min-height:0/);
});
test('bestWall picks the best-rated textless portrait poster and ignores posters with text or too small',()=>{
  const {bestWall}=fnMany(['bestWall'],{});
  assert.equal(bestWall({posters:[{iso_639_1:'en',file_path:'/en.jpg',width:1000,height:1500,vote_average:9},{iso_639_1:null,file_path:'/a.jpg',width:1000,height:1500,vote_average:5.2},{iso_639_1:null,file_path:'/b.jpg',width:2000,height:3000,vote_average:5.6},{iso_639_1:null,file_path:'/tiny.jpg',width:300,height:450,vote_average:9}]}),'https://image.tmdb.org/t/p/w780/b.jpg');
  assert.equal(bestWall({posters:[{iso_639_1:'de',file_path:'/x.jpg',width:1000,height:1500}]}),'');
  assert.equal(bestWall({}),'');
});
test('walls are fetched only for phones held upright, cached 30 days, and cleared with the cache',()=>{
  assert.match(source,/if \(!key \|\| !phoneWallMedia\(\)\) return;/);
  assert.match(source,/include_image_language=null/);
  assert.match(source,/tmdbt\|tmdbw\):/);
  assert.match(source,/ensureArtwork\(\);\s*applyWalls\(\);\s*ensureWalls\(\);/);
});
test('artwork that is not landscape is flagged and shown whole on phones; landscape stays untouched',()=>{
  const els=[],mk=()=>{const cls=new Set();return{dataset:{art:JSON.stringify(['wide.jpg'])},style:{backgroundImage:'url("wide.jpg")'},classList:{add:c=>cls.add(c),remove:c=>cls.delete(c),toggle:(c,on)=>on?cls.add(c):cls.delete(c)},cls}};
  const sizes={'wide.jpg':[1280,720],'tall.jpg':[1280,1920]};
  const ctx={artChecked:new Map(),document:{querySelectorAll:()=>els},Image:function(){Object.defineProperty(this,'src',{set:u=>{this.naturalWidth=sizes[u][0];this.naturalHeight=sizes[u][1];setImmediate(()=>this.onload())}})}};
  const {ensureArtwork}=fnMany(['ensureArtwork'],ctx);
  const w=mk(),p=mk();p.dataset.art=JSON.stringify(['tall.jpg']);p.style.backgroundImage='url("tall.jpg")';els.push(w,p);ensureArtwork();
  return new Promise(r=>setTimeout(()=>{assert.equal(w.cls.has('art-tall'),false);assert.equal(p.cls.has('art-tall'),true);r()},20));
});

test('artIsPoster: the page picture is the poster only when both share the same TMDB file',()=>{
  const {artIsPoster}=fnMany(['tmdbPath','artIsPoster'],{bgOf:it=>it.meta.background});
  const I='https://image.tmdb.org/t/p/';
  assert.equal(artIsPoster({meta:{poster:I+'w500/p.jpg',background:I+'w1280/p.jpg'}}),true);      // no backdrop: poster reused
  assert.equal(artIsPoster({meta:{poster:I+'w500/p.jpg',background:I+'w1280/b.jpg'}}),false);     // real backdrop
  assert.equal(artIsPoster({meta:{poster:'',background:''}}),false);
});
test('a select is never focused from code on touch screens (iPhone opens its picker)',()=>{
  let focused=0;const sel={tagName:'SELECT',focus:()=>focused++},btn={tagName:'BUTTON',focus:()=>focused+=10};
  const mk=(el,touch)=>fnMany(['keepFocus'],{$:()=>el,window:{matchMedia:()=>({matches:touch})}}).keepFocus;
  mk(sel,true)('x');assert.equal(focused,0);mk(sel,false)('x');assert.equal(focused,1);mk(btn,true)('x');assert.equal(focused,11);
  assert.match(source,/LS\.del\('view:movies'\); render\(\); keepFocus\('\[data-movie-panel\]'\)/);
});

test('iPhone fullscreen keeps the film upright and inside the visible screen',()=>{
  const cls=new Set(['movi-pseudo-fs-rotate']);const el={classList:{remove:c=>cls.delete(c)}};
  const {keepFullscreenUpright}=fnMany(['keepFullscreenUpright'],{});keepFullscreenUpright(el);el.updatePseudoFsRotation();assert.equal(cls.has('movi-pseudo-fs-rotate'),false);
  assert.match(source,/keepFullscreenUpright\(player\);/);
  assert.match(source,/:host\(\.movi-pseudo-fullscreen\)\{height:100vh!important;height:100dvh!important;[^}]*transform:none!important/);
});

test('4K badges are soft champagne, not red, and never use backdrop-filter (nested glass froze iPhone search)',()=>{
  const css=fs.readFileSync(new URL('../style.css',import.meta.url),'utf8');
  assert.doesNotMatch(css,/#e0332f/);
  assert.match(css,/\.card \.q\{[^}]*color:#f1dfb6/);assert.match(css,/\.tag\{[^}]*color:#f1dfb6/);
  assert.doesNotMatch(css.match(/\.card \.q\{[^}]*\}/)[0],/backdrop-filter/);assert.doesNotMatch(css.match(/\.tag\{[^}]*\}/)[0],/backdrop-filter/);
  assert.match(css,/\.search-open :is\(#ambient,#view,#nav\)\{visibility:hidden!important\}/);assert.match(css,/\.search-open #search::before\{-webkit-backdrop-filter:none!important;backdrop-filter:none!important/);
});

test('search: touch screens go to the #/search page; mouse screens still open the layer, hero pauses while it is open',()=>{
  const cls=new Set(),log=[];const q={hidden:true,value:'',focus:o=>log.push('focus')};const search={hidden:true};
  const base=touch=>({$:s=>s==='#q'?q:search,document:{documentElement:{classList:{add:c=>cls.add(c),remove:c=>cls.delete(c)}},body:{style:{}}},renderSearch:()=>log.push('render'),requestAnimationFrame(){},fitSearchGrid(){},applyGlass(){},stopHero:()=>log.push('stop'),startHero:()=>log.push('start'),routeInfo:()=>({name:'home'}),searchOnPage:()=>touch,location:{hash:'#/'}});
  const mouse=base(false);const {openSearch,closeSearch}=fnMany(['openSearch','closeSearch'],mouse);
  openSearch();assert.equal(cls.has('search-open'),true);assert.deepEqual(log,['stop','focus','render']);
  closeSearch();assert.equal(cls.has('search-open'),false);assert.equal(log.at(-1),'start');
  log.length=0;const finger=base(true);const o2=fnMany(['openSearch'],finger).openSearch;o2();
  assert.equal(finger.location.hash,'#/search');assert.deepEqual(log,[]);assert.equal(search.hidden,true);   // no layer, nothing shown
  assert.match(source,/if \(searchOnPage\(\)\) \{ if \(routeInfo\(\)\.name !== 'search'\) location\.hash = '#\/search'; return; \}/);
  assert.doesNotMatch(source,/setTimeout\(\(\) => \$\('#q'\)\.focus\(\), 50\)/);
});
test('search page: route, field settings for iPhone, and live results without the layer',()=>{
  assert.match(source,/if \(h\.startsWith\('\/search'\)\) return \{ name: 'search' \};/);
  assert.match(source,/else if \(r\.name === 'search'\) html = viewSearch\(\);/);
  assert.match(source,/type="text" inputmode="search" enterkeyhint="search" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"/);
  assert.match(source,/document\.addEventListener\('input', e => \{ if \(e\.target\.id !== 'sq'\) return;/);
  const css=fs.readFileSync(new URL('../style.css',import.meta.url),'utf8');
  assert.match(css,/\.searchbox \.searchfield input\{[^}]*font-size:18px/);   // 16px or more: iPhone does not zoom in
});
test('searchHtml: all films newest first when empty, filtered and counted when typing',()=>{
  const items=[{key:'a',added:1},{key:'b',added:2}];
  const ctx={state:{items},fold:s=>String(s).toLowerCase(),searchText:it=>it.key,title:it=>it.key,card:it=>'<c '+it.key+'>',yearOf:()=>'',parsed:{},};
  const {searchHtml}=fnMany(['searchHtml'],ctx);
  assert.equal(searchHtml(''),'<c b><c a>');assert.match(searchHtml('a'),/1 result<\/p><c a>/);assert.match(searchHtml('zzz'),/0 results<\/p><p class="empty">No results/);
});

test('Movies: the ring runs on phones too (finger drag); Reset only shows when a choice is active',()=>{
  assert.match(source,/const flow = moviesFlowActive\(view\);/);
  assert.match(source,/const active = moviesFlowActive\(view\);/);
  assert.doesNotMatch(source,/const active = flow;/);
});



test('Movies page: no count heading, no hint, no Browse chip, no umbrella Filters button; the controls sit directly in one glass bar',()=>{
  const css=fs.readFileSync(new URL('../style.css',import.meta.url),'utf8');
  assert.match(source,/<h1 class="sr-only">Movies<\/h1>/);
  for (const gone of [/Drag the ring/,/Browse: /,/movie-dock-hint/,/>Filters</,/data-movie-menu/,/<h1>Movies <span/]) assert.doesNotMatch(source,gone);
  assert.match(source,/<div class="movie-bar lg" role="group"/);
  for (const name of ['genre','decade','country']) assert.match(source,new RegExp("chip\\('"+name+"'"));
  assert.match(source,/data-movie-4k/);assert.doesNotMatch(source,/Shuffle ring/);
  assert.match(css,/\.movie-menu-scroll\{[^}]*max-height:/);assert.doesNotMatch(css.match(/\.movie-menu\{[^}]*\}/)[0],/overflow/);
});
test('Movies lists: one open at a time, choosing closes it; outside click, Escape and leaving the page close it too',()=>{
  assert.match(source,/movieMenuOpen = movieMenuOpen === n \? '' : n; syncMovieMenu\(\); return;/);
  assert.match(source,/if \(movieMenuOpen && !t\.closest\('\[data-movie-dock\]'\)\) \{ movieMenuOpen = ''; syncMovieMenu\(\); \}/);
  assert.match(source,/movieMenuOpen = '';\s+\/\/ one choice per list: choosing closes it/);
  assert.match(source,/if \(closeTrailer\(\)\) return;\n  if \(movieMenuOpen\) \{ movieMenuOpen = ''; syncMovieMenu\(\); return; \}/);
  assert.match(source,/if \(routeInfo\(\)\.name !== 'movies'\) movieMenuOpen = '';/);
  assert.match(source,/leaveHelixThen\(\{ \[name\]: value \}/);
});
test('an open list is tinted for legibility and the ring recedes behind it',()=>{
  const css=fs.readFileSync(new URL('../style.css',import.meta.url),'utf8');
  assert.match(css,/\.movie-menu-scroll\{[^}]*background:rgba\(18,18,22,\.46\)/);
  assert.match(css,/\.movies-page\.menu-open \.movies-stage\{opacity:\.2\}/);
  assert.match(source,/movieMenuOpen \? ' menu-open' : ''/);assert.match(source,/classList\.toggle\('menu-open', !!movieMenuOpen\)/);
});

test('a reload always starts Movies from the ring: the saved view is dropped at load, not remembered across reloads',()=>{
  assert.match(source,/const MOVIE_VIEW_DEFAULT = [^\n]*\n(\/\/[^\n]*\n)+LS\.del\('view:movies'\);/);
  const j=source.indexOf('const movieView');
  assert.ok(source.indexOf("LS.del('view:movies');")<j,'the saved view is cleared before the first read');
});

test('page controls appear only for the poster grid, never with the ring',()=>{
  assert.match(source,/const pages = meta\.flow && meta\.pages > 1/);
});

test('Movies: the helix is the default view, holds every film oldest first, and posters fall away before a filter shows the grid',()=>{
  assert.match(source,/import \{ initMovieHelix, helixOrder \} from '\.\/lib\/helix\.mjs\?v=/);
  assert.match(source,/helixOrder\(pool, yearOf\)/);
  assert.match(source,/id="movieHelixViewport"/);
  assert.match(source,/if \(helixCtrl && moviesFlowActive\(next\)\)/);
  assert.match(source,/leaveHelixThen\(\{ only4k: /);
  const css=fs.readFileSync(new URL('../style.css',import.meta.url),'utf8');
  assert.match(css.match(/\.helix-viewport\{[^}]*\}/)[0],/touch-action:none/);
});
test('a film counts as added when it arrived in OneDrive, not when its file was last renamed',()=>{
  assert.match(source,/added: Date\.parse\(v\.createdDateTime \|\| v\.lastModifiedDateTime\)/);
});
test('timeline days are short, carry the year only when it is not this year, and never read "Invalid Date"',()=>{
  const {addedDay}=fnMany(['addedDay'],{Date,isNaN}),now=new Date(2026,11,27,12).getTime();
  assert.equal(addedDay(new Date(2026,11,26,23,33).getTime(),now),'Dec 26');
  assert.equal(addedDay(new Date(2025,0,30,9).getTime(),now),'Jan 30, 2025');
  assert.equal(addedDay(NaN,now),''); assert.equal(addedDay(0,now),'');
});
test('timeline cards escape names, and show the written title only when there is no logo',()=>{
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
  const make=meta=>fnMany(['latestCard'],{esc,enc:encodeURIComponent,I:{star:'*'},quality:()=>'4K',title:it=>it.meta.name,addedDay:()=>'Dec 26',bgOf:()=>'b.jpg',posterOf:()=>'p.jpg',logoOf:it=>it.meta.logo||'',yearOf:()=>'2026',tmdbSize:u=>u}).latestCard({key:'movie:x|2026',added:1,files:[{name:'x.mkv'}],meta});
  const plain=make({name:'<b>X</b>',rating:'6.9',desc:'Story'});
  assert.ok(!plain.includes('<b>X')); assert.ok(plain.includes('&#60;b&#62;X')); assert.match(plain,/class="name">/); assert.doesNotMatch(plain,/6\.9|class="score"/); assert.match(plain,/Dec 26/); assert.match(plain,/Story/);
  const logo=make({name:'X',logo:'l.png'});
  assert.match(logo,/class="name" hidden>/);
});
test('the home page and the posters never reveal what was watched',()=>{
  for(const name of ['viewHome','latestCard','card','row']){const s=source.indexOf('function '+name+'('),body=source.slice(s,source.indexOf('\n}\n',s));assert.ok(s>=0);assert.doesNotMatch(body,/progressOf|resumeAt|posOf|isSeen|RESUME|Continue watching/,name);}
});
test('Home and a film page draw the same block; Home shows no saved position; a click on the big picture opens the film',()=>{
  assert.match(source,/class="hcontent dleft" data-film="\$\{esc\(it\.key\)\}">\$\{filmBlock\(it\)\}/);
  assert.match(source,/class="dleft" data-film="\$\{esc\(it\.key\)\}">\$\{filmBlock\(it, resumeAt\(it\)\)\}/);
  assert.match(source,/<a class="hero-link" href="#\/t\/\$\{enc\(it\.key\)\}" draggable="false" aria-label="View details for /);
  assert.doesNotMatch(source,/data-hero-controls|data-slide|class="dots"/);
  const {filmBlock}=fnMany(['filmBlock'],{esc:String,I:{},playFile:it=>it.files[0],trailerOf:()=>({key:'abcdefg'}),titleBlock:()=>'[title]',metaRow:()=>'[facts]',ratingsHtml:()=>'[ratings]',title:()=>'X',fmtTime:t=>'0:'+t});
  const it={key:'k',meta:{desc:'Story'},files:[{id:'f1'}]},home=filmBlock(it),page=filmBlock(it,{t:42});
  for(const part of ['[title][facts][ratings]','Story','data-play="f1"','aria-label="Trailer"'])assert.ok(home.includes(part)&&page.includes(part),part);
  assert.doesNotMatch(source,/data-seen|I\.check/);   // no watched button: films are marked by playing them
  assert.ok(home.includes('PLAY')); assert.doesNotMatch(home,/RESUME|data-restart/); assert.ok(page.includes('RESUME 0:42')&&page.includes('data-restart'));
});
test('Recently added keeps the seven newest films, joined by a light that takes turns',()=>{
  assert.match(source,/const LATEST_COUNT = 7;/); assert.match(source,/byAdded\.slice\(0, LATEST_COUNT\), \{ latest: true \}/);
  assert.match(source,/--turn:\$\{i % 4\}/);
  const css=fs.readFileSync(new URL('../style.css',import.meta.url),'utf8');
  assert.match(css,/@media \(min-width:821px\)\{\.row\.latest \.browse-shell\{--rail-card-width:clamp\(250px,22\.5vw,350px\)\}\}/);
  assert.match(css,/\.row\.latest :is\(\.browse-next,\.browse-prev\)\{top:calc\(36px \+ /);
  assert.match(css,/@keyframes day-charge/); assert.match(css,/prefers-reduced-motion:reduce\)\{\.row\.latest/);
});
test('home fits one screen on a computer: the row keeps its height, the big picture takes the rest',()=>{
  const css=fs.readFileSync(new URL('../style.css',import.meta.url),'utf8');
  assert.match(source,/<div class="home\$\{hero\.list\.length \? ' fit' : ''\}">/);
  assert.match(css,/@media \(min-width:821px\) and \(min-height:700px\)\{\n  \.home\.fit\{display:flex;flex-direction:column;height:100vh;height:100dvh;overflow:hidden\}/);
  assert.match(css,/#lgdefs\{top:0;left:0\}/);
  assert.match(source,/latest && count > 1 && [^\n]*innerHeight \* \.29\) count\+\+;/);
});
test('a film page recommends nothing, and fits one screen on a computer',()=>{
  assert.doesNotMatch(source,/More like this|More from|More with|peopleRows|recommend-section/);
  const css=fs.readFileSync(new URL('../style.css',import.meta.url),'utf8');
  assert.doesNotMatch(css,/\.recommend-/); assert.match(source,/<div class="detail fit">/);
  assert.match(css,/\.detail\.fit\{display:flex;flex-direction:column;height:100vh;height:100dvh;min-height:0;overflow:hidden\}/);
  assert.match(source,/innerWidth > 820 && innerHeight >= 700 \? Math\.min\(base, Math\.max\(88, innerHeight \* \.13\)\)/);
});
test('the file name is a faint line at the very end of a film page, and matching by hand is gone',()=>{
  assert.match(source,/<p class="fileinfo"><span>\$\{\[f\.name, fmtSize\(f\.size\)[^\n]*join\(' · '\)\}<\/span><\/p><\/div>`;/);
  const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8'),css=fs.readFileSync(new URL('../style.css',import.meta.url),'utf8');
  for(const s of [source,html,css])assert.doesNotMatch(s,/Fix match|data-fix|fixOf|saveFix|fixlink|id="fix"/);
});
test('a film page: year, genre, runtime and 4K on one line, the three ratings below, no info panel',()=>{
  const {metaRow}=fnMany(['metaRow'],{esc:String,I:{cal:''},quality:()=>'4K',yearOf:()=>'2026',fmtRuntime:r=>r?'2h 21m':''});
  const it={meta:{rating:'7.7',genres:['Thriller'],runtime:'141'},files:[{}]},text=h=>h.replace(/<[^>]+>/g,'|').replace(/\|+/g,'|');
  assert.equal(text(metaRow(it)),'|2026|Thriller|2h 21m|4K|'); assert.doesNotMatch(metaRow(it),/7\.7/);
  assert.equal(text(metaRow({meta:{},files:[{}]})),'|2026|4K|');
  assert.match(source,/metaRow\(it\)\}\$\{ratingsHtml\(it\)\}/); assert.doesNotMatch(source,/infobox/);
});
test('Rotten Tomatoes icon follows the site: rotten under 60%, certified only when the site says so',()=>{
  const rtByAudience=fn('function rtByAudience(','// Rotten Tomatoes\' own icons',{});
  const icon=fn('function rtIcon(','// The film\'s review on RogerEbert.com',{rtByAudience}), kind=rt=>icon(rt).match(/rt-(\w+)\.svg/)[1];
  assert.deepEqual([{v:'52%'},{v:'59%',c:true},{v:'60%'},{v:'91%',c:false},{v:'89%',c:true},{v:null},undefined].map(kind),['rotten','rotten','fresh','fresh','certified','empty','empty']);
  // No critics score: the audience's, with the audience's icon. A critics score always wins.
  assert.deepEqual([{v:null,a:'67%'},{v:null,a:'60%'},{v:null,a:'59%'},{v:'52%',a:'90%'},{v:null,a:null}].map(kind),['popcorn','popcorn','spilled','rotten','empty']);
  for(const k of ['popcorn','spilled'])assert.match(fs.readFileSync(new URL(`../rt-${k}.svg`,import.meta.url),'utf8'),/^<svg /);
});
test('phones: the poster stays behind the whole page like on a computer, and its shade moves with the text',()=>{
  const css=fs.readFileSync(new URL('../style.css',import.meta.url),'utf8');
  const wall=css.slice(css.indexOf('@media (max-width:820px) and (max-aspect-ratio:1/1){'));
  assert.match(wall,/:is\(\.art-tall,\.has-wall\)\{position:fixed;inset:0 0 auto 0;height:100vh;height:100lvh;-webkit-mask-image:none;mask-image:none\}/);
  assert.match(wall,/\.detail > \.bg:is\(\.art-tall,\.has-wall\)::after\{content:none\}/);
  assert.match(wall,/\.home:has\(\.slide\.on > \.bg:is\(\.art-tall,\.has-wall\)\) \.rows::before\{opacity:1\}/);
  const scroll=css.slice(css.indexOf('@media (max-width:820px),(max-height:699.98px){'));
  assert.match(scroll,/\.dleft \.desc\{max-height:9\.9em;overflow-y:auto/);
  assert.match(scroll,/\.person :is\(\.n,\.r\)\{white-space:nowrap/);
});
