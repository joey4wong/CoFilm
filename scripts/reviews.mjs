// Finds each film's review on RogerEbert.com. The site refuses automated page requests, so its pages are never fetched:
// links come from the Internet Archive's public list of addresses, critic, date and headline from the site's own RSS feeds,
// and the stars from Metacritic's list of critic scores or the film's Wikipedia article. Only those facts are kept, never the review text.
/** Raise this when the matching rules change: every film is then looked up once more, so an old wrong match does not stay. */
export const RULES = 4;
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
/** { slug: { by, d, h } } from the RSS feed: critic, date and headline. */
export function parseFeed(xml) {
  const out = {};
  for (const [, item] of String(xml).matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const tag = t => decode((item.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`)) || [])[1] || '');
    const slug = (tag('link').match(/^https:\/\/www\.rogerebert\.com\/reviews\/([a-z0-9-]+)\/?$/) || [])[1];
    const date = new Date(tag('pubDate'));
    if (slug) out[slug] = { by: tag('dc:creator'), d: isNaN(date) ? '' : date.toISOString().slice(0, 10), h: tag('title').slice(0, 200) };
  }
  return out;
}

const PLAIN = new Set(['movie', 'film', 'review', 'tv', 'netflix', 'a24', 'dc', 'marvel', 'the', 'final', 'directors', 'cut', 'redux']);
/**
 * The slug of this film's review, or null. Addresses look like secretary-2002, great-movie-ikiru-1952 or, since about 2018,
 * the-odyssey-christopher-nolan-matt-damon-film-review-2026. The year is the American release, so it may trail the film's.
 * Words after the title must be plain ones or name someone who made the film; otherwise it is another film ("hope-springs-2012").
 * An address naming nobody could belong to a namesake ("La maison" is sold as "The House", and so is another film of 2022): `rival(title)`
 * says whether there is one. His few hundred "Great Movies" essays ("Mulholland Dr.") are taken without asking.
 * `people` is only called when a name is needed.
 */
export async function findReview(film, slugs, people = async () => [], rival = async () => false) {
  const titles = new Map([film.title, film.orig, film.tmdb, ...(film.aliases || [])].map(x => [slugOf(x), x]).filter(x => x[0])), year = Number(film.year);
  if (!year) return null;
  const hits = [];
  for (const slug of slugs) {
    const great = slug.startsWith('great-movie-'), body = great ? slug.slice(12) : slug;
    for (const [t, name] of titles) {
      if (!body.startsWith(t + '-')) continue;
      const m = /^(?:(.*)-)?(\d{4})$/.exec(body.slice(t.length + 1)); if (!m) continue;
      const late = Number(m[2]) - year; if (late < -1 || late > 2) continue;
      hits.push({ slug, great, late: Math.abs(late), name, extra: (m[1] || '').split('-').filter(w => w && !PLAIN.has(w)) });
    }
  }
  if (hits.some(h => h.extra.length)) {
    const names = new Set((await people()).flatMap(n => slugOf(n).split('-')).filter(w => w.length > 1));
    for (const h of hits) h.named = h.extra.filter(w => names.has(w)).length;
  }
  // His "Great Movies" essay first, then an address naming the film's people, then the closest year.
  const ok = hits.filter(h => h.named || !h.extra.length).sort((a, b) => b.great - a.great || a.late - b.late || (b.named || 0) - (a.named || 0) || a.slug.length - b.slug.length);
  for (const h of ok) if (h.great || h.named || !await rival(h.name)) return h.slug;
  return null;
}
/** Is another film with this title about as well known (TMDB votes) in the same years? `rows` are TMDB search results. */
export function hasRival(rows, title, id, year) {
  const votes = r => r?.vote_count || 0, mine = votes(rows.find(r => r.id === id)), t = slugOf(title);
  return rows.some(r => r.id !== id && [r.title, r.original_title].some(x => slugOf(x) === t) && Math.abs(parseInt(r.release_date, 10) - year) <= 1 && votes(r) >= Math.max(20, mine / 5));
}
/** What the film page shows. Without the feed's credit, only reviews up to 2005 (or with no year in the address, an old import) and Great Movies essays are taken to be Ebert's own. */
export function reviewRecord(slug, fromFeed, now = Date.now()) {
  if (!slug) return { t: now, r: RULES };
  const year = Number(slug.slice(-4)), by = fromFeed?.by || (slug.startsWith('great-movie-') || !(year > 2005) ? 'Roger Ebert' : '');
  return { t: now, r: RULES, u: BASE + slug, ...(by && { by }), ...(fromFeed?.d && { d: fromFeed.d }), ...(fromFeed?.h && { h: fromFeed.h }) };
}
/** Look again for a missing review: daily while a film is new, monthly after that. A found one stays. */
export function reviewDue(rec, year, now = Date.now()) {
  if (!rec?.t || rec.r !== RULES) return true;
  if (rec.u) return false;
  return now - rec.t >= (!year || new Date(now).getFullYear() - year <= 1 ? 23 : 24 * 30) * 36e5;
}

// ---- headline and stars ----
/** Every review has a small RSS feed for its comments, titled "Comments on: <the review's headline>". */
export const headlineUrl = u => u + '/feed/';
export function parseHeadline(xml) {
  const m = /<channel>\s*<title>([\s\S]*?)<\/title>/.exec(String(xml)), t = m ? decode(m[1]) : '';
  return /^Comments on: ./.test(t) ? t.slice(13, 213) : '';
}
const WORDS = { zero: 0, no: 0, half: .5, one: 1, two: 2, three: 3, four: 4 };
const NUM = "((?:zero|one|two|three|four)(?:[- ]and[- ](?:a|one)[- ]half)?|(?:one[- ]|a[- ])?half(?: a)?|\\d(?:\\.\\d)?(?:[+ ]?(?:\u00bd|1[\u2044/]2))?)";
const value = s => {
  const t = s.toLowerCase().replace(/-/g, ' ');
  if (/^(one |a )?half/.test(t)) return .5;
  const word = /^[a-z]+/.exec(t)?.[0], half = /half|\u00bd|1[\u2044/]2/.test(t) ? .5 : 0;
  return (word ? WORDS[word] : parseFloat(t)) + half;
};
/**
 * The review's stars (0 to 4, in halves) as the film's Wikipedia article reports them, or null. Only a part of a sentence that
 * names this critic or site and holds exactly one rating counts, so another paper's stars are never taken. `ebert`: he wrote the review.
 */
export function parseStars(text, ebert) {
  const who = ebert ? /\bEbert\b/ : /\bRogerEbert\.com\b/, found = new Set();
  const plain = String(text).replace(/"[^"\n]*"|\u201c[^\u201d\n]*\u201d/g, q => /[.!?].$/.test(q) ? '"."' : '""');   // a quote may hold anything; only the end of its sentence matters
  for (const part of plain.split(/\n|(?<=[.!?]"*)\s+(?=[A-Z"])|;|,? (?:while|whereas|but|although) /)) {
    if (!who.test(part) || /out of (?:a possible )?(?:five|ten|5|10)\b|\/(?:5|10)\b/i.test(part)) continue;
    const hits = new Set();
    for (const re of [`\\b${NUM}(?:[- ]stars?)? out of (?:a possible )?(?:four|4)\\b`, `\\b${NUM}\\/4\\b`, `\\b${NUM}-stars?\\b`, `\\b(?:gave|gives|giving|awarded|awarding|rated|assigned)\\b(?:(?! the ${NUM} stars| out of )[^,"]){0,60}? ${NUM} stars?\\b`])
      for (const m of part.matchAll(new RegExp(re, 'gi'))) hits.add(value(m.slice(1).filter(Boolean).pop()));
    if (hits.size === 1) found.add([...hits][0]);
  }
  const [n] = found;
  return found.size === 1 && n >= 0 && n <= 4 && n * 2 % 1 === 0 ? n : null;
}
/** Metacritic writes a rating out of four as a percentage, and each half star has its own number. */
const SCORE_STARS = { 0: 0, 12: .5, 13: .5, 25: 1, 38: 1.5, 50: 2, 63: 2.5, 75: 3, 88: 3.5, 100: 4 };
export const scoresUrl = (film, offset) => `https://backend.metacritic.com/reviews/metacritic/critic/movies/${film}/web?offset=${offset}&limit=20&filterBySentiment=all&sort=score`;
/** Metacritic addresses this film may have, when Wikidata does not know it. */
export const scoreSlugs = eb => { const t = slugOf(eb.h), y = /-(\d{4})$/.exec(eb.u)?.[1]; return t ? [...(y ? [`${t}-${y}`] : []), t] : []; };
/**
 * { n, by } of this very review among Metacritic's rows, or null. A row linking to the same address is proof. Older rows have dead
 * links: they count only when `sure` (Wikidata says it is this film), and never when they link to another review on the site.
 */
export function starsFromScores(rows, eb, sure) {
  const slugIn = u => /rogerebert\.com\/reviews\/([a-z0-9-]+)/i.exec(u || '')?.[1]?.toLowerCase(), own = slugIn(eb.u);
  const ours = rows.filter(r => r.publicationSlug === 'rogerebertcom' || r.author === 'Roger Ebert');
  const row = ours.find(r => slugIn(r.url) === own) || sure && ours.find(r => !slugIn(r.url) && (eb.by !== 'Roger Ebert' || r.author === 'Roger Ebert'));
  const n = row ? SCORE_STARS[row.score] : undefined;
  return n === undefined ? null : { n, by: row.author || '' };
}
/** Raise this when stars get a new source: reviews still without them are then asked about at once. */
export const DETAILS = 2;
/** A review whose headline or stars are still unknown is asked about again: daily while the film is new or the headline is missing, else monthly. */
export function detailsDue(rec, year, now = Date.now()) {
  if (!rec?.u || rec.h && typeof rec.n === 'number') return false;
  return !rec.x || rec.q !== DETAILS || now - rec.x >= (!rec.h || !year || new Date(now).getFullYear() - year <= 1 ? 23 : 24 * 30) * 36e5;
}
/** The same review looked up again keeps what is already known about it. */
export const keepDetails = (rec, old) => rec.u && rec.u === old?.u ? { ...rec, ...(!rec.h && old.h && { h: old.h }), ...(typeof old.n === 'number' && { n: old.n }), ...(!rec.by && old.by && { by: old.by }), ...(old.x && { x: old.x, q: old.q }) } : rec;
