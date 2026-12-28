// Home page: the big picture is printed on a sheet of canvas that hangs in a light wind. Hold the mouse down and slide to pull
// the cloth: it gathers into folds, and swings back when let go. The cloth itself (physics, folds, light) is Giuseppe Scotto Lavina's
// open-source simulation in vendor/cloth/ (MIT, see SOURCE.md there); this file hangs it in the page and prints the pictures on it.
// Computers only: phones, touch screens and phone-width windows keep the ordinary still picture, and so does any browser
// without WebGPU, a picture that may not be read, and a computer that asks for reduced motion.

const ENGINE = new URL('../vendor/cloth/1.1.22/index.js', import.meta.url).href;
const LOOK = { weight: .3, wind: .16, hover: 0, poke: 0, gather: .6, rope: .1, pins: 'top', backdrop: '#0b0b0c', back: '#8f8b84' };
// The light: soft and nearly even in the wind, from the side while a hand pulls, so the folds stand out. And the pace: a large sheet sways slowly.
const CALM = { room: .64, shadow: .5, sheen: .12 }, HELD = { room: .27, shadow: .74, sheen: .45 }, SWAY = .55;
const SIDE = .14, ABOVE = .05, BELOW = .2;     // cloth hidden beyond the sides, the top (where it is pinned) and the bottom, as shares of the picture
const PULL = 190;                              // CSS pixels the cloth can be pulled at most: it goes along easily at first, then grows tight
const FADE_MS = 1100;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** Where `background-size: cover` puts a picture in a box: left, top, width, height. */
export function coverRect(boxW, boxH, imgW, imgH, posY = .5) {
  const s = Math.max(boxW / imgW, boxH / imgH), w = imgW * s, h = imgH * s;
  return [(boxW - w) / 2, (boxH - h) * posY, w, h];
}
/** The sheet for a picture of this size, and where the picture's corner lies on it. */
export function sheetSize(w, h) {
  const x = Math.round(w * SIDE), y = Math.round(h * ABOVE);
  return { x, y, w: w + 2 * x, h: h + y + Math.round(h * BELOW) };
}
/** Where the hand really holds the cloth when the mouse has moved this far: never further than PULL, so the edges stay out of sight. */
export function pulled(dx, dy, most = PULL) {
  const d = Math.hypot(dx, dy); if (d < 1e-6) return [0, 0];
  const k = most * Math.tanh(d / most) / d; return [dx * k, dy * k];
}

