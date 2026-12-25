// The ratings file: plain JSON in CoFilm's private OneDrive app folder, keyed by IMDb ID.
// { v: 1, updated, items: { tt…: { t, imdb, rt, db, ero } }, overrides: { erotic: [], notErotic: [] } }
const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v);
const EMPTY = () => ({ v: 1, items: {}, overrides: { erotic: [], notErotic: [] } });
/** text null: no file yet. Anything unreadable stops the job, so good scores are never replaced by an empty file. */
export function parseRatings(text) {
  if (text === null) return EMPTY();
  let value; try { value = JSON.parse(text); } catch { /* reported below */ }
  if (!isMap(value) || !isMap(value.items)) throw Error('Existing ratings could not be read; refusing to overwrite them.');
  return { ...EMPTY(), ...value };
}
export function mergeRatings(previous, fresh, now = new Date().toISOString()) {
  if (!isMap(fresh)) throw Error('Invalid new rating items');
  return { ...previous, v: 1, updated: now, items: { ...previous.items, ...fresh } };
}
const H = 36e5;
/** New films at once; films with a score still missing twice a day; recent films daily; older films weekly. */
export function ratingDue(rec, year, now = Date.now()) {
  if (!rec?.t) return true;
  const complete = rec.imdb?.v && rec.rt?.v && rec.db?.v && rec.db.status !== 'unavailable';
  const age = now - rec.t, recent = !year || new Date(now).getFullYear() - year <= 1;
  return age < 0 || age >= (!complete && recent ? 12 : recent ? 24 : 168) * H - H / 2;
}
