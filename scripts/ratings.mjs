// Fetches IMDb / Rotten Tomatoes / Douban scores and the RogerEbert.com review link for every film in the OneDrive Films folder and saves them as ratings.json in
// CoFilm's app folder. Runs on a schedule in GitHub Actions (.github/workflows/ratings.yml), so a new upload gets its scores with no
// computer or open page needed. It must run outside the browser: RT and Douban block in-browser requests (CORS).
// The workflow log is public: never print titles, IDs, tokens or response bodies.
import { parseRatings, mergeRatings, ratingDue } from './ratings-store.mjs';
import { tscore, selectDoubanCandidate, doubanRecord, rtRecord } from './rating-match.mjs';
import { FEED_URL, INDEX_URL, parseIndex, parseFeed, findReview, hasRival, reviewRecord, reviewDue, headlineUrl, parseHeadline, parseStars, scoresUrl, scoreSlugs, starsFromScores, DETAILS, detailsDue, keepDetails } from './reviews.mjs';
import { createJobAuth } from './job-auth.mjs';
import { createGraph } from '../lib/graph.mjs';
import { VIDEO_EXT, SUB_EXT, parseName, keyOf, searchTmdb } from '../lib/catalog.mjs';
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
const records = (await graph.readApp('library.json'))?.data?.films || {};

