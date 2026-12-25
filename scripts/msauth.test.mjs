import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createMicrosoftAuth } from '../lib/msauth.mjs';

const clientId = 'test-microsoft-client';
const redirectUri = 'https://example.test/CoFilm/';
const settings = { clientId, redirectUri };
const authority = 'https://login.microsoftonline.com/consumers/oauth2/v2.0';
const result = (accessToken, refreshToken, expiresIn = 3600) => ({
  ok: true, json: async () => ({ token_type: 'Bearer', access_token: accessToken, refresh_token: refreshToken, expires_in: expiresIn })
});

function browser(t) {
  const session = new Map();
  const local = new Map();
  const requests = [];
  const historyState = { app: true };
  let url = new URL(redirectUri);
  let authorization;
  let now = 1_800_000_000_000;
  let reply = () => { throw new Error('Unexpected token request'); };
  const globals = {
    sessionStorage: {
      getItem: key => session.get(key) ?? null,
      setItem: (key, value) => session.set(key, value),
      removeItem: key => session.delete(key)
    },
    // Only the short-lived sign-in transaction may be shared across tabs; tokens never are.
    localStorage: {
      getItem: key => local.get(key) ?? null,
      setItem: (key, value) => { assert.ok(key.endsWith(':pending'), 'tokens must not be stored in localStorage'); local.set(key, value); },
      removeItem: key => local.delete(key)
    },
    location: {
      get href() { return url.href; },
      get hash() { return url.hash; },
      get origin() { return url.origin; },
      assign: value => { authorization = new URL(value); }
    },
    history: {
      state: historyState,
      replaceState: (state, title, next) => {
        assert.equal(state, historyState);
        url = new URL(next, url);
        assert.equal(url.origin, new URL(redirectUri).origin);
      }
    },
    fetch: async (endpoint, options) => {
      const body = Object.fromEntries(options.body);
      requests.push({ endpoint, options, body, at: url.href });
      return reply(body);
    }
  };
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]);
  }
  t.mock.method(Date, 'now', () => now);
  return {
    session, local, requests,
    newTab: () => session.clear(),
    get authorization() { return authorization; },
    get href() { return url.href; },
    navigate: value => { url = new URL(value); },
    respond: fn => { reply = fn; },
    advance: amount => { now += amount; },
    callback(fields = {}, { hash = false, extras = '', route = '' } = {}) {
      const response = new URLSearchParams({ code: 'synthetic-code', state: authorization.searchParams.get('state'), ...fields });
      url = new URL(`${redirectUri}${hash ? `${extras}#${response}` : `?${response}${extras}${route}`}`);
    }
  };
}

async function authenticated(t, reply = result('first-token', 'first-refresh')) {
  const env = browser(t);
  const auth = createMicrosoftAuth(settings);
  env.respond(() => reply);
  await auth.signIn('#/movies');
  env.callback();
  assert.equal(await auth.finishSignIn(), true);
  return { env, auth };
}

