import { LS } from './base.mjs?v=172';
import { keyOf, isFreshMeta, searchTmdb, tscore as titleScore } from './catalog.mjs?v=172';

// ---------- metadata (Cinemeta, no API key) ----------
export const META = 'https://v3-cinemeta.strem.io';
const TMDB_API = 'https://api.themoviedb.org/3';
// Metadata requests must never turn a flaky network or a rate limit (HTTP 429) into "no such film".
export async function fetchJson(url, tries = 4) {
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
export const tmdbKey = () => LS.get('tmdb:key');
export const tmdb = (path, key = tmdbKey()) => fetchJson(`${TMDB_API}${path}${path.includes('?') ? '&' : '?'}api_key=${key}`);
// Full TMDB details (with external_ids) of the best match, or null.
async function tmdbLookup(p, key, tmdbId) {
  tmdbId ||= await searchTmdb(p, path => tmdb(path, key));
  return tmdbId ? tmdb(`/movie/${tmdbId}?append_to_response=external_ids`, key) : null;
}
export const metaKey = p => 'meta4:' + p.kind + ':' + keyOf(p);
// Older cache generations may hold wrong matches or dead poster URLs; drop them once.
try { Object.keys(localStorage).filter(k => /^meta[0-9]?:/.test(k) && !k.startsWith('meta4:')).forEach(k => localStorage.removeItem(k)); } catch {}
export function cachedMetadata(p) {
  const entry = LS.get(metaKey(p));
  return { entry, fresh: isFreshMeta(entry) };
}
export async function findMeta(p) {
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
// A match set by hand (Fix match): the IMDb ID, or null.
export function fixOf(key) { const v = LS.get('fix:' + key); return typeof v === 'string' ? v : v && !v.x ? v.id : null; }
