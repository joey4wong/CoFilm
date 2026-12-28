// Letterboxd's average rating, read through MDBList (Letterboxd gives no API access to personal projects). One film is asked for
// when its page opens and kept on this device for at most a week, which is what MDBList allows for personal use.
// The MDBList key lives only in keys.json in CoFilm's own OneDrive folder: never in the repo and never in this browser's storage.
const API = 'https://api.mdblist.com', FILE = 'keys.json', WEEK = 7 * 864e5;

/** { v: '3.4' | null, u: film page | null } from MDBList's answer about one film. Out of five, like the site. */
export function letterboxdRecord(json) {
  const r = (Array.isArray(json?.ratings) ? json.ratings : []).find(x => x?.source === 'letterboxd');
  const value = Number(r?.value), score = Number(r?.score);
  const n = value > 0 && value <= 5 ? value : score > 0 && score <= 100 ? score / 20 : null;
  const slug = /^(?:https:\/\/letterboxd\.com)?\/?film\/([\w-]+)\/?$/.exec(r?.url || '')?.[1];
  return { v: n === null ? null : n.toFixed(1), u: slug ? `https://letterboxd.com/film/${slug}/` : null };
}

/** store: readApp / writeApp. cache: get / set. */
export function createLetterboxd({ store, cache, request = (...a) => fetch(...a), now = Date.now }) {
  let key = null, keyLoading = null, stopped = false;             // key: null not read yet, '' none saved
  const pending = new Set(), failed = new Set();
  const ask = (path, k) => request(`${API}${path}?apikey=${encodeURIComponent(k)}`, { credentials: 'omit', referrerPolicy: 'no-referrer' });
  function getKey() {
    if (key !== null) return Promise.resolve(key);
    return keyLoading ||= store.readApp(FILE).then(f => (key = String(f?.data?.mdblist || ''))).finally(() => { keyLoading = null; });
  }
  async function lookUp(id) {
    const k = await getKey(); if (!k || stopped) return false;
    const response = await ask(`/imdb/movie/${id}`, k);
    if ([401, 403, 429].includes(response.status)) { stopped = true; throw Error('MDBList returned ' + response.status); }   // a refused key or a spent quota: no more requests until the next visit
    if (!response.ok && response.status !== 404) throw Error('MDBList returned ' + response.status);
    cache.set('lbx:' + id, { ...(response.ok ? letterboxdRecord(await response.json()) : { v: null, u: null }), t: now() });
    return true;
  }
  /** The film's rating if this device has it; otherwise null, and `done` runs once it has arrived. */
  function of(id, done) {
    if (!/^tt\d+$/.test(id || '')) return null;
    const c = cache.get('lbx:' + id), age = now() - (c?.t || 0);
    if (c && age >= 0 && age < WEEK) return c;
    if (key !== '' && !stopped && !pending.has(id) && !failed.has(id)) {
      pending.add(id);
      lookUp(id).then(ok => { if (ok) done?.(); }, e => { failed.add(id); console.warn('letterboxd', e.message); }).finally(() => pending.delete(id));
    }
    return null;
  }
  /** Checks a key with MDBList, then saves it for every device. An empty key removes it. */
  async function saveKey(next) {
    next = next.trim();
    if (next === await getKey()) return;
    if (next) {
      const response = await ask('/user', next);
      if ([401, 403].includes(response.status)) throw Error('MDBList did not accept this key. Copy it again from your MDBList preferences.');
      if (!response.ok) throw Error('MDBList could not check the key just now. Please try again.');
    }
    const file = await store.readApp(FILE);
    if (!await store.writeApp(FILE, { ...(file?.data || {}), v: 1, mdblist: next }, file?.etag)) throw Error('The key could not be saved. Please try again.');
    key = next; stopped = false; failed.clear();
  }
  function forget() { key = null; stopped = false; failed.clear(); }
  return { of, getKey, saveKey, forget };
}
