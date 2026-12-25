import { VIDEO_EXT, SUB_EXT, parseName, keyOf, tscore as titleScore, isFreshMeta, compactPerson, libraryMatches, lifeLine, decadeOf, filterMovieFacts, sortMovieFacts, titlesWithPerson, moviesFlowActive, moviePageSlice, videoHeight, heightLabel, byQuality, imdbIdIn } from './lib/catalog.mjs?v=156';
import { initMovieHelix, helixOrder } from './lib/helix.mjs?v=156';
import { createMicrosoftAuth } from './lib/msauth.mjs?v=156';
import { createGraph, GRAPH as API } from './lib/graph.mjs?v=156';
import { SECTIONS, createSync, pruneState, libraryRecord, staleRecords } from './lib/sync.mjs?v=156';
const auth = createMicrosoftAuth({ clientId: 'a99291ba-75f8-4d2e-81b7-8e73eed9da5e', redirectUri: 'https://joey4wong.github.io/CoFilm/' });
const graph = createGraph(auth.getAccessToken);
const odGet = graph.get;
let signedIn = false;
const META = 'https://v3-cinemeta.strem.io';
const LS = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) {
    const s = JSON.stringify(v);
    try { localStorage.setItem(k, s); } catch { try { pruneStorage(); localStorage.setItem(k, s); } catch {} }
  },
  del(k) { localStorage.removeItem(k); },
};
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const state = { items: [], byKey: new Map(), byFile: new Map(), listedAt: 0 };
const itemOf = k => state.byKey.get(k);
const fileOf = id => state.byFile.get(id);
// Re-fetchable caches of titles that left the library are dropped; a resume point only once it is 60 days old,
// because a OneDrive subfolder that failed to list once must not cost anyone their place in a film.
function pruneStorage() {
  if (!state.items.length) return;
  const meta = new Set(), ids = new Set(), walls = new Set();
  for (const it of state.items) {
    meta.add(metaKey(it.parsed));
    if (it.meta?.id) ids.add(it.meta.id);
    if (wallKey(it)) walls.add(wallKey(it));
  }
  const now = Date.now();
  for (const k of Object.keys(localStorage)) {
    const [p, rest] = [k.slice(0, k.indexOf(':')), k.slice(k.indexOf(':') + 1)];
    const drop = p === 'meta4' ? !meta.has(k)
      : p === 'tmdbc' || p === 'tmdbt' ? !ids.has(rest)
      : p === 'tmdbw' ? !walls.has(k)
      : p === 'tmdbp' ? now - (LS.get(k)?.t || 0) > 7 * 864e5
      : p === 'pos' || p === 'subd' ? !fileOf(rest) && now - (LS.get(k)?.at || 0) > 60 * 864e5
      : false;
    if (drop) localStorage.removeItem(k);
  }
}

// Building thumbnails makes OneDrive answer ~30% slower (measured median 1.07 s vs 0.73 s), so the listing has none.
// A still is only needed where TMDB has no poster; those few are asked for one by one afterwards.
const stillOf = f => f.thumbnails?.[0]?.large?.url || f.thumbnails?.[0]?.medium?.url;
async function fetchStills(files) {
  const raw = new Map(files.map(f => [f.id, f]));
  const want = state.items.filter(it => !it.meta?.poster).map(it => raw.get(it.files[0].id)).filter(f => f && !stillOf(f) && f.parentReference?.driveId);
  if (!want.length) return;
  await pool(want, 4, async f => {
    try {
      const j = await odGet(`${API}/drives/${f.parentReference.driveId}/items/${f.id}?$select=id&$expand=thumbnails($select=large,medium)`);
      const u = stillOf(j); if (!u) return;
      f.thumbnails = [{ large: { url: u } }];
      const x = fileOf(f.id)?.f; if (x) x.thumb = u;
    } catch (e) { console.warn('still', e); }
  });
  saveFiles(files); scheduleRender();
}

// ---------- metadata (Cinemeta, no API key) ----------
const TMDB_API = 'https://api.themoviedb.org/3';
// Metadata requests must never turn a flaky network or a rate limit (HTTP 429) into "no such film".
async function fetchJson(url, tries = 4) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return await r.json();
      last = new Error('HTTP ' + r.status);
      if (r.status !== 429 && r.status < 500) break;          // 4xx other than 429: retrying will not help
      const wait = Number(r.headers.get('retry-after')) * 1000;
      await new Promise(res => setTimeout(res, Math.min(5000, wait || 600 * 2 ** i)));
    } catch (e) { last = e; await new Promise(res => setTimeout(res, 500 * 2 ** i)); }
  }
  throw last;
}
const tmdbKey = () => LS.get('tmdb:key');
const tmdb = (path, key = tmdbKey()) => fetchJson(`${TMDB_API}${path}${path.includes('?') ? '&' : '?'}api_key=${key}`);
// TMDB search: returns full TMDB details (with external_ids) of the best match, or null
async function tmdbLookup(p, key, tmdbId) {
  if (!tmdbId) {
    const tries = [p.title]; if (/^the /i.test(p.title)) tries.push(p.title.slice(4));
    for (const t of tries) {
      for (const yp of p.year ? [`&year=${p.year}`, ''] : ['']) {
        const j = await tmdb(`/search/movie?query=${encodeURIComponent(t)}${yp}`, key);
        let best = null, bs = 0;
        for (const x of j.results || []) {
          const y = parseInt((x.release_date || '0').slice(0, 4), 10);
          const dy = p.year && y ? Math.abs(y - p.year) : 0;
          if (p.year && y && dy > 1) continue;
          const s = Math.max(titleScore(x.title, t), titleScore(x.original_title, t)) - dy * 0.3 + Math.min(x.popularity || 0, 50) / 100 + (x.poster_path ? 0.2 : 0);
          if (s > bs) { bs = s; best = x; }
        }
        if (best && bs >= 1) { tmdbId = best.id; break; }
      }
      if (tmdbId) break;
    }
  }
  if (!tmdbId) return null;
  return tmdb(`/movie/${tmdbId}?append_to_response=external_ids`, key);
}
const metaKey = p => 'meta4:' + p.kind + ':' + keyOf(p);
// Older cache generations may hold wrong matches or dead poster URLs; drop them once.
try { Object.keys(localStorage).filter(k => /^meta[0-9]?:/.test(k) && !k.startsWith('meta4:')).forEach(k => localStorage.removeItem(k)); } catch {}
function cachedMetadata(p) {
  const entry = LS.get(metaKey(p));
  return { entry, fresh: isFreshMeta(entry) };
}
async function findMeta(p) {
  const vk = metaKey(p), { entry: cached, fresh } = cachedMetadata(p);
  if (fresh) return cached.ok ? cached.m : null;
  let m = null;
  try {
    const manual = fixOf(p.kind + ':' + keyOf(p));
    let id = manual, td = null;
    const key = tmdbKey();
    // 1) TMDB first (more accurate matching), unless a manual IMDb fix exists
    if (key) {
      try {
        if (manual) {
          const hit = (await tmdb(`/find/${manual}?external_source=imdb_id`, key)).movie_results?.[0];
          if (hit) td = await tmdbLookup(p, key, hit.id);
        } else td = await tmdbLookup(p, key);
        if (td && !id) id = td.external_ids?.imdb_id || td.imdb_id || null;
      } catch (e) { console.warn('tmdb search', p.title, e); }
    }
    // 2) Cinemeta search as fallback when TMDB has nothing
    if (!id && !td) {
      const tries = [p.title];
      if (/^the /i.test(p.title)) tries.push(p.title.slice(4));
      for (const t of tries) {
        const j = await fetchJson(`${META}/catalog/${p.kind}/top/search=${encodeURIComponent(t)}.json`);
        const list = j.metas || [];
        const yr = x => parseInt(x.releaseInfo || x.year || '0', 10);
        let hit = null, best = 0;
        for (const x of list) {
          const dy = p.year ? Math.abs(yr(x) - p.year) : 0;
          if (dy > 1) continue;
          const s = titleScore(x.name, t) - dy * 0.3;
          if (s > best) { best = s; hit = x; }
        }
        if (hit && best < 1) hit = null;
        if (!hit && p.year) hit = list.slice(0, 3).find(x => yr(x) === p.year) || null;
        if (!hit && !p.year) hit = list[0] || null;
        if (hit) { id = hit.imdb_id || hit.id; break; }
      }
    }
    // 3) details: Cinemeta (IMDb rating, logo) merged with TMDB (synopsis, poster, backdrop)
    let d = null;
    if (id) { try { d = (await fetchJson(`${META}/meta/${p.kind}/${id}.json`)).meta; } catch {} }
    if (d || td) {
      const T = td || {}, I = 'https://image.tmdb.org/t/p/';
      const tGenres = (T.genres || []).map(g => g.name.replace('Science Fiction', 'Sci-Fi')).filter(Boolean);
      m = {
        id: id || ('tmdb' + T.id), tmdbId: T.id || d?.moviedb_id,
        name: T.title || d?.name, year: (T.release_date || '').slice(0, 4) || d?.releaseInfo || d?.year,
        desc: T.overview || d?.description,
        rating: d?.imdbRating || (T.vote_average ? T.vote_average.toFixed(1) : ''),
        imdbRating: d?.imdbRating || null, ratingSource: d?.imdbRating ? 'IMDb' : 'TMDB',
        genres: tGenres.length ? tGenres : (d?.genres || d?.genre || []),
        cast: d?.cast || [], director: d?.director || [], runtime: T.runtime ? T.runtime + ' min' : d?.runtime,
        poster: T.poster_path ? I + 'w500' + T.poster_path : (id ? `https://images.metahub.space/poster/medium/${id}/img` : ''),
        background: T.backdrop_path ? I + 'w1280' + T.backdrop_path : (T.poster_path ? I + 'w1280' + T.poster_path : d?.background),
        country: (T.production_countries || []).map(c => c.name).join(', ') || d?.country,
        logo: d?.logo || (id ? `https://images.metahub.space/logo/medium/${id}/img` : ''), writer: d?.writer || [], awards: d?.awards,
      };
    }
  } catch (e) { console.warn('meta', p.title, e); }
  if (!m && cached?.ok) { LS.set(vk, { ...cached, t: Date.now() }); return cached.m; }
  LS.set(vk, { ok: !!m, m, t: Date.now() });
  return m;
}
// A poster that fails to load triggers one fresh metadata lookup per title per visit.
const healedPosters = new Set();
window.cofilmPosterFailed = img => {
  const href = img.closest('.card')?.getAttribute('href') || '';
  let it; try { it = href.startsWith('#/t/') && itemOf(decodeURIComponent(href.slice(4))); } catch {}
  if (!it || !it.meta || healedPosters.has(it.key)) return;
  healedPosters.add(it.key);
  const was = it.meta.poster;
  LS.del(metaKey(it.parsed));
  findMeta(it.parsed).then(nm => { if (nm && nm.poster && nm.poster !== was) { it.meta = nm; scheduleRender(); } }).catch(() => {});
};
async function pool(arr, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < arr.length) { const k = i++; await fn(arr[k], k); } }));
}

// ---------- build library ----------
function buildItems(files) {
  const vids = files.filter(f => VIDEO_EXT.test(f.name) || f.video || /^video\//.test(f.file?.mimeType || '') || (f.size > 3e8 && !SUB_EXT.test(f.name)));
  const subs = files.filter(f => SUB_EXT.test(f.name));
  const stem = n => n.replace(/\.[a-z0-9]{2,4}$/i, '').replace(/\.+$/, '').toLowerCase();
  const findSubs = v => {
    const s = stem(v.name);
    let hits = subs.filter(x => stem(x.name) === s || stem(x.name).startsWith(s));
    if (!hits.length) {
      const p = parseName(v.name), first = p.title.split(' ')[0].toLowerCase();
      const c = subs.filter(x => { const q = parseName(x.name); return q.year === p.year && q.title.split(' ')[0].toLowerCase() === first; });
      if (c.length) hits = c;
    }
    return hits;
  };
  const map = new Map();
  for (const v of vids) {
    const p = parseName(v.name);
    if (p.kind === 'series') continue;                           // TV episodes in OneDrive are ignored
    const k = p.kind + ':' + keyOf(p);
    const file = { id: v.id, name: v.name, size: v.size, added: Date.parse(v.lastModifiedDateTime || v.createdDateTime),
      video: v.video, thumb: stillOf(v), subs: findSubs(v).map(s => ({ id: s.id, name: s.name })) };
    if (!map.has(k)) map.set(k, { key: k, parsed: p, files: [], added: 0 });
    const it = map.get(k);
    it.files.push(file);
    it.added = Math.max(it.added, file.added);
  }
  for (const it of map.values()) it.files.sort(byQuality);   // the best version leads
  return [...map.values()];
}

let loading = false;
let listingSettled = false; // first OneDrive listing finished (or failed)
// Loading screen (#boot): the glitching wallpaper, from the return from Microsoft until the films are on the page.
let bootAt = $('#boot').hidden ? 0 : performance.now();
function showBoot() { const b = $('#boot'); if (!bootAt) bootAt = performance.now(); b.classList.remove('done'); b.hidden = false; }
function hideBoot(now) {
  const b = $('#boot'); if (b.hidden) return;
  const done = () => { bootAt = 0; b.classList.add('done'); setTimeout(() => { if (b.classList.contains('done')) b.hidden = true; }, 450); };
  if (now) { bootAt = 0; b.hidden = true; } else setTimeout(done, Math.max(0, 1000 - (performance.now() - bootAt)));   // never a mere blink
}
function saveFiles(files) {
  sessionStorage.setItem('cofilm:files', JSON.stringify(files.map(f => ({
    id: f.id, name: f.name, size: f.size,
    createdDateTime: f.createdDateTime, lastModifiedDateTime: f.lastModifiedDateTime,
    video: f.video && { width: f.video.width, height: f.video.height, fourCC: f.video.fourCC },
    file: f.file && { mimeType: f.file.mimeType }, thumbnails: stillOf(f) ? [{ large: { url: stillOf(f) } }] : undefined,
    parentReference: f.parentReference?.driveId ? { driveId: f.parentReference.driveId } : undefined,
    __path: f.__path,
  }))));
  sessionStorage.setItem('cofilm:listedAt', Date.now());
}
async function applyFiles(files, { refreshMetadata = true } = {}) {
  const old = new Map(state.items.map(it => [it.key, it.meta]));
  const before = state.items.length;
  state.items = buildItems(files);
  state.byKey = new Map(state.items.map(it => [it.key, it]));
  state.byFile = new Map(state.items.flatMap(it => it.files.map(f => [f.id, { it, f }])));
  const pending = [];
  for (const it of state.items) {
    const { entry, fresh } = cachedMetadata(it.parsed);
    it.meta = old.has(it.key) ? old.get(it.key) : entry?.ok ? entry.m : null;
    it.metaPending = refreshMetadata && !entry && !it.meta;   // first lookup still running: show the title, not a still
    if (!fresh) pending.push(it);
  }
  render(); // Show the cached library immediately; don't wait for metadata requests.
  if (refreshMetadata && pending.length) {
    await pool(pending, 6, async it => { const m = await findMeta(it.parsed); const was = it.metaPending; it.metaPending = false; if (m !== it.meta || was) { it.meta = m; scheduleRender(); } });
    render();
  }
  applyErotic();
  return state.items.length - before;
}
async function load(force) {
  if (!signedIn) { openSetup(); return; }
  if (loading) return; loading = true;
  try {
    const cached = JSON.parse(sessionStorage.getItem('cofilm:files') || 'null');
    if (!cached && !state.items.length && !listingSettled) showBoot(); else hideBoot();
    if (cached && !state.items.length && !force) await applyFiles(cached, { refreshMetadata: false });
    const files = await graph.listFilms();
    const known = new Map((cached || []).map(f => [f.id, f.thumbnails]));
    for (const f of files) if (!f.thumbnails && known.get(f.id)) f.thumbnails = known.get(f.id);
    saveFiles(files);
    const applied = applyFiles(files);   // renders the library synchronously, then fills in metadata
    if (state.items.length) hideBoot();
    const added = await applied;
    fetchStills(files).catch(e => console.warn('stills', e));
    pruneStorage();
    publishLibrary().catch(e => console.warn('library list', e));
    if (force || !cached) toast(`${state.items.length} titles`, 2500);
    else if (added > 0) toast(`${added} new title${added > 1 ? 's' : ''} added`, 4000);
  } catch (e) {
    if (e.status === 401) { signOut(); return; }
    toast(`Loading failed: ${e.message}. Tap refresh to retry.`, 8000);
  } finally {
    loading = false; hideBoot();
    if (!listingSettled) { listingSettled = true; if (!state.items.length) scheduleRender(); }
  }
}
// re-check OneDrive every 5 minutes while the page is open, and when you come back to the tab
setInterval(() => { if (!document.hidden && $('#player').hidden) { load(); syncNow(); } }, 5 * 60e3);
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - (Number(sessionStorage.getItem('cofilm:listedAt')) || 0) > 2 * 60e3 && $('#player').hidden) load(); });
async function freshFile(f) {
  return { ...f, url: await graph.download(f.id) };
}

