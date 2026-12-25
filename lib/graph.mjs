export const GRAPH = 'https://graph.microsoft.com/v1.0';
const fields = 'id,name,size,createdDateTime,lastModifiedDateTime,file,folder,video,parentReference';

const APP = '/me/drive/special/approot:/';   // CoFilm's own folder (OneDrive > Apps); the only place it may write

// OneDrive answers 429 when it is asked too much, and 502-504 while it is briefly down. Wait as long as it asks (Retry-After),
// or 1, 2 and 4 seconds, then try again. A longer wait than MAX_WAIT is reported instead: nobody should stare at a spinner.
const BUSY = new Set([429, 502, 503, 504]), BACKOFF = [1, 2, 4], MAX_WAIT = 15;
const askedWait = response => Number(response.headers?.get('retry-after')) || 0;
function failure(response) {
  const s = askedWait(response), when = s > 90 ? `in ${Math.ceil(s / 60)} minutes` : s > MAX_WAIT ? 'in a minute' : 'in a moment';
  const text = BUSY.has(response.status) ? `OneDrive is busy. Try again ${when}.` : `OneDrive returned ${response.status}`;
  return Object.assign(new Error(text), { status: response.status });
}

export function createGraph(getAccessToken, request = fetch, sleep = ms => new Promise(r => setTimeout(r, ms))) {
  async function send(url, init) {
    for (let i = 0; ; i++) {
      const response = await request(url, init), wait = askedWait(response);
      // A keepalive request is the last save while the page closes: there is no later.
      if (!BUSY.has(response.status) || init.keepalive || i === BACKOFF.length || wait > MAX_WAIT) return response;
      await sleep(Math.max(wait, BACKOFF[i]) * 1000);
    }
  }
  async function get(path) {
    const url = new URL(path.startsWith('/') ? GRAPH + path : path);
    if (url.origin !== 'https://graph.microsoft.com' || !url.pathname.startsWith('/v1.0/')) throw new Error('Unexpected Graph endpoint');
    for (const force of [false, true]) {
      const token = await getAccessToken({ force });
      if (!token) throw Object.assign(new Error('Sign in with Microsoft to access OneDrive.'), { status: 401 });
      const response = await send(url.href, { headers: { Authorization: `Bearer ${token}` }, redirect: 'error' });
      if (response.status === 401 && !force) continue;
      if (!response.ok) throw failure(response);
      return response.json();
    }
  }
  async function listFilms() {
    const root = await get('/me/drive/root:/Films?$select=id,folder');
    if (!root.folder || !root.id) throw new Error('Your OneDrive does not contain a Films folder.');
    const out = [];
    async function walk(id, path) {
      let next = `/me/drive/items/${encodeURIComponent(id)}/children?$top=200&$select=${fields}`;
      while (next) {
        const page = await get(next);
        for (const item of page.value || []) {
          if (item.folder && path.length < 4) await walk(item.id, [...path, item.name]);
          else if (item.file) out.push({ ...item, __path: path });
        }
        next = page['@odata.nextLink'];
      }
    }
    await walk(root.id, []);
    return out;
  }
  async function download(id) {
    const item = await get(`/me/drive/items/${encodeURIComponent(id)}`);
    const url = item['@microsoft.graph.downloadUrl'];
    if (!url || new URL(url).protocol !== 'https:') throw new Error('OneDrive did not return a playback URL.');
    return url;
  }
  /** A JSON file in the app folder: { data, etag }, or null when it does not exist. `known` skips an unchanged download. */
  async function readApp(name, known) {
    let item;
    try { item = await get(APP + encodeURIComponent(name)); } catch (e) { if (e.status === 404) return null; throw e; }
    if (known?.etag && known.etag === item.eTag) return known;
    const url = item['@microsoft.graph.downloadUrl'];
    if (!url || new URL(url).protocol !== 'https:') throw new Error('OneDrive did not return the file.');
    const response = await send(url, { cache: 'no-store' });
    if (!response.ok) throw failure(response);
    return { data: await response.json(), etag: item.eTag };
  }
  /** Saves a JSON file in the app folder. With an etag, null means someone else changed the file first. */
  async function writeApp(name, data, etag, { keepalive = false } = {}) {
    for (const force of [false, true]) {
      const token = await getAccessToken({ force });
      if (!token) throw Object.assign(new Error('Sign in with Microsoft to access OneDrive.'), { status: 401 });
      const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
      if (etag) headers['If-Match'] = etag;
      const response = await send(`${GRAPH}${APP}${encodeURIComponent(name)}:/content`, { method: 'PUT', headers, body: JSON.stringify(data), redirect: 'error', keepalive });
      if (response.status === 401 && !force) continue;
      if (response.status === 412 || response.status === 409) return null;
      if (!response.ok) throw failure(response);
      return { data, etag: (await response.json()).eTag };
    }
  }
  return { get, listFilms, download, readApp, writeApp };
}
