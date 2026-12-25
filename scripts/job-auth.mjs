// OneDrive access for the ratings job. The refresh token lies encrypted in the repository; its key is a repository secret.
// Microsoft issues a new refresh token with each use and lets an unused one lapse after about 90 days, so the file is renewed weekly.
import crypto from 'node:crypto';
import fs from 'node:fs';
export const CLIENT_ID = 'a99291ba-75f8-4d2e-81b7-8e73eed9da5e', SCOPES = 'Files.Read Files.ReadWrite.AppFolder offline_access';
const TOKEN_URL = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token', RENEW = 7 * 864e5;
const keyBytes = key => { const k = Buffer.from(String(key || '').trim(), 'base64'); if (k.length !== 32) throw Error('COFILM_JOB_KEY must be 32 bytes in base64'); return k; };
export function seal(value, key) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', keyBytes(key), iv);
  const data = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final(), c.getAuthTag()]);
  return { v: 1, iv: iv.toString('base64'), data: data.toString('base64') };
}
export function open(box, key) {
  try {
    const data = Buffer.from(box.data, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', keyBytes(key), Buffer.from(box.iv, 'base64'));
    d.setAuthTag(data.subarray(-16));
    return JSON.parse(Buffer.concat([d.update(data.subarray(0, -16)), d.final()]).toString('utf8'));
  } catch { throw Error('The stored sign-in could not be decrypted'); }
}
export function createJobAuth({ file, key, request = fetch, now = Date.now }) {
  const saved = open(JSON.parse(fs.readFileSync(file, 'utf8')), key);
  let refresh = saved.refresh, access = null, until = 0;
  async function getAccessToken({ force = false } = {}) {
    if (!force && access && now() < until) return access;
    const r = await request(TOKEN_URL, { method: 'POST', body: new URLSearchParams({ client_id: CLIENT_ID, scope: SCOPES, grant_type: 'refresh_token', refresh_token: refresh }) });
    const j = await r.json().catch(() => ({}));
    // Only the short error code: descriptions can carry account details.
    if (!r.ok || !j.access_token) throw Error(`Microsoft sign-in failed (${/^[a-z_]{1,40}$/.test(j.error) ? j.error : r.status}). If this repeats, the job needs a new sign-in.`);
    access = j.access_token; until = now() + (Number(j.expires_in) || 3600) * 1000 - 120e3;
    if (j.refresh_token) refresh = j.refresh_token;
    if (refresh !== saved.refresh && now() - saved.at >= RENEW) { fs.writeFileSync(file, JSON.stringify(seal({ refresh, at: now() }, key)) + '\n'); saved.at = now(); }
    return access;
  }
  return { getAccessToken };
}