// ---------- watch state: kept on this device, shared through CoFilm's OneDrive app folder ----------
// Local keys: pos:<file>, subd:<file>, seen:<film>, fix:<film>. Each value has `at`; { x: 1 } means removed.
const SEEN_AT = .92;                                             // the credits: from here on the film counts as watched
function readWatchState() {
  const out = { v: 1 };
  for (const s of SECTIONS) out[s] = {};
  for (const k of Object.keys(localStorage)) {
    const i = k.indexOf(':'), s = k.slice(0, i);
    if (!SECTIONS.includes(s)) continue;
    const v = LS.get(k);
    if (typeof v === 'string') out[s][k.slice(i + 1)] = { id: v, at: 1 };   // a match fix saved before syncing existed
    else if (v && typeof v === 'object') out[s][k.slice(i + 1)] = v;
  }
  return out;
}
function applyWatchState(merged) {
  const mine = readWatchState();
  let changed = false;
  for (const s of SECTIONS) for (const [k, v] of Object.entries(merged[s])) {
    if ((mine[s][k]?.at || 0) >= (v.at || 0)) continue;
    LS.set(s + ':' + k, v); changed = true;
    if (s === 'fix') { LS.del('meta4:' + k); const it = itemOf(k); if (it) refreshMeta(it); }
  }
  if (changed && $('#player').hidden) scheduleRender();
}
const watchSync = createSync({
  store: { read: graph.readApp, write: graph.writeApp }, read: readWatchState, apply: applyWatchState,
  tidy: s => (state.items.length ? pruneState(s, id => !!fileOf(id)) : s),
});
const syncFailed = e => console.warn('sync', e);                 // never in the way of watching: the next change tries again
const syncNow = () => { if (signedIn) { watchSync.sync().catch(syncFailed); loadRatings(); } };
const syncSoon = (ms = 1500) => { if (signedIn) watchSync.touch(ms, syncFailed); };
const posOf = id => { const p = LS.get('pos:' + id); return p && !p.x ? p : null; };
const seenOf = it => LS.get('seen:' + it.key);
const isSeen = it => !!seenOf(it)?.on;
function setSeen(it, on) { LS.set('seen:' + it.key, { on, at: Date.now() }); syncSoon(); }
function fixOf(key) { const v = LS.get('fix:' + key); return typeof v === 'string' ? v : v && !v.x ? v.id : null; }
// Unfinished and not dismissed. A film marked as watched returns only when it is played again.
function continuing(it) {
  const p = progressOf(it), s = seenOf(it);
  return !!p && !p.h && p.t > 30 && p.t < p.d * SEEN_AT && !(s?.on && s.at >= p.at);
}
function dismissContinue(it) {
  for (const f of it.files) { const p = posOf(f.id); if (p) LS.set('pos:' + f.id, { ...p, h: 1, at: Date.now() }); }
  syncSoon();
}
// The version PLAY opens: the one chosen or watched last, otherwise the best picture.
function playFile(it) {
  const v = LS.get('ver:' + it.key), p = progressOf(it), chosen = v && it.files.find(f => f.id === v.id);
  return chosen && (v.at || 0) >= (p?.at || 0) ? chosen : p?.f || chosen || it.files[0];
}
async function refreshMeta(it) {
  LS.del(metaKey(it.parsed));
  const m = await findMeta(it.parsed);
  if (m) { it.meta = m; applyErotic(); scheduleRender(); }
  return m;
}
/** Match a film to an IMDb ID by hand; '' returns to the automatic match. A failed lookup changes nothing. */
async function saveFix(it, id) {
  const fk = 'fix:' + it.key, mk = metaKey(it.parsed), oldFix = LS.get(fk), oldMeta = LS.get(mk);
  LS.set(fk, id ? { id, at: Date.now() } : { x: 1, at: Date.now() });
  const m = await refreshMeta(it);
  if (m?.name) { syncSoon(); publishLibrary().catch(e => console.warn('library list', e)); return true; }
  if (oldFix) LS.set(fk, oldFix); else LS.del(fk);
  if (oldMeta) LS.set(mk, oldMeta); else LS.del(mk);
  return false;
}
// The ratings job on the Mac works from this list, so it needs neither the TMDB key nor its own matching.
let publishing = false;
async function publishLibrary() {
  if (publishing || !signedIn || !state.items.length) return;
  publishing = true;
  try {
    const file = await graph.readApp('library.json'), old = file?.data?.films || {}, key = tmdbKey();
    const films = Object.fromEntries(Object.entries(old).filter(([k]) => itemOf(k)));
    const stale = staleRecords(state.items, films, !!key);
    await pool(stale, 4, async it => {
      let details = null;
      if (key && it.meta.tmdbId) { try { details = await tmdb(`/movie/${it.meta.tmdbId}?append_to_response=translations,alternative_titles,keywords`, key); } catch (e) { console.warn('tmdb details', e); } }
      films[it.key] = libraryRecord(it, details);
    });
    if (!stale.length && Object.keys(old).length === Object.keys(films).length) return;
    await graph.writeApp('library.json', { v: 1, films }, file?.etag);   // lost a race: the next refresh does it
  } finally { publishing = false; }
}

// ---------- subtitles ----------
function assToSrt(txt) {
  const lines = txt.split(/\r?\n/); let fmt = null, n = 0; const out = [];
  const t = s => { const m = s.trim().match(/(\d+):(\d+):(\d+)[.:](\d+)/); if (!m) return '00:00:00,000'; return `${m[1].padStart(2, '0')}:${m[2]}:${m[3]},${(m[4] + '00').slice(0, 3)}`; };
  for (const l of lines) {
    if (/^Format:/i.test(l) && !fmt) { const f = l.slice(7).split(',').map(x => x.trim().toLowerCase()); if (f.includes('text')) fmt = f; continue; }
    if (!/^Dialogue:/i.test(l) || !fmt) continue;
    const parts = l.slice(9).split(','); const text = parts.slice(fmt.length - 1).join(',');
    const start = parts[fmt.indexOf('start')], end = parts[fmt.indexOf('end')];
    const clean = text.replace(/\{[^}]*\}/g, '').replace(/\\N/gi, '\n').replace(/\\h/g, ' ').trim();
    if (clean) out.push(`${++n}\n${t(start)} --> ${t(end)}\n${clean}\n`);
  }
  return out.join('\n');
}
async function subBlob(s) {
  const buf = await (await fetch(await graph.download(s.id))).arrayBuffer();
  let txt = new TextDecoder('utf-8').decode(buf);
  if (txt.includes('\uFFFD')) {                       // not UTF-8: try UTF-16 (BOM) or Chinese GBK/GB18030
    const b = new Uint8Array(buf);
    try { txt = new TextDecoder(b[0] === 0xFF && b[1] === 0xFE ? 'utf-16le' : b[0] === 0xFE && b[1] === 0xFF ? 'utf-16be' : 'gb18030').decode(buf); } catch {}
  }
  txt = txt.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');   // strip BOM, Windows line endings break the parser
  if (/\.(ass|ssa)$/i.test(s.name)) txt = assToSrt(txt);
  if (!/\.vtt$/i.test(s.name)) txt = txt.replace(/(\d\d:\d\d:\d\d)\.(\d{3})/g, '$1,$2').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  const cjk = /[\u4e00-\u9fff]/.test(txt), latin = /[A-Za-z]{3,}.*\n/.test(txt.replace(/^\d+\n[\d:,.\- >]+\n/gm, ''));
  const lang = cjk && latin ? { code: 'zh', label: 'Chinese & English' } : cjk ? { code: 'zh', label: 'Chinese' } : { code: 'en', label: 'English' };
  if (/\.vtt$/i.test(s.name)) return { url: URL.createObjectURL(new Blob([txt], { type: 'text/vtt' })), fmt: 'vtt', lang };
  return { url: URL.createObjectURL(new Blob([txt], { type: 'text/plain' })), fmt: 'srt', lang };
}


// ---------- OneDrive read-ahead source ----------
// The player's demuxer issues many small range reads. Each OneDrive request costs ~200-300 ms of latency,
// so we fetch big aligned blocks (in parallel), keep them in an LRU cache and prefetch ahead of playback.
class ODSource {
  constructor(file, refresh, { resumeAt = 0 } = {}) {
    this.f = file; this.url = file.url; this.size = file.size; this.refresh = refresh;
    // Resuming: the engine first reads the head of the file to identify the streams, then jumps to the saved
    // spot. Read-ahead from that head is wasted (measured ~34 MB on a 4K film), so hold it until playback
    // reaches the middle of the file or starts.
    this.holdAhead = resumeAt > 0;
    this.BS = 4 * 1024 * 1024; this.MAX = 56; this.AHEAD = 8; this.PAR = 4;
    this.cache = new Map(); this.inflight = 0; this.queue = []; this.last = -1;
  }
  async getSize() { return this.size; }
  getKey() { return 'od:' + this.f.id; }
  seek(o) { return o; } getPosition() { return 0; } close() { this.cache.clear(); this.closed = true; }
  async readSmall(offset, length, retry = 0, signal) {   // direct small range request (for scattered reads, bypasses the block cache)
    try {
      const r = await fetch(this.url, { signal, headers: { Range: `bytes=${offset}-${offset + length - 1}` } });
      if (r.status === 401 || r.status === 403 || r.status === 404) throw Object.assign(new Error('expired'), { expired: true });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.arrayBuffer();
    } catch (e) {
      if (retry >= 3 || this.closed || signal?.aborted) throw e;
      if (e.expired && this.refresh) { const u = await this.refresh(); if (u) this.url = u; } else await new Promise(r => setTimeout(r, 400 * (retry + 1)));
      return this.readSmall(offset, length, retry + 1, signal);
    }
  }
  _slot(fn) {
    return new Promise((res, rej) => {
      const run = () => { this.inflight++; fn().then(res, rej).finally(() => { this.inflight--; const n = this.queue.shift(); if (n) n(); }); };
      this.inflight < this.PAR ? run() : this.queue.push(run);
    });
  }
  async _fetch(i, retry = 0) {
    const start = i * this.BS, end = Math.min(this.size, start + this.BS) - 1;
    try {
      const r = await fetch(this.url, { headers: { Range: `bytes=${start}-${end}` } });
      if (r.status === 401 || r.status === 403 || r.status === 404) throw Object.assign(new Error('expired'), { expired: true });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.arrayBuffer();
    } catch (e) {
      if (retry >= 3 || this.closed) throw e;
      if (e.expired && this.refresh) { const u = await this.refresh(); if (u) this.url = u; }
      else await new Promise(r => setTimeout(r, 400 * (retry + 1)));
      return this._fetch(i, retry + 1);
    }
  }
  _block(i, prio) {
    let p = this.cache.get(i);
    if (p) { this.cache.delete(i); this.cache.set(i, p); return p; }
    p = prio ? this._fetch(i) : this._slot(() => this._fetch(i));
    p.catch(() => this.cache.delete(i));
    this.cache.set(i, p);
    while (this.cache.size > this.MAX) this.cache.delete(this.cache.keys().next().value);
    return p;
  }
  async read(offset, length) {
    if (offset >= this.size) return new ArrayBuffer(0);
    const endB = Math.min(this.size, offset + length);
    const first = Math.floor(offset / this.BS), last = Math.floor((endB - 1) / this.BS);
    const edge = 64 * 1024 * 1024;
    if (this.holdAhead && offset > edge && endB < this.size - edge) this.holdAhead = false;
    // prefetch ahead when reading forward (playback), not for one-off probes at the end of the file
    if (!this.holdAhead && this.last >= 0 && first >= this.last && first - this.last <= 2) {
      const maxB = Math.floor((this.size - 1) / this.BS);
      for (let i = last + 1; i <= Math.min(maxB, last + this.AHEAD); i++) if (!this.cache.has(i)) this._block(i, false);
    }
    this.last = last;
    return this.readShared(offset, length);
  }
  // Same block cache as the engine, without moving its read-ahead position: for side readers such as the
  // embedded-subtitle index, so the same bytes are never downloaded twice.
  async readShared(offset, length) {
    if (offset >= this.size) return new ArrayBuffer(0);
    const endB = Math.min(this.size, offset + length);
    const first = Math.floor(offset / this.BS), last = Math.floor((endB - 1) / this.BS);
    const parts = [];
    for (let i = first; i <= last; i++) parts.push(this._block(i, true));
    const bufs = await Promise.all(parts);
    const out = new Uint8Array(endB - offset);
    let pos = 0;
    for (let k = 0; k < bufs.length; k++) {
      const b = new Uint8Array(bufs[k]), bStart = (first + k) * this.BS;
      const s = Math.max(offset, bStart) - bStart, e = Math.min(endB, bStart + b.length) - bStart;
      out.set(b.subarray(s, e), pos); pos += e - s;
    }
    return out.buffer;
  }
}


// ---------- Embedded MP4 subtitles (mov_text) ----------
// In big MP4s the subtitle samples are interleaved across the whole file, which the player's own reader cannot
// fetch efficiently over HTTP. We read the MP4 index, then fetch only the subtitle samples near the playback position.
const LANGS = { eng: 'English', spa: 'Spanish', fra: 'French', fre: 'French', zho: 'Chinese', chi: 'Chinese', deu: 'German', ger: 'German', ita: 'Italian', jpn: 'Japanese', kor: 'Korean', por: 'Portuguese', rus: 'Russian', ara: 'Arabic', hin: 'Hindi', tha: 'Thai', nld: 'Dutch', dut: 'Dutch', swe: 'Swedish', tur: 'Turkish', pol: 'Polish', und: 'Subtitles' };
async function readMp4Subtitles(src) {
  const size = src.size, td = new TextDecoder();
  // Index/header probes should not download a 4 MB video block for 16 bytes.
  const rd = async (o, l) => new DataView(await src.readSmall(o, l));
  let off = 0, moov = null;
  while (off < size) {
    const b = await rd(off, 16); let sz = b.getUint32(0); const ty = td.decode(new Uint8Array(b.buffer, 4, 4)); if (sz === 1) sz = Number(b.getBigUint64(8)); if (sz === 0) sz = size - off;
    if (ty === 'moov') { moov = new DataView(await src.readShared(off, Math.min(sz, 64 * 1024 * 1024))); break; }   // shared with the engine
    if (sz < 8) return [];
    off += sz;
  }
  if (!moov) return [];
  const u8 = new Uint8Array(moov.buffer), t4 = o => td.decode(u8.subarray(o, o + 4));
  const kids = (s, e) => { const r = []; let p = s; while (p + 8 <= e) { let sz = moov.getUint32(p); const ty = t4(p + 4); let h = 8; if (sz === 1) { sz = Number(moov.getBigUint64(p + 8)); h = 16; } if (sz < 8) break; r.push({ ty, s: p + h, e: p + sz }); p += sz; } return r; };
  const find = (n, ty) => kids(n.s, n.e).find(k => k.ty === ty);
  const tracks = [];
  for (const tk of kids(8, moov.byteLength).filter(k => k.ty === 'trak')) {
    try {
      const mdia = find(tk, 'mdia'), hdlr = find(mdia, 'hdlr'), htype = t4(hdlr.s + 8);
      if (htype !== 'sbtl' && htype !== 'text' && htype !== 'subt') continue;
      const mdhd = find(mdia, 'mdhd'), ver = moov.getUint8(mdhd.s);
      const ts = ver === 1 ? moov.getUint32(mdhd.s + 20) : moov.getUint32(mdhd.s + 12);
      const lp = moov.getUint16(ver === 1 ? mdhd.s + 32 : mdhd.s + 20);
      const lang = String.fromCharCode(((lp >> 10) & 31) + 96, ((lp >> 5) & 31) + 96, (lp & 31) + 96);
      const stbl = find(find(mdia, 'minf'), 'stbl'), stsd = find(stbl, 'stsd');
      const fmt = t4(stsd.s + 12); if (fmt !== 'tx3g') continue;
      const stts = find(stbl, 'stts'), stsc = find(stbl, 'stsc'), stsz = find(stbl, 'stsz'), stco = find(stbl, 'stco') || find(stbl, 'co64');
      const n = moov.getUint32(stsz.s + 8), fixed = moov.getUint32(stsz.s + 4);
      const sizes = new Array(n); for (let i = 0; i < n; i++) sizes[i] = fixed || moov.getUint32(stsz.s + 12 + i * 4);
      const nc = moov.getUint32(stco.s + 4), is64 = stco.ty === 'co64';
      const cho = i => is64 ? Number(moov.getBigUint64(stco.s + 8 + i * 8)) : moov.getUint32(stco.s + 8 + i * 4);
      const ns = moov.getUint32(stsc.s + 4), sc = []; for (let i = 0; i < ns; i++) sc.push([moov.getUint32(stsc.s + 8 + i * 12), moov.getUint32(stsc.s + 12 + i * 12)]);
      const offs = new Array(n); let si = 0;
      for (let c = 0; c < nc && si < n; c++) {
        let spc = 0; for (let k = 0; k < sc.length; k++) if (sc[k][0] <= c + 1) spc = sc[k][1];
        let o = cho(c); for (let j = 0; j < spc && si < n; j++, si++) { offs[si] = o; o += sizes[si]; }
      }
      const ne = moov.getUint32(stts.s + 4), times = new Array(n), durs = new Array(n); let ti = 0, tt = 0;
      for (let e = 0; e < ne; e++) { const cnt = moov.getUint32(stts.s + 8 + e * 8), d = moov.getUint32(stts.s + 12 + e * 8); for (let k = 0; k < cnt && ti < n; k++, ti++) { times[ti] = tt / ts; durs[ti] = d / ts; tt += d; } }
      tracks.push({ lang, n, offs, sizes, times, durs, loaded: new Uint8Array(n) });
    } catch (e) { console.warn('subtitle track parse', e); }
  }
  return tracks;
}
function startEmbeddedSubs(el, src, playToken) {
  let timer = 0, job = null, generation = 0, tracks = [], engine = null, nativeTracks = null;
  const td = new TextDecoder();
  const stopJob = () => { generation++; job?.controller.abort(); job = null; };
  const wake = () => { stopJob(); if (!playToken.dead) pulse(); };
  playToken.stop = () => {
    playToken.dead = true; stopJob(); clearInterval(timer);
    el.removeEventListener('seeking', wake);
    el.removeEventListener('subtitletrackchange', onChoice);
  };
  function onChoice() {
    const lang = el.getSubtitleLangs?.().find(t => t.active)?.lang || null;
    if (job && lang !== job.lang) wake(); else pulse();
  }
  function register() {
    if (engine || !el.player || !el.duration) return !!engine;
    engine = el.player;
    // The same tx3g streams must not appear both as demuxer tracks and generated cues.
    // This guarded adapter is for the pinned movi-player version; keep other codecs intact.
    nativeTracks = engine.getSubtitleTracks.bind(engine);
    const original = nativeTracks();
    const active = engine.trackManager?.getActiveSubtitleTrack?.();
    const managed = original.filter(t => /^(mov_text|tx3g)$/i.test(t.codec) && tracks.some(x => x.lang === t.language));
    const selectedNative = managed.find(t => t.id === active?.id);
    const nativeVariant = selectedNative ? managed.filter(t => t.language === selectedNative.language).findIndex(t => t.id === selectedNative.id) : -1;
    engine.getSubtitleTracks = () => nativeTracks().filter(t => !/^(mov_text|tx3g)$/i.test(t.codec) || !tracks.some(x => x.lang === t.language));
    for (const t of tracks) el.appendSubtitleCues([], { lang: t.key, label: t.label, pending: false });
    const external = el.getSubtitleLangs?.().find(t => t.active);
    let remembered = null;
    try { remembered = localStorage.getItem('movi:pref:subtitlelang'); } catch {}
    const preferred = tracks.find(t => t.key === remembered) || tracks.find(t => t.lang === remembered);
    if (!external && remembered !== 'off') {
      const chosen = tracks.filter(t => t.lang === selectedNative?.language)[nativeVariant] || preferred || (!playToken.external ? tracks[0] : null);
      if (chosen) el.selectSubtitleLang(chosen.key);
    }
    el.updateSubtitleTrackMenu?.(); el.refreshOpenContextMenu?.();
    return true;
  }
  async function loadWindow(t, from, to, task) {
    const idx = [];
    for (let i = 0; i < t.n; i++) if (!t.loaded[i] && t.sizes[i] > 2 && t.times[i] <= to && t.times[i] + t.durs[i] > from) idx.push(i);
    // Cover the currently visible cue first, not every cue in a four-minute batch.
    idx.sort((a, b) => Math.abs(t.times[a] - task.position) - Math.abs(t.times[b] - task.position));
    let k = 0;
    await Promise.all(Array.from({ length: Math.min(4, idx.length) }, async () => {
      while (k < idx.length && !playToken.dead && task.generation === generation) {
        const i = idx[k++];
        try {
          const b = new Uint8Array(await src.readSmall(t.offs[i], t.sizes[i], 0, task.controller.signal));
          if (playToken.dead || task.generation !== generation) return;
          const len = (b[0] << 8) | b[1];
          const text = td.decode(b.subarray(2, 2 + len)).replace(/\r/g, '').trim();
          // Publish every completed cue immediately. Never wait for unrelated requests.
          if (!text || el.appendSubtitleCues([{ start: t.times[i], end: t.times[i] + Math.max(t.durs[i], 1.2), text }], { lang: t.key, label: t.label, pending: false })) t.loaded[i] = 1;
        } catch (e) { /* An aborted seek or temporary network error is retried near the new position. */ }
      }
    }));
  }
  function pulse() {
    if (playToken.dead || !tracks.length || !register() || job) return;
    // Wait for RESUME's initial seek instead of fetching subtitles from minute zero.
    if (playToken.startAt && Math.abs((el.currentTime || 0) - playToken.startAt) > 5 && !playToken.positionReady) return;
    playToken.positionReady = true;
    const chosen = el.getSubtitleLangs?.().find(t => t.active)?.lang;
    const t = tracks.find(t => t.key === chosen);
    if (!t) return; // Off or an external SRT: don't fetch other languages unnecessarily.
    const position = el.currentTime || 0;
    const task = { controller: new AbortController(), generation, lang: t.key, position };
    job = task;
    (async () => {
      await loadWindow(t, Math.max(0, position - 3), position + 12, task);
      if (!playToken.dead && task.generation === generation) await loadWindow(t, position + 12, position + 60, task);
    })().catch(e => console.warn('subtitle window', e)).finally(() => { if (job === task) job = null; });
  }
  (async () => {
    try { tracks = await readMp4Subtitles(src); } catch (e) { console.warn('embedded subs', e); return; }
    if (!tracks.length || playToken.dead) return;
    // Keep distinct tracks, including alternate/forced versions. Remove only duplicate paths.
    const counts = {}, numbered = {};
    for (const t of tracks) counts[t.lang] = (counts[t.lang] || 0) + 1;
    for (const t of tracks) {
      const n = numbered[t.lang] = (numbered[t.lang] || 0) + 1;
      t.key = 'emb-' + t.lang + (n > 1 ? '-' + n : '');
      t.label = (LANGS[t.lang] || t.lang.toUpperCase()) + (counts[t.lang] > 1 ? ' (' + n + ')' : '');
    }
    tracks.sort((a, b) => (a.lang === 'eng' ? 0 : 1) - (b.lang === 'eng' ? 0 : 1));
    el.addEventListener('seeking', wake);
    el.addEventListener('subtitletrackchange', onChoice);
    timer = setInterval(pulse, 1000); pulse();
  })();
}

