import { $, esc, LS, toast } from './base.mjs?v=181';
import { ODSource } from './od-source.mjs?v=181';
import { decodeSubtitle, startEmbeddedSubs } from './subtitles.mjs?v=181';
import { applyGlass, watchPlayerGlass, unwatchPlayerGlass } from './glass.mjs?v=181';

// ---------- player ----------
// What the player needs from the page (the library, watch state, OneDrive links); app.js fills it in with connectPlayer().
const page = {};
// Keep the multi-megabyte player off the browsing path. Download only when PLAY/RESUME is pressed.
// This site serves its own copy (vendor/movi-player/<version>/, ~3.7 MB compressed), so the page that can read OneDrive runs no
// other site's code. jsDelivr is only the backup when that copy fails or stalls; the import map in index.html pins its checksum,
// so the browser refuses a changed file. element.js embeds its WASM, so that one file is the whole engine.
const MOVI_VERSION = '0.4.1';
const PLAYER_LOCAL = new URL(`../vendor/movi-player/${MOVI_VERSION}/element.js`, import.meta.url).href;
const PLAYER_CDN = `https://cdn.jsdelivr.net/npm/movi-player@${MOVI_VERSION}/dist/element.js`;
const PLAYER_PATIENCE_MS = 12000;
let playerLib = null;
async function importPlayer() {
  const own = import(PLAYER_LOCAL);
  let timer;
  const stalled = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('this site is slow')), PLAYER_PATIENCE_MS); });
  try { return await Promise.race([own, stalled]); }
  catch (e) {
    console.warn('own player copy unavailable, using the CDN', e);
    return Promise.any([import(PLAYER_CDN), own]);               // a slow own copy may still win; either copy is identical
  } finally { clearTimeout(timer); }
}
function loadPlayerLib() {
  return playerLib ||= importPlayer().catch(e => { playerLib = null; throw e; });
}
let player = null, saveTimer = 0, veilTimer = 0, jumpTimer = 0, current = null, embTok = null;
let playSession = 0;                                             // changes on every PLAY and every close; an older one must stop
let subUrls = [];                                                // blob: addresses of the subtitles in use, freed on close
// Fetch the engine when a viewer shows intent (opens a film, touches PLAY), never at site startup.
export function warmPlayer() {
  if (navigator.connection?.saveData) return;
  loadPlayerLib().catch(() => {});
}
export function savePosition() {
  if (!player || !current || !player.duration || player.currentTime <= 5) return;
  const id = current.f.id;
  if (player.ended || player.currentTime >= player.duration - 2) { if (page.posOf(id)) LS.set('pos:' + id, { x: 1, at: Date.now() }); }
  else LS.set('pos:' + id, { t: player.currentTime, d: player.duration, at: Date.now() });
  page.syncSoon(player.paused ? 1500 : 60e3);
}
// Subtitle offset in seconds, remembered per file. Positive shows the subtitles later.
const SUB_STEP = 0.5, SUB_FINE_STEP = 0.1;
const subDelayOf = id => Number(LS.get('subd:' + id)?.d) || 0;
const fmtSubDelay = d => (d > 0 ? '+' : d < 0 ? '\u2212' : '') + Math.abs(d).toFixed(1) + 's';
export function setSubDelay(d) {
  if (!player || !current) return;
  d = Math.max(-300, Math.min(300, Math.round(d * 10) / 10));
  player.subtitleDelay = d;
  LS.set('subd:' + current.f.id, d ? { d, at: Date.now() } : { x: 1, at: Date.now() });
  page.syncSoon();
  $('#psubv').textContent = fmtSubDelay(d);
  toast('Subtitles ' + fmtSubDelay(d), 900);
}
export const shiftSubs = delta => setSubDelay((Number(player?.subtitleDelay) || 0) + delta);
// iPhone Safari can only put a <video> into its own fullscreen player; movi paints to a canvas (that is how it plays
// MKV/HEVC), so on iPhone it fills the screen with CSS instead and turns a landscape film 90° on its side.
// Keep the picture upright and letterboxed, like iOS's own player; turning the phone gives a full landscape picture.
function keepFullscreenUpright(el) {
  el.updatePseudoFsRotation = function () { this.classList.remove('movi-pseudo-fs-rotate'); };
}
// White player chrome: the engine's own CSS variables are set from style.css. The one spot that breaks with a white
// theme is a settings switch that is on (white knob on a white fill), so its knob turns dark inside the shadow root.
function monoPlayerTheme(el) {
  const root = el?.shadowRoot;
  if (!root || root.querySelector('style[data-cofilm]')) return;
  const st = document.createElement('style');
  st.dataset.cofilm = '';
  st.textContent = '.movi-settings-switch.is-on .movi-settings-knob{background:#111}';
  root.appendChild(st);
}
// An MKV keeps its index at the end of the file, and the engine reads it only on a jump it can already resolve near the start.
// When the very first jump goes to exactly 0 (while the first picture is at 0.04 s) or into the middle of the film, it searches the
// whole file by halves instead: up to 40 blocks of 4 MB, 6-15 s. So an MKV always opens just after 0; a resumed one jumps from there.
const MKV_OPEN_AT = 0.1, MKV_JUMP_PATIENCE_MS = 8000;
async function loadSubtitle(s) {
  return decodeSubtitle(s.name, await (await fetch(await page.download(s.id))).arrayBuffer());
}
export async function play(fileId, restart) {
  const hit = page.fileOf(fileId);
  if (!hit) return;
  const it = hit.it;
  let f = hit.f;
  const session = ++playSession, closed = () => session !== playSession;   // closing while something loads must stop this film
  const lib = loadPlayerLib();                                   // download the engine while links refresh
  lib.catch(() => {});                                           // reported below, where it is awaited
  $('#ptitle').textContent = page.title(it);
  $('#psubv').textContent = fmtSubDelay(subDelayOf(f.id));
  const wrap = $('#pwrap');
  $('#player').classList.add('loading');                         // header shows only the title until the film plays
  wrap.innerHTML = `<div class="ploading"${it.meta?.background ? ` style="background-image:url('${esc(it.meta.background)}')"` : ''}><span class="pspinner" aria-label="Loading"></span></div>`;
  $('#player').hidden = false; document.body.style.overflow = 'hidden'; wakePlayerBar(); requestAnimationFrame(applyGlass);   // build the glass lens now that the button has a size
  if (!history.state?.player) history.pushState({ player: true }, '', location.href);  // Back closes the player
  try { f = { ...f, url: await page.download(f.id) }; }
  catch (e) { if (closed()) return; if (e.status === 401) page.signOut(); else closePlayer(); toast(e.message, 6000); return; }
  if (closed()) return;
  current = { it, f };
  // External subtitles download in parallel instead of one after another.
  const subs = Promise.all(f.subs.map(s => loadSubtitle(s).then(b => ({ s, b }), e => { console.warn('subtitle load failed', s.name, e); return null; })));
  try { await lib; }
  catch (e) { console.warn('player', e); if (closed()) return; closePlayer(); toast('The player could not load. Check the connection and try again.', 6000); return; }
  await customElements.whenDefined('movi-player');
  if (closed()) return;
  const saved = page.posOf(f.id);
  if (it.files.length > 1) LS.set('ver:' + it.key, { id: f.id, at: Date.now() });
  const startAt = !restart && saved && saved.t > 30 && saved.t < saved.d - 60 ? saved.t : 0;
  const tracks = await subs;
  if (closed()) return;                                          // nothing below waits: from here closePlayer() finds the player
  player = document.createElement('movi-player');
  player.setAttribute('controls', ''); player.setAttribute('crossorigin', 'anonymous');
  player.setAttribute('fallback', 'native'); player.setAttribute('persist', 'volume speed subtitlelang audiolang');
  player.setAttribute('thumb', '');
  player.setAttribute('title', $('#ptitle').textContent);         // lock screen / Now Playing name
  keepFullscreenUpright(player);
  if (it.meta?.background) player.setAttribute('poster', it.meta.background);
  const mkv = /\.(mkv|webm)$/i.test(f.name), openAt = mkv ? MKV_OPEN_AT : startAt;
  if (openAt) player.setAttribute('startat', openAt.toFixed(2)); // open at the saved spot, not at 0 then seek
  if (subDelayOf(f.id)) player.setAttribute('subtitledelay', String(subDelayOf(f.id)));
  for (const x of tracks) {
    if (!x) continue;
    const tr = document.createElement('track');
    tr.kind = 'subtitles'; tr.label = x.b.lang.label; tr.srclang = x.b.lang.code; tr.src = URL.createObjectURL(new Blob([x.b.text], { type: x.b.fmt === 'vtt' ? 'text/vtt' : 'text/plain' }));
    subUrls.push(tr.src);
    if (x.b.fmt === 'srt') tr.dataset.format = 'srt';
    if (x.s === f.subs[0]) tr.default = true;
    player.appendChild(tr);
  }
  // Keep the artwork + spinner over the engine until the first frame plays (the canvas is black until then).
  const veil = wrap.querySelector('.ploading');
  const lift = () => { if (closed()) return; $('#player').classList.remove('loading'); veil?.classList.add('done'); setTimeout(() => veil?.remove(), 400); };
  player.addEventListener('playing', lift, { once: true });
  player.addEventListener('error', lift, { once: true });
  veilTimer = setTimeout(lift, 20000);                                       // never leave it covering the player
  wrap.prepend(player);
  watchPlayerGlass(player);
  monoPlayerTheme(player);
  const odSrc = new ODSource(f, () => page.download(f.id), { resumeAt: startAt });
  player.addEventListener('playing', () => { odSrc.holdAhead = false; }, { once: true });
  player.addEventListener('playing', wakePlayerBar);          // start the hide countdown when playback (re)starts
  player.addEventListener('pause', wakePlayerBar);            // a paused video always shows the header
  player.sourceAdapter = odSrc;
  if (embTok) embTok.stop?.();
  embTok = { dead: false, external: f.subs.length > 0, startAt };
  // MP4 text subtitles (mov_text/tx3g) are read from the file's index and fetched near the playback position.
  if (/\.(mp4|m4v|mov)$/i.test(f.name)) startEmbeddedSubs(player, odSrc, embTok);
  let started = false;                                           // once only: a late event must never undo the viewer's pause
  const start = () => { if (started || closed()) return; started = true; clearTimeout(jumpTimer); player.play?.().catch(() => {}); };
  const jump = () => { if (!closed() && startAt && Math.abs(player.currentTime - startAt) > 5) player.currentTime = startAt; };
  if (mkv && startAt) {
    // Still behind the artwork and silent: the film starts only once it is at the saved spot.
    let opened = false;
    const resume = () => {
      if (opened || closed()) return;
      opened = true; clearTimeout(jumpTimer); jump();
      player.addEventListener('seeked', start, { once: true });
      jumpTimer = setTimeout(start, MKV_JUMP_PATIENCE_MS);
    };
    player.addEventListener('seeked', resume, { once: true });
    player.addEventListener('loadeddata', () => { if (!opened) jumpTimer = setTimeout(resume, MKV_JUMP_PATIENCE_MS); }, { once: true });
  } else {
    // Safety net only: if the engine ignored startat, seek once.
    let checked = false;
    const check = () => { if (checked || !(player.duration > 0)) return; checked = true; jump(); };
    player.addEventListener('loadedmetadata', check);
    player.addEventListener('durationchange', check);
    setTimeout(() => { if (closed()) return; check(); start(); }, 300);
  }
  player.addEventListener('pause', savePosition);
  player.addEventListener('ended', () => { LS.set('pos:' + f.id, { x: 1, at: Date.now() }); page.setSeen(it, true); });
  clearInterval(saveTimer);
  let creditTicks = 0;                                           // half a minute of credits, so a stray jump does not count
  saveTimer = setInterval(() => {
    if (!player || player.paused) return;
    savePosition();
    if (player.currentTime >= player.duration * page.seenAt && ++creditTicks === 6) page.setSeen(it, true);
  }, 5000);
}
// Keyboard skip: same step as the player's own Skip buttons.
const SKIP_SECONDS = 10;
function seekBy(seconds) {
  if (!player || !(player.duration > 0)) return;
  player.currentTime = Math.min(Math.max(0, player.currentTime + seconds), player.duration);
  toast((seconds > 0 ? '+' : '\u2212') + Math.abs(seconds) + 's', 700);
}
function togglePlay() {
  if (!player) return;
  if (player.paused) player.play?.().catch?.(() => {}); else player.pause?.();
}
function toggleMute() {
  if (!player) return;
  player.muted = !player.muted;
  toast(player.muted ? 'Muted' : 'Volume ' + Math.round(player.volume * 100) + '%', 700);
}
function changeVolume(delta) {
  if (!player) return;
  const v = Math.min(1, Math.max(0, Math.round(((Number(player.volume) || 0) + delta) * 100) / 100));
  player.volume = v;
  if (v > 0 && player.muted) player.muted = false;      // turning the volume up always unmutes
  toast('Volume ' + Math.round(v * 100) + '%', 700);
}
function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen?.();
  else Promise.resolve(player?.requestFullscreen?.()).catch(() => {});   // same element the player's own button uses
}
// Space pause, F fullscreen, M mute, Up/Down volume, Left/Right skip.
const PLAYER_KEYS = {
  ArrowLeft: () => seekBy(-SKIP_SECONDS), ArrowRight: () => seekBy(SKIP_SECONDS),
  ArrowUp: () => changeVolume(0.1), ArrowDown: () => changeVolume(-0.1),
  ' ': togglePlay, f: toggleFullscreen, m: toggleMute,
};
const isSpaceKey = e => e.key === ' ' || e.code === 'Space';   // by value or by key position, so every keyboard layout works
const playerKeyTarget = e => !$('#player').hidden && !e.altKey && !e.ctrlKey && !e.metaKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && !(isSpaceKey(e) && e.target.id === 'pclose');
// The header hides after 3 s without activity while the video plays; any movement, tap or key brings it back.
let playerIdleTimer = 0;
function wakePlayerBar() {
  const box = $('#player');
  box.classList.remove('idle');
  clearTimeout(playerIdleTimer);
  playerIdleTimer = setTimeout(() => {
    const bar = box.querySelector('.ptop');
    if (box.hidden || !player || player.paused || bar.matches(':hover') || box.contains(document.activeElement) && document.activeElement === $('#pclose')) return;
    box.classList.add('idle');
  }, 3000);
}

