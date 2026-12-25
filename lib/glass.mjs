// ---------- Liquid Glass: real refraction via per-element lens displacement map (Chromium) ----------
const GLASS_ON = document.documentElement.classList.contains('chromium');
const lensCache = new Map();
function lensMap(W, H, R, bezel) {
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d'), img = ctx.createImageData(W, H), d8 = img.data;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const px = x + .5, py = y + .5;
    const cx = Math.min(Math.max(px, R), W - R), cy = Math.min(Math.max(py, R), H - R);
    const dx = px - cx, dy = py - cy, dist = Math.hypot(dx, dy);
    let r = 128, g = 128;
    if (dist > 0) {
      const d = R - dist;                       // distance from the rounded edge, inward
      if (d >= 0 && d < bezel) {
        const t = 1 - d / bezel;                // 1 at the rim, 0 at the end of the bevel
        const mag = 1 - Math.sqrt(1 - t * t);   // circular bevel profile: strongest right at the rim
        r = 128 + (-dx / dist) * mag * 127;
        g = 128 + (-dy / dist) * mag * 127;
      }
    }
    const i = (y * W + x) * 4; d8[i] = r; d8[i + 1] = g; d8[i + 2] = 128; d8[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c.toDataURL('image/png');
}
function glassFilter(W, H, R, bezel, S) {
  const id = `lg-${W}x${H}-${R}-${bezel}-${S}`;
  if (lensCache.has(id)) return id;
  let holder = document.getElementById('lgdefs');
  if (!holder) { holder = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); holder.id = 'lgdefs'; holder.setAttribute('width', '0'); holder.setAttribute('height', '0'); holder.style.position = 'absolute'; document.body.appendChild(holder); }
  const map = lensMap(W, H, R, bezel);
  const ch = (k, sc, res) => `<feDisplacementMap in="SourceGraphic" in2="map" scale="${sc}" xChannelSelector="R" yChannelSelector="G" result="d${res}"/>
    <feColorMatrix in="d${res}" type="matrix" values="${k}" result="${res}"/>`;
  holder.insertAdjacentHTML('beforeend', `<filter id="${id}" x="0" y="0" width="${W}" height="${H}" filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB">
    <feImage href="${map}" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="none" result="map"/>
    ${ch('1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0', S, 'r')}
    ${ch('0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 1 0', S * .93, 'g')}
    ${ch('0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0', S * .86, 'b')}
    <feComposite in="r" in2="g" operator="arithmetic" k2="1" k3="1" result="rg"/>
    <feComposite in="rg" in2="b" operator="arithmetic" k2="1" k3="1"/>
  </filter>`);
  lensCache.set(id, 1);
  return id;
}
// The lens for one element, sized to it exactly (a lens built for another size bends the wrong way).
function lensFor(el, strong = false) {
  const W = Math.round(el.offsetWidth), H = Math.round(el.offsetHeight);
  if (!W || !H) return null;
  const R = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, W / 2, H / 2);
  const bezel = strong ? Math.max(12, Math.min(R, 40)) : Math.max(12, Math.min(R, Math.min(W, H) * .42, 40));
  return glassFilter(W, H, Math.round(R), Math.round(bezel), Math.round(bezel * (strong ? 4.5 : 3.2)));
}