// ---------- player ----------
// Keep the multi-megabyte player off the browsing path. Download only when PLAY/RESUME is pressed.
// The CDN copy is the daily source; vendor/movi-player/<same version>/ is a byte-identical copy served by this site,
// used when the CDN fails or stalls. element.js embeds its WASM, so that one file is the whole engine.
const MOVI_VERSION = '0.4.1';
const PLAYER_CDN = `https://cdn.jsdelivr.net/npm/movi-player@${MOVI_VERSION}/dist/element.js`;
const PLAYER_LOCAL = new URL(`vendor/movi-player/${MOVI_VERSION}/element.js`, import.meta.url).href;
const PLAYER_CDN_PATIENCE_MS = 12000;
let playerLib = null;
async function importPlayer() {
  const cdn = import(PLAYER_CDN);
  let timer;
  const stalled = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('player CDN is slow')), PLAYER_CDN_PATIENCE_MS); });
  try { return await Promise.race([cdn, stalled]); }
  catch (e) {
    console.warn('player CDN unavailable, using the copy hosted with this site', e);
    return Promise.any([import(PLAYER_LOCAL), cdn]);             // a slow CDN may still win; either copy is identical
  } finally { clearTimeout(timer); }
}
function loadPlayerLib() {
  return playerLib ||= importPlayer().catch(e => { playerLib = null; throw e; });
}
let player = null, saveTimer = 0, current = null, embTok = null;
// Fetch the ~11 MB engine when a viewer shows intent (opens a film, touches PLAY), never at site startup.
function warmPlayer() {
  if (navigator.connection?.saveData) return;
  loadPlayerLib().catch(() => {});
}
function savePosition() {
  if (!player || !current || !player.duration || player.currentTime <= 5) return;
  const id = current.f.id;
  if (player.ended || player.currentTime >= player.duration - 2) { if (posOf(id)) LS.set('pos:' + id, { x: 1, at: Date.now() }); }
  else LS.set('pos:' + id, { t: player.currentTime, d: player.duration, at: Date.now() });
  syncSoon(player.paused ? 1500 : 60e3);
}
// Subtitle offset in seconds, remembered per file. Positive shows the subtitles later.
const SUB_STEP = 0.5, SUB_FINE_STEP = 0.1;
const subDelayOf = id => Number(LS.get('subd:' + id)?.d) || 0;
const fmtSubDelay = d => (d > 0 ? '+' : d < 0 ? '\u2212' : '') + Math.abs(d).toFixed(1) + 's';
function setSubDelay(d) {
  if (!player || !current) return;
  d = Math.max(-300, Math.min(300, Math.round(d * 10) / 10));
  player.subtitleDelay = d;
  LS.set('subd:' + current.f.id, d ? { d, at: Date.now() } : { x: 1, at: Date.now() });
  syncSoon();
  $('#psubv').textContent = fmtSubDelay(d);
  toast('Subtitles ' + fmtSubDelay(d), 900);
}
const shiftSubs = delta => setSubDelay((Number(player?.subtitleDelay) || 0) + delta);
// iPhone Safari can only put a <video> into its own fullscreen player; movi paints to a canvas (that is how it plays
// MKV/HEVC), so on iPhone it fills the screen with CSS instead and turns a landscape film 90° on its side.
// Keep the picture upright and letterboxed, like iOS's own player; turning the phone gives a full landscape picture.
function keepFullscreenUpright(el) {
  el.updatePseudoFsRotation = function () { this.classList.remove('movi-pseudo-fs-rotate'); };
}
// White player chrome: the engine's own CSS variables are set from style.css. The one spot that breaks with a white
// theme is a settings switch that is on (white knob on a white fill), so its knob turns dark inside the shadow root.
function monoPlayerTheme(el) {
  const root = el?.shadowRoot;
  if (!root || root.querySelector('style[data-cofilm]')) return;
  const st = document.createElement('style');
  st.dataset.cofilm = '';
  st.textContent = '.movi-settings-switch.is-on .movi-settings-knob{background:#111}';
  root.appendChild(st);
}
async function play(fileId, restart) {
  const hit = fileOf(fileId);
  if (!hit) return;
  const it = hit.it;
  let f = hit.f;
  const lib = loadPlayerLib();                                   // download the engine while links refresh
  $('#ptitle').textContent = title(it);
  $('#psubv').textContent = fmtSubDelay(subDelayOf(f.id));
  const wrap = $('#pwrap');
  $('#player').classList.add('loading');                         // header shows only the title until the film plays
  wrap.innerHTML = `<div class="ploading"${it.meta?.background ? ` style="background-image:url('${esc(it.meta.background)}')"` : ''}><span class="pspinner" aria-label="Loading"></span></div>`;
  $('#player').hidden = false; document.body.style.overflow = 'hidden'; wakePlayerBar(); requestAnimationFrame(applyGlass);   // build the glass lens now that the button has a size
  if (!history.state?.player) history.pushState({ player: true }, '', location.href);  // Back closes the player
  try { f = await freshFile(f); } catch (e) { if (e.status === 401) signOut(); else closePlayer(); toast(e.message, 6000); return; }
  current = { it, f };
  // External subtitles download in parallel instead of one after another.
  const subs = Promise.all(f.subs.map(s => subBlob(s).then(b => ({ s, b }), e => { console.warn('subtitle load failed', s.name, e); return null; })));
  await lib;
  await customElements.whenDefined('movi-player');
  if (current?.f !== f) return;                                  // closed or switched while loading
  const saved = posOf(f.id);
  if (it.files.length > 1) LS.set('ver:' + it.key, { id: f.id, at: Date.now() });
  const startAt = !restart && saved && saved.t > 30 && saved.t < saved.d - 60 ? saved.t : 0;
  player = document.createElement('movi-player');
  player.setAttribute('controls', ''); player.setAttribute('crossorigin', 'anonymous');
  player.setAttribute('fallback', 'native'); player.setAttribute('persist', 'volume speed subtitlelang audiolang');
  player.setAttribute('thumb', '');
  player.setAttribute('title', $('#ptitle').textContent);         // lock screen / Now Playing name
  keepFullscreenUpright(player);
  if (it.meta?.background) player.setAttribute('poster', it.meta.background);
  if (startAt) player.setAttribute('startat', startAt.toFixed(2)); // open at the saved spot, not at 0 then seek
  if (subDelayOf(f.id)) player.setAttribute('subtitledelay', String(subDelayOf(f.id)));
  for (const x of await subs) {
    if (!x) continue;
    const tr = document.createElement('track');
    tr.kind = 'subtitles'; tr.label = x.b.lang.label; tr.srclang = x.b.lang.code; tr.src = x.b.url;
    if (x.b.fmt === 'srt') tr.dataset.format = 'srt';
    if (x.s === f.subs[0]) tr.default = true;
    player.appendChild(tr);
  }
  if (current?.f !== f) return;
  // Keep the artwork + spinner over the engine until the first frame plays (the canvas is black until then).
  const veil = wrap.querySelector('.ploading');
  const lift = () => { $('#player').classList.remove('loading'); veil?.classList.add('done'); setTimeout(() => veil?.remove(), 400); };
  player.addEventListener('playing', lift, { once: true });
  player.addEventListener('error', lift, { once: true });
  setTimeout(lift, 20000);                                       // never leave it covering the player
  wrap.prepend(player);
  watchPlayerGlass(player);
  monoPlayerTheme(player);
  const odSrc = new ODSource(f, () => graph.download(f.id), { resumeAt: startAt });
  player.addEventListener('playing', () => { odSrc.holdAhead = false; }, { once: true });
  player.addEventListener('playing', wakePlayerBar);          // start the hide countdown when playback (re)starts
  player.addEventListener('pause', wakePlayerBar);            // a paused video always shows the header
  player.sourceAdapter = odSrc;
  if (embTok) embTok.stop?.();
  embTok = { dead: false, external: f.subs.length > 0, startAt };
  // MP4 text subtitles (mov_text/tx3g) are read from the file's index and fetched near the playback position.
  if (/\.(mp4|m4v|mov)$/i.test(f.name)) startEmbeddedSubs(player, odSrc, embTok);
  let seeked = false;
  // Safety net only: if the engine ignored startat, seek once.
  const trySeek = () => { if (!seeked && startAt && player.duration > 0) { seeked = true; if (Math.abs(player.currentTime - startAt) > 5) player.currentTime = startAt; } };
  player.addEventListener('loadedmetadata', trySeek);
  player.addEventListener('durationchange', trySeek);
  player.addEventListener('pause', savePosition);
  player.addEventListener('ended', () => { LS.set('pos:' + f.id, { x: 1, at: Date.now() }); setSeen(it, true); });
  clearInterval(saveTimer);
  let creditTicks = 0;                                           // half a minute of credits, so a stray jump does not count
  saveTimer = setInterval(() => {
    if (!player || player.paused) return;
    savePosition();
    if (player.currentTime >= player.duration * SEEN_AT && ++creditTicks === 6) setSeen(it, true);
  }, 5000);
  setTimeout(() => { trySeek(); player?.play?.().catch(() => {}); }, 300);
}
// Keyboard skip: same step as the player's own Skip buttons.
const SKIP_SECONDS = 10;
function seekBy(seconds) {
  if (!player || !(player.duration > 0)) return;
  player.currentTime = Math.min(Math.max(0, player.currentTime + seconds), player.duration);
  toast((seconds > 0 ? '+' : '\u2212') + Math.abs(seconds) + 's', 700);
}
function togglePlay() {
  if (!player) return;
  if (player.paused) player.play?.().catch?.(() => {}); else player.pause?.();
}
function toggleMute() {
  if (!player) return;
  player.muted = !player.muted;
  toast(player.muted ? 'Muted' : 'Volume ' + Math.round(player.volume * 100) + '%', 700);
}
function changeVolume(delta) {
  if (!player) return;
  const v = Math.min(1, Math.max(0, Math.round(((Number(player.volume) || 0) + delta) * 100) / 100));
  player.volume = v;
  if (v > 0 && player.muted) player.muted = false;      // turning the volume up always unmutes
  toast('Volume ' + Math.round(v * 100) + '%', 700);
}
function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen?.();
  else Promise.resolve(player?.requestFullscreen?.()).catch(() => {});   // same element the player's own button uses
}
// Space pause, F fullscreen, M mute, Up/Down volume, Left/Right skip.
const PLAYER_KEYS = {
  ArrowLeft: () => seekBy(-SKIP_SECONDS), ArrowRight: () => seekBy(SKIP_SECONDS),
  ArrowUp: () => changeVolume(0.1), ArrowDown: () => changeVolume(-0.1),
  ' ': togglePlay, f: toggleFullscreen, m: toggleMute,
};
const isSpaceKey = e => e.key === ' ' || e.code === 'Space';   // by value or by key position, so every keyboard layout works
const playerKeyTarget = e => !$('#player').hidden && !e.altKey && !e.ctrlKey && !e.metaKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && !(isSpaceKey(e) && e.target.id === 'pclose');
// The header hides after 3 s without activity while the video plays; any movement, tap or key brings it back.
let playerIdleTimer = 0;
function wakePlayerBar() {
  const box = $('#player');
  box.classList.remove('idle');
  clearTimeout(playerIdleTimer);
  playerIdleTimer = setTimeout(() => {
    const bar = box.querySelector('.ptop');
    if (box.hidden || !player || player.paused || bar.matches(':hover') || box.contains(document.activeElement) && document.activeElement === $('#pclose')) return;
    box.classList.add('idle');
  }, 3000);
}
// ---------- Trailer: plays in a window over the page instead of leaving for YouTube ----------
let trailerReturnFocus = null;
function openTrailer(key, name) {
  if (!/^[\w-]{6,20}$/.test(key)) return false;
  const box = $('#trailer');
  // The page sends no referrer; YouTube embeds need one, so this frame asks for the site origin only.
  box.querySelector('.trailer-frame').innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${key}?autoplay=1&rel=0&modestbranding=1&playsinline=1" title="${esc(name ? name + ' trailer' : 'Trailer')}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
  trailerReturnFocus = document.activeElement;
  box.hidden = false; document.body.style.overflow = 'hidden';
  requestAnimationFrame(() => { applyGlass(); box.querySelector('.trailer-close').focus(); });
  return true;
}
function closeTrailer() {
  const box = $('#trailer');
  if (box.hidden) return false;
  box.querySelector('.trailer-frame').innerHTML = '';            // removing the frame stops the sound
  box.hidden = true; document.body.style.overflow = '';
  trailerReturnFocus?.focus?.(); trailerReturnFocus = null;
  return true;
}
function closePlayer(fromHistory) {
  if (!fromHistory && history.state?.player) { history.back(); return; }   // popstate finishes the close
  if (embTok) { embTok.stop?.(); embTok = null; }
  savePosition();
  clearInterval(saveTimer);
  try { player?.pause(); } catch {}
  $('#pwrap').innerHTML = ''; player = null; current = null;
  clearTimeout(playerIdleTimer); $('#player').classList.remove('idle', 'loading'); unwatchPlayerGlass();
  $('#player').hidden = true; document.body.style.overflow = '';
  render();
}
window.addEventListener('popstate', () => { if (!$('#player').hidden) closePlayer(true); });
// Phones may freeze or kill a backgrounded tab; keep the resume point current.
document.addEventListener('visibilitychange', () => { if (!signedIn) return; if (document.hidden) { savePosition(); watchSync.flush(); } else syncNow(); });
window.addEventListener('pagehide', () => { savePosition(); if (signedIn) watchSync.flush(); });
if (history.state?.player) history.replaceState(null, '', location.href); // reloaded mid-film: no stale entry


