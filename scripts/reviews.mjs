// Finds each film's review on RogerEbert.com. The site refuses automated page requests, so its pages are never fetched:
// links come from the Internet Archive's public list of addresses, and critic, date and summary from the site's own RSS feed.
// Only the link and those three facts are kept, never the review text.
/** Raise this when the matching rules change: every film is then looked up once more, so an old wrong match does not stay. */
export const RULES = 2;
const BASE = 'https://www.rogerebert.com/reviews/';
export const FEED_URL = 'https://www.rogerebert.com/reviews/feed';
export const INDEX_URL = 'https://web.archive.org/cdx/search/cdx?url=rogerebert.com/reviews/*&fl=urlkey&filter=statuscode:200&filter=mimetype:text/html&collapse=urlkey';

export const slugOf = s => String(s || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/&/g, ' and ').replace(/['\u2018\u2019.]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Review slugs in the archive's address list. An error page instead of a list must not look like "no reviews". */
export function parseIndex(text) {
  const out = new Set();
  for (const line of String(text).split('\n')) { const m = /^com,rogerebert\)\/reviews\/([a-z0-9-]+)\/?$/.exec(line.trim()); if (m) out.add(m[1]); }
  if (out.size < 5000) throw Error('Review address list looks incomplete');
  return out;
}
const decode = s => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '')
  .replace(/&#(x?)([0-9a-f]+);/gi, (_, x, n) => String.fromCodePoint(parseInt(n, x ? 16 : 10)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
/** { slug: { by, d, s } } from the RSS feed: critic, date, and the site's one-line summary. */
export function parseFeed(xml) {
  const out = {};
  for (const [, item] of String(xml).matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const tag = t => decode((item.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`)) || [])[1] || '');
    const slug = (tag('link').match(/^https:\/\/www\.rogerebert\.com\/reviews\/([a-z0-9-]+)\/?$/) || [])[1];
    const date = new Date(tag('pubDate'));
    if (slug) out[slug] = { by: tag('dc:creator'), d: isNaN(date) ? '' : date.toISOString().slice(0, 10), s: tag('description').slice(0, 300) };
  }
  return out;
}

const PLAIN = new Set(['movie', 'film', 'review', 'tv', 'netflix', 'a24', 'dc', 'marvel', 'the', 'final', 'directors', 'cut', 'redux']);
/**
 * The slug of this film's review, or null. Addresses look like secretary-2002, great-movie-ikiru-1952 or, since about 2018,
 * the-odyssey-christopher-nolan-matt-damon-film-review-2026. The year is the American release, so it may trail the film's.
 * Words after the title must be plain ones or name someone who made the film; otherwise it is another film ("hope-springs-2012").
 * `film.aliases` are weaker proof (a French film sold as "The House" is not the other "The House"): they always need a name.
 * `people` is only called when a name is needed.
 */
export async function findReview(film, slugs, people = async () => []) {
  const clean = list => list.map(slugOf).filter(Boolean), own = new Set(clean([film.title, film.orig, film.tmdb])), titles = new Set([...own, ...clean(film.aliases || [])]), year = Number(film.year);
  if (!year) return null;
  const hits = [];
  for (const slug of slugs) {
    const great = slug.startsWith('great-movie-'), body = great ? slug.slice(12) : slug;
    for (const t of titles) {
      if (!body.startsWith(t + '-')) continue;
      const m = /^(?:(.*)-)?(\d{4})$/.exec(body.slice(t.length + 1)); if (!m) continue;
      const late = Number(m[2]) - year; if (late < -1 || late > 2) continue;
      hits.push({ slug, great, late: Math.abs(late), weak: !own.has(t), extra: (m[1] || '').split('-').filter(w => w && !PLAIN.has(w)) });
    }
  }
  if (hits.some(h => h.weak || h.extra.length)) {
    const names = new Set((await people()).flatMap(n => slugOf(n).split('-')).filter(w => w.length > 1));
    for (const h of hits) h.named = h.extra.filter(w => names.has(w)).length;
  }
  // His "Great Movies" essay first, then an address naming the film's people, then the closest year.
  const ok = hits.filter(h => h.named || !h.weak && !h.extra.length).sort((a, b) => b.great - a.great || a.late - b.late || (b.named || 0) - (a.named || 0) || a.slug.length - b.slug.length);
  return ok[0]?.slug || null;
}
/** What the film page shows. Without the feed's credit, only reviews up to 2005 (or with no year in the address, an old import) and Great Movies essays are taken to be Ebert's own. */
export function reviewRecord(slug, fromFeed, now = Date.now()) {
  if (!slug) return { t: now, r: RULES };
  const year = Number(slug.slice(-4)), by = fromFeed?.by || (slug.startsWith('great-movie-') || !(year > 2005) ? 'Roger Ebert' : '');
  return { t: now, r: RULES, u: BASE + slug, ...(by && { by }), ...(fromFeed?.d && { d: fromFeed.d }), ...(fromFeed?.s && { s: fromFeed.s }), ...(slug.startsWith('great-movie-') && { great: 1 }) };
}
/** Look again for a missing review: daily while a film is new, monthly after that. A found one stays. */
export function reviewDue(rec, year, now = Date.now()) {
  if (!rec?.t || rec.r !== RULES) return true;
  if (rec.u) return false;
  return now - rec.t >= (!year || new Date(now).getFullYear() - year <= 1 ? 23 : 24 * 30) * 36e5;
}