test('uses the consumers authority, least-privilege scopes, fresh state and S256 PKCE', async t => {
  const env = browser(t);
  const auth = createMicrosoftAuth(settings);
  await auth.signIn('/t/some-title');
  const initialState = env.authorization.searchParams.get('state');
  await auth.signIn('/t/some-title');
  const url = env.authorization;
  const params = url.searchParams;
  assert.equal(url.origin + url.pathname, `${authority}/authorize`);
  assert.deepEqual(Object.fromEntries(params), {
    client_id: clientId, redirect_uri: redirectUri, response_type: 'code', response_mode: 'query',
    scope: 'Files.Read Files.ReadWrite.AppFolder offline_access', state: params.get('state'),
    code_challenge: params.get('code_challenge'), code_challenge_method: 'S256'
  });
  assert.match(params.get('state'), /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(params.get('state'), initialState);
  assert.match(params.get('code_challenge'), /^[A-Za-z0-9_-]{43}$/);
  env.callback({}, { extras: '&keep=hello%20world&session_state=remove-me', route: '#/search' });
  env.respond(() => result('access-token', 'refresh-token'));
  // Simulate a page reload after Microsoft's redirect.
  const reloaded = createMicrosoftAuth(settings);
  assert.deepEqual(await Promise.all([reloaded.finishSignIn(), reloaded.finishSignIn()]), [true, true]);
  assert.equal(env.requests.length, 1);
  const { endpoint, options, body, at } = env.requests[0];
  assert.equal(endpoint, `${authority}/token`);
  assert.deepEqual(Object.fromEntries(new URL(at).searchParams), { keep: 'hello world' });
  assert.equal(new URL(at).hash, '#/t/some-title');
  assert.deepEqual(body, {
    client_id: clientId, scope: 'Files.Read Files.ReadWrite.AppFolder offline_access', grant_type: 'authorization_code',
    code: 'synthetic-code', redirect_uri: redirectUri, code_verifier: body.code_verifier
  });
  assert.match(body.code_verifier, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(body.code_verifier, params.get('state'));
  assert.equal(createHash('sha256').update(body.code_verifier).digest('base64url'), params.get('code_challenge'));
  assert.deepEqual([options.method, options.credentials, options.cache, options.redirect, options.referrerPolicy],
    ['POST', 'omit', 'no-store', 'error', 'no-referrer']);
  assert.equal(await reloaded.getAccessToken(), 'access-token');
  assert.equal(await reloaded.finishSignIn(), false);
  env.callback(); // Even another navigation with the same authorization code is rejected.
  assert.equal(await reloaded.finishSignIn(), false);
  assert.equal(env.requests.length, 1);
});

test('strips wrong-state and denied callbacks without exchanging, retaining unrelated app links', async t => {
  const env = browser(t);
  const auth = createMicrosoftAuth(settings);
  await auth.signIn('#/movies');
  env.callback({ state: 'wrong-state' }, { extras: '&keep=1', route: '#/search' });
  assert.equal(await auth.finishSignIn(), false);
  assert.equal(env.href, `${redirectUri}?keep=1#/search`);
  env.callback({ error: 'access_denied', error_description: 'sensitive provider detail' }, { hash: true, extras: '?keep=1' });
  assert.equal(await auth.finishSignIn(), false);
  assert.equal(env.href, `${redirectUri}?keep=1#/movies`);
  assert.equal(env.session.size + env.local.size, 0);
  assert.equal(env.requests.length, 0);
  env.navigate(`${redirectUri}?code=legacy#/t/shared-title`);
  assert.equal(await auth.finishSignIn(), false);
  assert.equal(env.href, `${redirectUri}?code=legacy#/t/shared-title`);
});

test('rejects ambiguous, expired, and off-path callbacks', async t => {
  const env = browser(t);
  const auth = createMicrosoftAuth(settings);
  await auth.signIn('#/movies');
  env.callback({}, { extras: '&state=duplicate' });
  assert.equal(await auth.finishSignIn(), false);
  assert.equal(env.href, redirectUri);
  env.callback({}, { extras: '#code=other&state=other' });
  assert.equal(await auth.finishSignIn(), false);
  assert.equal(env.href, redirectUri);
  env.callback();
  env.navigate(env.href.replace('/CoFilm/', '/unrelated/'));
  assert.equal(await auth.finishSignIn(), false);
  env.advance(16 * 60_000);
  env.callback();
  assert.equal(await auth.finishSignIn(), false);
  assert.equal(env.href, redirectUri);
  assert.equal(env.requests.length, 0);
});

test('supports fragment callbacks but refuses to restore an external route', async t => {
  const env = browser(t);
  const auth = createMicrosoftAuth(settings);
  await auth.signIn('https://unrelated.test/');
  env.callback({}, { hash: true, extras: '?keep=1' });
  env.respond(() => result('access-token', null));
  assert.equal(await auth.finishSignIn(), true);
  assert.equal(env.href, `${redirectUri}?keep=1`);
  assert.equal(await auth.getAccessToken(), 'access-token');
  assert.equal(await auth.getAccessToken({ force: true }), null);
});

test('refreshes near expiry and on force, coalesces calls and tracks refresh-token rotation', async t => {
  const { env, auth } = await authenticated(t);
  assert.equal(await auth.getAccessToken(), 'first-token');
  env.respond(() => result('rotated-token', 'rotated-refresh'));
  env.advance(3550 * 1000);
  assert.deepEqual(await Promise.all([auth.getAccessToken(), auth.getAccessToken({ force: true })]), ['rotated-token', 'rotated-token']);
  assert.equal(env.requests.length, 2);
  assert.deepEqual(env.requests[1].body, {
    client_id: clientId, scope: 'Files.Read Files.ReadWrite.AppFolder offline_access', grant_type: 'refresh_token', refresh_token: 'first-refresh'
  });
  env.respond(() => result('new-token'));
  assert.equal(await auth.getAccessToken({ force: true }), 'new-token');
  assert.equal(env.requests[2].body.refresh_token, 'rotated-refresh');
  assert.equal(await auth.getAccessToken({ force: true }), 'new-token');
  assert.equal(env.requests[3].body.refresh_token, 'rotated-refresh');
});

test('returns null for transient errors, preserves the session for retry, and clears invalid grants', async t => {
  const { env, auth } = await authenticated(t);
  env.respond(() => { throw new Error('sensitive connection details'); });
  assert.equal(await auth.getAccessToken({ force: true }), null);
  assert.equal(await auth.getAccessToken(), 'first-token');
  env.respond(() => ({ ok: false, json: async () => ({ error: 'invalid_grant', error_description: 'sensitive provider detail' }) }));
  assert.equal(await auth.getAccessToken({ force: true }), null);
  assert.equal(await auth.getAccessToken(), null);
  assert.equal(env.session.size + env.local.size, 0);
});

test('sign-out invalidates a pending authorization and any late refresh or code exchange', async t => {
  const { env, auth } = await authenticated(t);
  let resolve;
  env.respond(() => new Promise(done => { resolve = done; }));
  const refresh = auth.getAccessToken({ force: true });
  auth.signOut();
  resolve(result('late-token', 'late-refresh'));
  assert.equal(await refresh, null);
  await auth.signIn();
  env.callback();
  const finish = auth.finishSignIn();
  auth.signOut();
  resolve(result('late-login', 'late-refresh'));
  assert.equal(await finish, false);
  await auth.signIn();
  auth.signOut();
  env.callback();
  assert.equal(await auth.finishSignIn(), false);
  assert.equal(await auth.getAccessToken(), null);
  assert.equal(env.session.size + env.local.size, 0);
});

test('scrubs credentials from failed exchanges and from thrown setup errors', async t => {
  const env = browser(t);
  const auth = createMicrosoftAuth(settings);
  await auth.signIn();
  env.callback();
  env.respond(() => ({ ok: false, json: async () => ({ error: 'invalid_grant', error_description: 'sensitive provider detail' }) }));
  assert.equal(await auth.finishSignIn(), false);
  assert.equal(env.href, redirectUri);
  assert.equal(await auth.getAccessToken(), null);
  t.mock.method(globalThis.location, 'assign', () => { throw new Error('sensitive authorization URL'); });
  await assert.rejects(auth.signIn(), { message: 'Could not start Microsoft sign-in.' });
  assert.equal(env.session.size + env.local.size, 0);
});

test('a token request during an account change waits for the new session', async t => {
  const { env, auth } = await authenticated(t);
  await auth.signIn();
  env.callback();
  let resolve;
  env.respond(() => new Promise(done => { resolve = done; }));
  const finish = auth.finishSignIn();
  const token = auth.getAccessToken();
  assert.equal(env.requests.length, 2);
  resolve(result('new-account-token', 'new-account-refresh'));
  assert.equal(await finish, true);
  assert.equal(await token, 'new-account-token');
  assert.equal(env.requests.length, 2);
});

test('a callback that lands in a new tab (pinned tab) still completes on the first sign-in', async t => {
  const env = browser(t);
  const auth = createMicrosoftAuth(settings);
  await auth.signIn('#/movies');
  env.newTab();                       // the pinned tab opened Microsoft in a fresh tab: no shared sessionStorage
  const fresh = createMicrosoftAuth(settings);
  env.callback();
  env.respond(() => result('tab-token', 'tab-refresh'));
  assert.equal(await fresh.finishSignIn(), true);
  assert.equal(await fresh.getAccessToken(), 'tab-token');
  assert.equal(env.local.size, 0);    // the one-time transaction is consumed
  assert.match(env.href, /#\/movies$/);
});

test('silent sign-in stores tokens without navigating, and binds the code to its own state and verifier', async t => {
  const env = browser(t);
  let asked;
  const auth = createMicrosoftAuth({ ...settings, openFrame: async url => { asked = new URL(url); return '?code=silent-code&state=' + asked.searchParams.get('state'); } });
  env.respond(() => result('silent-token', 'silent-refresh'));
  assert.equal(await auth.signInSilently(), true);
  assert.equal(asked.searchParams.get('prompt'), 'none');
  assert.equal(env.authorization, undefined);
  assert.equal(env.local.size, 0);
  assert.equal(createHash('sha256').update(env.requests[0].body.code_verifier).digest('base64url'), asked.searchParams.get('code_challenge'));
  assert.equal(await auth.getAccessToken(), 'silent-token');
});

test('silent sign-in reports false, without a token request, when Microsoft needs the user or the state is wrong', async t => {
  const env = browser(t);
  for (const answer of [null, '?error=login_required&state=STATE', '?code=x&state=forged', '?code=x&code=y&state=STATE']) {
    const auth = createMicrosoftAuth({ ...settings, openFrame: async url => answer?.replace('STATE', new URL(url).searchParams.get('state')) });
    assert.equal(await auth.signInSilently(), false);
  }
  assert.equal(env.requests.length, 0);
  assert.equal(env.session.size, 0);
});

test('signing out cancels a silent sign-in still in flight', async t => {
  const env = browser(t);
  let answer;
  const auth = createMicrosoftAuth({ ...settings, openFrame: url => new Promise(r => { answer = () => r('?code=x&state=' + new URL(url).searchParams.get('state')); }) });
  const pending = auth.signInSilently();
  while (!answer) await new Promise(r => setImmediate(r));
  auth.signOut(); answer();
  assert.equal(await pending, false);
  assert.equal(env.session.size, 0);
});

test('window sign-in stores tokens without navigating this page, with a state the callback page can recognise', async t => {
  const env = browser(t);
  let asked;
  const auth = createMicrosoftAuth({ ...settings, openWindow: (url, state) => { asked = new URL(url); return { answer: Promise.resolve('?code=window-code&state=' + state), stop() {} }; } });
  env.respond(() => result('window-token', 'window-refresh'));
  assert.equal(await auth.signInWindow(), true);
  assert.match(asked.searchParams.get('state'), /^popup\.[A-Za-z0-9_-]{43}$/);
  assert.equal(asked.searchParams.has('prompt'), false);
  assert.equal(env.authorization, undefined);
  assert.equal(env.local.size, 0);
  assert.equal(createHash('sha256').update(env.requests[0].body.code_verifier).digest('base64url'), asked.searchParams.get('code_challenge'));
  assert.equal(await auth.getAccessToken(), 'window-token');
});

test('window sign-in reports a blocked window, a cancel and a forged state without a token request', async t => {
  const env = browser(t);
  await assert.rejects(createMicrosoftAuth({ ...settings, openWindow: () => null }).signInWindow(), { blocked: true });
  for (const answer of ['?error=access_denied&state=STATE', '?code=x&state=popup.forged', null]) {
    const auth = createMicrosoftAuth({ ...settings, openWindow: (url, state) => ({ answer: Promise.resolve(answer?.replace('STATE', state)), stop() {} }) });
    assert.equal(await auth.signInWindow(), false);
  }
  assert.equal(env.authorization, undefined);
  assert.equal(env.requests.length, 0);
  assert.equal(env.session.size, 0);
});