// ---------- UI helpers ----------
let toastT = 0;
function toast(msg, ms = 0) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); if (ms) toastT = setTimeout(() => { t.hidden = true; }, ms);
}
let rt = 0;
function scheduleRender() { clearTimeout(rt); rt = setTimeout(render, 400); }
const title = it => it.meta?.name || it.parsed.title;
const fmtSize = b => b > 1e9 ? (b / 1e9).toFixed(1) + ' GB' : (b / 1e6).toFixed(0) + ' MB';
const fmtTime = s => { s = Math.floor(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };
const fmtRuntime = r => { const n = parseInt(r, 10); if (!n) return r || ''; return n >= 60 ? `${Math.floor(n / 60)}h ${n % 60}m` : `${n}m`; };
const yearOf = it => String(it.meta?.year || it.parsed.year || '').slice(0, 4);
const logoOf = it => it.meta?.id ? (it.meta.logo || `https://images.metahub.space/logo/medium/${it.meta.id}/img`) : '';
const posterOf = it => it.meta?.id ? it.meta.poster : it.metaPending ? '' : it.files[0].thumb;
const bgOf = it => it.meta?.background || posterOf(it) || (it.metaPending ? '' : it.files[0].thumb) || '';
// ---------- Phone wall: TMDB's textless portrait poster ----------
// On a phone held upright a portrait poster fills the screen with its subject composed for that shape, so it can run
// behind the title and PLAY (like watched.cx) without cropping people out. Only TMDB posters with no language
// (textless) are used, so they never clash with the page's own title. Films without one keep the 16:9 layout.
const WALL_MAX_AGE = 30 * 864e5;
const phoneWallMedia = () => window.matchMedia?.('(max-width:820px) and (max-aspect-ratio:1/1)').matches;
const wallKey = it => it?.meta?.tmdbId ? 'tmdbw:movie:' + it.meta.tmdbId : '';
function wallOf(it) {
  const c = wallKey(it) && LS.get(wallKey(it));
  return c && typeof c.u === 'string' ? c.u : '';
}
function bestWall(images) {
  const list = (images?.posters || []).filter(p => p.iso_639_1 == null && p.file_path && p.height >= 750 && p.width < p.height);
  list.sort((x, y) => (y.vote_average || 0) - (x.vote_average || 0) || (y.vote_count || 0) - (x.vote_count || 0) || (y.height || 0) - (x.height || 0));
  return list[0] ? 'https://image.tmdb.org/t/p/w780' + list[0].file_path : '';
}
const wallPending = new Set();
async function ensureWalls() {
  const key = tmdbKey();
  if (!key || !phoneWallMedia()) return;
  const wanted = [...new Set([...document.querySelectorAll('.bg[data-wall-key]')].map(el => el.dataset.wallKey))];
  for (const k of wanted) {
    const it = itemOf(k), ck = wallKey(it);
    if (!ck || wallPending.has(ck)) continue;
    const c = LS.get(ck);
    if (c && Date.now() - (c.t || 0) < WALL_MAX_AGE) continue;
    wallPending.add(ck);
    try {
      LS.set(ck, { u: bestWall(await tmdb(`/movie/${it.meta.tmdbId}/images?include_image_language=null`, key)), t: Date.now() });   // '' = checked, none: keep the 16:9 layout
    } catch {} finally { wallPending.delete(ck); }
  }
  applyWalls();
}
function applyWalls() {
  document.querySelectorAll('.bg[data-wall-key]').forEach(el => {
    const it = itemOf(el.dataset.wallKey), u = it && !el.classList.contains('art-tall') ? wallOf(it) : '';
    if (u) el.style.setProperty('--wall', `url("${u}")`); else el.style.removeProperty('--wall');
    el.classList.toggle('has-wall', !!u);
  });
  const slide = document.querySelector('.slide.on'); if (slide) requestAnimationFrame(() => { layoutLightArtwork(); updateNavContrast(); });
}
function tmdbPath(u) {
  return (String(u || '').match(/\/t\/p\/[^/]+(\/.+)$/) || [])[1] || '';
}
// True when the page picture is really the poster (TMDB has no backdrop): it is tall, so it is used as a full wall.
function artIsPoster(it) {
  const p = tmdbPath(it.meta?.poster), b = tmdbPath(bgOf(it));
  return !!p && p === b;
}
const artCandidates = it => [...new Set([it.meta?.background, posterOf(it), it.files[0].thumb].filter(Boolean))];
const enc = k => encodeURIComponent(k);
function quality(f) {
  const n = f.name; const w = f.video?.width || 0;
  if (/2160p|4k|uhd/i.test(n) || w >= 3000) return '4K';
  if (/1080p/i.test(n)) return '';
  if (/720p/i.test(n) || (w && w < 1300)) return '720p';
  return '';
}
// Where PLAY would continue in this film, or null when it starts from the beginning.
function resumeAt(it) { const p = posOf(playFile(it).id); return p && p.t > 30 && p.t < p.d - 60 ? p : null; }
function progressOf(it) {
  let best = null;
  for (const f of it.files) { const p = posOf(f.id); if (p && (!best || p.at > best.at)) best = { ...p, f }; }
  return best;
}
const I = {
  yt: '<svg viewBox="0 0 24 24"><rect x="2" y="5" width="20" height="14" rx="4" fill="#ff0033" stroke="none"/><path d="M10 9v6l5-3z" fill="#fff" stroke="none"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M7 4.5v15l12.5-7.5z"/></svg>',
  star: '<svg class="star" viewBox="0 0 24 24"><path d="m12 2.8 2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17.2l-5.6 3 1.1-6.3L2.9 9.5l6.3-.9z"/></svg>',
  cal: '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.6 4.6L19 7.5"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  restart: '<svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 1 0 2.3-5.7"/><path d="M4 4v5h5"/></svg>',
};
function metaRow(it) {
  const m = it.meta || {}, g = (m.genres || [])[0];
  const q = quality(it.files[0]);
  const parts = [];
  if (m.rating) parts.push(`<span>${I.star}${esc(m.rating)}</span>`);
  if (yearOf(it)) parts.push(`<span>${I.cal}${esc(yearOf(it))}</span>`);
  if (g) parts.push(`<span>${esc(g)}</span>`);
  if (q) parts.push(`<span class="tag">${q}</span>`);
  return `<div class="metarow">${parts.join('<span class="dot"></span>')}</div>`;
}
function titleBlock(it) {
  const logo = logoOf(it);
  return logo
    ? `<img class="logo" src="${esc(logo)}" alt="${esc(title(it))}" onerror="this.outerHTML='<h1 class=&quot;tname&quot;>'+this.alt.replace(/</g,'&amp;lt;')+'</h1>'">`
    : `<h1 class="tname">${esc(title(it))}</h1>`;
}
function card(it, opts = {}) {
  const pr = progressOf(it), f = it.files[0], q = quality(f);
  const img = opts.wide ? bgOf(it) : posterOf(it);
  const pct = pr && pr.d ? pr.t / pr.d * 100 : 0;
  return `<a class="card" href="#/t/${enc(it.key)}"${opts.related ? ` data-genres="${esc(JSON.stringify(it.meta?.genres || []))}" title="${esc(title(it) + ' · ' + (it.meta?.genres || []).join(', '))}"` : ''}>
    <div class="pos"><div class="ph">${opts.wide ? '' : esc(title(it))}</div>${img ? `<img loading="lazy" src="${esc(img)}" alt="${esc(title(it))}" data-fb="${esc(f.thumb || '')}" onerror="if(this.src!==this.dataset.fb)window.cofilmPosterFailed?.(this);if(this.dataset.fb&&this.src!==this.dataset.fb){this.src=this.dataset.fb}else{this.remove()}">` : ''}
      ${q ? `<span class="q">${q}</span>` : ''}
      ${pct > 1 ? `<div class="bar"><i style="width:${pct.toFixed(1)}%"></i></div>` : ''}
      ${opts.dismiss ? `<button type="button" class="dismiss" data-dismiss="${esc(it.key)}" aria-label="Remove ${esc(title(it))} from Continue watching" title="Remove from Continue watching">${I.close}</button>` : ''}</div>
    ${opts.caption ? `<div class="cap">${esc(title(it))}</div><div class="sub">${esc(opts.caption)}</div>` : ''}</a>`;
}
function row(name, list, opts = {}) {
  if (!list.length) return '';
  if (opts.advance) {
    const key = opts.key || 'similar', railId = 'related-' + key.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    return `<section class="row recommend-section" data-row-key="${esc(key)}" data-primary-genre="${esc(opts.genre || '')}"><h2>${esc(name)}</h2><div class="recommend-shell"><div class="scroller" id="${railId}" tabindex="0" role="region" aria-label="${esc(name)}">${list.map(it => card(it, { related: true })).join('')}</div>${railArrows('recommend', 'data-recommend-prev', 'data-recommend-next', 'in ' + esc(name), railId)}</div></section>`;
  }
  const railId = 'home-row-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return `<section class="row browse-section ${opts.wide ? 'wide' : ''}" data-row-key="${esc(name)}"><h2>${esc(name)}</h2><div class="browse-shell"><div class="scroller" id="${railId}" tabindex="0" role="region" aria-label="${esc(name)}">${list.map(it => card(it, { wide: opts.wide, dismiss: opts.dismiss, caption: opts.caption?.(it) })).join('')}</div>${railArrows('browse', 'data-row-prev', 'data-row-next', 'in ' + esc(name), railId)}</div></section>`;
}
function railArrows(cls, prev, next, label, id) {
  return `<button type="button" class="${cls}-prev lg" ${prev} aria-label="Previous ${label}" aria-controls="${id}" title="Previous ${label}" disabled><svg viewBox="0 0 24 24"><path d="m14 6-6 6 6 6"/></svg></button><button type="button" class="${cls}-next lg" ${next} aria-label="Next ${label}" aria-controls="${id}" title="Next ${label}"><svg viewBox="0 0 24 24"><path d="m10 6 6 6-6 6"/></svg></button>`;
}
// The page picture of the hero and detail pages, with the artwork fallbacks and the phone wall.
function artBg(it) {
  const tall = artIsPoster(it), wall = !tall && wallOf(it);
  return `<div class="bg${tall ? ' art-tall' : wall ? ' has-wall' : ''}" data-wall-key="${esc(it.key)}" data-art="${esc(JSON.stringify(artCandidates(it)))}" style="background-image:url('${esc(bgOf(it))}')${wall ? `;--wall:url('${esc(wall)}')` : ''}"></div>`;
}
// Page colour layer. A small TMDB image is plenty once it is blurred; the new image is decoded BEFORE the fade starts,
// then the two layers cross-fade by opacity only (no per-frame re-blur, no decode during the animation).
let ambientFront = 0, ambientSrc = '', ambientToken = 0;
const ambientSource = url => url ? String(url).replace(/\/t\/p\/(?:w\d+|original)\//, '/t/p/w300/') : '';
function setAmbient(url) {
  const src = ambientSource(url);
  if (src === ambientSrc) return;
  ambientSrc = src;
  const layers = $('#ambient').querySelectorAll('.amb'), token = ++ambientToken;
  if (!src) { layers.forEach(l => l.classList.remove('on')); return; }
  const next = layers[1 - ambientFront], prev = layers[ambientFront];
  const show = () => {
    if (token !== ambientToken) return;                           // a newer image was requested meanwhile
    next.style.backgroundImage = `url("${src}")`;
    next.style.zIndex = '1'; prev.style.zIndex = '0';
    next.classList.add('on');
    ambientFront = 1 - ambientFront;
    setTimeout(() => { if (token === ambientToken) prev.classList.remove('on'); }, 1000);
  };
  const img = new Image(); img.src = src;
  (img.decode ? img.decode() : Promise.resolve()).then(show, show);
}

// ---------- views ----------
const hero = { idx: 0, timer: 0, list: [] };
function viewHome() {
  const items = state.items;
  const byAdded = [...items].sort((a, b) => b.added - a.added);
  hero.list = byAdded.filter(it => it.meta?.background).slice(0, 6);
  if (hero.idx >= hero.list.length) hero.idx = 0;
  const cw = items.filter(continuing).map(it => ({ it, p: progressOf(it) })).sort((a, b) => b.p.at - a.p.at).map(x => x.it);
  const rated = items.filter(it => parseFloat(it.meta?.rating) >= 7).sort((a, b) => parseFloat(b.meta.rating) - parseFloat(a.meta.rating));
  const slides = hero.list.map((it, i) => `<div class="slide ${i === hero.idx ? 'on' : ''}" data-i="${i}" aria-hidden="${i !== hero.idx}" ${i === hero.idx ? '' : 'inert'}>
      ${artBg(it)}
      <a class="hero-link" href="#/t/${enc(it.key)}" aria-label="View details for ${esc(title(it))}"></a>
      <div class="hcontent">${titleBlock(it)}${metaRow(it)}<p class="desc">${esc(it.meta?.desc || '')}</p>
        <div class="hbtns"><button class="pill" data-play-item="${esc(it.key)}">${I.play}${resumeAt(it) ? 'RESUME' : 'PLAY'}</button>
        </div></div></div>`).join('');
  return `${hero.list.length ? `<section class="hero">${slides}
      <div class="dots" data-hero-controls role="group" aria-label="Slideshow navigation">${hero.list.map((_, i) => `<button type="button" data-slide="${i}" class="${i === hero.idx ? 'on' : ''}" aria-current="${i === hero.idx}" aria-label="Slide ${i + 1}"></button>`).join('')}</div></section>` : '<div style="height:130px"></div>'}
    <div class="rows" ${hero.list.length ? '' : 'style="margin-top:0"'}>
      ${row('Continue watching', cw, { wide: true, dismiss: true, caption: it => { const p = progressOf(it); return `${fmtTime(p.d - p.t)} left`; } })}
      ${row('Recently added', byAdded.slice(0, 20))}
      ${row('Top rated', rated)}
    </div>`;
}
// ---------- Movies page: filters (remembered for this visit) ----------
const MOVIE_VIEW_DEFAULT = { genre: '', decade: '', country: '', only4k: false, unwatched: false, page: 1 };
// Every page load starts from the poster helix. A choice made earlier (including an old sort from before the sort control was
// removed) used to be remembered across reloads and silently kept the page on the poster grid; now it lasts only for this visit.
LS.del('view:movies');
let movieGalaxyCtrl = null;
function stopMovieGalaxy() {
  movieGalaxyCtrl?.stop();
  movieGalaxyCtrl = null;
}
const movieView = () => ({ ...MOVIE_VIEW_DEFAULT, ...LS.get('view:movies', {}) });
const countriesOf = it => String(it.meta?.country || '').split(',').map(s => s.trim()).filter(Boolean);
function movieFacts(it) {
  return { it, title: title(it), year: parseInt(yearOf(it), 10) || null, countries: countriesOf(it), genres: it.meta?.genres || [], rating: parseFloat(it.meta?.rating) || 0, is4k: quality(it.files[0]) === '4K', seen: isSeen(it), added: it.added };
}
// Keep the keyboard position after the page redraws. A <select> must never be focused from code on a touch screen:
// iPhone Safari answers by opening its picker (that was the stray "Recently Added" popup after Reset).
function keepFocus(selector) {
  const el = selector && $(selector);
  if (!el) return;
  if (el.tagName === 'SELECT' && window.matchMedia?.('(hover: none)').matches) return;
  el.focus();
}
function setMovieView(patch, focus) {
  const prev = movieView();
  const next = { ...prev, ...patch };
  for (const k of ['genre', 'decade', 'country', 'only4k', 'unwatched']) {
    if (k in patch && patch[k] !== prev[k]) next.page = 1;
  }
  LS.set('view:movies', next);
  render();
  keepFocus(focus);
}
// The controls sit directly in ONE liquid-glass bar. Genre, Decade and Country open a glass list above the bar;
// 4K only is a plain button. `movieMenuOpen` is the name of the open list, or ''.
let movieMenuOpen = '';
function movieChoice(name, label, options, value) {
  return `<div class="movie-menu-group" data-movie-group="${name}"${movieMenuOpen === name ? '' : ' hidden'}>
    <p class="movie-menu-title">${esc(label)}</p>
    <div class="movie-menu-options" role="listbox" aria-label="${esc(label)}">
      ${options.map(([v, t]) => `<button type="button" class="movie-menu-opt${String(v) === String(value) ? ' on' : ''}" role="option" aria-selected="${String(v) === String(value)}" data-movie-pick="${esc(name)}" data-movie-value="${esc(v)}">${esc(t)}</button>`).join('')}
    </div></div>`;
}
function syncMovieMenu() {
  const dock = document.querySelector('[data-movie-dock]');
  if (!dock) return;
  dock.querySelector('[data-movie-sheet]').hidden = !movieMenuOpen;
  dock.querySelectorAll('[data-movie-group]').forEach(g => { g.hidden = g.dataset.movieGroup !== movieMenuOpen; });
  dock.querySelectorAll('[data-movie-panel]').forEach(b => { const on = b.dataset.moviePanel === movieMenuOpen; b.setAttribute('aria-expanded', String(on)); b.classList.toggle('open', on); });
  document.querySelector('.movies-page')?.classList.toggle('menu-open', !!movieMenuOpen);
  requestAnimationFrame(applyGlass);          // the list has a size only once it is shown
}
function movieDock(view, genres, decades, countries, meta) {
  const active = moviesFlowActive(view);      // something is chosen: Reset is offered
  const chip = (name, text, short) => `<button type="button" class="movie-chip${movieMenuOpen === name ? ' open' : ''}${view[name] ? ' set' : ''}" data-movie-panel="${name}" aria-haspopup="listbox" aria-expanded="${movieMenuOpen === name}">${view[name] ? esc(text) : `<span class="chip-long">${esc(text)}</span><span class="chip-short">${esc(short)}</span>`}</button>`;
  const pages = meta.flow && meta.pages > 1      // page controls belong to the poster grid only; the helix holds every film
    ? `<div class="movie-dock-pages">
      <button type="button" class="movie-dock-page" data-movie-page="prev" aria-label="Previous page"${meta.page <= 1 ? ' disabled' : ''}>\u2039</button>
      <span class="movie-dock-page-label">Page ${meta.page} of ${meta.pages}</span>
      <button type="button" class="movie-dock-page" data-movie-page="next" aria-label="Next page"${meta.page >= meta.pages ? ' disabled' : ''}>\u203a</button>
    </div>` : '';
  return `<div class="movie-dock" data-movie-dock>
    <div class="movie-menu lg" data-movie-sheet role="group" aria-label="Choose"${movieMenuOpen ? '' : ' hidden'}><div class="movie-menu-scroll">
      ${movieChoice('genre', 'Genre', [['', 'All genres'], ...genres.map(g => [g, g])], view.genre)}
      ${movieChoice('decade', 'Decade', [['', 'All decades'], ...decades.map(d => [d, d + 's'])], view.decade)}
      ${movieChoice('country', 'Country', [['', 'All countries'], ...countries.map(c => [c, c])], view.country)}
    </div></div>
    <div class="movie-bar lg" role="group" aria-label="Filter movies">
      ${chip('genre', view.genre || 'All genres', 'Genre')}
      ${chip('decade', view.decade ? view.decade + 's' : 'All decades', 'Decade')}
      ${chip('country', view.country || 'All countries', 'Country')}
      <button type="button" class="movie-chip${view.only4k ? ' open' : ''}" data-movie-4k aria-pressed="${!!view.only4k}">4K only</button>
      <button type="button" class="movie-chip${view.unwatched ? ' open' : ''}" data-movie-unwatched aria-pressed="${!!view.unwatched}">Unwatched</button>
      ${active ? '<button type="button" class="movie-chip movie-chip-reset" data-movie-reset>Reset</button>' : ''}
    </div>
    <span class="movie-ind lg" data-movie-ind aria-hidden="true"></span>
    ${pages}
  </div>`;
}
// One liquid-glass drop slides under the bar's controls (iOS 26 style): it rests on the open / pressed control and
// follows the pointer or keyboard focus; the other controls carry no boxes of their own.
function placeMovieInd(target) {
  const dock = document.querySelector('[data-movie-dock]');
  const ind = dock?.querySelector('[data-movie-ind]'), bar = dock?.querySelector('.movie-bar');
  if (!ind || !bar) return;
  const t = target || bar.querySelector('.movie-chip.open');
  if (!t || !t.offsetWidth) { ind.classList.remove('show'); return; }
  const first = !ind.classList.contains('show');
  if (first) ind.style.transition = 'none';
  const x = bar.offsetLeft + t.offsetLeft - 3, y = bar.offsetTop + t.offsetTop - 3, w = t.offsetWidth + 6, h = t.offsetHeight + 6;
  ind.style.width = w + 'px'; ind.style.height = h + 'px'; ind.style.transform = `translate(${x}px,${y}px)`;
  ind.classList.add('show');
  if (first) { void ind.offsetWidth; ind.style.transition = ''; }
}
function startMovieGalaxy(picked) {
  stopMovieGalaxy();
  const viewport = document.getElementById('movieHelixViewport');
  if (!viewport || !picked.length) return;
  movieGalaxyCtrl = initMovieHelix(viewport, picked, {
    posterUrl: it => posterOf(it) || it.files[0]?.thumb || '',
    describe: it => { const f = movieFacts(it); return { title: f.title, year: f.year, genres: f.genres, countries: f.countries, rating: it.meta?.rating || '' }; },
    onOpen: key => { location.hash = '#/t/' + enc(key); },
  });
}
// A choice that turns the helix into the poster grid lets the posters fall away first.
function leaveHelixThen(patch, focus) {
  const next = { ...movieView(), ...patch };
  if (movieGalaxyCtrl && moviesFlowActive(next)) { const ctl = movieGalaxyCtrl; ctl.leave(() => { if (movieGalaxyCtrl === ctl) setMovieView(patch, focus); }); }
  else setMovieView(patch, focus);
}
function viewMovies() {
  const all = state.items;
  const newest = all.reduce((a, b) => (!a || b.added > a.added ? b : a), null);
  setAmbient(newest ? bgOf(newest) : '');
  const caption = it => [yearOf(it), it.meta?.runtime].filter(Boolean).join(' · ');
  const facts = all.map(movieFacts);
  const genres = [...new Set(facts.flatMap(f => f.genres))].sort((x, y) => x.localeCompare(y));   // A to Z, no counts
  const decades = [...new Set(facts.map(f => decadeOf(f.year)).filter(Boolean))].sort((a, b) => b - a);
  const countries = [...new Set(facts.flatMap(f => f.countries))].sort((a, b) => a.localeCompare(b));
  const saved = movieView();
  // A saved choice may no longer exist after the library changes; ignore it instead of showing an empty page.
  const view = { ...saved, genre: genres.includes(saved.genre) ? saved.genre : '', decade: decades.includes(Number(saved.decade)) ? saved.decade : '', country: countries.includes(saved.country) ? saved.country : '' };
  const filtered = sortMovieFacts(filterMovieFacts(facts, view)).map(f => f.it);
  const flow = moviesFlowActive(view);   // the ring also runs on phones (finger drag)
  const viewResolved = view;
  const slice = moviePageSlice(filtered, viewResolved.page);
  const pool = all.filter(it => posterOf(it) || it.files[0]?.thumb);
  const helixItems = helixOrder(pool, yearOf);   // every film, newest first
  const helixKeys = helixItems.map(it => it.key).join(',');
  // posters arrive while the library loads: a change of poster must rebuild the helix, not keep the old DOM
  let helixSig = 0; for (const ch of helixItems.map(it => posterOf(it) || it.files[0]?.thumb || '').join('|')) helixSig = (helixSig * 31 + ch.charCodeAt(0)) | 0;
  const flowBlock = `<div class="movies-flow"><div class="grid">${slice.items.map(it => card(it, { caption: caption(it) })).join('') || '<p class="empty">No movies match these filters.</p>'}</div></div>`;
  const galaxyBlock = `<div class="movies-helix" data-helix-keys="${esc(helixKeys)}" data-helix-sig="${helixSig}"><div class="helix-viewport" id="movieHelixViewport"></div></div>`;
  return `<div class="page movies-page${flow ? ' movies-page--flow' : ' movies-page--helix'}${movieMenuOpen ? ' menu-open' : ''}">
    <h1 class="sr-only">Movies</h1>
    <div class="movies-stage">${flow ? flowBlock : galaxyBlock}</div>
    ${movieDock(viewResolved, genres, decades, countries, { flow, page: slice.page, pages: slice.pages, total: slice.total })}</div>`;
}
// Phone search page behaves like the desktop overlay: the pill nav is gone while it is open, and the X leaves it.
const syncSearchNav = () => document.documentElement.classList.toggle('search-typing', routeInfo().name === 'search');
window.addEventListener('hashchange', () => setTimeout(syncSearchNav, 0));
document.addEventListener('click', e => { if (e.target.closest?.('[data-search-back]')) { searchQuery = ''; if (history.length > 1) history.back(); else location.hash = '#/'; } });
// ---------- TMDB credits (cast photos) ----------
const TMDB_IMG = 'https://image.tmdb.org/t/p/w300';
// A TMDB record cached in localStorage. An expired record is returned while it refreshes; one request at a time per record.
const remotePending = new Set();
function cachedRemote(ck, fresh, load, { done, fail } = {}) {
  const c = LS.get(ck);
  if (c && fresh(c)) return c;
  if (load && tmdbKey() && !remotePending.has(ck)) {
    remotePending.add(ck);
    load().then(v => { LS.set(ck, { ...v, t: Date.now() }); done?.(); }, e => { console.warn(ck, e); fail?.(); })
      .finally(() => remotePending.delete(ck));
  }
  return c || null;
}
const WEEK = 7 * 864e5;
const onPage = it => () => { if (location.hash.includes(enc(it.key))) render(); };
function creditsOf(it) {
  const id = it.meta?.id; if (!id) return null;
  return cachedRemote('tmdbc:' + id, c => c?.v === 3 && Date.now() - (c.t || 0) < WEEK, async () => {
    const tmdbId = it.meta.tmdbId || (await tmdb(`/find/${id}?external_source=imdb_id`)).movie_results?.[0]?.id;
    if (!tmdbId) return { v: 3, cast: [], crew: [] };
    const cr = await tmdb(`/movie/${tmdbId}/credits`);
    const cast = (cr.cast || []).map(p => ({ i: p.id, n: p.name, r: p.character || '', p: p.profile_path }));
    const crew = (cr.crew || []).filter(p => p.job === 'Director').map(p => ({ i: p.id, n: p.name, r: 'Director', p: p.profile_path }));
    return { v: 3, cast, crew };
  }, { done: () => { delete it._st; onPage(it)(); } });          // new cast/roles must be searchable without a reload
}

// ---------- Person page: TMDB biography + this person's titles that are in the library ----------
const personFailed = new Set(), bioOpen = new Set();
function personOf(id) {
  const show = () => { const r = routeInfo(); if (r.name === 'person' && r.arg === id) render(); };
  return cachedRemote('tmdbp:' + id, c => c?.v === 1 && Date.now() - (c.t || 0) < WEEK,
    personFailed.has(id) ? null : async () => compactPerson(await tmdb(`/person/${id}?append_to_response=combined_credits`)),
    { done: show, fail: () => { personFailed.add(id); show(); } });
}
function viewPerson(id) {
  const back = '<button type="button" class="back-link" data-back>\u2190 Back</button>';
  if (!/^\d+$/.test(id)) return `<div class="page person-page">${back}<p class="empty">Person not found.</p></div>`;
  if (!tmdbKey()) return `<div class="page person-page">${back}<p class="empty">Add a TMDB key in Settings to see cast details.</p></div>`;
  const p = personOf(id);
  if (!p) return `<div class="page person-page">${back}<p class="empty">${personFailed.has(id) ? 'Could not load this person. <button type="button" class="back-link" data-person-retry="' + esc(id) + '">Try again</button>' : 'Loading\u2026'}</p></div>`;
  const items = state.items.map(it => ({ key: it.key, type: 'movie', tmdbId: it.meta?.tmdbId }));
  const mine = libraryMatches(items, p).map(x => ({ it: itemOf(x.key), role: x.role })).sort((x, y) => (parseInt(yearOf(y.it), 10) || 0) - (parseInt(yearOf(x.it), 10) || 0));
  setAmbient(mine[0] ? bgOf(mine[0].it) : '');
  const open = bioOpen.has(id), long = p.bio.length > 700;
  const bio = p.bio ? `<div class="person-bio${long && !open ? ' clamped' : ''}">${p.bio.split(/\n{2,}/).map(t => '<p>' + esc(t) + '</p>').join('')}</div>${long ? `<button type="button" class="bio-toggle" data-bio-toggle="${esc(id)}" aria-expanded="${open}">${open ? 'Show less' : 'Read more'}</button>` : ''}` : '';
  const photo = p.photo ? `<img class="face" src="https://image.tmdb.org/t/p/w500${esc(p.photo)}" alt="${esc(p.name)}">` : castPlaceholder(p.name);
  return `<div class="page person-page">${back}
    <div class="person-head"><div class="person-photo person">${photo}</div>
      <div class="person-info"><h1>${esc(p.name)}</h1>${lifeLine(p) ? `<div class="person-meta">${esc(lifeLine(p))}</div>` : ''}${bio}</div></div>
    <section class="row"><h2>In your library</h2>
      <div class="grid">${mine.map(x => card(x.it, { caption: [yearOf(x.it), x.role].filter(Boolean).join(' \u00b7 ') })).join('') || '<p class="empty">None of this person\u2019s titles are in your library yet.</p>'}</div></section></div>`;
}

// ---------- external ratings (IMDb / Rotten Tomatoes / Douban), fetched by a GitHub Action, encrypted ----------
// Keys of the share-link era: the private link, its listing and the key of the old public ratings file.
for (const key of ['od:link', 'od:token', 'od:files', 'od:listedAt', 'cofilm:rating-archive-key']) LS.del(key);
// Scores come from ratings.json in the app folder, written by scripts/ratings.mjs. The last copy paints at once.
let ratingsFile = null;
async function loadRatings() {
  if (!state.ratings) { const c = LS.get('cofilm:ratings'); if (c) { ratingsFile = { data: c }; state.ratings = c.items || {}; applyErotic(); } }
  try {
    const file = await graph.readApp('ratings.json', ratingsFile);
    if (file && file !== ratingsFile && file.data?.items) {
      ratingsFile = file; state.ratings = file.data.items;
      LS.set('cofilm:ratings', { items: file.data.items, overrides: file.data.overrides });
      applyErotic(); scheduleRender();
    }
  } catch (e) { console.warn('ratings', e); }
  state.ratings ||= {};
}
const ratingsOf = it => state.ratings?.[it.meta?.id] || null;

// ---------- Erotic genre: films flagged by the ratings job (Douban "erotic" genre or TMDB erotic/softcore tags)
// plus the manual lists (IMDb IDs) in ratings.json. Erotic films get only this one genre.
function applyErotic() {
  if (!state.ratings) return;
  const o = ratingsFile?.data?.overrides || {}, add = new Set(o.erotic || []), remove = new Set(o.notErotic || []);
  let changed = false;
  for (const it of state.items) {
    const m = it.meta, id = m?.id; if (!/^tt/.test(id || '')) continue;
    const ero = !remove.has(id) && (add.has(id) || !!state.ratings[id]?.ero);
    if (ero && !(m.genres.length === 1 && m.genres[0] === 'Erotic')) { it.meta = { ...m, origGenres: m.origGenres || m.genres, genres: ['Erotic'] }; changed = true; }
    if (!ero && m.origGenres) { it.meta = { ...m, genres: m.origGenres, origGenres: undefined }; changed = true; }
  }
  if (changed) scheduleRender();
}

// Legacy metadata did not identify its rating source. Never label a TMDB fallback as IMDb.
const legacyImdbRatings = new Map();
function imdbRatingOf(it, ratings) {
  if (ratings.imdb?.v) return ratings.imdb.v;
  const m = it.meta || {}, id = m.id;
  if (Object.hasOwn(m, 'imdbRating')) return m.imdbRating;
  if (!/^tt\d+$/.test(id || '') || !state.ratings) return null;
  if (!legacyImdbRatings.has(id)) {
    legacyImdbRatings.set(id, null);
    fetch(`${META}/meta/${it.parsed.kind}/${id}.json`).then(r => { if (!r.ok) throw Error('IMDb supplement returned ' + r.status); return r.json(); }).then(j => {
      const value = j.meta?.imdbRating, n = Number(value);
      legacyImdbRatings.set(id, n > 0 && n <= 10 ? String(value) : null);
      if (location.hash.includes(enc(it.key))) scheduleRender();
    }).catch(e => console.warn('IMDb supplement', e));
  }
  return legacyImdbRatings.get(id);
}

function ratingsHtml(it) {
  const m = it.meta || {}, r = ratingsOf(it) || {}, id = /^tt/.test(m.id || '') ? m.id : '';
  const q = encodeURIComponent(m.name || it.parsed.title);
  const imdbU = r.imdb?.u || (id ? `https://www.imdb.com/title/${id}/` : `https://www.imdb.com/find/?q=${q}`);
  const imdbV = imdbRatingOf(it, r);
  const rtU = r.rt?.u || `https://www.rottentomatoes.com/search?search=${q}`;
  const dbU = r.db?.u || `https://search.douban.com/movie/subject_search?search_text=${id || q}`;
  const ICON = {
    imdb: '<b class="ic imdbmark">IMDb</b>',
    fresh: '<svg viewBox="0 0 24 24" class="ic"><circle cx="12" cy="13.6" r="9.2" fill="#fa320a"/><ellipse cx="8.6" cy="10.6" rx="2.2" ry="1.3" fill="#ff8a6b" opacity=".55" transform="rotate(-30 8.6 10.6)"/><path fill="#00912d" d="M12.1 5.6c-.9-1.9-2.9-2.8-4.9-2.4 1.6.6 2.6 1.6 3 2.6-1.9-.9-4-.6-5.4.7 2-.1 3.6.4 4.6 1.4-1 .7-1.6 1.9-1.5 3.2 1-1.1 2.3-1.7 3.6-1.6.9 1.1 2.2 1.6 3.6 1.5-1-.8-1.4-1.9-1.4-2.9 1.4-.2 2.9.2 4 1.1-.4-1.7-1.8-2.9-3.4-3.3.8-.7 1.9-1 3-1-1.5-.9-3.5-.7-4.7.3-.1-.6-.3-1.1-.5-1.6z"/></svg>',
    rotten: '<svg viewBox="0 0 24 24" class="ic"><path fill="#0fc755" d="M12 2.6c.9 0 1.2 1.7 2 2.1.9.4 2.2-.8 3-.2.7.6-.3 2 .1 2.8.4.9 2.3.8 2.6 1.7.3.9-1.3 1.6-1.3 2.6 0 .9 1.7 1.6 1.4 2.5-.3.9-2.2.6-2.7 1.4-.5.8.5 2.4-.2 3-.7.6-2.1-.6-3-.2-.8.4-1 2.3-1.9 2.3s-1.2-1.8-2-2.2c-.9-.4-2.3.8-3 .2-.8-.6.2-2.1-.2-2.9-.5-.8-2.4-.6-2.7-1.5-.3-.9 1.4-1.6 1.4-2.5S2.1 11.1 2.4 10.2c.3-.9 2.2-.8 2.6-1.6.4-.8-.6-2.3.1-2.9.7-.6 2.1.6 3 .2.8-.4 1-2.3 1.9-2.3z"/></svg>',
    douban: '<svg viewBox="0 0 24 24" class="ic"><rect width="24" height="24" rx="5.5" fill="#00b51d"/><text x="12" y="17.6" text-anchor="middle" font-family="PingFang SC,Hiragino Sans GB,Microsoft YaHei,sans-serif" font-weight="700" font-size="15" fill="#fff">\u8c46</text></svg>',
  };
  const rtPct = parseInt(r.rt?.v || '', 10);
  const a = (cls, icon, label, val, url) => `<a class="rate ${cls}" href="${esc(url)}" target="_blank" rel="noopener" title="${esc(label)}" aria-label="${esc(label + (val ? ': ' + val : ''))}">${icon}<span>${esc(val || '–')}</span></a>`;
  const dbLabel = r.db?.status === 'unrated' ? 'Douban: No rating yet' : r.db?.status === 'unavailable' ? (r.db?.v ? 'Douban: Last available rating; refresh unavailable' : 'Douban: Rating temporarily unavailable') : r.db?.v ? 'Douban' : r.db?.u ? 'Douban: Rating not yet verified' : 'Douban: Search for this title';
  return `<div class="rates">${a('imdb', ICON.imdb, 'IMDb', imdbV ? imdbV : '', imdbU)}${a('rt', isNaN(rtPct) || rtPct >= 60 ? ICON.fresh : ICON.rotten, 'Rotten Tomatoes (critics)', r.rt?.v || '', rtU)}${a('db', ICON.douban, dbLabel, r.db?.v || '', dbU)}</div>`;
}


// ---------- Trailer (TMDB videos -> YouTube) ----------
function trailerOf(it) {
  const m = it.meta; if (!m?.id) return null;
  return cachedRemote('tmdbt:' + m.id, c => Date.now() - (c.t || 0) < WEEK, m.tmdbId && (async () => {
    const j = await tmdb(`/movie/${m.tmdbId}/videos`);
    const rank = v => (v.type === 'Trailer' ? 2 : 1) * 10 + (v.official ? 5 : 0) + (v.iso_639_1 === 'en' ? 3 : 0);
    const pick = (j.results || []).filter(v => v.site === 'YouTube' && (v.type === 'Trailer' || v.type === 'Teaser'))
      .sort((a, b) => rank(b) - rank(a) || String(b.published_at).localeCompare(String(a.published_at)))[0];
    return { key: pick?.key || null };
  }), { done: onPage(it) });
}

// A neutral portrait for missing TMDB photos, also used when an image fails to load.
function castPlaceholder(name) {
  return `<div class="face face-placeholder" role="img" aria-label="${esc(name)}: Photo unavailable"><svg viewBox="0 0 80 100" aria-hidden="true" focusable="false"><circle cx="40" cy="29" r="15"/><path d="M10 90V80c0-17 13-28 30-28s30 11 30 28v10z"/></svg></div>`;
}
document.addEventListener('error', e => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.matches('.person img.face')) return;
  const holder = document.createElement('template');
  holder.innerHTML = castPlaceholder(img.alt);
  img.replaceWith(holder.content.firstElementChild);
}, true);

