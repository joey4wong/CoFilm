// Fetches IMDb / Rotten Tomatoes / Douban scores for every film in the OneDrive Films folder and saves them as ratings.json in
// CoFilm's app folder. Runs on a schedule in GitHub Actions (.github/workflows/ratings.yml), so a new upload gets its scores with no
// computer or open page needed. It must run outside the browser: RT and Douban block in-browser requests (CORS).
// The workflow log is public: never print titles, IDs, tokens or response bodies.
import { parseRatings, mergeRatings, ratingDue } from './ratings-store.mjs';
import { tscore, selectDoubanCandidate, doubanRecord } from './rating-match.mjs';
import { createJobAuth } from './job-auth.mjs';
import { createGraph } from '../lib/graph.mjs';
import { VIDEO_EXT, SUB_EXT, parseName, keyOf } from '../lib/catalog.mjs';
import { libraryRecord } from '../lib/sync.mjs';

const TMDB = process.env.TMDB_KEY;
if (!TMDB || !process.env.COFILM_JOB_KEY) { console.error('Missing TMDB_KEY or COFILM_JOB_KEY'); process.exit(1); }
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';
const MUA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const get = async (url, opts = {}) => { const r = await fetch(url, { signal: AbortSignal.timeout(25000), ...opts, headers: { 'User-Agent': UA, ...(opts.headers || {}) } }); if (!r.ok) throw new Error(r.status + ' ' + new URL(url).hostname); return r; };   // no paths or keys in errors

// ---- OneDrive ----
const auth = createJobAuth({ file: 'job/token.enc.json', key: process.env.COFILM_JOB_KEY });
const graph = createGraph(auth.getAccessToken, (url, o) => fetch(url, { signal: AbortSignal.timeout(60000), ...o }));
const files = await graph.listFilms();
const parsed = new Map();
for (const f of files) {
  if (!(VIDEO_EXT.test(f.name) || f.video || (f.size > 3e8 && !SUB_EXT.test(f.name)))) continue;
  const p = parseName(f.name); if (p.kind === 'movie') parsed.set('movie:' + keyOf(p), p);
}
const [state, known] = await Promise.all(['state.json', 'library.json'].map(n => graph.readApp(n)));
const fixes = state?.data?.fix || {}, records = known?.data?.films || {};

// ---- which film is it? A match fixed by hand, then what CoFilm already worked out, then the same TMDB search as the site. ----
const tm = async p => (await get(`https://api.themoviedb.org/3${p}${p.includes('?') ? '&' : '?'}api_key=${TMDB}`)).json();
async function search(p) {
  for (const t of /^the /i.test(p.title) ? [p.title, p.title.slice(4)] : [p.title]) for (const yp of p.year ? [`&year=${p.year}`, ''] : ['']) {
    let best = null, bs = 0;
    for (const x of (await tm(`/search/movie?query=${encodeURIComponent(t)}${yp}`)).results || []) {
      const y = parseInt((x.release_date || '0').slice(0, 4), 10), dy = p.year && y ? Math.abs(y - p.year) : 0;
      if (p.year && y && dy > 1) continue;
      const s = Math.max(tscore(x.title, t), tscore(x.original_title, t)) - dy * .3 + Math.min(x.popularity || 0, 50) / 100 + (x.poster_path ? .2 : 0);
      if (s > bs) { bs = s; best = x; }
    }
    if (best && bs >= 1) return best.id;
  }
  return null;
}
async function identify(key, p) {
  const fix = fixes[key] && !fixes[key].x ? fixes[key].id : null, rec = records[key];
  if (rec?.full && (!fix || rec.id === fix)) return rec;
  const id = fix ? (await tm(`/find/${fix}?external_source=imdb_id`)).movie_results?.[0]?.id : await search(p);
  if (!id) return rec && (!fix || rec.id === fix) ? rec : fix ? { id: fix, title: p.title, year: p.year } : null;
  const d = await tm(`/movie/${id}?append_to_response=external_ids,translations,alternative_titles,keywords`);
  const imdb = fix || d.external_ids?.imdb_id || d.imdb_id;
  return imdb ? libraryRecord({ parsed: p, meta: { id: imdb, name: d.title, year: (d.release_date || '').slice(0, 4) } }, d) : null;
}
const films = new Map(); let unmatched = 0;
for (const [key, p] of parsed) {
  try { const f = await identify(key, p); if (/^tt\d+$/.test(f?.id || '')) films.set(f.id, f); else unmatched++; } catch (e) { unmatched++; console.warn('tmdb', e.message); }
}
let file = await graph.readApp('ratings.json');
const previous = parseRatings(file ? JSON.stringify(file.data) : null), prev = previous.items;
const matched = [...films.values()].filter(f => process.env.RATINGS_ALL === 'true' || ratingDue(prev[f.id], f.year))
  .map(f => ({ imdb: f.id, title: f.title, orig: f.orig, year: f.year, aliases: f.aliases || [], kw: f.kw || [] }));