export function createCloth({ paused = () => false, onGrab = () => {}, onRelease = () => {} } = {}) {
  const none = { attach() {}, detach() {} };
  if (typeof window === 'undefined' || !navigator.gpu) return none;
  const still = matchMedia('(prefers-reduced-motion: reduce), (hover: none), (pointer: coarse), (max-width: 820px)');
  let canvas = null, gpu = null, starting = null, broken = false, hero = null, W = 0, H = 0, sheet = null, sharp = 1.25;
  let from = null, to = null, fadeAt = 0, wanted = '', raf = 0, last = 0, seen = true, stale = true;
  let clock = 0, drawn = 0, tight = 0, lit = 0, cost = 0, costs = 0;   // the cloth's own time; how firmly it is held (0..1), and as last lit; how long the graphics chip needs
  const images = new Map();

  // ---------- the engine ----------
  async function start() {
    const [{ plugin }, adapter] = await Promise.all([import(ENGINE), navigator.gpu.requestAdapter()]);
    if (!adapter) throw Error('no WebGPU adapter');
    const device = await adapter.requestDevice(), format = navigator.gpu.getPreferredCanvasFormat();
    device.lost.then(() => { broken = true; hide(); stop(); });
    const context = canvas.getContext('webgpu'); context.configure({ device, format, alphaMode: 'opaque' });
    const cloth = await plugin.create({
      device, format, canvas, source: canvas,
      viewport: () => ({ cssWidth: sheet?.w || 1, cssHeight: sheet?.h || 1 }),
      requestRender() {},
      listen: (type, fn, options) => document.addEventListener(type, fn, options),
      owns: e => !!hero && e.composedPath().includes(hero),
      localPoint: p => { if (!hand) return null; const [x, y] = pulled(p.x - hand.x, p.y - hand.y); return { x: hand.x + x, y: hand.y + y }; },
    }, { ...LOOK, ...CALM });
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
  const front = () => hero?.querySelector('.slide.on .bg');
  async function sync() {
    const bg = front(); if (!bg || broken) return;
    const url = urlOf(bg);
    if (!url || wanted === url) return;
    wanted = url;
    let img; try { [img] = await Promise.all([load(url), starting]); } catch { if (wanted === url) { wanted = ''; hide(); } return; }
    if (wanted !== url || !hero || !front() || !gpu) return;
    const first = !to; from = first ? null : to; to = { url, img, y: (parseFloat(getComputedStyle(bg).backgroundPositionY) || 0) / 100 };
    fadeAt = first ? 0 : performance.now(); stale = true;
    show();
    const next = front().closest('.slide').nextElementSibling?.querySelector('.bg');
    if (next) setTimeout(() => { const u = urlOf(next); if (u) load(u).catch(() => {}); }, 1500);
  }
  // The picture lies where the still one does; the hidden cloth around it carries its mirror image, so a pulled fold is never blank.
  function lay(p, alpha, k) {
    const { ink } = gpu, [x, y, w, h] = coverRect(W, H, p.img.naturalWidth, p.img.naturalHeight, p.y), X = x + sheet.x, Y = y + sheet.y;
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
    if (from && mixed < 1) lay(from, 1, k);
    lay(to, from ? mixed * mixed * (3 - 2 * mixed) : 1, k);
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
  function resize() {
    if (!hero || !canvas) return;
    const w = hero.clientWidth, h = hero.clientHeight; if (!w || !h) return;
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
    const pass = Math.min(.1, Math.max(0, now - drawn) / 1000); drawn = now;
    tight += ((hand?.moved ? 1 : 0) - tight) * (1 - Math.exp(-pass / (hand?.moved ? .12 : .7)));
    clock += pass * 1000 * (SWAY + (1 - SWAY) * tight);
    if (Math.abs(tight - lit) > .01) { lit = tight; gpu.cloth.setOptions(Object.fromEntries(Object.keys(CALM).map(k => [k, CALM[k] + (HELD[k] - CALM[k]) * lit]))); }
    const { width, height } = canvas, kx = width / sheet.w, ky = height / sheet.h, x = Math.max(0, Math.floor(sheet.x * kx) - 2), y = Math.max(0, Math.floor(sheet.y * ky) - 2);
    const encoder = gpu.device.createCommandEncoder();
    gpu.cloth.render({
      now: clock, width, height, cssWidth: sheet.w, cssHeight: sheet.h, sourceReady: true, encoder, sourceView: gpu.view, destinationView: gpu.context.getCurrentTexture().createView(),
      scissor: [x, y, Math.min(width - x, Math.ceil(W * kx) + 4), Math.min(height - y, Math.ceil(H * ky) + 4)],
    });
    gpu.device.queue.submit([encoder.finish()]);
    gpu.cloth.captureInputMapper();
    // A graphics chip that cannot keep up gets a slightly coarser picture instead of a stutter.
    if (!costs) {
      costs = 1; const sent = performance.now();
      gpu.device.queue.onSubmittedWorkDone().then(() => { costs = 0; cost += (performance.now() - sent - cost) * .04; if (cost > 26 && sharp > .8) { sharp = sharp > 1 ? 1 : .8; cost = 0; resize(); } }, () => {});
    }
  }
  function tick(now) {
    raf = requestAnimationFrame(tick);
    const dt = now - last;
    if (dt < 12) return;                                                // 60 pictures a second are enough, also on faster screens
    last = now;
    if (to && seen && !paused()) frame(now);
  }
  function run() { if (!raf && hero && !broken) { last = performance.now(); raf = requestAnimationFrame(tick); } }
  function stop() { cancelAnimationFrame(raf); raf = 0; }

  // ---------- the hand (mouse or pen; a finger on a touch laptop still swipes to the next film) ----------
  // The engine takes hold of the cloth by itself; here it only learns which presses are meant for it. Listening on the window comes first.
  let hand = null;
  const drop = () => { if (!hand) return; const was = hand.moved; hand = null; document.documentElement.classList.remove('cloth-drag'); if (was) onRelease(); };
  window.addEventListener('pointerdown', e => {
    hand = null;
    if (!hero?.classList.contains('cloth-on') || e.button !== 0 || e.pointerType === 'touch' || e.ctrlKey) return;
    if (!e.composedPath().includes(hero) || e.target.closest?.('a,button,.desc')) return;     // buttons work as ever, and the story can be selected
    const b = canvas.getBoundingClientRect();
    hand = { id: e.pointerId, x: e.clientX - b.left, y: e.clientY - b.top, cx: e.clientX, cy: e.clientY, moved: false };
  }, true);
  window.addEventListener('pointermove', e => {
    if (!hand || e.pointerId !== hand.id || hand.moved || Math.hypot(e.clientX - hand.cx, e.clientY - hand.cy) < 6) return;   // a click, not a pull
    hand.moved = true; document.documentElement.classList.add('cloth-drag'); onGrab();
  }, true);
  // After the engine has let go of the cloth (it hears the same event on the document, later).
  for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, e => { if (hand && e.pointerId === hand.id) queueMicrotask(drop); }, true);

  const sizes = new ResizeObserver(resize), changes = new MutationObserver(sync);
  const view = new IntersectionObserver(list => { seen = list.at(-1).isIntersecting; });
  function detach() { drop(); stop(); sizes.disconnect(); changes.disconnect(); view.disconnect(); canvas?.remove(); hero = null; wanted = to?.url || ''; }
  function attach(el) {
    detach();
    if (!el || broken || still.matches) return;
    if (!canvas) { canvas = document.createElement('canvas'); canvas.className = 'cloth'; canvas.setAttribute('aria-hidden', 'true'); }
    hero = el; seen = true;
    const same = gpu && to && front() && urlOf(front()) === to.url;
    canvas.classList.toggle('on', !!same); hero.classList.toggle('cloth-on', !!same);
    if (!same) { from = to = null; wanted = ''; }
    hero.prepend(canvas);
    resize();
    starting ||= start().then(g => { gpu = g; }, e => { broken = true; throw e; });
    starting.catch(() => {});
    run(); sync();
    sizes.observe(hero); view.observe(hero);
    changes.observe(hero, { subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
  }
  still.addEventListener?.('change', () => { const el = hero || document.querySelector('.hero'); if (still.matches) { hide(); detach(); } else attach(el); });
  return { attach, detach, get state() { return { W, H, sharp, running: !!raf, broken, url: to?.url, cost, tight }; } };
}