function viewDetail(key) {
  const it = itemOf(key);
  if (!it) return '<div class="page"><p class="empty">Title not found.</p></div>';
  const m = it.meta || {}, f = playFile(it), pr = resumeAt(it), resume = !!pr, seen = isSeen(it);
  setAmbient(bgOf(it));
  const infos = [
    ['Type', 'Film'], ['Released', m.year || it.parsed.year], ['Runtime', fmtRuntime(m.runtime)], ['Genres', (m.genres || []).join(', ')],
    ['Ratings', '__RATINGS__'], ['Director', (m.director || []).join(', ')], ['Cast', (m.cast || []).slice(0, 4).join(', ')], ['Country', m.country],
  ].filter(x => x[1]);
  const cr = creditsOf(it);
  const people = cr && (cr.cast.length || cr.crew.length)
    ? [...cr.crew, ...cr.cast]
    : [...(m.director || []).map(n => ({ n, r: 'Director' })), ...(m.cast || []).map(n => ({ n, r: '' }))];
  const primaryGenre = (m.genres || [])[0];
  const similar = primaryGenre ? state.items
    .filter(x => x !== it && (!m.id || x.meta?.id !== m.id) && (x.meta?.genres || [])[0] === primaryGenre)
    .map(x => {
      const shared = x.meta.genres.filter(g => m.genres.includes(g)).length;
      return { x, shared, overlap: shared / new Set([...m.genres, ...x.meta.genres]).size };
    })
    .sort((a, b) => b.shared - a.shared || b.overlap - a.overlap || (parseFloat(b.x.meta.rating) || 0) - (parseFloat(a.x.meta.rating) || 0) || b.x.added - a.x.added)
    .slice(0, 10).map(o => o.x) : [];
  const face = p => p.p
    ? `<img class="face" loading="lazy" decoding="async" src="${TMDB_IMG}${esc(p.p)}" alt="${esc(p.n)}">`
    : castPlaceholder(p.n);
  // Same director / same cast, from this library only.
  const namesFor = (x, kind) => {
    const cr = x.meta?.id ? LS.get('tmdbc:' + x.meta.id) : null;
    return kind === 'director'
      ? [...(x.meta?.director || []), ...(cr?.crew || []).filter(p => p.r === 'Director').map(p => p.n)]
      : [...(cr?.cast || []).slice(0, 10).map(p => p.n), ...(x.meta?.cast || []).slice(0, 10)];
  };
  const others = state.items.filter(x => x !== it && x.meta && (!m.id || x.meta.id !== m.id));
  const peopleRows = [];
  for (const [kind, label, limit] of [['director', 'More from', 2], ['cast', 'More with', 2]]) {
    const seen = new Set();
    for (const name of namesFor(it, kind).slice(0, kind === 'cast' ? 6 : 4)) {
      if (peopleRows.filter(r => r.kind === kind).length >= limit) break;
      const k = name.toLowerCase(); if (seen.has(k)) continue; seen.add(k);
      const list = titlesWithPerson(others, name, x => namesFor(x, kind)).slice(0, 10);
      if (list.length) peopleRows.push({ kind, name: label + ' ' + name, key: kind + '-' + name, list });
    }
  }
  const subsTxt = f.subs.length ? 'Subtitles: ' + f.subs.map(s => s.name.split('.').pop().toUpperCase()).join('/') : '';
  return `<div class="detail">${artBg(it)}
    <div class="dtop"><div class="dleft">${titleBlock(it)}${metaRow(it)}
      <p class="desc">${esc(m.desc || 'No details found for this title. Use Fix match below to choose the right film.')}</p>
      <div class="hbtns">
        <button class="pill" data-play="${esc(f.id)}">${I.play}${resume ? 'RESUME ' + fmtTime(pr.t) : 'PLAY'}</button>
        ${resume ? `<button class="glass-action restart lg" data-play="${esc(f.id)}" data-restart aria-label="Start over" title="Start over">${I.restart}</button>` : ''}
        ${(() => { const tr = trailerOf(it); return tr?.key ? `<a class="glass-action trailer lg" href="https://www.youtube.com/watch?v=${esc(tr.key)}" target="_blank" rel="noopener" data-trailer="${esc(tr.key)}" data-trailer-title="${esc(title(it))}">${I.yt}TRAILER</a>` : ''; })()}
        <button type="button" class="glass-action restart seen lg${seen ? ' on' : ''}" data-seen aria-pressed="${seen}" aria-label="Watched" title="${seen ? 'Mark as unwatched' : 'Mark as watched'}">${I.check}</button>
      </div>
      ${it.files.length > 1 ? `<div class="versions" role="group" aria-label="Version">${it.files.map(x => `<button type="button" class="version${x === f ? ' on' : ''}" data-version="${esc(x.id)}" aria-pressed="${x === f}" title="${esc(x.name)}">${esc([heightLabel(videoHeight(x)), fmtSize(x.size)].filter(Boolean).join(' · '))}</button>`).join('')}</div>` : ''}
      <div class="fileinfo">${esc(f.name)}<br>${[fmtSize(f.size), f.video?.width ? f.video.width + '×' + f.video.height : '', f.video?.fourCC, subsTxt].filter(Boolean).map(esc).join(' · ')}<br><button type="button" class="fixlink" data-fix>Fix match</button></div>
    </div>
    <div class="infobox lg"><dl>${infos.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v === '__RATINGS__' ? ratingsHtml(it) : esc(v)}</dd>`).join('')}</dl></div></div>
    ${people.length ? `<section class="row cast-section"><h2>Cast</h2><div class="cast-shell"><div class="cast" id="cast-list" tabindex="0" role="region" aria-label="Cast and crew">${people.map(p => { const inner = `${face(p)}<div class="n">${esc(p.n)}</div><div class="r">${esc(p.r)}</div>`; return p.i ? `<a class="person" href="#/person/${p.i}" aria-label="${esc(p.n + (p.r ? ', ' + p.r : ''))}">${inner}</a>` : `<div class="person">${inner}</div>`; }).join('')}</div>${railArrows('cast', 'data-cast-scroll="-1"', 'data-cast-scroll="1"', 'cast', 'cast-list')}</div></section>` : ''}
    ${peopleRows.map(r => row(r.name, r.list, { advance: true, key: r.key })).join('')}
    ${row('More like this', similar, { advance: true, genre: primaryGenre, key: 'similar' })}
    <div style="height:40px"></div></div>`;
}


// ---------- Liquid Glass: real refraction via per-element lens displacement map (Chromium) ----------
const GLASS_ON = document.documentElement.classList.contains('chromium');
const lensCache = new Map();
function lensMap(W, H, R, bezel) {
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d'), img = ctx.createImageData(W, H), d8 = img.data;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const px = x + .5, py = y + .5;
    const cx = Math.min(Math.max(px, R), W - R), cy = Math.min(Math.max(py, R), H - R);
    const dx = px - cx, dy = py - cy, dist = Math.hypot(dx, dy);
    let r = 128, g = 128;
    if (dist > 0) {
      const d = R - dist;                       // distance from the rounded edge, inward
      if (d >= 0 && d < bezel) {
        const t = 1 - d / bezel;                // 1 at the rim, 0 at the end of the bevel
        const mag = 1 - Math.sqrt(1 - t * t);   // circular bevel profile: strongest right at the rim
        r = 128 + (-dx / dist) * mag * 127;
        g = 128 + (-dy / dist) * mag * 127;
      }
    }
    const i = (y * W + x) * 4; d8[i] = r; d8[i + 1] = g; d8[i + 2] = 128; d8[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c.toDataURL('image/png');
}
function glassFilter(W, H, R, bezel, S) {
  const id = `lg-${W}x${H}-${R}-${bezel}-${S}`;
  if (lensCache.has(id)) return id;
  let holder = document.getElementById('lgdefs');
  if (!holder) { holder = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); holder.id = 'lgdefs'; holder.setAttribute('width', '0'); holder.setAttribute('height', '0'); holder.style.position = 'absolute'; document.body.appendChild(holder); }
  const map = lensMap(W, H, R, bezel);
  const ch = (k, sc, res) => `<feDisplacementMap in="SourceGraphic" in2="map" scale="${sc}" xChannelSelector="R" yChannelSelector="G" result="d${res}"/>
    <feColorMatrix in="d${res}" type="matrix" values="${k}" result="${res}"/>`;
  holder.insertAdjacentHTML('beforeend', `<filter id="${id}" x="0" y="0" width="${W}" height="${H}" filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB">
    <feImage href="${map}" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="none" result="map"/>
    ${ch('1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0', S, 'r')}
    ${ch('0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 1 0', S * .93, 'g')}
    ${ch('0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0', S * .86, 'b')}
    <feComposite in="r" in2="g" operator="arithmetic" k2="1" k3="1" result="rg"/>
    <feComposite in="rg" in2="b" operator="arithmetic" k2="1" k3="1"/>
  </filter>`);
  lensCache.set(id, 1);
  return id;
}
// The lens for one element, sized to it exactly (a lens built for another size bends the wrong way).
function lensFor(el, strong = false) {
  const W = Math.round(el.offsetWidth), H = Math.round(el.offsetHeight);
  if (!W || !H) return null;
  const R = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, W / 2, H / 2);
  const bezel = strong ? Math.max(12, Math.min(R, 40)) : Math.max(12, Math.min(R, Math.min(W, H) * .42, 40));
  return glassFilter(W, H, Math.round(R), Math.round(bezel), Math.round(bezel * (strong ? 4.5 : 3.2)));
}

// ---------- Player controls: the same Liquid Glass inside movi-player's shadow DOM ----------
// Control groups get the clear lens like the site's buttons; menus and panels get the lens plus a little more blur,
// because their text sits over a moving picture. Always the dark glass: the player is black in both themes.
const PLAYER_GLASS_CHROME = '.movi-play-pause,.movi-volume-container,.movi-time,.movi-controls-right,.movi-center-play-pause,.movi-top-controls .movi-btn';
const PLAYER_GLASS_PANELS = '.movi-settings-menu,.movi-audio-track-menu,.movi-subtitle-track-menu,.movi-quality-menu,.movi-speed-menu,.movi-context-menu,.movi-osd-container,.movi-resume-dialog,.movi-shortcuts-panel,.movi-cues-panel';
const PLAYER_GLASS_CSS = `
:host{--movi-controls-group-bg:rgba(255,255,255,.1);--movi-glass-bg:rgba(16,16,20,.4);--movi-chrome-bg:rgba(16,16,20,.4);--movi-glass-border:transparent;--movi-chrome-border:transparent;--movi-preview-w:92px!important;--movi-preview-h:52px!important}
.movi-thumbnail-img,.movi-thumbnail-tile,.movi-thumbnail-placeholder{width:var(--movi-preview-w,92px)!important;height:var(--movi-preview-h,52px)!important;max-height:72px!important;object-fit:contain}
:is(${PLAYER_GLASS_CHROME}){background:rgba(255,255,255,.1)!important;border:0!important;
  -webkit-backdrop-filter:blur(1.5px) saturate(1.7) brightness(1.04);backdrop-filter:blur(1.5px) saturate(1.7) brightness(1.04);
  box-shadow:inset 0 0 0 .5px rgba(255,255,255,.10),inset 0 -12px 24px -14px rgba(0,0,0,.35),0 10px 34px rgba(0,0,0,.28),0 1px 3px rgba(0,0,0,.2)!important}
