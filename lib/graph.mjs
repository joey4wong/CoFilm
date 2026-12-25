export const GRAPH = 'https://graph.microsoft.com/v1.0';
const fields = 'id,name,size,createdDateTime,lastModifiedDateTime,file,folder,video,parentReference';

const APP = '/me/drive/special/approot:/';   // CoFilm's own folder (OneDrive > Apps); the only place it may write

export function createGraph(getAccessToken, request = fetch) {
  async function get(path) {
    const url = new URL(path.startsWith('/') ? GRAPH + path : path);
    if (url.origin !== 'https://graph.microsoft.com' || !url.pathname.startsWith('/v1.0/')) throw new Error('Unexpected Graph endpoint');
    for (const force of [false, true]) {
      const token = await getAccessToken({ force });
      if (!token) throw Object.assign(new Error('Sign in with Microsoft to access OneDrive.'), { status: 401 });
      const response = await request(url.href, { headers: { Authorization: `Bearer ${token}` }, redirect: 'error' });
      if (response.status === 401 && !force) continue;
      if (!response.ok) throw Object.assign(new Error(`OneDrive returned ${response.status}`), { status: response.status });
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
    const response = await request(url, { cache: 'no-store' });
    if (!response.ok) throw Object.assign(new Error(`OneDrive returned ${response.status}`), { status: response.status });
    return { data: await response.json(), etag: item.eTag };
  }
  /** Saves a JSON file in the app folder. With an etag, null means someone else changed the file first. */
  async function writeApp(name, data, etag, { keepalive = false } = {}) {
    for (const force of [false, true]) {
      const token = await getAccessToken({ force });
      if (!token) throw Object.assign(new Error('Sign in with Microsoft to access OneDrive.'), { status: 401 });
      const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
      if (etag) headers['If-Match'] = etag;
      const response = await request(`${GRAPH}${APP}${encodeURIComponent(name)}:/content`, { method: 'PUT', headers, body: JSON.stringify(data), redirect: 'error', keepalive });
      if (response.status === 401 && !force) continue;
      if (response.status === 412 || response.status === 409) return null;
      if (!response.ok) throw Object.assign(new Error(`OneDrive returned ${response.status}`), { status: response.status });
      return { data, etag: (await response.json()).eTag };
    }
  }
  return { get, listFilms, download, readApp, writeApp };
}
