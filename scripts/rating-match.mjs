// Unicode-aware identity matching shared by the rating updater and its tests.
import { norm } from '../lib/catalog.mjs';
export { norm, words, tscore } from '../lib/catalog.mjs';
// Suggestions are candidates, not identity proof. Require an exact known alias,
// a compatible year, and an unambiguous result rather than the first same-year film.
export function selectDoubanCandidate(rows, aliases, year) {
  const names = new Set(aliases.map(norm).filter(Boolean));
  const hits = new Map();
  for (const x of Array.isArray(rows) ? rows : []) {
    const y = Number.parseInt(x.year, 10);
    if (x.type !== 'movie' || !/^\d+$/.test(String(x.id)) || (year && (!y || Math.abs(y - year) > 1))) continue;
    if (![x.title, x.sub_title].some(n => names.has(norm(n)))) continue;
    hits.set(String(x.id), x);
  }
  return hits.size === 1 ? [...hits.values()][0].id : null;
}
export function doubanRecord(j, id, now = new Date().toISOString()) {
  if (!j || typeof j.title !== 'string' || !j.rating || typeof j.rating.value !== 'number') throw Error('Invalid Douban subject response');
  const value = j.rating.value;
  return { u: 'https://movie.douban.com/subject/' + id + '/', v: value > 0 ? String(value) : null, n: j.rating.count || 0, g: j.genres || [], status: value > 0 ? 'rated' : 'unrated', checkedAt: now };
}
/** Scores on a Rotten Tomatoes film page. c: Certified Fresh, which is the site's decision and not only a matter of the percentage. */
export function rtRecord(html, url) {
  const pct = who => { const m = html.match(new RegExp('"' + who + '":\\{[^}]*?"scorePercent":"(\\d+)%"')); return m ? m[1] + '%' : null; };
  return { u: url, v: pct('criticsScore'), a: pct('audienceScore'), c: /"criticsScore":\{[^}]*?"certified":true/.test(html) };
}
