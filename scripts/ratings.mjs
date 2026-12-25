// Fetches IMDb / Rotten Tomatoes / Douban scores for the films CoFilm listed in library.json and writes ratings.json next to
// it, both in CoFilm's OneDrive app folder. Runs outside the browser (scripts/install-ratings-job.mjs schedules it on the
// Mac), because RT and Douban block in-browser requests (CORS). Reaches OneDrive with an already configured rclone remote.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseRatings, mergeRatings, ratingDue } from './ratings-store.mjs';
import { tscore, selectDoubanCandidate, doubanRecord } from './rating-match.mjs';

const RCLONE = process.env.COFILM_RCLONE || 'rclone', DIR = process.env.COFILM_DIR;   // e.g. onedrive:Apps/CoFilm
if (!DIR) { console.error('Missing COFILM_DIR'); process.exit(1); }
const onlyImdb = new Set((process.env.RATINGS_IMDB || '').split(/[,\s]+/).filter(Boolean));   // refresh just these, now
if ([...onlyImdb].some(id => !/^tt\d+$/.test(id))) throw Error('Invalid RATINGS_IMDB filter');
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';
const MUA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const get = async (url, opts = {}) => { const r = await fetch(url, { signal: AbortSignal.timeout(25000), ...opts, headers: { 'User-Agent': UA, ...(opts.headers || {}) } }); if (!r.ok) throw new Error(r.status + ' ' + new URL(url).hostname); return r; };

// ---- OneDrive ----
const rclone = (...args) => execFileSync(RCLONE, args, { encoding: 'utf8', timeout: 180e3, maxBuffer: 64 << 20 });
const present = new Set(JSON.parse(rclone('lsjson', DIR, '--files-only')).map(f => f.Name));   // a failure here stops the job
const readFile = name => (present.has(name) ? rclone('cat', `${DIR}/${name}`) : null);
const library = readFile('library.json');
if (!library) { console.log('No library.json yet: open CoFilm once.'); process.exit(0); }
const films = Object.values(JSON.parse(library).films || {}).filter(f => /^tt\d+$/.test(f?.id || ''));
const previous = parseRatings(readFile('ratings.json')), prev = previous.items;
const matched = [...new Map(films.map(f => [f.id, { imdb: f.id, title: f.title, orig: f.orig, year: f.year, aliases: f.aliases || [], kw: f.kw || [] }])).values()]
  .filter(t => (onlyImdb.size ? onlyImdb.has(t.imdb) : ratingDue(prev[t.imdb], t.year)));
console.log(`${new Date().toISOString()} ${films.length} films, ${matched.length} to refresh`);
if (!matched.length) process.exit(0);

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
let wd = {}; try { wd = await wikidata(matched.map(m => m.imdb)); } catch (e) { console.warn('wikidata', e.message); }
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
const text = JSON.stringify(mergeRatings(previous, items));   // films not refreshed now keep their record
parseRatings(text);
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cofilm-')), 'ratings.json');
try { fs.writeFileSync(tmp, text, { mode: 0o600 }); rclone('copyto', tmp, `${DIR}/ratings.json`, '--ignore-times'); }
finally { fs.rmSync(path.dirname(tmp), { recursive: true, force: true }); }
const n = k => Object.values(items).filter(x => x[k]?.v).length;
console.log(`saved ${Object.keys(items).length} films (IMDb ${n('imdb')}, RT ${n('rt')}, Douban ${n('db')})`);