export function closePlayer(fromHistory) {
  if (!fromHistory && history.state?.player) { history.back(); return; }   // popstate finishes the close
  playSession++;                                                 // whatever is still loading must not start any more
  if (embTok) { embTok.stop?.(); embTok = null; }
  savePosition();
  clearInterval(saveTimer); clearTimeout(veilTimer); clearTimeout(jumpTimer);
  try { player?.pause(); } catch {}
  $('#pwrap').innerHTML = ''; player = null; current = null;
  subUrls.forEach(u => URL.revokeObjectURL(u)); subUrls = [];
  clearTimeout(playerIdleTimer); $('#player').classList.remove('idle', 'loading'); unwatchPlayerGlass();
  $('#player').hidden = true; document.body.style.overflow = '';
  page.render();
}
// True when the key was a player shortcut and has been handled. (Not while typing in a field, never with Cmd/Ctrl/Alt, so
// browser shortcuts keep working. The player has its own shortcuts when it has focus and marks the key as handled; never act twice.)
export function playerShortcut(e) {
  if (!playerKeyTarget(e) || e.defaultPrevented) return false;
  const key = isSpaceKey(e) ? ' ' : e.key.length === 1 ? e.key.toLowerCase() : e.key, action = PLAYER_KEYS[key];
  const isArrow = key.startsWith('Arrow');
  if (!action || isArrow && e.shiftKey) return false;
  e.preventDefault(); if (isArrow || !e.repeat) action();
  return true;
}
/** Wires the player to the page. Needs: fileOf, posOf, title, download, setSeen, seenAt, syncSoon, signOut, render. */
export function connectPlayer(needs) {
  Object.assign(page, needs);
  window.addEventListener('popstate', () => { if (!$('#player').hidden) closePlayer(true); });
  if (history.state?.player) history.replaceState(null, '', location.href); // reloaded mid-film: no stale entry
  $('#pclose').onclick = () => closePlayer();
  for (const type of ['pointermove', 'pointerdown', 'touchstart', 'keydown', 'focusin']) $('#player').addEventListener(type, () => wakePlayerBar(), { passive: true });
  // Cmd/Ctrl/Alt combinations belong to the browser (Cmd+F find, Cmd+K, ...). The player's own handler ignores modifiers,
  // so stop it from seeing them; the browser still gets the key because we never cancel it.
  document.addEventListener('keydown', e => {
    if (!$('#player').hidden && (e.metaKey || e.ctrlKey || e.altKey) && (isSpaceKey(e) || /^(f|m|k|ArrowUp|ArrowDown)$/i.test(e.key))) e.stopPropagation();
  }, true);
  // Z/X shift the subtitles. Caught before the player: it swallows Z/X for its own delay, which is off for this source.
  document.addEventListener('keydown', e => {
    if (!playerKeyTarget(e) || !/^[zx]$/i.test(e.key)) return;
    e.stopPropagation(); e.preventDefault();
    shiftSubs((/z/i.test(e.key) ? -1 : 1) * (e.shiftKey ? SUB_FINE_STEP : SUB_STEP));
  }, true);
  document.addEventListener('keyup', e => { if (isSpaceKey(e) && playerKeyTarget(e)) e.preventDefault(); });
}
