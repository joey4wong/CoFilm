import { $, esc, LS, toast } from './lib/base.mjs?v=162';
import { VIDEO_EXT, SUB_EXT, parseName, keyOf, compactPerson, libraryMatches, lifeLine, decadeOf, filterMovieFacts, sortMovieFacts, titlesWithPerson, moviesFlowActive, moviePageSlice, videoHeight, heightLabel, byQuality, imdbIdIn, subtitlesFor } from './lib/catalog.mjs?v=162';
import { META, tmdbKey, tmdb, metaKey, cachedMetadata, findMeta, fixOf } from './lib/metadata.mjs?v=162';
import { initMovieHelix, helixOrder } from './lib/helix.mjs?v=162';
import { createMicrosoftAuth } from './lib/msauth.mjs?v=162';
import { createGraph, GRAPH as API } from './lib/graph.mjs?v=162';
import { SECTIONS, createSync, pruneState, libraryRecord, staleRecords } from './lib/sync.mjs?v=162';
import { applyGlass } from './lib/glass.mjs?v=162';
import { syncTouchRails, castStartIndex, fitCastRail, setupCastControls, posterRailIndex, fitPosterRails, setupRecommendationControls } from './lib/rails.mjs?v=162';
import { connectPlayer, play, closePlayer, playerShortcut, warmPlayer, savePosition, setSubDelay, shiftSubs } from './lib/player.mjs?v=162';
const auth = createMicrosoftAuth({ clientId: 'a99291ba-75f8-4d2e-81b7-8e73eed9da5e', redirectUri: 'https://joey4wong.github.io/CoFilm/' });
const graph = createGraph(auth.getAccessToken);
const odGet = graph.get;
let signedIn = false;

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
LS.prune = pruneStorage;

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
  const map = new Map();
  for (const v of vids) {
    const p = parseName(v.name);
    if (p.kind === 'series') continue;                           // TV episodes in OneDrive are ignored
    const k = p.kind + ':' + keyOf(p);
    const file = { id: v.id, name: v.name, size: v.size, added: Date.parse(v.createdDateTime || v.lastModifiedDateTime),   // when it arrived; renaming a file changes only the other one
     
      video: v.video, thumb: stillOf(v), subs: subtitlesFor(v, subs).map(s => ({ id: s.id, name: s.name })) };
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
    toast(`Loading failed: ${e.message.replace(/\.$/, '')}. Reload the page to retry.`, 8000);
  } finally {
    loading = false; hideBoot();
    if (!listingSettled) { listingSettled = true; if (!state.items.length) scheduleRender(); }
  }
}
// re-check OneDrive every 5 minutes while the page is open, and when you come back to the tab
setInterval(() => { if (!document.hidden && $('#player').hidden) { load(); syncNow(); } }, 5 * 60e3);
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - (Number(sessionStorage.getItem('cofilm:listedAt')) || 0) > 2 * 60e3 && $('#player').hidden) load(); });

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
// Tells the ratings job which film each title is, so both always agree. The job finds new uploads by itself.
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
// Phones may freeze or kill a backgrounded tab; keep the resume point current.
document.addEventListener('visibilitychange', () => { if (!signedIn) return; if (document.hidden) { savePosition(); watchSync.flush(); } else syncNow(); });
window.addEventListener('pagehide', () => { savePosition(); if (signedIn) watchSync.flush(); });


connectPlayer({ fileOf, posOf, title: it => title(it), download: graph.download, setSeen, seenAt: SEEN_AT, syncSoon, signOut, render });

