const AUTHORITY = 'https://login.microsoftonline.com/consumers/oauth2/v2.0';
// Read films; write only inside CoFilm's own app folder (OneDrive > Apps), for watch state shared between devices.
const SCOPES = 'Files.Read Files.ReadWrite.AppFolder offline_access';
const SIGN_IN_TTL = 15 * 60_000;
const EXPIRY_SKEW = 60_000;
const CALLBACK_FIELDS = [
  'code', 'state', 'session_state', 'error', 'error_description', 'error_codes',
  'error_uri', 'correlation_id', 'trace_id', 'timestamp', 'client_info', 'iss',
  'access_token', 'refresh_token', 'id_token', 'token_type', 'expires_in', 'scope'
];
const REAUTH_ERRORS = new Set(['invalid_grant', 'interaction_required', 'login_required', 'consent_required']);

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function safeRoute(route) {
  if (typeof route !== 'string') return '';
  if (route.startsWith('/')) route = '#' + route;
  return /^#\/(?!\/)[^\s\\\u0000-\u001f\u007f]*$/u.test(route) ? route : '';
}

function read(key, store = sessionStorage) {
  try { return JSON.parse(store.getItem(key)); } catch { return null; }
}

function remove(key, store = sessionStorage) {
  try { store.removeItem(key); } catch { /* No usable browser session. */ }
}

// The short-lived PKCE transaction lives in localStorage, shared by every tab of this site:
// a pinned tab opens the Microsoft page in a NEW tab, and the callback lands there. With
// per-tab sessionStorage that tab could not see the transaction, so the first sign-in always
// failed and only a second click (made inside the new tab) worked. Tokens stay per tab.
function readPending(key) { return read(key, localStorage); }
function removePending(key) { remove(key, localStorage); }

function opaqueToken(value) {
  return typeof value === 'string' && /^[\x21-\x7e]+$/.test(value);
}

// Runs an authorize URL in a hidden frame. index.html posts the callback query back and stops loading there.
// Resolves null when Microsoft needs to show something (it refuses to be framed) or never answers.
function frameCallback(url, origin) {
  return new Promise(resolve => {
    const frame = document.createElement('iframe');
    let timer, grace;
    const finish = value => {
      clearTimeout(timer); clearTimeout(grace);
      removeEventListener('message', onMessage); frame.remove(); resolve(value);
    };
    const onMessage = event => {
      if (event.origin === origin && event.source === frame.contentWindow && typeof event.data?.cofilmAuth === 'string') finish(event.data.cofilmAuth);
    };
    addEventListener('message', onMessage);
    timer = setTimeout(finish, 4000, null); // Under 5 s: after that the browser no longer lets the click open a window.
    frame.onload = () => { grace = setTimeout(finish, 400, null); };
    frame.hidden = true; frame.src = url;
    document.body.append(frame);
  });
}

// Opens Microsoft's page in a small window; index.html sends the callback query back over a channel and closes it.
// Null when the browser blocks the window. `answer` resolves with the query. `onClosed` fires when the window looks closed,
// which can also mean Microsoft's page cut the link to it, so an answer arriving later still counts.
function windowCallback(url, state, onClosed) {
  const w = 480, h = 680;
  const x = Math.round(screenX + Math.max(0, outerWidth - w) / 2), y = Math.round(screenY + Math.max(0, outerHeight - h) / 2);
  const channel = new BroadcastChannel('cofilm:signin');
  const win = window.open(url, 'cofilm-signin', `popup,width=${w},height=${h},left=${x},top=${y}`);
  if (!win) { channel.close(); return null; }
  let poll, limit;
  const stop = () => { clearInterval(poll); clearTimeout(limit); channel.close(); };
  const answer = new Promise(resolve => {
    const finish = value => { stop(); resolve(value); };
    channel.onmessage = ({ data }) => {
      if (typeof data?.cofilmAuth === 'string' && new URLSearchParams(data.cofilmAuth).get('state') === state) finish(data.cofilmAuth);
    };
    let closed = 0;
    poll = setInterval(() => { if (win.closed && ++closed === 3) { clearInterval(poll); onClosed?.(); } }, 500);
    limit = setTimeout(finish, SIGN_IN_TTL, null);
  });
  return { answer, stop };
}

