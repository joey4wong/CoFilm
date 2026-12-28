// Home and a film's own page: the big picture is printed on a sheet of cloth that hangs in a light wind. Hold the mouse down and slide to pull it.
// The cloth is the `cloth` plugin of Giuseppe Scotto Lavina's html-in-canvas-polyfill, exactly as published (vendor/html-in-canvas-polyfill/,
// MIT) and with its own settings; only its breeze, which is off by default, is turned on. This file stands in for the library's host: it
// gives the plugin a canvas, the picture and the mouse.
// On a phone held upright it only sways, slower and a little coarser to spare the battery, and rests while the page scrolls: fingers scroll,
// change films and press buttons as ever. Other touch screens and phone-width windows on a computer keep the ordinary still picture, and
// so does any browser without WebGPU, a picture that may not be read, and a device that asks for reduced motion.

const ENGINE = new URL('../vendor/html-in-canvas-polyfill/1.1.22/cloth.esm.js', import.meta.url).href;
const BREEZE = .14, BREEZE_TALL = .28, BREEZE_STRIP = .6;     // the plugin's `wind`, 0 to 1: on a computer, on a phone's two kinds of picture (smaller, so more wind for the same sway)
const COMPUTER = { wait: 12, pace: 1, sharp: 1.5 };      // at most 60 pictures a second, also on faster screens
const PHONE = { wait: 30, pace: .6, sharp: 1.35 };       // 30 pictures a second; time runs slower, so there is also less to work out
const TALL = '.art-tall,.has-wall';            // a phone's poster that fills the screen; other pictures are a strip across the top
const SIDE = .14, ABOVE = .05, BELOW = .2;     // cloth hidden beyond the sides, the top (where it is pinned) and the bottom, as shares of the picture
const FADE_MS = 1100;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** Where `background-size: cover` puts a picture in a box: left, top, width, height. */
export function coverRect(boxW, boxH, imgW, imgH, posY = .5, posX = .5) {
  const s = Math.max(boxW / imgW, boxH / imgH), w = imgW * s, h = imgH * s;
  return [(boxW - w) * posX, (boxH - h) * posY, w, h];
}
/** The sheet for a picture of this size, and where the picture's corner lies on it. */
export function sheetSize(w, h) {
  const x = Math.round(w * SIDE), y = Math.round(h * ABOVE);
  return { x, y, w: w + 2 * x, h: h + y + Math.round(h * BELOW) };
}
// The engine keeps the threads' positions in a table, and makes a new one only when the number of entries changes. A nearly square
// window that gets narrower goes from 33 x 32 squares to 32 x 33: as many entries, the wrong shape, and the picture is torn apart.
// One round at a size no window has (12 x 72 squares), drawn nowhere, makes it start a new table every time.
const NOWHERE = { beginRenderPass: () => ({ setPipeline() {}, setBindGroup() {}, draw() {}, end() {} }) };
export function newTable(cloth, now, sourceView) {
  cloth.render({ now, width: 1, height: 1, cssWidth: 1, cssHeight: 100, sourceReady: true, encoder: NOWHERE, sourceView, destinationView: null });
}
export function createCloth({ paused = () => false, onGrab = () => {}, onRelease = () => {} } = {}) {
  const none = { attach() {}, detach() {} };
  if (typeof window === 'undefined' || !navigator.gpu) return none;
  const calm = matchMedia('(prefers-reduced-motion: reduce)'), small = matchMedia('(hover: none), (pointer: coarse), (max-width: 820px)');
  const phone = matchMedia('(pointer: coarse) and (max-width: 820px) and (max-aspect-ratio: 1/1)');
  const still = () => calm.matches || (small.matches && !phone.matches);
  let mode = phone.matches ? PHONE : COMPUTER;
  let box = null, canvas = null, gpu = null, starting = null, broken = false, hero = null, W = 0, H = 0, sheet = null, sharp = mode.sharp;
  let from = null, to = null, fadeAt = 0, wanted = '', raf = 0, last = 0, time = 0, scrolled = -1e9, seen = true, stale = true, losses = 0, turning = 0;
  let cost = 0, costs = 0;                     // how long the graphics chip needs for a picture
  const images = new Map();

  // ---------- the engine ----------
  async function start() {
    const [{ plugin, meta }, adapter] = await Promise.all([import(ENGINE), navigator.gpu.requestAdapter()]);
    if (!adapter) throw Error('no WebGPU adapter');
    const device = await adapter.requestDevice(), format = navigator.gpu.getPreferredCanvasFormat();
    // A phone may take the graphics chip away from a page in the background: start again, but not for ever.
    device.lost.then(() => {
      const el = hero; hide(); stop(); gpu?.cloth.destroy(); gpu = starting = from = to = null; wanted = '';
      const again = () => { if (hero === el && el?.isConnected) attach(el); };
      if (++losses > 3) broken = true; else if (document.hidden) document.addEventListener('visibilitychange', again, { once: true }); else again();
    });
    if (mode === PHONE) device.addEventListener('uncapturederror', giveUp);
    const context = canvas.getContext('webgpu'); context.configure({ device, format, alphaMode: 'opaque' });
    const cloth = await plugin.create({
      device, format, canvas, source: document.documentElement,
      viewport: () => ({ cssWidth: sheet?.w || 1, cssHeight: sheet?.h || 1 }),
      requestRender() {},
      listen: (type, fn, options) => { if (!type.startsWith('touch')) document.addEventListener(type, fn, options); },   // fingers belong to the page
      localPoint: p => over ? p : null,        // the mouse counts only where it touches the cloth
    }, { ...meta.defaults, wind: BREEZE });
    cloth.setOptions({ wind: breeze() });
    const print = document.createElement('canvas');
    return { device, context, cloth, print, ink: print.getContext('2d'), page: null, view: null };
  }

  // ---------- the pictures ----------
  // Only pictures fetched with permission may be printed. The still picture has already left a copy without it in the browser's
  // cache, so the cloth asks under an address of its own.
  function load(url) {
    if (!images.has(url)) {
      const get = src => new Promise((ok, no) => { const img = new Image(); img.crossOrigin = 'anonymous'; img.onload = () => ok(img); img.onerror = no; img.src = src; });
      const p = get(url + (url.includes('?') ? '&' : '?') + 'canvas=1').catch(() => get(url)).then(async img => { await img.decode?.().catch(() => {}); return img; });
      images.set(url, p); p.catch(() => images.delete(url));
      if (images.size > 8) images.delete(images.keys().next().value);
    }
    return images.get(url);
  }
  const urlOf = bg => (String(getComputedStyle(bg).backgroundImage).match(/url\(["']?([^"')]+)/) || [])[1] || '';
  const front = () => hero?.querySelector('.slide.on .bg, :scope > .bg');
  const tall = bg => mode === PHONE && !!bg?.matches(TALL);
  async function sync() {
    const bg = front(); if (!bg || broken || turning) return;
    const url = urlOf(bg);
    if (!url) return;
    // From a poster that fills a phone to a strip, or back: the still pictures change over, then the cloth hangs in its new place.
    if (box.classList.contains('tall') !== tall(bg)) {
      const change = () => { turning = 0; if (!hero || !front()) return; from = to = null; wanted = ''; place(); sync(); };
      if (!canvas.classList.contains('on')) return change();
      hide(); turning = setTimeout(change, 950); return;
    }
    if (wanted === url) return;
    wanted = url;
    let img; try { [img] = await Promise.all([load(url), starting]); } catch { if (wanted === url) { wanted = ''; hide(); } return; }
    if (wanted !== url || !hero || !front() || !gpu) return;
    const first = !to; from = first ? null : to; to = { url, img };
    fadeAt = first ? 0 : performance.now(); stale = true;
    show();
    const next = front().closest('.slide')?.nextElementSibling?.querySelector('.bg');
    if (next) setTimeout(() => { const u = urlOf(next); if (u) load(u).catch(() => {}); }, 1500);
  }
  // The picture lies where the still one does; the hidden cloth around it carries its mirror image, so a pulled fold is never blank.
  function lay(p, alpha, k, at) {
    const { ink } = gpu, [x, y, w, h] = coverRect(W, H, p.img.naturalWidth, p.img.naturalHeight, ...at), X = x + sheet.x, Y = y + sheet.y;
    ink.globalAlpha = alpha; ink.imageSmoothingQuality = 'high';
    const tiles = [];
    for (let j = Y > 0 ? -1 : 0; Y + j * h < sheet.h; j++) for (let i = X > 0 ? -1 : 0; X + i * w < sheet.w; i++) tiles.push([i, j]);
    tiles.sort((a, b) => Math.hypot(...b) - Math.hypot(...a));                // the picture itself last, over the slightly larger mirror images: no seam
    for (const [i, j] of tiles) {
      const more = i || j ? 3 : 0;
      ink.setTransform(k * (i & 1 ? -1 : 1), 0, 0, k * (j & 1 ? -1 : 1), k * (X + (i + .5) * w), k * (Y + (j + .5) * h));
      ink.drawImage(p.img, -w / 2 - more, -h / 2 - more, w + 2 * more, h + 2 * more);
    }
    ink.setTransform(1, 0, 0, 1, 0, 0); ink.globalAlpha = 1;
  }
  function printPictures(now) {
    const { device, print } = gpu, mixed = fadeAt ? clamp((now - fadeAt) / FADE_MS, 0, 1) : 1;
    const k = clamp(to.img.naturalWidth / coverRect(W, H, to.img.naturalWidth, to.img.naturalHeight)[2], 1, Math.min(2, window.devicePixelRatio || 1));
    const w = Math.round(sheet.w * k), h = Math.round(sheet.h * k);
    if (print.width !== w || print.height !== h) { print.width = w; print.height = h; }
    if (gpu.page?.width !== w || gpu.page?.height !== h) {
      gpu.page?.destroy();
      gpu.page = device.createTexture({ size: [w, h], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
      gpu.view = gpu.page.createView();
    }
    const css = getComputedStyle(front() || canvas), at = [css.backgroundPositionY, css.backgroundPositionX].map(v => (parseFloat(v) || 0) / 100);
    if (from && mixed < 1) lay(from, 1, k, at);
    lay(to, from ? mixed * mixed * (3 - 2 * mixed) : 1, k, at);
    device.queue.copyExternalImageToTexture({ source: print }, { texture: gpu.page }, [w, h]);
    if (mixed === 1) { from = null; fadeAt = 0; stale = false; }
  }

  // ---------- on screen ----------
  // The still picture stays underneath until the cloth has been painted over it.
  function show() {
    if (!hero || !gpu || !to) return;
    try { frame(performance.now()); } catch { broken = true; hide(); return; }
    canvas.classList.add('on');
    const h = hero; setTimeout(() => { if (h === hero && canvas.classList.contains('on')) h.classList.add('cloth-on'); }, 700);
    run();
  }
  function hide() { hero?.classList.remove('cloth-on'); canvas?.classList.remove('on'); }
  function giveUp() { broken = true; hide(); stop(); }
  const breeze = () => mode === COMPUTER ? BREEZE : box.classList.contains('tall') ? BREEZE_TALL : BREEZE_STRIP;
  function place() { box.classList.toggle('tall', tall(front())); gpu?.cloth.setOptions({ wind: breeze() }); resize(); }
  function resize() {
    if (!hero || !canvas) return;
    const w = box.clientWidth, h = box.clientHeight;      // on a computer the whole window, below the row of films too
    if (!w || !h) return;
    W = w; H = h; sheet = sheetSize(w, h);
    const k = Math.min(sharp, window.devicePixelRatio || 1), cw = Math.round(sheet.w * k), ch = Math.round(sheet.h * k);
    canvas.style.cssText = `left:${-sheet.x}px;top:${-sheet.y}px;width:${sheet.w}px;height:${sheet.h}px`;
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
    stale = true;
    if (to && gpu) frame(performance.now());
  }
  function frame(now) {
    if (!gpu || !to || !sheet || broken) return;
    if (stale) printPictures(now);
    const { width, height } = canvas, kx = width / sheet.w, ky = height / sheet.h, x = Math.max(0, Math.floor(sheet.x * kx) - 2), y = Math.max(0, Math.floor(sheet.y * ky) - 2);
    const size = sheet.w + 'x' + sheet.h;
    if (gpu.size !== size) { if (gpu.size) newTable(gpu.cloth, time, gpu.view); gpu.size = size; }
    const encoder = gpu.device.createCommandEncoder();
    // Only the part on screen is painted: the last pass (the one with depth) is kept to it.
    const recorder = { beginRenderPass(d) { const pass = encoder.beginRenderPass(d); if (d.depthStencilAttachment) pass.setScissorRect(x, y, Math.min(width - x, Math.ceil(W * kx) + 4), Math.min(height - y, Math.ceil(H * ky) + 4)); return pass; } };
    gpu.cloth.render({
      now: time, width, height, cssWidth: sheet.w, cssHeight: sheet.h, sourceReady: true, encoder: recorder, sourceView: gpu.view, destinationView: gpu.context.getCurrentTexture().createView(),
    });
    gpu.device.queue.submit([encoder.finish()]);
    gpu.cloth.captureInputMapper();
    // A graphics chip that cannot keep up gets a slightly coarser picture instead of a stutter.
    if (!costs) {
      costs = 1; const sent = performance.now();
      gpu.device.queue.onSubmittedWorkDone().then(() => { costs = 0; cost += (performance.now() - sent - cost) * .04; if (cost > 26 && sharp > .8) { sharp = sharp > 1 ? 1 : .8; cost = 0; resize(); } else if (cost > 45 && mode === PHONE) giveUp(); }, () => {});
    }
  }
  function tick(now) {
    raf = requestAnimationFrame(tick);
    const dt = now - last;
    if (dt < mode.wait) return;
    last = now;
    if (!to || !seen || paused() || (mode === PHONE && now - scrolled < 160)) return;
    time += Math.min(dt, 50) * mode.pace;                               // after a rest it goes on where it was
    try { frame(now); } catch (e) { giveUp(); console.warn('cloth', e); }
  }
  function run() { if (!raf && hero && !broken) { last = performance.now(); raf = requestAnimationFrame(tick); } }
  function stop() { cancelAnimationFrame(raf); raf = 0; }

  // ---------- the hand (mouse or pen; a finger on a touch laptop still swipes to the next film) ----------
  // The engine takes hold of the cloth by itself; here it only learns which presses are meant for it. Listening on the window comes first.
  let hand = null, over = false, pulledAt = -1e9;
  // On a film page only the portraits and the words of the file line are not cloth; the empty space around them is.
  const onCloth = e => !!hero?.classList.contains('cloth-on') && e.composedPath().includes(hero) && !e.target.closest?.('.person,.fileinfo span');
  const drop = () => { if (!hand) return; const was = hand.moved; hand = null; document.documentElement.classList.remove('cloth-drag'); if (was) { pulledAt = performance.now(); onRelease(); } };
  // The release can get lost (another window comes to the front, a screenshot is taken): the engine would hold the cloth pulled aside for good, so it is told to let go.
  const release = () => { if (hand) document.dispatchEvent(new PointerEvent('pointercancel', { pointerId: hand.id })); };
  window.addEventListener('blur', release);
  window.addEventListener('pointerdown', e => {
    hand = null; over = false;
    if (!onCloth(e) || e.button !== 0 || e.pointerType === 'touch' || e.ctrlKey) return;
    if (e.target.closest?.('a:not(.hero-link),button,.desc')) return;     // buttons work as ever, and the story can be selected
    over = true; hand = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
  }, true);
  window.addEventListener('pointermove', e => {
    if (hand?.id === e.pointerId && !(e.buttons & 1)) return release();  // the button is up already
    over = e.pointerType !== 'touch' && (hand?.id === e.pointerId || onCloth(e));                       // once held, the cloth follows the mouse anywhere
    if (!hand || e.pointerId !== hand.id || hand.moved || Math.hypot(e.clientX - hand.x, e.clientY - hand.y) < 6) return;   // a click, not a pull
    hand.moved = true; document.documentElement.classList.add('cloth-drag'); onGrab();
  }, true);
  // After the engine has let go of the cloth (it hears the same event on the document, later).
  for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, e => { if (hand && e.pointerId === hand.id) queueMicrotask(drop); }, true);

  // Home's picture is also a link: a click opens the film, but letting go of the cloth must not, and the browser must not drag the link or logo away.
  window.addEventListener('click', e => { if (performance.now() - pulledAt < 300 && hero && e.composedPath().includes(hero)) { e.preventDefault(); e.stopPropagation(); } }, true);
  window.addEventListener('dragstart', e => { if (hand) e.preventDefault(); }, true);

  const sizes = new ResizeObserver(resize), changes = new MutationObserver(sync);
  const view = new IntersectionObserver(list => { seen = list.at(-1).isIntersecting; });
  addEventListener('scroll', () => { scrolled = performance.now(); }, { passive: true });
  function detach() { release(); drop(); stop(); clearTimeout(turning); turning = 0; sizes.disconnect(); changes.disconnect(); view.disconnect(); box?.remove(); hero = null; wanted = to?.url || ''; }
  function attach(el) {
    detach();
    if (!el || broken || still()) return;
    if (!canvas) { canvas = document.createElement('canvas'); canvas.className = 'cloth'; box = document.createElement('div'); box.className = 'cloth-box'; box.setAttribute('aria-hidden', 'true'); box.append(canvas); }
    if (mode !== (phone.matches ? PHONE : COMPUTER)) { mode = phone.matches ? PHONE : COMPUTER; sharp = mode.sharp; }
    hero = el; seen = true;
    const same = gpu && to && front() && urlOf(front()) === to.url && box.classList.contains('tall') === tall(front());
    canvas.classList.toggle('on', !!same); hero.classList.toggle('cloth-on', !!same);
    if (!same) { from = to = null; wanted = ''; }
    hero.prepend(box);
    place();
    starting ||= start().then(g => { gpu = g; }, e => { broken = true; throw e; });
    starting.catch(() => {});
    run(); sync();
    sizes.observe(box); view.observe(hero);
    changes.observe(hero, { subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
  }
  for (const query of [calm, small, phone]) query.addEventListener?.('change', () => { const el = hero || document.querySelector('.hero,.detail'); hide(); if (still()) detach(); else attach(el); });
  return { attach, detach, get state() { return { W, H, sharp, running: !!raf, broken, url: to?.url, cost }; } };
}