// ---------- UI helpers ----------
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
// Recently added: a timeline of the day each film arrived, above a wide still with the poster in its corner.
const tmdbSize = (u, size) => String(u || '').replace(/(image\.tmdb\.org\/t\/p\/)(?:w\d+|original)\//, '$1' + size + '/');
function addedDay(at, now = Date.now()) {
  const d = new Date(at);
  if (!at || isNaN(d)) return '';
  const day = { month: 'short', day: 'numeric' };
  return d.toLocaleDateString('en-US', d.getFullYear() === new Date(now).getFullYear() ? day : { ...day, year: 'numeric' });
}
// A logo that is missing, or taller than wide (vertical Japanese titles are unreadable this small), gives way to the written title.
function latestCard(it) {
  const m = it.meta || {}, f = it.files[0], q = quality(f), pr = progressOf(it), pct = pr && pr.d ? pr.t / pr.d * 100 : 0;
  const name = title(it), day = addedDay(it.added), bg = tmdbSize(bgOf(it), 'w780'), poster = tmdbSize(posterOf(it), 'w185'), logo = logoOf(it);
  const line = m.desc || [yearOf(it), (m.genres || [])[0]].filter(Boolean).join(' · ');
  return `<a class="card" href="#/t/${enc(it.key)}" aria-label="${esc(name + (day ? ', added ' + day : ''))}">
    <div class="when"><i></i><span>${esc(day)}</span></div>
    <div class="pos">${bg ? `<img class="still" loading="lazy" src="${esc(bg)}" alt="" data-fb="${esc(f.thumb || '')}" onerror="if(this.dataset.fb&&this.src!==this.dataset.fb){this.src=this.dataset.fb}else{this.remove()}">` : ''}
      ${q ? `<span class="q">${q}</span>` : ''}${m.rating ? `<span class="score">${I.star}${esc(m.rating)}</span>` : ''}
      <div class="about">${poster ? `<img class="mini" loading="lazy" src="${esc(poster)}" alt="" onerror="window.cofilmPosterFailed?.(this);this.remove()">` : ''}
        <div class="words">${logo ? `<img class="mark" loading="lazy" src="${esc(logo)}" alt="" onload="if(this.naturalHeight>this.naturalWidth)this.onerror()" onerror="this.nextElementSibling.hidden=false;this.remove()">` : ''}<div class="name"${logo ? ' hidden' : ''}>${esc(name)}</div>
          ${line ? `<div class="line">${esc(line)}</div>` : ''}${pct > 1 ? `<div class="bar"><i style="width:${pct.toFixed(1)}%"></i></div>` : ''}</div></div></div></a>`;
}
function row(name, list, opts = {}) {
  if (!list.length) return '';
  if (opts.advance) {
    const key = opts.key || 'similar', railId = 'related-' + key.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    return `<section class="row recommend-section" data-row-key="${esc(key)}" data-primary-genre="${esc(opts.genre || '')}"><h2>${esc(name)}</h2><div class="recommend-shell"><div class="scroller" id="${railId}" tabindex="0" role="region" aria-label="${esc(name)}">${list.map(it => card(it, { related: true })).join('')}</div>${railArrows('recommend', 'data-recommend-prev', 'data-recommend-next', 'in ' + esc(name), railId)}</div></section>`;
  }
  const railId = 'home-row-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return `<section class="row browse-section ${opts.wide ? 'wide' : opts.latest ? 'latest' : ''}" data-row-key="${esc(name)}"><h2>${esc(name)}</h2><div class="browse-shell"><div class="scroller" id="${railId}" tabindex="0" role="region" aria-label="${esc(name)}">${list.map(it => opts.latest ? latestCard(it) : card(it, { wide: opts.wide, dismiss: opts.dismiss, caption: opts.caption?.(it) })).join('')}</div>${railArrows('browse', 'data-row-prev', 'data-row-next', 'in ' + esc(name), railId)}</div></section>`;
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
      ${row('Recently added', byAdded.slice(0, 20), { latest: true })}
    </div>`;
}
// ---------- Movies page: filters (remembered for this visit) ----------
const MOVIE_VIEW_DEFAULT = { genre: '', decade: '', country: '', only4k: false, unwatched: false, page: 1 };
// Every page load starts from the poster helix. A choice made earlier (including an old sort from before the sort control was
// removed) used to be remembered across reloads and silently kept the page on the poster grid; now it lasts only for this visit.
LS.del('view:movies');
let helixCtrl = null;
function stopHelix() {
  helixCtrl?.stop();
  helixCtrl = null;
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
function startHelix(picked) {
  stopHelix();
  const viewport = document.getElementById('movieHelixViewport');
  if (!viewport || !picked.length) return;
  helixCtrl = initMovieHelix(viewport, picked, {
    posterUrl: it => posterOf(it) || it.files[0]?.thumb || '',
    describe: it => { const f = movieFacts(it); return { title: f.title, year: f.year, genres: f.genres, countries: f.countries, rating: it.meta?.rating || '' }; },
    onOpen: key => { location.hash = '#/t/' + enc(key); },
  });
}
// A choice that turns the helix into the poster grid lets the posters fall away first.
function leaveHelixThen(patch, focus) {
  const next = { ...movieView(), ...patch };
  if (helixCtrl && moviesFlowActive(next)) { const ctl = helixCtrl; ctl.leave(() => { if (helixCtrl === ctl) setMovieView(patch, focus); }); }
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
  const helixBlock = `<div class="movies-helix" data-helix-keys="${esc(helixKeys)}" data-helix-sig="${helixSig}"><div class="helix-viewport" id="movieHelixViewport"></div></div>`;
  return `<div class="page movies-page${flow ? ' movies-page--flow' : ' movies-page--helix'}${movieMenuOpen ? ' menu-open' : ''}">
    <h1 class="sr-only">Movies</h1>
    <div class="movies-stage">${flow ? flowBlock : helixBlock}</div>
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


window.matchMedia?.('(max-width:820px) and (max-aspect-ratio:1/1)').addEventListener?.('change', () => ensureWalls());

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
  stopHelix();
  closeTrailer();                                                  // leaving the page also stops its trailer
  const y = scrollY;
  const castIndex = keepScroll ? castStartIndex($('.cast')) : 0;
  const railSections = '.recommend-section,.browse-section';
  const railIndex = keepScroll ? new Map([...document.querySelectorAll(railSections)].map(s => [s.dataset.rowKey, posterRailIndex(s.querySelector('.scroller'))])) : null;
  $('#view').innerHTML = html;
  syncSearchNav();
  // Home, film and person pages take the colours of the film on screen; Movies and Search are textured black.
  const tinted = r.name === 'detail' || r.name === 'home' || r.name === 'person', rootEl = document.documentElement;
  rootEl.classList.toggle('film-tint', tinted);
  rootEl.classList.toggle('movies-dark', r.name === 'movies' || r.name === 'search');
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
    if (r.name === 'movies' && !moviesFlowActive(movieView())) {
      const box = document.querySelector('.movies-helix');
      const keys = (box?.dataset.helixKeys || '').split(',').filter(Boolean);
      const picked = keys.map(itemOf).filter(Boolean);
      startHelix(picked);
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
// never navigates (a navigation shows a blank, black frame, and a pinned tab opens it in a new tab). If Microsoft needs a
// password, passkey or choice, its page opens in a small window that closes itself. Touch devices go there in the same tab
// instead: a window opened by an iOS home-screen app lands in Safari, with separate storage.
const signInByWindow = () => matchMedia('(pointer: fine)').matches && !navigator.standalone;
let windowFirst = false, signInRun = 0;
$('#msSignIn').onclick = async () => {
  const run = ++signInRun;
  const back = (message = '') => { if (run !== signInRun || signedIn) return; openSetup(); $('#codeMsg').textContent = message; };
  $('#setup').hidden = true; showBoot();
  try {
    let ok = !windowFirst && await auth.signInSilently();
    if (run !== signInRun) return;
    if (!ok) {
      if (!signInByWindow()) { await auth.signIn(location.hash); return; }
      ok = await auth.signInWindow({ onClosed: () => back() });
      if (run !== signInRun) return;
    }
    windowFirst = false;
    if (!ok) { back('Microsoft sign-in did not finish. Please try again.'); return; }
    signedIn = true; $('#setup').hidden = true; showBoot();
    for (const key of ['cofilm:files', 'cofilm:listedAt']) sessionStorage.removeItem(key);
    render(); load(); syncNow();
  } catch (e) {
    windowFirst = Boolean(e?.blocked); // The next click opens the window at once, which browsers allow.
    back(e?.blocked ? 'Microsoft needs you to sign in. Click again to open its window.' : 'Could not start Microsoft sign-in. Please try again.');
  }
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
// Lenses are costly to rebuild, so they wait until the resizing settles.
let resizeFrame = 0, resizeSettle = 0;
window.addEventListener('resize', () => {
  clearTimeout(resizeSettle); resizeSettle = setTimeout(applyGlass, 150);
  if (resizeFrame) return;
  resizeFrame = requestAnimationFrame(() => { resizeFrame = 0; syncTouchRails(); fitCastRail(); fitPosterRails(); fitSearchGrid(); });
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
document.addEventListener('keydown', e => {
  if (playerShortcut(e)) return;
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
