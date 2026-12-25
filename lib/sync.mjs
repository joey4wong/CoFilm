// Watch state shared by every signed-in device: resume points, subtitle offsets, watched marks and match fixes.
// Kept in one small JSON file in CoFilm's own OneDrive app folder. Every entry carries `at` (ms); the newest entry wins.
// A removed entry stays as a tombstone { x: 1, at }, so another device cannot bring it back.
export const SECTIONS = ['pos', 'subd', 'seen', 'fix'];
const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v);
export const newer = (a, b) => (!a ? b : !b ? a : (b.at || 0) > (a.at || 0) ? b : a);

export function mergeState(a, b) {
  const out = { v: 1 };
  for (const s of SECTIONS) {
    const x = isMap(a?.[s]) ? a[s] : {}, y = isMap(b?.[s]) ? b[s] : {};
    out[s] = {};
    for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
      const v = newer(isMap(x[k]) ? x[k] : null, isMap(y[k]) ? y[k] : null);
      if (v) out[s][k] = v;
    }
  }
  return out;
}
const canonical = v => (isMap(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])])) : v);
export const sameState = (a, b) => JSON.stringify(canonical(mergeState(a))) === JSON.stringify(canonical(mergeState(b)));
/** Per-file entries of files that left the library go after 60 days; watched marks and fixes are kept. */
export function pruneState(state, hasFile, now = Date.now()) {
  const out = mergeState(state);
  for (const s of ['pos', 'subd']) for (const [k, v] of Object.entries(out[s])) if (!hasFile(k) && now - (v.at || 0) > 60 * 864e5) delete out[s][k];
  return out;
}

/**
 * store: { read(name, known), write(name, data, etag, options) } (see graph.mjs)
 * read(): local state. apply(merged): store newer entries locally. tidy(state): optional clean-up before saving.
 */
export function createSync({ store, read, apply, tidy = s => s, file = 'state.json', timers = globalThis }) {
  let last = null, known = false, running = null, again = false, timer = 0, due = 0, generation = 0;
  async function pass() {
    const mine = generation;
    for (let i = 0; i < 4; i++) {
      const remote = await store.read(file, last);
      if (mine !== generation) return;
      if (remote && (!isMap(remote.data) || remote.data.v !== 1)) throw new Error('Unexpected sync file; left untouched');
      last = remote; known = true;
      const merged = tidy(mergeState(read(), remote?.data));
      apply(merged);
      if (remote ? sameState(merged, remote.data) : sameState(merged, {})) return;
      const saved = await store.write(file, merged, remote?.etag);
      if (mine !== generation) return;
      if (saved) { last = saved; return; }                       // null: another device wrote first, so read and merge again
    }
    throw new Error('Sync file kept changing');
  }
  function sync() {
    if (running) { again = true; return running; }
    timers.clearTimeout(timer); timer = 0;
    running = (async () => { do { again = false; await pass(); } while (again); })().finally(() => { running = null; });
    return running;
  }
  /** Ask for a save within `delay` ms. An earlier pending save is never postponed. */
  function touch(delay, onError) {
    const at = Date.now() + delay;
    if (timer && due <= at) return;
    timers.clearTimeout(timer); due = at;
    timer = timers.setTimeout(() => { timer = 0; sync().catch(onError || (() => {})); }, delay);
  }
  /** The page is going away: one direct write that may outlive it. Skipped until the remote file has been read once. */
  function flush() {
    if (!known || running) return Promise.resolve();
    const mine = generation, merged = tidy(mergeState(read(), last?.data));
    if (sameState(merged, last?.data || {})) return Promise.resolve();
    timers.clearTimeout(timer); timer = 0;
    return store.write(file, merged, last?.etag, { keepalive: true }).then(saved => { if (saved && mine === generation) last = saved; }).catch(() => {});
  }
  function stop() { generation++; timers.clearTimeout(timer); timer = 0; last = null; known = false; again = false; }
  return { sync, touch, flush, stop };
}

/** What the ratings job (scripts/ratings.mjs, in GitHub Actions) needs to look a film up. `details` is TMDB's record, when there is one. */
export function libraryRecord(it, details) {
  const m = it.meta, out = { id: m.id, title: m.name || it.parsed.title, year: parseInt(m.year || it.parsed.year, 10) || null };
  if (!details) return out;
  const zh = (details.translations?.translations || []).filter(x => x.iso_639_1 === 'zh').map(x => x.data?.title);
  const alt = (details.alternative_titles?.titles || []).filter(x => ['CN', 'TW', 'HK'].includes(x.iso_3166_1)).map(x => x.title);
  return { ...out, full: 1, orig: details.original_title || '', aliases: [...new Set([...zh, ...alt].filter(Boolean))], kw: (details.keywords?.keywords || []).map(k => String(k.name).toLowerCase()) };
}
/** Films whose record is missing or out of date. A device without a TMDB key only adds films, so two devices never fight. */
export function staleRecords(items, films = {}, hasKey) {
  return items.filter(it => /^tt\d+$/.test(it.meta?.id || '')).filter(it => {
    const r = films[it.key];
    return !r || (hasKey && (r.id !== it.meta.id || !r.full));
  });
}
