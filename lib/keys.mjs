// The user's own API keys, in keys.json in CoFilm's OneDrive folder, so each is entered once and works on every device.
// { v: 1, mdblist, tmdb }. A name that is missing was never saved; '' means the user removed it.
const FILE = 'keys.json';
export function createKeys(store) {
  let file = null, reading = null;                               // file: { data, etag }, once read
  const load = async () => (file = await store.readApp(FILE) || { data: {} });
  /** Every saved key. Read from OneDrive once per visit. */
  async function read() {
    if (!file) await (reading ||= load().finally(() => { reading = null; }));
    return { ...file.data };
  }
  /** Changes only the given keys, also when another device saved the file in the meantime. */
  async function save(patch) {
    await read();
    for (let i = 0; i < 3; i++) {
      if (i) await load();
      const saved = await store.writeApp(FILE, { ...file.data, v: 1, ...patch }, file.etag);
      if (saved) { file = saved; return; }
    }
    throw Error('The key could not be saved. Please try again.');
  }
  function forget() { file = null; }
  return { read, save, forget };
}

/** Brings this device's TMDB key and the saved one together. local: get / set. True when this device got a new key. */
export async function syncTmdbKey(keys, local) {
  const saved = (await keys.read()).tmdb, mine = local.get() || '';
  if (typeof saved !== 'string') { if (mine) await keys.save({ tmdb: mine }); return false; }
  if (saved === mine) return false;
  local.set(saved); return true;
}
/** Checks a changed TMDB key, saves it for every device, then uses it here. An empty key removes it. */
export async function saveTmdbKey(next, keys, local, request = (...a) => fetch(...a)) {
  next = next.trim();
  if (next === ((await keys.read()).tmdb || '') && next === (local.get() || '')) return;
  if (next) {
    const response = await request('https://api.themoviedb.org/3/configuration?api_key=' + encodeURIComponent(next), { credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (response.status === 401) throw Error('TMDB did not accept this key. Copy the 32-character API key again.');
    if (!response.ok) throw Error('TMDB could not check the key just now. Please try again.');
  }
  await keys.save({ tmdb: next }); local.set(next);
}