/* Same rim as the site's .lg glass (and the close button): a specular glint at two corners, not a white outline. */
:is(${PLAYER_GLASS_CHROME}):not(.movi-center-play-pause){position:relative}
:is(${PLAYER_GLASS_CHROME})::after{content:"";position:absolute;inset:0;border-radius:inherit;padding:1px;pointer-events:none;z-index:2;
  background:linear-gradient(140deg,rgba(255,255,255,.7) 0%,rgba(255,255,255,.18) 10%,rgba(255,255,255,0) 24%,rgba(255,255,255,0) 76%,rgba(255,255,255,.14) 90%,rgba(255,255,255,.45) 100%);
  -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0)}
:is(${PLAYER_GLASS_PANELS}){background:rgba(16,16,20,.4)!important;border:0!important;
  -webkit-backdrop-filter:blur(14px) saturate(1.6);backdrop-filter:blur(14px) saturate(1.6);
  box-shadow:inset 0 0 0 .5px rgba(255,255,255,.2),inset 0 1px 0 rgba(255,255,255,.28),0 20px 50px rgba(0,0,0,.45)!important}

/* iPhone fullscreen (CSS fill): the visible screen, upright, so Safari's toolbars never cover the controls. */
:host(.movi-pseudo-fullscreen){height:100vh!important;height:100dvh!important;width:100vw!important;transform:none!important;top:0!important;left:0!important}
`;
const playerGlassValue = new WeakMap();
let playerGlassMO = null, playerGlassRO = null, playerGlassFrame = 0;
function glassPlayerControls(activeFilters) {
  const root = player?.shadowRoot;
  if (!root) return;
  if (!root.getElementById('cofilm-glass')) {                    // tint + rim; also the fallback where the lens is unsupported
    const style = document.createElement('style'); style.id = 'cofilm-glass'; style.textContent = PLAYER_GLASS_CSS; root.appendChild(style);
  }
  if (!GLASS_ON) return;
  for (const [selector, tail] of [[PLAYER_GLASS_CHROME, 'blur(.6px) saturate(1.5) brightness(1.05)'], [PLAYER_GLASS_PANELS, 'blur(10px) saturate(1.6) brightness(.92)']]) {
    for (const el of root.querySelectorAll(selector)) {
      playerGlassRO?.observe(el);                                   // a menu opening or a group growing re-fits its lens
      const id = lensFor(el); if (!id) continue;
      activeFilters?.add(id);
      const value = `url(#${id}) ${tail}`;
      if (playerGlassValue.get(el) === value) continue;
      el.style.setProperty('backdrop-filter', value, 'important');
      el.style.setProperty('-webkit-backdrop-filter', value, 'important');
      playerGlassValue.set(el, value);
    }
  }
  playerGlassMO?.takeRecords();                                    // our own writes are not a reason to run again
}
function schedulePlayerGlass() {
  if (playerGlassFrame) return;
  playerGlassFrame = requestAnimationFrame(() => { playerGlassFrame = 0; glassPlayerControls(); });
}
function watchPlayerGlass(el) {
  unwatchPlayerGlass();
  if (!el?.shadowRoot) return;
  // Only structure and open/close classes, never style: the progress bar rewrites styles on every frame.
  playerGlassMO = new MutationObserver(schedulePlayerGlass);
  playerGlassMO.observe(el.shadowRoot, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden'] });
  if (typeof ResizeObserver !== 'undefined') playerGlassRO = new ResizeObserver(schedulePlayerGlass);
  schedulePlayerGlass();
}
function unwatchPlayerGlass() {
  playerGlassMO?.disconnect(); playerGlassRO?.disconnect(); playerGlassMO = playerGlassRO = null;
  cancelAnimationFrame(playerGlassFrame); playerGlassFrame = 0;
}
function applyGlass() {
  placeMovieInd();
  if (!GLASS_ON) return;
  const activeFilters = new Set();
  document.querySelectorAll('.lg').forEach(el => {
    if (el.matches('[data-movie-ind]')) { applyGlassInd(); return; }
    const id = lensFor(el, el.id === 'nav' || el.matches('#search .searchfield, .search-page .searchfield')); if (!id) return;
    activeFilters.add(id);
    el.style.backdropFilter = `url(#${id}) blur(.6px) saturate(1.5) brightness(1.05)`;
  });
  glassPlayerControls(activeFilters);
  // Bound resize history without removing filters still used by visible glass.
  for (const id of lensCache.keys()) {
    if (lensCache.size <= 16) break;
    if (!activeFilters.has(id)) { lensCache.delete(id); document.getElementById(id)?.remove(); }
  }
}
{
  const hoverInd = e => {
    const chip = e.target.closest?.('.movie-bar .movie-chip'); if (!chip) return;
    placeMovieInd(chip); if (GLASS_ON) requestAnimationFrame(applyGlassInd);
  };
  const restInd = () => { placeMovieInd(); if (GLASS_ON) requestAnimationFrame(applyGlassInd); };
  document.addEventListener('pointerover', hoverInd);
  document.addEventListener('focusin', hoverInd);
  document.addEventListener('pointerout', e => { if (e.target.closest?.('.movie-bar') && !e.relatedTarget?.closest?.('.movie-bar')) restInd(); });
  document.addEventListener('focusout', e => { if (e.target.closest?.('.movie-bar') && !e.relatedTarget?.closest?.('.movie-bar')) restInd(); });
}
function applyGlassInd() {   // re-fit only the sliding drop's lens to its new size
  const ind = document.querySelector('[data-movie-ind]'); if (!ind) return;
  const W = Math.round(parseFloat(ind.style.width)), H = Math.round(parseFloat(ind.style.height));   // the target size, not the mid-slide one
  const id = W && H ? glassFilter(W, H, Math.round(H / 2), 9, 12) : null;   // small bend: the label under the drop stays readable
  if (id) ind.style.backdropFilter = `url(#${id}) blur(.3px) saturate(1.4) brightness(1.06)`;
}
window.addEventListener('cofilmthemechange', () => requestAnimationFrame(applyGlass));
window.matchMedia?.('(max-width:820px) and (max-aspect-ratio:1/1)').addEventListener?.('change', () => ensureWalls());

// ---------- Touch devices swipe rails directly; pointer devices keep the arrow buttons ----------
// Treat phones as touch even if the browser misreports its pointer type (desktop-site mode, in-app browsers).
const touchQuery = matchMedia('(hover: none), (pointer: coarse)');
const isTouchRails = () => touchQuery.matches || innerWidth <= 600;
const touchRails = { get matches() { return isTouchRails(); } };
const syncTouchRails = () => {
  const was = document.documentElement.classList.contains('touch-rails'), now = isTouchRails();
  document.documentElement.classList.toggle('touch-rails', now);
  if (was !== now) requestAnimationFrame(() => { fitCastRail(); fitPosterRails(); });
};
syncTouchRails();
touchQuery.addEventListener?.('change', syncTouchRails);

// ---------- Cast rail: whole portraits, whole-page steps ----------
let castResizeObserver;
function castStartIndex(list) {
  if (!list?.children.length) return 0;
  const span = Number(list.dataset.cardSpan) || list.firstElementChild.getBoundingClientRect().width + parseFloat(getComputedStyle(list).gap);
  return Math.max(0, Math.round(list.scrollLeft / span));
}
function updateCastControls() {
  const section = $('.cast-section'), list = section?.querySelector('.cast');
  if (!list) return;
  section.querySelector('.cast-next').disabled = list.scrollLeft + list.clientWidth >= list.scrollWidth - 1;
  section.querySelector('.cast-prev').disabled = list.scrollLeft <= 1;
}
function fitCastRail() {
  const shell = $('.cast-shell'), list = shell?.querySelector('.cast');
  if (!list?.children.length) return;
  const next = shell.querySelector('.cast-next'), style = getComputedStyle(shell);
  const total = list.children.length, gap = parseFloat(getComputedStyle(list).gap);
  const fullWidth = shell.getBoundingClientRect().width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const preferred = innerWidth <= 820 ? 112 : Math.min(170, Math.max(120, innerWidth * .1));
  const touch = touchRails.matches;
  // Arrows overlay the portraits (like the poster rails), so they reserve no width.
  let available = Math.max(1, Math.floor(fullWidth));
  let count = Math.max(1, Math.ceil((available + gap) / (preferred + gap)));
  const overflow = total > count;
  const showArrow = overflow && !touch;
  if (!overflow) { available = Math.max(1, Math.floor(fullWidth)); count = total; }
  const width = Math.max(1, Math.floor(Math.min(preferred, (available - gap * (count - 1)) / count)));
  const signature = [available, count, width, total, showArrow, touch].join('|');
  if (list.dataset.fitSignature === signature && list.dataset.restoreIndex === undefined) { updateCastControls(); return; }
  const index = Number(list.dataset.restoreIndex ?? castStartIndex(list));
  delete list.dataset.restoreIndex;
  next.hidden = !showArrow; shell.querySelector('.cast-prev').hidden = !showArrow;
  list.style.flex = '0 0 ' + available + 'px'; list.style.width = available + 'px';
  shell.style.setProperty('--cast-card-width', width + 'px');
  list.dataset.pageSize = String(count); list.dataset.cardSpan = String(width + gap); list.dataset.fitSignature = signature;
  list.scrollTo({ left: Math.min(index, Math.max(0, total - count)) * (width + gap), behavior: 'instant' });
  updateCastControls();
}
function setupCastControls() {
  castResizeObserver?.disconnect();
  const list = $('.cast-section .cast');
  list?.addEventListener('scroll', updateCastControls, { passive: true });
  fitCastRail();
  if (list && typeof ResizeObserver !== 'undefined') {
    castResizeObserver = new ResizeObserver(() => requestAnimationFrame(fitCastRail));
    castResizeObserver.observe(list.closest('.cast-shell'));
  }
}

// ---------- Poster rails: full cards, with an independent overlay button ----------
function posterRailIndex(list) {
  if (!list?.firstElementChild) return 0;
  if (list.dataset.railRestoreIndex !== undefined) return Number(list.dataset.railRestoreIndex);
  if (list.dataset.railTargetIndex !== undefined) return Number(list.dataset.railTargetIndex);
  const gap = parseFloat(getComputedStyle(list).gap) || 0;
  const span = Number(list.dataset.railSpan) || list.firstElementChild.getBoundingClientRect().width + gap;
  return Math.max(0, Math.round(list.scrollLeft / span));
}
function fitPosterRail(list) {
  const shell = list.parentElement, available = list.clientWidth;
  if (!list.firstElementChild || !available) return;
  const gap = parseFloat(getComputedStyle(list).gap) || 0;
  const wide = !!list.closest('.row.wide');
  const preferred = wide ? Math.min(380, Math.max(240, innerWidth * .22)) : Math.min(200, Math.max(128, innerWidth * .115));
  const count = Math.max(1, Math.round((available + gap) / (preferred + gap)));
  const width = (available - gap * (count - 1)) / count;
  const signature = [available, count, width, list.children.length].join('|');
  if (list.dataset.railFit === signature && list.dataset.railRestoreIndex === undefined) return;
  const index = Math.min(Number(list.dataset.railRestoreIndex ?? posterRailIndex(list)), Math.max(0, list.children.length - count));
  delete list.dataset.railRestoreIndex; delete list.dataset.railTargetIndex;
  shell.style.setProperty('--rail-card-width', width + 'px');
  list.dataset.railPageSize = String(count); list.dataset.railSpan = String(width + gap); list.dataset.railFit = signature;
  list.scrollTo({ left: index * (width + gap), behavior: 'instant' });
}
function updateRecommendationControls() {
  document.querySelectorAll('.recommend-section,.browse-section').forEach(section => {
    const list = section.querySelector('.scroller'), next = section.querySelector('[data-recommend-next],[data-row-next]'), prev = section.querySelector('[data-recommend-prev],[data-row-prev]');
    if (list.dataset.railTargetIndex !== undefined && Math.abs(list.scrollLeft - Number(list.dataset.railTargetIndex) * Number(list.dataset.railSpan)) < 1) delete list.dataset.railTargetIndex;
    next.hidden = prev.hidden = list.scrollWidth <= list.clientWidth + 1;
    prev.disabled = list.scrollLeft <= 1;
    next.disabled = list.scrollLeft + list.clientWidth >= list.scrollWidth - 1;
  });
}
function fitPosterRails() {
  document.querySelectorAll('.recommend-section .scroller,.browse-section .scroller').forEach(fitPosterRail);
  updateRecommendationControls();
}
let posterRailObserver;
function setupRecommendationControls() {
  posterRailObserver?.disconnect();
  const lists = document.querySelectorAll('.recommend-section .scroller,.browse-section .scroller');
  lists.forEach(list => list.addEventListener('scroll', updateRecommendationControls, { passive: true }));
  fitPosterRails();
  if (typeof ResizeObserver !== 'undefined') {
    posterRailObserver = new ResizeObserver(fitPosterRails);
    lists.forEach(list => posterRailObserver.observe(list.parentElement));
  }
}

// ---------- Artwork guard: fall back to poster, then a still from the file ----------
const artChecked = new Map();
function ensureArtwork() {
  document.querySelectorAll('.bg[data-art]').forEach(el => {
    let list; try { list = JSON.parse(el.dataset.art || '[]'); } catch { return; }
    const current = el.style.backgroundImage.replace(/^url\(["']?/, '').replace(/["']?\)$/, '');
    const start = Math.max(0, list.indexOf(current));
    // A picture that is not landscape (e.g. a poster used because TMDB has no backdrop) is flagged so phones can show it whole.
    const apply = (url, ratio) => { el.style.backgroundImage = 'url("' + url + '")'; el.classList.remove('art-missing'); el.classList.toggle('art-tall', ratio > 0 && ratio < 1.4); };
    const tryAt = i => {
      if (i >= list.length) { el.classList.add('art-missing'); return; }
      const url = list[i];
      if (artChecked.has(url)) { artChecked.get(url) ? apply(url, artChecked.get(url)) : tryAt(i + 1); return; }
      const probe = new Image();
      probe.onload = () => { const ratio = probe.naturalWidth / (probe.naturalHeight || 1) || 1.78; artChecked.set(url, ratio); apply(url, ratio); };
      probe.onerror = () => { artChecked.set(url, false); tryAt(i + 1); };
      probe.src = url;
    };
    tryAt(start);
  });
}

function layoutLightArtwork() {
  // Measure shared layout; never change content size or position for a theme.
  const light = document.documentElement.dataset.theme === 'light';
  for (const root of document.querySelectorAll('.hero,.detail')) {
    root.style.removeProperty('--art-height'); root.style.removeProperty('--art-fade'); root.style.removeProperty('--hcontent-top');
    const images = root.querySelectorAll('.slide .bg,.detail > .bg');
    images.forEach(bg => {
      for (const prop of ['--art-solid','--art-mid1','--art-mid2','--art-end']) bg.style.removeProperty(prop);
      if (!light) return;
      const slide = bg.closest('.slide');
      // Include wrapped secondary actions so glass buttons never straddle the image fade.
      const cta = slide ? slide.querySelector('[data-play-item]') : root.querySelector('.dleft .hbtns');
      if (!cta) return;
      const base = root.getBoundingClientRect().top;
      const full = bg.offsetHeight;
      const solid = Math.max(0, Math.min(full - 1, cta.getBoundingClientRect().bottom - base));
      const fade = Math.max(1, Math.min(full - solid, Math.min(170, Math.max(80, innerWidth * .1))));
      bg.style.setProperty('--art-solid', solid.toFixed(2) + 'px');
      bg.style.setProperty('--art-mid1', (solid + fade * .28).toFixed(2) + 'px');
      bg.style.setProperty('--art-mid2', (solid + fade * .7).toFixed(2) + 'px');
      bg.style.setProperty('--art-end', (solid + fade).toFixed(2) + 'px');
    });
  }
}
let artworkFrame = 0, artworkTimers = [];
function settleLightArtwork() {
  cancelAnimationFrame(artworkFrame); artworkTimers.forEach(clearTimeout);
  const update = () => { layoutLightArtwork(); updateNavContrast(); };
  artworkFrame = requestAnimationFrame(update);
  artworkTimers = [setTimeout(update, 350), setTimeout(update, 1200)];
}
document.fonts?.ready.then(settleLightArtwork);
window.addEventListener('load', settleLightArtwork);
window.addEventListener('cofilmthemechange', settleLightArtwork);
// ---------- Navigation text contrast: image area versus light page ----------
function updateNavContrast() {
  const nav = $('#nav'); if (!nav) return;
  const nr = nav.getBoundingClientRect(), y = nr.top + nr.height / 2;
  const art = $('.slide.on .bg') || $('.detail > .bg');
  let onArt = false;
  if (art && !art.classList.contains('art-missing')) {
    const r = art.getBoundingClientRect();
    let bottom = r.bottom;
    if (document.documentElement.dataset.theme === 'light') {
      const style = getComputedStyle(art), solid = parseFloat(style.getPropertyValue('--art-solid')), end = parseFloat(style.getPropertyValue('--art-end'));
      if (Number.isFinite(solid) && Number.isFinite(end)) bottom = r.top + solid + (end - solid) * .7;
    }
    onArt = y >= r.top && y < bottom;
  }
  nav.classList.toggle('nav-on-art', onArt);
}
let navContrastFrame = 0;
function scheduleNavContrast() {
  if (navContrastFrame) return;
  navContrastFrame = requestAnimationFrame(() => { navContrastFrame = 0; updateNavContrast(); });
}
window.addEventListener('scroll', scheduleNavContrast, { passive: true });
window.addEventListener('cofilmthemechange', scheduleNavContrast);

// ---------- router ----------
function routeInfo() {
  const h = location.hash.replace(/^#/, '') || '/';
  if (h.startsWith('/t/')) return { name: 'detail', arg: decodeURIComponent(h.slice(3)) };
  if (h.startsWith('/person/')) return { name: 'person', arg: h.slice(8).split(/[/?]/)[0] };
  if (h.startsWith('/search')) return { name: 'search' };
  if (h.startsWith('/movies')) return { name: 'movies' };
  return { name: 'home' };
}
let lastRoute = '', lastHtml = '';
const savedScroll = new Map();
function render() {
  if (location.hash.startsWith('#/genres')) {                       // old Genres links keep working
    let genre = ''; try { genre = decodeURIComponent(location.hash.split('/')[2] || ''); } catch {}
    if (genre) LS.set('view:movies', { ...movieView(), genre });
    history.replaceState(null, '', location.pathname + location.search + '#/movies');
  }
  clearTimeout(rt); // A full render supersedes any pending metadata render.
  const r = routeInfo();
  if (routeInfo().name !== 'movies') movieMenuOpen = '';
  const sig = location.hash;
  const keepScroll = sig === lastRoute;
  let html = '';
  if (r.name === 'detail') html = viewDetail(r.arg);
  else if (r.name === 'person') html = viewPerson(r.arg);
  else if (r.name === 'search') html = viewSearch();
  else if (r.name === 'movies') html = viewMovies();
  else html = viewHome();
  // Nothing on this page changed (e.g. metadata of a film elsewhere): keep the DOM, the ring, the trailer and the rails.
  if (keepScroll && html === lastHtml) { if (!$('#search').hidden) renderSearch(); return; }
  lastHtml = html;
  stopMovieGalaxy();
  closeTrailer();                                                  // leaving the page also stops its trailer
  const y = scrollY;
  const castIndex = keepScroll ? castStartIndex($('.cast')) : 0;
  const railSections = '.recommend-section,.browse-section';
  const railIndex = keepScroll ? new Map([...document.querySelectorAll(railSections)].map(s => [s.dataset.rowKey, posterRailIndex(s.querySelector('.scroller'))])) : null;
  $('#view').innerHTML = html;
  syncSearchNav();
  // Home and film pages: the page takes the colours of the film on screen, always in the dark cinematic look.
  const tinted = r.name === 'detail' || r.name === 'home' || r.name === 'person', rootEl = document.documentElement;
  rootEl.classList.toggle('film-tint', tinted);
  const darkLock = tinted || r.name === 'movies' || r.name === 'search';   // the Movies wall is always the textured black look too
  rootEl.classList.toggle('movies-dark', r.name === 'movies' || r.name === 'search');
  if (darkLock !== (rootEl.dataset.themeLock === 'dark')) { if (darkLock) rootEl.dataset.themeLock = 'dark'; else delete rootEl.dataset.themeLock; window.cofilmRefreshTheme?.(); }
  if (keepScroll && $('.cast')) $('.cast').dataset.restoreIndex = String(castIndex);
  if (railIndex) document.querySelectorAll(railSections).forEach(s => { s.querySelector('.scroller').dataset.railRestoreIndex = String(railIndex.get(s.dataset.rowKey) || 0); });
  document.querySelectorAll('#nav a').forEach(a => { const active = a.dataset.route === (r.name === 'detail' ? '' : r.name); a.classList.toggle('on', active); if (active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  if (r.name === 'home') { startHero(); warmHero(); if (hero.list[hero.idx]) setAmbient(bgOf(hero.list[hero.idx])); } else stopHero();
  // Coming back from a person page returns to where you were on the film page.
  const cameFromPerson = !keepScroll && lastRoute.startsWith('#/person/') && savedScroll.has(sig);
  if (!keepScroll && lastRoute) savedScroll.set(lastRoute, y);
  scrollTo(0, keepScroll ? y : cameFromPerson ? savedScroll.get(sig) : 0);
  lastRoute = sig;
  if (!$('#search').hidden) renderSearch();
  if (r.name === 'detail') setTimeout(() => { if (routeInfo().name === 'detail') warmPlayer(); }, 1200);
  requestAnimationFrame(() => {
    applyGlass();
    setupCastControls();
    setupRecommendationControls();
    ensureArtwork();
    applyWalls();
    ensureWalls();
    settleLightArtwork();
    updateNavContrast();
    if (r.name === 'movies' && !moviesFlowActive(movieView())) {
      const box = document.querySelector('.movies-helix');
      const keys = (box?.dataset.helixKeys || '').split(',').filter(Boolean);
      const picked = keys.map(itemOf).filter(Boolean);
      startMovieGalaxy(picked);
    }
  });
}
// Hero pictures are large. Decode each one BEFORE its cross-fade starts, so the animation never waits on a decode
// (that wait showed up as roughly a second of 10-20 fps every time the slide changed).
const decodedImages = new Map();
function decodeImage(url) {
  if (!url) return Promise.resolve();
  if (!decodedImages.has(url)) { const img = new Image(); img.src = url; decodedImages.set(url, (img.decode ? img.decode() : Promise.resolve()).catch(() => {})); }
  return decodedImages.get(url);
}
function slideImage(i) {
  const bg = document.querySelector(`.slide[data-i="${i}"] .bg`);
  const src = bg?.classList.contains('has-wall') && phoneWallMedia() ? bg.style.getPropertyValue('--wall') : bg?.style.backgroundImage;
  return (String(src || '').match(/url\(["']?([^"')]+)/) || [])[1] || '';
}
let heroSwitch = 0, heroWarmKey = '';
function showSlide(i) {
  if (!hero.list.length) return;
  hero.idx = (i + hero.list.length) % hero.list.length;
  const idx = hero.idx, token = ++heroSwitch;
  Promise.race([decodeImage(slideImage(idx)), new Promise(r => setTimeout(r, 700))]).then(() => { if (token === heroSwitch) applySlide(idx); });
}
function applySlide(idx) {
  document.querySelectorAll('.slide').forEach(s => {
    const active = +s.dataset.i === idx;
    s.classList.toggle('on', active); s.inert = !active; s.setAttribute('aria-hidden', String(!active));
  });
  requestAnimationFrame(() => { layoutLightArtwork(); updateNavContrast(); });
  document.querySelectorAll('.dots [data-slide]').forEach(d => {
    const active = +d.dataset.slide === idx;
    d.classList.toggle('on', active); d.setAttribute('aria-current', String(active));
  });
  setAmbient(bgOf(hero.list[idx]));
}
// Quietly decode the other slides shortly after the home page appears, one at a time.
function warmHero() {
  const key = hero.list.map(it => it.key).join('|');
  if (!key || key === heroWarmKey) return;
  heroWarmKey = key;
  setTimeout(async () => { for (let i = 0; i < hero.list.length; i++) await decodeImage(slideImage(i)); }, 1500);
}
function startHero() { stopHero(); if (hero.list.length > 1) hero.timer = setInterval(() => showSlide(hero.idx + 1), 8000); }
function stopHero() { clearInterval(hero.timer); }
// Swipe the hero artwork left/right to change slides (vertical scrolling and taps are untouched).
let heroTouch = null, heroSwipedAt = 0;
document.addEventListener('touchstart', e => {
  const t = e.touches[0];
  heroTouch = e.touches.length === 1 && e.target.closest?.('.hero') && !e.target.closest('[data-hero-controls]') ? { x: t.clientX, y: t.clientY } : null;
  if (heroTouch) stopHero();                                  // don't auto-advance under the finger
}, { passive: true });
document.addEventListener('touchend', e => {
  if (!heroTouch) return;
  const t = e.changedTouches[0], dx = t.clientX - heroTouch.x, dy = t.clientY - heroTouch.y;
  heroTouch = null;
  if (Math.abs(dx) >= 45 && Math.abs(dx) > Math.abs(dy) * 1.5) { heroSwipedAt = performance.now(); showSlide(hero.idx + (dx < 0 ? 1 : -1)); }
  startHero();
}, { passive: true });
document.addEventListener('touchcancel', () => { if (heroTouch) { heroTouch = null; startHero(); } }, { passive: true });
// A swipe must never also open the film under the finger.
document.addEventListener('click', e => {
  if (performance.now() - heroSwipedAt < 500 && e.target.closest?.('.hero')) { e.preventDefault(); e.stopPropagation(); }
}, true);
window.addEventListener('hashchange', () => { if (location.hash === '#search') { history.replaceState(null, '', location.pathname + (lastRoute || '')); openSearch(); return; } if (location.hash === '#settings') { history.replaceState(null, '', location.pathname); openSetup(); return; } render(); });

// ---------- search ----------
const fold = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function searchText(it) {
  if (it._st && it._stm === it.meta) return it._st;
  const m = it.meta || {}, cr = m.id ? LS.get('tmdbc:' + m.id) : null;
  it._st = fold([title(it), it.parsed.title, m.year || it.parsed.year, ...(m.genres || []), ...(m.cast || []), ...(m.director || []),
    ...(cr?.cast || []).map(p => p.n + ' ' + (p.r || '')), ...(cr?.crew || []).map(p => p.n), m.country, it.files.map(f => f.name.replace(/[._]+/g, ' ')).join(' ')].join(' | '));
  it._stm = it.meta;
  return it._st;
}
// Search results use exactly the poster size of the home rows (same fitting rule as fitPosterRail).
function fitSearchGrid() {
  const g = $('#results');
  if (!g || $('#search').hidden) return;
  if (innerWidth <= 600) { g.style.gridTemplateColumns = ''; return; }  // phones: the three-column rule applies
  const cs = getComputedStyle(g), gap = 20;
  const available = g.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  if (available <= 0) return;
  const preferred = Math.min(200, Math.max(128, innerWidth * .115));
  const count = Math.max(1, Math.round((available + gap) / (preferred + gap)));
  g.style.gridTemplateColumns = `repeat(${count}, ${(available - gap * (count - 1)) / count}px)`;
}
function searchHtml(query) {
  const words = fold(query || '').split(/\s+/).filter(Boolean);
  let list;
  if (!words.length) list = [...state.items].sort((a, b) => b.added - a.added);
  else {
    list = state.items.map(it => {
      const t = searchText(it), tl = fold(title(it));
      if (!words.every(w => t.includes(w))) return null;
      const q = words.join(' ');
      const score = (tl === q ? 100 : tl.startsWith(q) ? 50 : tl.includes(q) ? 25 : 0) + (parseFloat(it.meta?.rating) || 0);
      return { it, score };
    }).filter(Boolean).sort((a, b) => b.score - a.score).map(x => x.it);
  }
  return (words.length ? `<p class="empty" style="grid-column:1/-1;margin:0;padding:0">${list.length} result${list.length === 1 ? '' : 's'}</p>` : '') +
    (list.map(it => card(it, { caption: [yearOf(it), (it.meta?.genres || [])[0]].filter(Boolean).join(' · ') })).join('') || '<p class="empty">No results</p>');
}
function renderSearch() {
  $('#results').innerHTML = searchHtml($('#q').value);
  fitSearchGrid(); requestAnimationFrame(fitSearchGrid);  // the scrollbar may appear after layout
}
// Touch screens search on an ordinary page (#/search), not in a full-screen layer: on iPhone, showing the layer froze the
// screen for 2+ seconds (measured from a Mac through Web Inspector) however light its contents were, while ordinary pages are fast.
const searchOnPage = () => !!window.matchMedia?.('(pointer: coarse)').matches;
let searchQuery = '';
function viewSearch() {
  return `<div class="page search-page"><h1>Search</h1>
    <div class="searchbox"><div class="searchfield lg"><input id="sq" type="text" inputmode="search" enterkeyhint="search" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" aria-label="Search the library" value="${esc(searchQuery)}"></div>
    <button class="icon lg" data-search-back aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
    <div id="sresults" class="grid">${searchHtml(searchQuery)}</div></div>`;
}
// iPhone only opens the keyboard when focus happens inside the tap itself, so the field is focused synchronously.
// The page behind is hidden and the hero paused while search is open: nothing underneath has to be painted or blurred.
function openSearch() {
  if (searchOnPage()) { if (routeInfo().name !== 'search') location.hash = '#/search'; return; }
  $('#search').hidden = false; document.documentElement.classList.add('search-open'); document.body.style.overflow = 'hidden';
  stopHero();
  try { $('#q').focus({ preventScroll: true }); } catch { $('#q').focus(); }
  renderSearch(); requestAnimationFrame(fitSearchGrid); requestAnimationFrame(applyGlass);
}
function closeSearch() {
  $('#search').hidden = true; document.documentElement.classList.remove('search-open'); document.body.style.overflow = '';
  if (routeInfo().name === 'home') startHero();
}
$('#q').oninput = renderSearch;
document.addEventListener('input', e => { if (e.target.id !== 'sq') return; searchQuery = e.target.value; const g = $('#sresults'); if (g) g.innerHTML = searchHtml(searchQuery); });
$('#searchLink').onclick = e => { e.preventDefault(); openSearch(); };


// ---------- Microsoft sign-in and optional metadata settings ----------
function openSetup() {
  hideBoot(true);
  $('#tmdbInput').value = tmdbKey() || '';
  $('#msSignIn').hidden = signedIn;
  $('#msSignOut').hidden = !signedIn;
  $('#cancelSetup').hidden = !signedIn;
  $('#metadataSettings').hidden = !signedIn;
  $('#authLead').textContent = signedIn ? 'You are signed in with Microsoft.' : 'Your film library, streamed from OneDrive.';
  $('#authNote').hidden = signedIn;
  $('#codeMsg').textContent = '';
  $('#setup').classList.toggle('signed-in', signedIn);
  $('#setup').hidden = false;
}
function signOut() {
  auth.signOut(); watchSync.stop();
  signedIn = false;
  for (const key of ['cofilm:files', 'cofilm:listedAt']) sessionStorage.removeItem(key);
  Object.assign(state, { items: [], byKey: new Map(), byFile: new Map(), listedAt: 0 });
  closePlayer(); render(); openSetup();
}
// The wallpaper starts glitching on the click and stays up: normally the sign-in happens in the background and this page
// never navigates (a navigation shows a blank, black frame). Only if Microsoft needs a password or a choice do we go there.
$('#msSignIn').onclick = async () => {
  $('#setup').hidden = true; showBoot();
  try {
    if (await auth.signInSilently()) {
      signedIn = true;
      for (const key of ['cofilm:files', 'cofilm:listedAt']) sessionStorage.removeItem(key);
      render(); load(); syncNow();
    } else await auth.signIn(location.hash);
  } catch { openSetup(); $('#codeMsg').textContent = 'Could not start Microsoft sign-in. Please try again.'; }
};
// Back button from the Microsoft page: the browser may restore this page mid-glitch.
addEventListener('pageshow', e => { if (e.persisted && !signedIn) openSetup(); });
$('#msSignOut').onclick = signOut;
$('#saveLink').onclick = () => {
  const k = $('#tmdbInput').value.trim(); if (k) LS.set('tmdb:key', k); else LS.del('tmdb:key');
  $('#setup').hidden = true; load(true);
};
$('#cancelSetup').onclick = () => { if (signedIn) $('#setup').hidden = true; };
$('#clearCache').onclick = () => { Object.keys(localStorage).filter(k => /^(meta[0-9]?|tmdbc|tmdbp|tmdbt|tmdbw):/.test(k)).forEach(k => localStorage.removeItem(k)); $('#setup').hidden = true; load(true); };

// ---------- Fix match: point a film at the right IMDb page ----------
let fixing = null;
function openFix(it) {
  fixing = it;
  $('#fixFile').textContent = it.files[0].name;
  $('#fixInput').value = fixOf(it.key) || '';
  $('#fixAuto').hidden = !fixOf(it.key);
  $('#fixMsg').textContent = '';
  $('#fix').hidden = false; $('#fixInput').focus();
}
function closeFix() {
  if ($('#fix').hidden) return false;
  $('#fix').hidden = true; fixing = null; keepFocus('[data-fix]');
  return true;
}
async function submitFix(id) {
  const it = fixing, buttons = [$('#fixSave'), $('#fixAuto')];
  if (!it || buttons[0].disabled) return;
  buttons.forEach(b => { b.disabled = true; }); $('#fixMsg').textContent = 'Looking it up\u2026';
  let ok = false; try { ok = await saveFix(it, id); } catch (e) { console.warn('fix match', e); }
  buttons.forEach(b => { b.disabled = false; });
  if (fixing !== it) return;
  if (ok) { closeFix(); render(); toast(`Matched to ${title(it)}`, 3000); }
  else $('#fixMsg').textContent = id ? 'No film found for this ID. Check the link and try again.' : 'No automatic match found.';
}
$('#fixForm').onsubmit = e => {
  e.preventDefault();
  const id = imdbIdIn($('#fixInput').value);
  if (id) submitFix(id); else $('#fixMsg').textContent = 'Paste an IMDb link or an ID such as tt0083658.';
};
$('#fixAuto').onclick = () => submitFix('');
$('#fixCancel').onclick = closeFix;

// ---------- resize: one layout pass per frame ----------
// Lenses and the light-theme fade are costly to rebuild, so they wait until the resizing settles.
let resizeFrame = 0, resizeSettle = 0;
window.addEventListener('resize', () => {
  clearTimeout(resizeSettle); resizeSettle = setTimeout(() => { applyGlass(); layoutLightArtwork(); }, 150);
  if (resizeFrame) return;
  resizeFrame = requestAnimationFrame(() => { resizeFrame = 0; syncTouchRails(); fitCastRail(); fitPosterRails(); updateNavContrast(); fitSearchGrid(); });
});

// ---------- events ----------
document.addEventListener('pointerdown', e => { if (e.target.closest?.('[data-play],[data-play-item]')) warmPlayer(); }, { passive: true });
document.addEventListener('click', e => {
  const t = e.target;
  const trailer = t.closest?.('[data-trailer]');
  if (trailer && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0) {   // Cmd/Ctrl-click still opens YouTube
    if (openTrailer(trailer.dataset.trailer, trailer.dataset.trailerTitle)) { e.preventDefault(); return; }
  }
  if (t.closest?.('[data-trailer-close]') || t.id === 'trailer') { e.preventDefault(); closeTrailer(); return; }
  if (t.closest('[data-hero-controls]')) {
    e.preventDefault(); e.stopPropagation();
    const slide = t.closest('[data-slide]');
    if (slide) { showSlide(+slide.dataset.slide); startHero(); }
    return; // The surrounding padding is a safe zone, never a movie link.
  }
  const recommendNext = t.closest('[data-recommend-next],[data-row-next],[data-recommend-prev],[data-row-prev]');
  if (recommendNext) {
    const dir = recommendNext.matches('[data-recommend-prev],[data-row-prev]') ? -1 : 1;
    e.preventDefault(); e.stopPropagation(); // Never activate the poster beneath the button.
    if (recommendNext.disabled || recommendNext.hidden) return;
    const list = recommendNext.closest('.recommend-section,.browse-section').querySelector('.scroller');
    const count = Number(list.dataset.railPageSize) || 1;
    const index = Math.min(Math.max(0, list.children.length - count), Math.max(0, posterRailIndex(list) + dir * count));
    list.dataset.railTargetIndex = String(index); // Preserve the requested page if metadata rerenders mid-animation.
    list.scrollTo({ left: index * Number(list.dataset.railSpan), behavior: 'smooth' });
    return;
  }
  const castScroll = t.closest('[data-cast-scroll]');
  if (castScroll) {
    const list = castScroll.closest('.cast-section').querySelector('.cast');
    const count = Number(list.dataset.pageSize) || 1;
    const dir = Number(castScroll.dataset.castScroll) || 1;
    if (castScroll.disabled) return;
    const index = Math.min(Math.max(0, list.children.length - count), Math.max(0, castStartIndex(list) + dir * count));
    list.scrollTo({ left: index * Number(list.dataset.cardSpan), behavior: 'instant' });
    return;
  }
  const pl = t.closest('[data-play]');
  if (pl) { e.preventDefault(); closeSearch(); play(pl.dataset.play, pl.hasAttribute('data-restart')); return; }
  const pi = t.closest('[data-play-item]');
  if (pi) { const it = itemOf(pi.dataset.playItem); if (it) play(playFile(it).id); return; }
  const dis = t.closest('[data-dismiss]');
  if (dis) { e.preventDefault(); const it = itemOf(dis.dataset.dismiss); if (it) { dismissContinue(it); render(); } return; }
  const here = routeInfo().name === 'detail' && t.closest('[data-seen],[data-version],[data-fix]') ? itemOf(routeInfo().arg) : null;
  if (here) {
    if (t.closest('[data-fix]')) { openFix(here); return; }
    const ver = t.closest('[data-version]')?.dataset.version;
    if (ver) { LS.set('ver:' + here.key, { id: ver, at: Date.now() }); render(); keepFocus(`[data-version="${CSS.escape(ver)}"]`); return; }
    const on = !isSeen(here);
    setSeen(here, on); render(); keepFocus('[data-seen]'); toast(on ? 'Marked as watched' : 'Marked as unwatched', 2000);
    return;
  }
  const sub = t.closest('[data-sub-shift]');
  if (sub) { const v = Number(sub.dataset.subShift); if (v) shiftSubs(v); else setSubDelay(0); return; }
  if (t.closest('[data-back]')) { e.preventDefault(); if (history.length > 1) history.back(); else location.hash = '#/'; return; }
  const bio = t.closest('[data-bio-toggle]');
  if (bio) { const id = bio.dataset.bioToggle; if (bioOpen.has(id)) bioOpen.delete(id); else bioOpen.add(id); render(); return; }
  const retry = t.closest('[data-person-retry]');
  if (retry) { personFailed.delete(retry.dataset.personRetry); render(); return; }
  const pageBtn = t.closest('[data-movie-page]');
  if (pageBtn && !pageBtn.disabled) {
    const v = movieView();
    const dir = pageBtn.dataset.moviePage === 'next' ? 1 : -1;
    setMovieView({ page: Math.max(1, (v.page || 1) + dir) });
    return;
  }
  const pick = t.closest('[data-movie-pick]');
  if (pick) {
    const name = pick.dataset.moviePick;
    const value = pick.dataset.movieValue ?? '';
    movieMenuOpen = '';                                   // one choice per list: choosing closes it
    if (value !== movieView()[name]) { syncMovieMenu(); leaveHelixThen({ [name]: value }, `[data-movie-panel="${name}"]`); } else syncMovieMenu();
    return;
  }
  const dockPanel = t.closest('[data-movie-panel]');
  if (dockPanel) { const n = dockPanel.dataset.moviePanel; movieMenuOpen = movieMenuOpen === n ? '' : n; syncMovieMenu(); return; }
  if (movieMenuOpen && !t.closest('[data-movie-dock]')) { movieMenuOpen = ''; syncMovieMenu(); }
  if (t.closest('[data-movie-4k]')) { leaveHelixThen({ only4k: !movieView().only4k }, '[data-movie-4k]'); return; }
  if (t.closest('[data-movie-unwatched]')) { leaveHelixThen({ unwatched: !movieView().unwatched }, '[data-movie-unwatched]'); return; }
  if (t.closest('[data-movie-reset]')) { LS.del('view:movies'); render(); keepFocus('[data-movie-panel]'); return; }
  if (t.closest('[data-close-search]')) { closeSearch(); return; }
  if (t.closest('#search .card')) { closeSearch(); return; }
});
$('#pclose').onclick = () => closePlayer();
for (const type of ['pointermove', 'pointerdown', 'touchstart', 'keydown', 'focusin']) $('#player').addEventListener(type, () => wakePlayerBar(), { passive: true });
// Cmd/Ctrl/Alt combinations belong to the browser (Cmd+F find, Cmd+K, ...). The player's own handler ignores modifiers,
// so stop it from seeing them; the browser still gets the key because we never cancel it.
document.addEventListener('keydown', e => {
  if (!$('#player').hidden && (e.metaKey || e.ctrlKey || e.altKey) && (isSpaceKey(e) || /^(f|m|k|ArrowUp|ArrowDown)$/i.test(e.key))) e.stopPropagation();
}, true);
// Z/X shift the subtitles. Caught before the player: it swallows Z/X for its own delay, which is off for this source.
document.addEventListener('keydown', e => {
  if (!playerKeyTarget(e) || !/^[zx]$/i.test(e.key)) return;
  e.stopPropagation(); e.preventDefault();
  shiftSubs((/z/i.test(e.key) ? -1 : 1) * (e.shiftKey ? SUB_FINE_STEP : SUB_STEP));
}, true);
document.addEventListener('keyup', e => { if (isSpaceKey(e) && playerKeyTarget(e)) e.preventDefault(); });
document.addEventListener('keydown', e => {
  // Player shortcuts (not while typing in a field, never with Cmd/Ctrl/Alt, so browser shortcuts keep working).
  // The player has its own shortcuts when it has focus and marks the key as handled; never act twice.
  if (playerKeyTarget(e) && !e.defaultPrevented) {
    const key = isSpaceKey(e) ? ' ' : e.key.length === 1 ? e.key.toLowerCase() : e.key, action = PLAYER_KEYS[key];
    const isArrow = key.startsWith('Arrow');
    if (action && !(isArrow && e.shiftKey)) { e.preventDefault(); if (isArrow || !e.repeat) action(); return; }
  }
  if (e.key === '/' && $('#search').hidden && $('#player').hidden && document.activeElement.tagName !== 'INPUT') { e.preventDefault(); openSearch(); return; }
  if (e.key !== 'Escape') return;
  if (closeTrailer()) return;
  if (movieMenuOpen) { movieMenuOpen = ''; syncMovieMenu(); return; }
  if (closeFix()) return;
  if (!$('#player').hidden && !document.fullscreenElement) closePlayer();
  else if (!$('#search').hidden) closeSearch();
  else if (signedIn && !$('#setup').hidden) $('#setup').hidden = true;
});

async function start() {
  try {
    const oldSession = await auth.getAccessToken();
    await auth.finishSignIn();
    signedIn = Boolean(await auth.getAccessToken());
    if (!oldSession || !signedIn) for (const key of ['cofilm:files', 'cofilm:listedAt']) sessionStorage.removeItem(key);
    if (!signedIn) openSetup();
    else { render(); load(); syncNow(); if (location.hash === '#settings') openSetup(); }
  } catch {
    openSetup(); $('#codeMsg').textContent = 'Microsoft sign-in did not finish. Please try again.';
  }
}
start();
// Installable app (Add to Home Screen). Registration never blocks the page.
if ('serviceWorker' in navigator && location.protocol === 'https:') addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(e => console.warn('service worker', e)));