// ---- which film is it? What CoFilm already worked out, then the same TMDB search as the site. ----
const tm = async p => (await get(`https://api.themoviedb.org/3${p}${p.includes('?') ? '&' : '?'}api_key=${TMDB}`)).json();
async function identify(key, p) {
  const rec = records[key];
  if (rec?.full) return rec;
  const id = await searchTmdb(p, tm);
  if (!id) return rec || null;
  const d = await tm(`/movie/${id}?append_to_response=external_ids,translations,alternative_titles,keywords`);
  const imdb = d.external_ids?.imdb_id || d.imdb_id;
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
const rtFromPage = async url => rtRecord(await (await get(url)).text(), url);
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

// ---- RogerEbert.com reviews ----
const HONEST = { 'User-Agent': 'CoFilm-ratings/1.0 (https://github.com/joey4wong/CoFilm)' };
async function wikidataReviews(ids) {
  const q = `SELECT ?imdb ?eb WHERE { VALUES ?imdb { ${ids.map(i => `"${i}"`).join(' ')} } ?f wdt:P345 ?imdb; wdt:P6932 ?eb }`;
  const j = await (await get('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q), { headers: { Accept: 'application/sparql-results+json', ...HONEST } })).json();
  return Object.fromEntries(j.results.bindings.map(b => [b.imdb.value, b.eb.value]));
}
async function addReviews() {
  // The feed only lists the newest ten, so what it said is kept in reviews.json for films uploaded later.
  const kept = await graph.readApp('reviews.json'), feed = { ...(kept?.data?.items || {}) };
  if (!(Date.now() - kept?.data?.t < 6 * 36e5)) try {
    const fresh = parseFeed(await (await get(FEED_URL, { headers: HONEST })).text());
    if (Object.keys(fresh).length) { Object.assign(feed, fresh); await graph.writeApp('reviews.json', { v: 1, t: Date.now(), items: feed }, kept?.etag); }
  } catch (e) { console.warn('review feed', e.message); }
  const recordOf = id => items[id] || prev[id], put = (id, eb) => { items[id] = { ...recordOf(id), eb: keepDetails(eb, recordOf(id)?.eb) }; };
  const due = [];
  for (const f of films.values()) {
    const rec = recordOf(f.id), eb = rec?.eb; if (!rec) continue;
    const said = eb?.u && !eb.d && !reviewDue(eb, f.year) ? feed[eb.u.split('/').pop()] : null;
    if (said) put(f.id, reviewRecord(eb.u.split('/').pop(), said)); else if (reviewDue(eb, f.year)) due.push(f);
  }
  if (!due.length) return;
  let index = null; try { index = parseIndex(await (await get(INDEX_URL, { headers: HONEST, signal: AbortSignal.timeout(240000) })).text()); } catch (e) { console.warn('review list', e.message); }
  // The Archive is down now and then: the last good list is kept, so a new upload does not have to wait for it.
  try {
    const last = await graph.readApp('review-index.json');
    if (index) { if (!(Date.now() - last?.data?.t < 7 * 864e5)) await graph.writeApp('review-index.json', { t: Date.now(), slugs: [...index] }, last?.etag); }
    else if (last?.data?.slugs?.length) index = new Set(last.data.slugs);
  } catch (e) { console.warn('review list copy', e.message); }
  const slugs = new Set([...(index || []), ...Object.keys(feed)]), missing = [];
  for (const f of due) try {
    const id = (await tm(`/find/${f.id}?external_source=imdb_id`)).movie_results?.[0]?.id;
    const d = id ? await tm(`/movie/${id}?append_to_response=credits,alternative_titles`) : {};
    const aliases = (d.alternative_titles?.titles || []).filter(x => ['US', 'GB', 'CA'].includes(x.iso_3166_1)).map(x => x.title);
    const people = async () => [...(d.credits?.cast || []), ...(d.credits?.crew || [])].map(p => p.name);
    const slug = await findReview({ title: f.title, orig: f.orig, tmdb: d.title, year: f.year, aliases }, slugs, people, async name => {
      const find = async y => (await tm(`/search/movie?query=${encodeURIComponent(name)}&year=${y}`)).results || [];
      return hasRival([...(id ? [d] : []), ...(await Promise.all([f.year - 1, f.year, f.year + 1].map(find))).flat()], name, id, f.year);
    });
    if (slug) put(f.id, reviewRecord(slug, feed[slug])); else missing.push(f.id);
  } catch (e) { console.warn('review', e.message); }
  if (index && missing.length) {                                    // without the full list, "not found" proves nothing: ask again next run
    const known = await wikidataReviews(missing);
    for (const id of missing) { const slug = slugs.has(known[id]) ? known[id] : null; put(id, reviewRecord(slug, feed[slug])); }
  }
  console.log(`reviews: ${due.length} looked up, ${due.filter(f => items[f.id]?.eb?.u).length} found`);
}

/** The review's stars from Metacritic's critic scores: the film's address there from Wikidata, else guessed from the title and then proved by the review's link. */
async function starsFromMetacritic(eb, known) {
  for (const slug of new Set([...known, ...scoreSlugs(eb)])) {
    const rows = [];
    for (let total = 1; rows.length < total && rows.length < 200;) {
      const r = await fetch(scoresUrl(slug, rows.length), { headers: HONEST, redirect: 'manual', signal: AbortSignal.timeout(25000) }); await sleep(700);
      if ([301, 302, 404].includes(r.status)) break;              // no film at this address
      if (!r.ok) throw Error(r.status + ' metacritic');
      const d = (await r.json()).data; if (!d?.items?.length) break;
      total = d.totalResults; rows.push(...d.items);
    }
    const found = starsFromScores(rows, eb, known.includes(slug)); if (found) return found;
  }
  return null;
}
// The review's headline (its own small feed) and stars (Metacritic, else the film's Wikipedia article), once per review.
async function addReviewDetails() {
  const recordOf = id => items[id] || prev[id], due = [...films.values()].filter(f => detailsDue(recordOf(f.id)?.eb, f.year));
  if (!due.length) return;
  const q = `SELECT ?imdb ?a ?m WHERE { VALUES ?imdb { ${due.map(f => `"${f.id}"`).join(' ')} } ?f wdt:P345 ?imdb. OPTIONAL{?a schema:about ?f; schema:isPartOf <https://en.wikipedia.org/>} OPTIONAL{?f wdt:P1712 ?m} }`;
  const j = await (await get('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q), { headers: { Accept: 'application/sparql-results+json', ...HONEST } })).json();
  const article = {}, scores = {};
  for (const { imdb, a, m } of j.results.bindings) {
    if (a) article[imdb.value] = decodeURIComponent(a.value.split('/wiki/')[1]);
    const slug = /^movie\/([a-z0-9-]+)$/.exec(m?.value || '')?.[1]; if (slug) (scores[imdb.value] ||= new Set()).add(slug);
  }
  for (const f of due) {
    const rec = recordOf(f.id), eb = { ...rec.eb };
    try { eb.h ||= parseHeadline(await (await get(headlineUrl(eb.u), { headers: HONEST })).text()); } catch (e) { console.warn('review headline', e.message); }
    if (!eb.h) delete eb.h;
    const known = () => typeof eb.n === 'number';
    try {
      if (!known() && eb.u.includes('/great-movie-')) eb.n = 4;      // the site shows its Great Movies essays with four stars; elsewhere the film's first review is listed
      if (!known()) { const hit = await starsFromMetacritic(eb, [...(scores[f.id] || [])]); if (hit) { eb.n = hit.n; if (!eb.by && hit.by) eb.by = hit.by; } }
      if (!known() && article[f.id]) {
        const w = await (await get('https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&redirects=1&format=json&formatversion=2&titles=' + encodeURIComponent(article[f.id]), { headers: HONEST })).json();
        const n = parseStars(w.query?.pages?.[0]?.extract || '', eb.by === 'Roger Ebert'); if (n !== null) eb.n = n;
      }
      eb.x = Date.now(); eb.q = DETAILS;
    } catch (e) { console.warn('review stars', e.message); }
    items[f.id] = { ...rec, eb };
    await sleep(1000);
  }
  const got = due.map(f => items[f.id].eb);
  console.log(`review details: ${due.length} looked up, ${got.filter(e => e.h).length} headlines, ${got.filter(e => typeof e.n === 'number').length} with stars`);
}

// Scores saved before Certified Fresh was recorded: look at the page once, without waiting for the film's next refresh.
async function addCertified() {
  let n = 0;
  for (const f of films.values()) {
    const rec = items[f.id] || prev[f.id]; if (!rec?.rt?.v || !rec.rt.u || typeof rec.rt.c === 'boolean') continue;
    try { items[f.id] = { ...rec, rt: { ...rec.rt, c: (await rtFromPage(rec.rt.u)).c } }; n++; } catch (e) { console.warn('rt certified', e.message); }
    await sleep(1000);
  }
  if (n) console.log(`certified: ${n} films checked`);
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
  if (old.eb) out.eb = old.eb;                                      // reviews have their own schedule, below
  items[t.imdb] = out;
  await sleep(1500);
}
try { await addCertified(); } catch (e) { console.warn('certified', e.message); }
try { await addReviews(); } catch (e) { console.warn('reviews', e.message); }   // never costs the scores
try { await addReviewDetails(); } catch (e) { console.warn('review details', e.message); }
if (Object.keys(items).length) {
  let saved = null;
  for (let i = 0; i < 3 && !saved; i++) {                          // films not refreshed now keep their record
    if (i) file = await graph.readApp('ratings.json');
    saved = await graph.writeApp('ratings.json', mergeRatings(parseRatings(file ? JSON.stringify(file.data) : null), items), file?.etag);
  }
  if (!saved) throw Error('ratings.json kept changing; nothing saved');
  const n = k => Object.values(items).filter(x => x[k]?.v).length;
  console.log(`saved ${Object.keys(items).length} films (IMDb ${n('imdb')}, RT ${n('rt')}, Douban ${n('db')})`);
}