/** Browser-only, delegated access for personal Microsoft accounts. */
export function createMicrosoftAuth({ clientId, redirectUri, openFrame = frameCallback, openWindow = windowCallback }) {
  let redirect;
  try { redirect = new URL(redirectUri); } catch { /* Report a fixed configuration error below. */ }
  const local = redirect && ['localhost', '127.0.0.1', '[::1]'].includes(redirect.hostname);
  if (typeof clientId !== 'string' || !clientId.trim() || !redirect ||
      !(redirect.protocol === 'https:' || (local && redirect.protocol === 'http:')) ||
      redirect.hash || redirect.username || redirect.password ||
      CALLBACK_FIELDS.some(field => redirect.searchParams.has(field))) {
    throw new Error('Microsoft sign-in is not configured correctly.');
  }

  const prefix = `cofilm:msauth:v1:${JSON.stringify([clientId, redirectUri])}`;
  const pendingKey = `${prefix}:pending`;
  const tokenKey = `${prefix}:tokens`;
  let generation = 0;
  let finishing;
  let refreshing;
  let stopWindow;

  async function exchange(grant, previousRefresh = null) {
    try {
      const body = new URLSearchParams({ client_id: clientId, scope: SCOPES, ...grant });
      const response = await fetch(`${AUTHORITY}/token`, {
        method: 'POST', body, credentials: 'omit', cache: 'no-store',
        redirect: 'error', referrerPolicy: 'no-referrer'
      });
      const data = await response.json();
      if (!response.ok) return { reauthenticate: REAUTH_ERRORS.has(data?.error) };
      const expiresIn = Number(data?.expires_in);
      const expiresAt = Date.now() + expiresIn * 1000;
      const refreshToken = data?.refresh_token ?? previousRefresh;
      if (!opaqueToken(data?.access_token) || !Number.isFinite(expiresAt) || expiresIn <= 0 ||
          (data.token_type != null && !/^bearer$/i.test(data.token_type)) ||
          (refreshToken !== null && !opaqueToken(refreshToken))) return {};
      return { tokens: { accessToken: data.access_token, refreshToken, expiresAt } };
    } catch {
      return {}; // Provider and network errors can contain credentials. Never expose them.
    }
  }

  async function signIn(route = location.hash) {
    const attempt = ++generation;
    try {
      if (location.origin !== redirect.origin) throw new Error();
      const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
      const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
      const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
      if (attempt !== generation) return;
      const url = new URL(`${AUTHORITY}/authorize`);
      url.search = new URLSearchParams({
        client_id: clientId, redirect_uri: redirectUri, response_type: 'code', response_mode: 'query',
        scope: SCOPES, state, code_challenge: challenge, code_challenge_method: 'S256'
      });
      localStorage.setItem(pendingKey, JSON.stringify({ state, verifier, route: safeRoute(route), startedAt: Date.now() }));
      location.assign(url.href);
    } catch {
      if (attempt === generation) removePending(pendingKey);
      throw new Error('Could not start Microsoft sign-in.');
    }
  }

  // One authorization that never leaves this page: `ask` shows the URL somewhere else and returns the callback query.
  async function signInAside(ask, { statePrefix = '', prompt } = {}) {
    const attempt = ++generation;
    stopWindow?.(); stopWindow = undefined;
    try {
      if (location.origin !== redirect.origin) return false;
      const state = statePrefix + base64url(crypto.getRandomValues(new Uint8Array(32)));
      const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
      const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
      const url = new URL(`${AUTHORITY}/authorize`);
      url.search = new URLSearchParams({
        client_id: clientId, redirect_uri: redirectUri, response_type: 'code', response_mode: 'query', ...(prompt && { prompt }),
        scope: SCOPES, state, code_challenge: challenge, code_challenge_method: 'S256'
      });
      if (attempt !== generation) return false;
      const params = new URLSearchParams(await ask(url.href, state) || '');
      const code = params.get('code');
      if (attempt !== generation || params.getAll('state').length !== 1 || params.get('state') !== state ||
          params.getAll('code').length !== 1 || !opaqueToken(code) || params.has('error')) return false;
      const { tokens } = await exchange({
        grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: verifier
      });
      if (attempt !== generation || !tokens) return false;
      sessionStorage.setItem(tokenKey, JSON.stringify(tokens));
      return true;
    } catch {
      return false;
    }
  }

  // Signs in with the Microsoft session the browser already has, without leaving the page (so nothing goes blank).
  // False means Microsoft needs the user: use signInWindow(), or signIn() on touch devices.
  const signInSilently = () => signInAside(url => openFrame(url, redirect.origin), { prompt: 'none' });

  // Signs in through Microsoft's page in a small window. The page (and a pinned tab) stays where it is: a pinned tab
  // sends any navigation to another site to a NEW tab, and the library ended up there. Rejects with `blocked` when the
  // browser refuses the window; the next click may open it.
  async function signInWindow({ onClosed } = {}) {
    let blocked = false;
    const ok = await signInAside((url, state) => {
      const opened = openWindow(url, state, onClosed);
      if (!opened) { blocked = true; return null; }
      stopWindow = opened.stop;
      return opened.answer;
    }, { statePrefix: 'popup.' });
    if (blocked) throw Object.assign(new Error('The sign-in window was blocked.'), { blocked: true });
    return ok;
  }

  async function complete() {
    try {
      const url = new URL(location.href);
      if (url.origin !== redirect.origin || url.pathname !== redirect.pathname ||
          [...redirect.searchParams].some(([key, value]) => !url.searchParams.getAll(key).includes(value))) return false;
      const fragment = new URLSearchParams(url.hash.slice(1));
      const pending = readPending(pendingKey);
      const looksLikeCallback = params => params.has('error') || params.has('error_description') ||
        params.has('access_token') || params.has('id_token') || params.has('refresh_token') ||
        (params.has('code') && (params.has('state') || params.has('session_state') || pending?.state)) ||
        (params.has('state') && !!pending?.state);
      // A real app route is not a form-encoded OAuth fragment. Untagged `code` links
      // without a pending OAuth transaction are reserved for CoFilm's legacy flow.
      const queryCallback = looksLikeCallback(url.searchParams);
      const hashCallback = !url.hash.startsWith('#/') && looksLikeCallback(fragment);
      if (!queryCallback && !hashCallback) return false;
      const params = queryCallback ? new URLSearchParams(url.search) : fragment;
      const state = params.get('state');
      const code = params.get('code');
      const matches = !(queryCallback && hashCallback) && params.getAll('state').length === 1 && !!state && state === pending?.state;
      const age = Date.now() - pending?.startedAt;
      const current = matches && age >= 0 && age <= SIGN_IN_TTL;
      // Remove credentials before any network request, preserving unrelated query data
      // and restoring only a same-page route saved by this tab's own sign-in.
      if (matches) removePending(pendingKey);
      if (queryCallback) for (const field of CALLBACK_FIELDS) url.searchParams.delete(field);
      if (hashCallback) url.hash = '';
      const route = current ? safeRoute(pending.route) : '';
      if (route) url.hash = route;
      history.replaceState(history.state, '', url.href);
      if (!current || params.getAll('code').length !== 1 || !opaqueToken(code) ||
          ['error', 'error_description', 'access_token', 'id_token', 'refresh_token'].some(field => params.has(field)) ||
          typeof pending.verifier !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(pending.verifier)) return false;
      const attempt = ++generation;
      const { tokens } = await exchange({
        grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: pending.verifier
      });
      if (attempt !== generation || !tokens) return false;
      sessionStorage.setItem(tokenKey, JSON.stringify(tokens));
      return true;
    } catch {
      return false;
    }
  }

  function finishSignIn() {
    if (!finishing) finishing = complete().finally(() => { finishing = undefined; });
    return finishing;
  }

  async function getAccessToken({ force = false } = {}) {
    // Do not let a refresh of the old session race an account change.
    while (finishing) await finishing;
    const attempt = generation;
    if (refreshing?.attempt === attempt) return refreshing.promise;
    const saved = read(tokenKey);
    const usable = opaqueToken(saved?.accessToken) && saved.expiresAt > Date.now();
    if (!force && usable && (saved.expiresAt - Date.now() > EXPIRY_SKEW || !saved.refreshToken)) return saved.accessToken;
    if (!opaqueToken(saved?.refreshToken)) return null;
    const promise = (async () => {
      const { tokens, reauthenticate } = await exchange({ grant_type: 'refresh_token', refresh_token: saved.refreshToken }, saved.refreshToken);
      if (attempt !== generation) return null;
      if (reauthenticate) remove(tokenKey);
      if (!tokens) return null;
      try { sessionStorage.setItem(tokenKey, JSON.stringify(tokens)); } catch { return null; }
      return tokens.accessToken;
    })().finally(() => {
      if (refreshing?.promise === promise) refreshing = undefined;
    });
    refreshing = { attempt, promise };
    return promise;
  }

  function signOut() {
    ++generation; // In-flight exchanges cannot repopulate a signed-out tab.
    stopWindow?.(); stopWindow = undefined;
    removePending(pendingKey);
    remove(tokenKey);
  }

  return { signIn, signInSilently, signInWindow, finishSignIn, getAccessToken, signOut };
}
