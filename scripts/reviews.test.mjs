import test from 'node:test';
import assert from 'node:assert/strict';
import { RULES, slugOf, parseIndex, parseFeed, findReview, hasRival, reviewRecord, reviewDue, parseHeadline, parseStars, detailsDue, keepDetails, scoreSlugs, starsFromScores, DETAILS } from './reviews.mjs';
const find = (title, year, slugs, people = []) => findReview({ title, year }, slugs, async () => people);
test('titles become the site\u2019s address style', () => { assert.equal(slugOf('Sex, Lies, and Videotape'), 'sex-lies-and-videotape'); assert.equal(slugOf('Vampire\u2019s Kiss'), 'vampires-kiss'); assert.equal(slugOf('Am\u00e9lie & Co.'), 'amelie-and-co'); });
test('a later American release still matches', async () => { assert.equal(await find('Bitter Moon', 1992, ['bitter-moon-1994']), 'bitter-moon-1994'); assert.equal(await find('1900', 1976, ['1900-1977']), '1900-1977'); });
test('a remake or namesake from other years is not taken', async () => { assert.equal(await find('Sense and Sensibility', 2026, ['sense-and-sensibility-1995']), null); assert.equal(await find('Hope', 2026, ['hope-movie-review-2021']), null); });
test('extra words must name someone who made the film', async () => {
  const slugs = ['hope-springs-2026', 'hope-na-jong-hin-movie-review-2026'];
  assert.equal(await find('Hope', 2026, slugs, ['Na Hong-jin']), 'hope-na-jong-hin-movie-review-2026');
  assert.equal(await find('Hope', 2026, ['hope-springs-2026'], ['Na Hong-jin']), null);
});
test('the Great Movies essay wins over the first review', async () => assert.equal(await find('Blade Runner', 1982, ['blade-runner-1982', 'great-movie-blade-runner-the-final-cut-1982']), 'great-movie-blade-runner-the-final-cut-1982'));
test('an address that names nobody is refused when a namesake exists', async () => {
  const film = { title: 'La maison', year: 2022, aliases: ['The House'] }, plain = ['the-house-movie-review-2022'], who = async () => ['Ana Girardot'];
  assert.equal(await findReview(film, plain, who, async n => n === 'The House'), null);
  assert.equal(await findReview(film, ['the-house-ana-girardot-film-review-2022'], who, async () => true), 'the-house-ana-girardot-film-review-2022');
  assert.equal(await findReview({ title: 'Adoration', year: 2013, aliases: ['Adore'] }, ['adore-2013'], who), 'adore-2013');
});
test('a namesake counts only when it is about as well known and from the same years', () => {
  const me = { id: 1, title: 'The House', original_title: 'La maison', release_date: '2022-11-16', vote_count: 300 }, other = x => [me, { id: 2, title: 'The House', release_date: '2022-01-14', vote_count: 900, ...x }];
  assert.ok(hasRival(other(), 'The House', 1, 2022)); assert.ok(!hasRival(other({ vote_count: 3 }), 'The House', 1, 2022));
  assert.ok(!hasRival(other({ release_date: '2017-06-29' }), 'The House', 1, 2022)); assert.ok(!hasRival(other({ title: 'The House Next Door' }), 'The House', 1, 2022)); assert.ok(!hasRival([me], 'The House', 1, 2022));
});
test('a Great Movies essay may use the alternative title', async () => assert.equal(await findReview({ title: 'Mulholland Drive', year: 2001, aliases: ['Mulholland Dr.'] }, ['mulholland-drive-2001', 'great-movie-mulholland-dr-2001']), 'great-movie-mulholland-dr-2001'));
test('a title in another script, or no year, matches nothing', async () => { assert.equal(await find('\u591c\u4e4b\u5973\u738b', 2017, ['-2017', 'a-2017']), null); assert.equal(await find('Clue', null, ['clue-1985']), null); });
test('an error page is not an empty address list', () => assert.throws(() => parseIndex('<html>Temporarily Offline</html>')));
test('feed gives critic, date and headline, never the review text', () => {
  const xml = '<item><title>It&#8217;s <b>X</b></title><link>https://www.rogerebert.com/reviews/x-film-review-2026</link><dc:creator><![CDATA[Nell Minow]]></dc:creator><pubDate>Fri, 18 Dec 2026 14:00:00 +0000</pubDate><description><![CDATA[It&#8217;s <b>good</b> &amp; short. ]]></description><content:encoded><![CDATA[FULL TEXT]]></content:encoded></item><item><link>https://www.rogerebert.com/streaming/y</link></item>';
  assert.deepEqual(parseFeed(xml), { 'x-film-review-2026': { by: 'Nell Minow', d: '2026-12-18', h: 'It\u2019s X' } });
});
test('only old reviews and Great Movies are credited to Ebert without the feed', () => { assert.equal(reviewRecord('clue-1985', null, 1).by, 'Roger Ebert'); assert.equal(reviewRecord('great-movie-ran-1985', null, 1).by, 'Roger Ebert'); assert.equal(reviewRecord('adore-2013', null, 1).by, undefined); assert.equal(reviewRecord('the-devils', null, 1).by, 'Roger Ebert'); assert.deepEqual(reviewRecord(null, null, 1), { t: 1, r: RULES }); });
test('missing reviews are retried, found ones are kept', () => { const now = Date.UTC(2026, 11, 27), day = 864e5; assert.ok(reviewDue(undefined, 2026, now)); assert.ok(reviewDue({ t: now - day, r: RULES }, 2026, now)); assert.ok(!reviewDue({ t: now - day, r: RULES }, 1957, now)); assert.ok(!reviewDue({ t: 1, r: RULES, u: 'x' }, 1957, now)); assert.ok(reviewDue({ t: now, r: RULES - 1, u: 'x' }, 1957, now)); });
test('the headline comes from the review\u2019s own feed; an error page gives none', () => {
  assert.equal(parseHeadline('<rss><channel>\n\t<title>\n\tComments on: A twisted road through a landscape of dreams\t</title>'), 'A twisted road through a landscape of dreams');
  assert.equal(parseHeadline('<title>403 Forbidden</title>'), ''); assert.equal(parseHeadline('<channel><title>Reviews</title>'), '');
});
test('stars out of four in the ways articles write them', () => {
  const E = t => parseStars(t, true), S = t => parseStars(t, false);
  assert.equal(E('Roger Ebert of the Chicago Sun-Times gave the film 2 out of 4 stars, writing that it has a "promising" cast.'), 2);
  assert.equal(E('Roger Ebert of the Chicago Sun-Times gave the film two-and-a-half stars out of four and wrote that it "lacks x".'), 2.5);
  assert.equal(E('Judith Crist called it a "fiesta", while Roger Ebert gave the film a rare zero-star rating, mocking it.'), 0);
  assert.equal(E('In his two-star review, the critic Roger Ebert wrote of Bertolucci "He has a soap opera".'), 2);
  assert.equal(E('Roger Ebert gave the movie two stars, stating he "was left with nothing."'), 2);
  assert.equal(E('Roger Ebert gave the film two out of four, and wrote: "It plays."'), 2);
  assert.equal(E('Roger Ebert gave it 3.5/4.'), 3.5);
  assert.equal(S('Brian Tallerico of RogerEbert.com gave the film 1+1\u20442 out of 4 stars.'), 1.5);
  assert.equal(S('Gates of RogerEbert.com panned the film in a zero-star, thumbs down review, stating "If this is it".'), 0);
});
test('a sentence ending inside a quote does not run into the next critic', () => assert.equal(parseStars('RogerEbert.com\u2019s Matt Zoller Seitz gave the film three out of four stars, and wrote, "it is playful." Larushka Ivan-Zadeh of Time Out gave the film three out of five stars.', false), 3));
test('no stars are taken when the article does not clearly give this critic\u2019s', () => {
  assert.equal(parseStars('Roger Ebert praised it, while Peter Travers gave it four stars out of four.', true), null);
  assert.equal(parseStars('Roger Ebert gave the two stars credit for their chemistry.', true), null);
  assert.equal(parseStars('Roger Ebert wrote "four stars out of four".', true), null);
  assert.equal(parseStars('Roger Ebert gave it three stars out of four and Gene Siskel gave it two stars.', true), null);
  assert.equal(parseStars('Roger Ebert gave the film 3 out of 4 stars.', false), null);
  assert.equal(parseStars('Someone of RogerEbert.com gave it four stars out of five.', false), null);
});
test('details are asked for until known and survive a new lookup', () => {
  const now = Date.UTC(2026, 11, 27), day = 864e5;
  assert.ok(detailsDue({ u: 'x' }, 1985, now)); assert.ok(!detailsDue({ u: 'x', h: 'H', n: 0 }, 1985, now)); assert.ok(!detailsDue({}, 1985, now));
  assert.ok(!detailsDue({ u: 'x', h: 'H', x: now - day, q: DETAILS }, 1985, now)); assert.ok(detailsDue({ u: 'x', h: 'H', x: now - day, q: DETAILS }, 2026, now)); assert.ok(detailsDue({ u: 'x', h: 'H', x: now - day }, 1985, now));
  assert.deepEqual(keepDetails({ u: 'x', t: 2 }, { u: 'x', h: 'H', n: 0, by: 'B', x: 1, q: 2 }), { u: 'x', t: 2, h: 'H', n: 0, by: 'B', x: 1, q: 2 }); assert.deepEqual(keepDetails({ u: 'y' }, { u: 'x', h: 'H' }), { u: 'y' });
});
test('stars from Metacritic: only this very review counts', () => {
  const B = 'https://www.rogerebert.com/reviews/', row = (score, slug, author = 'A', pub = 'rogerebertcom') => ({ score, author, publicationSlug: pub, url: slug && B + slug });
  assert.deepEqual(starsFromScores([row(100, 'other-2026'), row(38, 'dreams-x-film-review-2026', 'Brian Tallerico')], { u: B + 'dreams-x-film-review-2026' }), { n: 1.5, by: 'Brian Tallerico' });
  assert.equal(starsFromScores([row(50, 'dreams-sex-love-film-review-2025')], { u: B + 'dreams-x-film-review-2026' }, true), null);
  const old = { score: 88, author: 'Roger Ebert', publicationSlug: 'chicago-sun-times', url: 'http://rogerebert.suntimes.com/apps/x' }, eb = { u: B + 'trading-places-1983', by: 'Roger Ebert' };
  assert.deepEqual(starsFromScores([old], eb, true), { n: 3.5, by: 'Roger Ebert' }); assert.equal(starsFromScores([old], eb, false), null);
  assert.equal(starsFromScores([{ ...old, author: 'Pauline Kael' }], eb, true), null); assert.equal(starsFromScores([{ ...old, score: 80 }], eb, true), null);
  assert.deepEqual(scoreSlugs({ h: 'Lover for a Day', u: B + 'lover-for-a-day-2018' }), ['lover-for-a-day-2018', 'lover-for-a-day']);
});