console.log(`${parsed.size} films, ${unmatched} unmatched, ${matched.length} to refresh`);

// ---- rating sources ----
async function wikidata(ids) {
  if (!ids.length) return {};
  const q = `SELECT ?imdb ?rt ?db WHERE { VALUES ?imdb { ${ids.map(i => `"${i}"`).join(' ')} } ?f wdt:P345 ?imdb. OPTIONAL{?f wdt:P1258 ?rt} OPTIONAL{?f wdt:P4529 ?db} }`;
  const j = await (await get('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q), { headers: { Accept: 'application/sparql-results+json', 'User-Agent': 'CoFilm-ratings/1.0 (https://github.com/joey4wong/CoFilm)' } })).json();
  const m = {}; for (const b of j.results.bindings) m[b.imdb.value] = { rt: b.rt?.value, db: b.db?.value }; return m;
}
async function imdbRating(id) {
  const j = await (await get(`https://v3-cinemeta.strem.io/meta/movie/${id}.json`)).json();
  return j.meta?.imdbRating || null;
}
async function rtFromPage(url) {
  const h = await (await get(url)).text();
  const pct = re => { const m = h.match(re); return m ? m[1] + '%' : null; };
  return { u: url, v: pct(/"criticsScore":\{[^}]*?"scorePercent":"(\d+)%"/), a: pct(/"audienceScore":\{[^}]*?"scorePercent":"(\d+)%"/) };
}
async function rtSearch(t) {
  const h = await (await get('https://www.rottentomatoes.com/search?search=' + encodeURIComponent(t.title))).text();
  const rows = [...h.matchAll(/<search-page-media-row([\s\S]*?)<\/search-page-media-row>/g)].map(m => m[1]);
  for (const r of rows) {
    const yr = parseInt((r.match(/(?:release|start)-year="(\d{4})"/) || [])[1] || '0', 10);
    const url = (r.match(/href="(https:\/\/www\.rottentomatoes\.com\/m\/[^"]+)"/) || [])[1];
    const name = (r.match(/data-qa="info-name"[^>]*>\s*([^<]+?)\s*</) || [])[1] || '';
    if (url && (!t.year || !yr || Math.abs(yr - t.year) <= 1) && tscore(name, t.title) >= 1) return url;
  }
  return null;
}
async function douban(id) {
  let last;
  for (const kind of ['movie', 'subject']) {   // two endpoints; each has its own rate limit
    try {
      const j = await (await get(`https://m.douban.com/rexxar/api/v2/${kind}/${id}?ck=&for_mobile=1`, { headers: { Referer: `https://m.douban.com/movie/subject/${id}/`, 'User-Agent': MUA } })).json();
      return doubanRecord(j, id);
    } catch (e) { last = e; }
  }
  throw last;
}
async function doubanSearch(t) {
  const aliases = [t.orig, t.title, ...t.aliases].filter((x, i, a) => x && a.indexOf(x) === i);
  const qs = [t.imdb, ...aliases].filter(Boolean);
  let successes = 0, last;
  for (const q of qs) {
    try {
      const j = await (await get('https://movie.douban.com/j/subject_suggest?q=' + encodeURIComponent(q), { headers: { Referer: 'https://movie.douban.com/' } })).json();
      if (!Array.isArray(j)) throw Error('Invalid Douban suggestion response');
      successes++;
      const hit = selectDoubanCandidate(j, aliases, t.year);
      if (hit) return hit;
    } catch (e) { last = e; } // A failed spelling/query must not suppress the other aliases.
    await sleep(800);
  }
  if (!successes && last) throw last;
  return null;
}

// ---- run ----
let wd = {}; if (matched.length) try { wd = await wikidata(matched.map(m => m.imdb)); } catch (e) { console.warn('wikidata', e.message); }
const items = {};
for (const t of matched) {
  const old = prev[t.imdb] || {}, out = { t: Date.now(), imdb: { u: `https://www.imdb.com/title/${t.imdb}/`, v: old.imdb?.v || null } };
  try { out.imdb.v = await imdbRating(t.imdb) || out.imdb.v; } catch (e) { console.warn('imdb', e.message); }
  try {
    const url = wd[t.imdb]?.rt ? `https://www.rottentomatoes.com/${wd[t.imdb].rt}` : (old.rt?.u || await rtSearch(t));
    if (url) { out.rt = await rtFromPage(url); if (!out.rt.v && old.rt?.v) out.rt = old.rt; }   // an unreadable page keeps the last score
  } catch (e) { console.warn('rt', e.message); out.rt = old.rt; }
  let dbId = null;
  try {
    dbId = wd[t.imdb]?.db || (old.db?.u || '').match(/subject\/(\d+)/)?.[1];
    if (!dbId) {
      // Retry with a small exact-ID query when the batch failed or omitted this title.
      try { const one = await wikidata([t.imdb]); dbId = one[t.imdb]?.db; } catch (e) { console.warn('wikidata single', e.message); }
    }
    dbId ||= await doubanSearch(t);
    if (dbId) {
      for (let k = 0; k < 3; k++) {
        try { out.db = await douban(dbId); break; } catch (e) { if (k === 2) throw e; await sleep(15000 * (k + 1)); }
      }
    }
  } catch (e) { console.warn('douban', e.message); out.db = { ...(old.db || {}), ...(dbId ? { u: `https://movie.douban.com/subject/${dbId}/` } : {}), status: 'unavailable', attemptedAt: new Date().toISOString() }; // Keep any prior score/check time; failure is not an unrated subject.
  }
  // Erotic: Douban lists the genre, or TMDB tags it as an erotic / softcore film
  const EROTIC_KW = ['erotic movie', 'softcore', 'erotica', 'sexploitation', 'erotic film'];
  out.ero = !!((out.db?.g || []).includes('\u60c5\u8272') || (t.kw || []).some(k => EROTIC_KW.includes(k)) || old.ero && !out.db?.g);
  items[t.imdb] = out;
  await sleep(1500);
}
if (matched.length) {
  let saved = null;
  for (let i = 0; i < 3 && !saved; i++) {                          // films not refreshed now keep their record
    if (i) file = await graph.readApp('ratings.json');
    saved = await graph.writeApp('ratings.json', mergeRatings(parseRatings(file ? JSON.stringify(file.data) : null), items), file?.etag);
  }
  if (!saved) throw Error('ratings.json kept changing; nothing saved');
  const n = k => Object.values(items).filter(x => x[k]?.v).length;
  console.log(`saved ${Object.keys(items).length} films (IMDb ${n('imdb')}, RT ${n('rt')}, Douban ${n('db')})`);
}