// ---------- Player controls: the same Liquid Glass inside movi-player's shadow DOM ----------
// Control groups get the clear lens like the site's buttons; menus and panels get the lens plus a little more blur,
// because their text sits over a moving picture. Always the dark glass: the player is black.
const PLAYER_GLASS_CHROME = '.movi-play-pause,.movi-volume-container,.movi-time,.movi-controls-right,.movi-center-play-pause,.movi-top-controls .movi-btn';
const PLAYER_GLASS_PANELS = '.movi-settings-menu,.movi-audio-track-menu,.movi-subtitle-track-menu,.movi-quality-menu,.movi-speed-menu,.movi-context-menu,.movi-osd-container,.movi-resume-dialog,.movi-shortcuts-panel,.movi-cues-panel';
const PLAYER_GLASS_CSS = `
:host{--movi-controls-group-bg:rgba(255,255,255,.1);--movi-glass-bg:rgba(16,16,20,.4);--movi-chrome-bg:rgba(16,16,20,.4);--movi-glass-border:transparent;--movi-chrome-border:transparent;--movi-preview-w:92px!important;--movi-preview-h:52px!important}
.movi-thumbnail-img,.movi-thumbnail-tile,.movi-thumbnail-placeholder{width:var(--movi-preview-w,92px)!important;height:var(--movi-preview-h,52px)!important;max-height:72px!important;object-fit:contain}
:is(${PLAYER_GLASS_CHROME}){background:rgba(255,255,255,.1)!important;border:0!important;
  -webkit-backdrop-filter:blur(1.5px) saturate(1.7) brightness(1.04);backdrop-filter:blur(1.5px) saturate(1.7) brightness(1.04);
  box-shadow:inset 0 0 0 .5px rgba(255,255,255,.10),inset 0 -12px 24px -14px rgba(0,0,0,.35),0 10px 34px rgba(0,0,0,.28),0 1px 3px rgba(0,0,0,.2)!important}
/* Same rim as the site's .lg glass (and the close button): a specular glint at two corners, not a white outline. */
:is(${PLAYER_GLASS_CHROME}):not(.movi-center-play-pause){position:relative}
:is(${PLAYER_GLASS_CHROME})::after{content:"";position:absolute;inset:0;border-radius:inherit;padding:1px;pointer-events:none;z-index:2;
  background:linear-gradient(140deg,rgba(255,255,255,.7) 0%,rgba(255,255,255,.18) 10%,rgba(255,255,255,0) 24%,rgba(255,255,255,0) 76%,rgba(255,255,255,.14) 90%,rgba(255,255,255,.45) 100%);
  -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0)}
:is(${PLAYER_GLASS_PANELS}){background:rgba(16,16,20,.4)!important;border:0!important;
  -webkit-backdrop-filter:blur(14px) saturate(1.6);backdrop-filter:blur(14px) saturate(1.6);
  box-shadow:inset 0 0 0 .5px rgba(255,255,255,.2),inset 0 1px 0 rgba(255,255,255,.28),0 20px 50px rgba(0,0,0,.45)!important}

/* iPhone fullscreen (CSS fill): the visible screen, upright, so Safari's toolbars never cover the controls. */
:host(.movi-pseudo-fullscreen){height:100vh!important;height:100dvh!important;width:100vw!important;transform:none!important;top:0!important;left:0!important}
`;
const playerGlassValue = new WeakMap();
let glassPlayer = null, playerGlassMO = null, playerGlassRO = null, playerGlassFrame = 0;
function glassPlayerControls(activeFilters) {
  const root = glassPlayer?.shadowRoot;
  if (!root) return;
  if (!root.getElementById('cofilm-glass')) {                    // tint + rim; also the fallback where the lens is unsupported
    const style = document.createElement('style'); style.id = 'cofilm-glass'; style.textContent = PLAYER_GLASS_CSS; root.appendChild(style);
  }
  if (!GLASS_ON) return;
  for (const [selector, tail] of [[PLAYER_GLASS_CHROME, 'blur(.6px) saturate(1.5) brightness(1.05)'], [PLAYER_GLASS_PANELS, 'blur(10px) saturate(1.6) brightness(.92)']]) {
    for (const el of root.querySelectorAll(selector)) {
      playerGlassRO?.observe(el);                                   // a menu opening or a group growing re-fits its lens
      const id = lensFor(el); if (!id) continue;
      activeFilters?.add(id);
      const value = `url(#${id}) ${tail}`;
      if (playerGlassValue.get(el) === value) continue;
      el.style.setProperty('backdrop-filter', value, 'important');
      el.style.setProperty('-webkit-backdrop-filter', value, 'important');
      playerGlassValue.set(el, value);
    }
  }
  playerGlassMO?.takeRecords();                                    // our own writes are not a reason to run again
}
function schedulePlayerGlass() {
  if (playerGlassFrame) return;
  playerGlassFrame = requestAnimationFrame(() => { playerGlassFrame = 0; glassPlayerControls(); });
}
export function watchPlayerGlass(el) {
  unwatchPlayerGlass();
  if (!el?.shadowRoot) return;
  glassPlayer = el;
  // Only structure and open/close classes, never style: the progress bar rewrites styles on every frame.
  playerGlassMO = new MutationObserver(schedulePlayerGlass);
  playerGlassMO.observe(el.shadowRoot, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden'] });
  if (typeof ResizeObserver !== 'undefined') playerGlassRO = new ResizeObserver(schedulePlayerGlass);
  schedulePlayerGlass();
}
export function unwatchPlayerGlass() {
  playerGlassMO?.disconnect(); playerGlassRO?.disconnect(); playerGlassMO = playerGlassRO = glassPlayer = null;
  cancelAnimationFrame(playerGlassFrame); playerGlassFrame = 0;
}
export function applyGlass() {
  placeMovieInd();
  if (!GLASS_ON) return;
  const activeFilters = new Set();
  document.querySelectorAll('.lg').forEach(el => {
    if (el.matches('[data-movie-ind]')) { applyGlassInd(); return; }
    const id = lensFor(el, el.id === 'nav' || el.matches('#search .searchfield, .search-page .searchfield')); if (!id) return;
    activeFilters.add(id);
    el.style.backdropFilter = `url(#${id}) blur(.6px) saturate(1.5) brightness(1.05)`;
  });
  glassPlayerControls(activeFilters);
  // Bound resize history without removing filters still used by visible glass.
  for (const id of lensCache.keys()) {
    if (lensCache.size <= 16) break;
    if (!activeFilters.has(id)) { lensCache.delete(id); document.getElementById(id)?.remove(); }
  }
}
{
  const hoverInd = e => {
    const chip = e.target.closest?.('.movie-bar .movie-chip'); if (!chip) return;
    placeMovieInd(chip); if (GLASS_ON) requestAnimationFrame(applyGlassInd);
  };
  const restInd = () => { placeMovieInd(); if (GLASS_ON) requestAnimationFrame(applyGlassInd); };
  document.addEventListener('pointerover', hoverInd);
  document.addEventListener('focusin', hoverInd);
  document.addEventListener('pointerout', e => { if (e.target.closest?.('.movie-bar') && !e.relatedTarget?.closest?.('.movie-bar')) restInd(); });
  document.addEventListener('focusout', e => { if (e.target.closest?.('.movie-bar') && !e.relatedTarget?.closest?.('.movie-bar')) restInd(); });
}
function applyGlassInd() {   // re-fit only the sliding drop's lens to its new size
  const ind = document.querySelector('[data-movie-ind]'); if (!ind) return;
  const W = Math.round(parseFloat(ind.style.width)), H = Math.round(parseFloat(ind.style.height));   // the target size, not the mid-slide one
  const id = W && H ? glassFilter(W, H, Math.round(H / 2), 9, 12) : null;   // small bend: the label under the drop stays readable
  if (id) ind.style.backdropFilter = `url(#${id}) blur(.3px) saturate(1.4) brightness(1.06)`;
}

// One liquid-glass drop slides under the bar's controls (iOS 26 style): it rests on the open / pressed control and
// follows the pointer or keyboard focus; the other controls carry no boxes of their own.
function placeMovieInd(target) {
  const dock = document.querySelector('[data-movie-dock]');
  const ind = dock?.querySelector('[data-movie-ind]'), bar = dock?.querySelector('.movie-bar');
  if (!ind || !bar) return;
  const t = target || bar.querySelector('.movie-chip.open');
  if (!t || !t.offsetWidth) { ind.classList.remove('show'); return; }
  const first = !ind.classList.contains('show');
  if (first) ind.style.transition = 'none';
  const x = bar.offsetLeft + t.offsetLeft - 3, y = bar.offsetTop + t.offsetTop - 3, w = t.offsetWidth + 6, h = t.offsetHeight + 6;
  ind.style.width = w + 'px'; ind.style.height = h + 'px'; ind.style.transform = `translate(${x}px,${y}px)`;
  ind.classList.add('show');
  if (first) { void ind.offsetWidth; ind.style.transition = ''; }
}
