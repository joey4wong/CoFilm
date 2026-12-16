export const GRAPH = 'https://graph.microsoft.com/v1.0';
const fields = 'id,name,size,createdDateTime,lastModifiedDateTime,file,folder,video,parentReference';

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
    const item = await get(`/me/drive/items/${encodeURIComponent(id)}?$select=id,%40microsoft.graph.downloadUrl`);
    const url = item['@microsoft.graph.downloadUrl'];
    if (!url || new URL(url).protocol !== 'https:') throw new Error('OneDrive did not return a playback URL.');
    return url;
  }
  return { get, listFilms, download };
}
