// Home page: the big picture is printed on a sheet of canvas that moves in the wind. Holding the mouse down and sliding
// pushes the cloth: it bunches into folds ahead of the hand and pulls tight behind it, then slowly falls flat again.
// The cloth is a grid of points (lengths are in grid cells). Folds are not drawn,
// they appear because cloth that is pushed
// together has nowhere to go but out (a thin plate buckling: short of room, it rises in waves as wide as its stiffness allows). WebGL 2 prints the picture on it.
// Computers only: phones, touch screens and phone-width windows keep the ordinary still picture, and so does any computer
// where something is missing (WebGL, a picture that may not be read) or that asks for reduced motion.

const STEP = 1 / 60, MARGIN = 7;          // cells of cloth hidden beyond every side of the picture
const REACH = 14, GRIP = 7.5;              // how far the hand drags the cloth before it slips, and the size of the hand
const LEAST = .52;                        // the closest two neighbouring points may come (1 = lying flat)
const FLAT = .0055, BEND = .05, SQUASH = .17;   // pull back to flat; resistance to bending (wide folds); how readily squashed cloth rises
const EASE = 1 / 150, SPREAD = .2, REST = .05;   // how slowly pushed cloth creeps back; how far a push is passed on, under the hand and after it
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function createSheet(width, height, points = 6200) {
  const cell = Math.sqrt(width * height / points);
  const cols = Math.ceil(width / cell) + 1 + 2 * MARGIN, rows = Math.ceil(height / cell) + 1 + 2 * MARGIN, n = cols * rows;
  const F = () => new Float32Array(n);
  // home position, sideways shift (u, v), height z; the o… arrays hold the step before.
  const hx = F(), hy = F(), u = F(), v = F(), z = F(), ou = F(), ov = F(), oz = F(), lap = F(), fx = F(), fy = F(), free = F(), sway = F(), relief = F(), next = F(), air = F();
  for (let r = 0, i = 0; r < rows; r++) for (let c = 0; c < cols; c++, i++) {
    hx[i] = c - MARGIN; hy[i] = r - MARGIN;
    free[i] = Math.min(1, Math.min(c, r, cols - 1 - c, rows - 1 - r) / 5);      // the hidden border is held, so no edge ever shows
    sway[i] = .8 + .4 * r / rows;                                               // hung from the top: looser towards the bottom
  }
  let time = 0, breeze = 0, hand = null, count = 0, shifted = false;   // shifted: some cloth is still pushed aside

  function curvature() {
    for (let r = 1; r < rows - 1; r++) for (let i = r * cols + 1, e = i + cols - 2; i < e; i++) lap[i] = z[i - 1] + z[i + 1] + z[i - cols] + z[i + cols] - 4 * z[i];
  }
  function slide() {
    if (hand) {
      // The hand slips once the cloth has given all it can: the folds then travel along in front of it.
      let dx = hand.toX - hand.x, dy = hand.toY - hand.y; const far = Math.hypot(dx, dy);
      if (far > REACH) { const slip = Math.min(far - REACH, 5) / far; hand.x += dx * slip; hand.y += dy * slip; dx *= REACH / far; dy *= REACH / far; }
      // Towards an edge there is less cloth to bunch up, so it gives less.
      const room = (at, d, size) => clamp(d, -(at + MARGIN) * .4, (size - 1 - MARGIN - at) * .4);
      dx = room(hand.x, dx, cols); dy = room(hand.y, dy, rows);
      hand.dx += (dx - hand.dx) * .3; hand.dy += (dy - hand.dy) * .3;
    }
    const spread = hand ? SPREAD : REST;
    for (let k = 0; k < 4; k++) {
      for (const s of [u, v]) for (let r = 1; r < rows - 1; r++) for (let i = r * cols + 1, e = i + cols - 2; i < e; i++)
        s[i] = (s[i] + spread * (s[i - 1] + s[i + 1] + s[i - cols] + s[i + cols] - 4 * s[i])) * free[i];
      if (hand) press();
      order(k & 1);
    }
    for (let k = 0; hand && k < 12 && order(k & 1); k++);
    let far = 0;
    for (let i = 0; i < n; i++) { u[i] *= 1 - EASE; v[i] *= 1 - EASE; far = Math.max(far, Math.abs(u[i]), Math.abs(v[i])); }
    shifted = !!hand || far > .002;
    if (!shifted) { u.fill(0); v.fill(0); ou.fill(0); ov.fill(0); }
  }
  // Neighbours stay in order: cloth never passes through itself sideways, it hands the push on. True while some are still too close.
  function order(back) {
    let tight = false;
    for (let r = 1; r < rows - 1; r++) for (let j = r * cols + 1, e = j + cols - 2, m = 0; m < cols - 2; m++) {
      const i = back ? e - 1 - m : j + m;
      let g = LEAST - 1 - (u[i + 1] - u[i]); if (g > 0) { u[i] -= g * .5; u[i + 1] += g * .5; if (g > .3) tight = true; }
      g = LEAST - 1 - (v[i + cols] - v[i]); if (g > 0) { v[i] -= g * .5; v[i + cols] += g * .5; if (g > .3) tight = true; }
    }
    return tight;
  }
  function press() {
    const R = Math.ceil(GRIP * 2.2), cx = Math.round(hand.x) + MARGIN, cy = Math.round(hand.y) + MARGIN;
    for (let r = Math.max(1, cy - R); r <= Math.min(rows - 2, cy + R); r++) for (let c = Math.max(1, cx - R); c <= Math.min(cols - 2, cx + R); c++) {
      const i = r * cols + c, q = ((hx[i] - hand.x) ** 2 + (hy[i] - hand.y) ** 2) / (GRIP * GRIP), w = Math.exp(-q * q);   // a flat palm
      u[i] += (hand.dx - u[i]) * w * .5; v[i] += (hand.dy - v[i]) * w * .5;
    }
  }
  // Squashed cloth buckles across the direction it is squashed in; folds use up the spare cloth and stop growing.
  function buckle() {
    curvature();
    for (let r = 1; r < rows - 1; r++) for (let i = r * cols + 1, e = i + cols - 2; i < e; i++) {
      const zx = (z[i + 1] - z[i - 1]) * .5, zy = (z[i + cols] - z[i - cols]) * .5;
      const xx = (u[i + 1] - u[i - 1]) * .5, yy = (v[i + cols] - v[i - cols]) * .5, xy = (u[i + cols] - u[i - cols] + v[i + 1] - v[i - 1]) * .25;
      relief[i] += ((zx * zx + zy * zy) * .5 - relief[i]) * .3;
      const spare = relief[i] * 1.7, a = Math.min(xx + .25 * yy + spare, .25), b = Math.min(yy + .25 * xx + spare, .25);
      fx[i] = a * zx + xy * zy; fy[i] = xy * zx + b * zy;
    }
  }
  function wind() {
    // Three swells of different length and speed; their strength drifts across the sheet, with a stronger gust now and then.
    const t = time, gust = (1 + .7 * Math.max(0, Math.sin(t * .23 + 1.3 * Math.sin(t * .11))) ** 3) * breeze * FLAT;
    for (let i = 0; i < n; i++) {
      const a = hx[i] * cell / 13.3, b = hy[i] * cell / 13.3, bend = 1.4 * Math.sin(b * .07 + t * .21) + .8 * Math.sin(a * .045 - t * .16);
      const local = .62 + .38 * Math.sin(a * .052 - b * .038 - t * .47 + bend);
      air[i] = gust * local * sway[i] * (3.7 * Math.sin(a * .15 + b * .055 - t * 1.05 + bend) + 2.3 * Math.sin(a * .27 - b * .12 - t * 1.6 + 1.7 * bend) + 1.2 * Math.sin(a * .47 + b * .2 - t * 2.5 - bend));
    }
  }
  function step() {
    time += STEP; breeze += (1 - breeze) * .012;
    if (hand || shifted) { ou.set(u); ov.set(v); slide(); }
    buckle();
    for (let r = 2; r < rows - 2; r++) for (let i = r * cols + 2, e = i + cols - 4; i < e; i++) {
      const stiff = lap[i - 1] + lap[i + 1] + lap[i - cols] + lap[i + cols] - 4 * lap[i];
      const push = (fx[i + 1] - fx[i - 1] + fy[i + cols] - fy[i - cols]) * .5;
      next[i] = z[i] + (z[i] - oz[i]) * .965 - BEND * stiff + SQUASH * push - FLAT * z[i];
    }
    if (count++ % 4 === 0) wind();                                    // it changes slowly; the cloth's own weight smooths the rest
    for (let i = 0; i < n; i++) { const h = (next[i] + air[i]) * free[i]; oz[i] = z[i]; z[i] = h > 9 ? 9 : h < -9 ? -9 : h; }
  }
  return {
    cell, cols, rows, n, hx, hy, u, v, z, step,
    grab(px, py) { const a = px / cell, b = py / cell; hand = { x: a, y: b, toX: a, toY: b, dx: 0, dy: 0 }; },
    drag(px, py) { if (hand) { hand.toX = clamp(px, 0, width) / cell; hand.toY = clamp(py, 0, height) / cell; } },
    release() { hand = null; },
    // What the picture needs for every point: position (between two steps), slope, and how deep in a fold it lies.
    write(out, part) {
      for (let r = 0, i = 0, o = 0; r < rows; r++) for (let c = 0; c < cols; c++, i++) {
        const l = c ? i - 1 : i, e = c < cols - 1 ? i + 1 : i, t = r ? i - cols : i, d = r < rows - 1 ? i + cols : i;
        const ax = 2 + u[e] - u[l], ay = v[e] - v[l], az = z[e] - z[l], bx = u[d] - u[t], by = 2 + v[d] - v[t], bz = z[d] - z[t];
        out[o++] = hx[i] + ou[i] + (u[i] - ou[i]) * part; out[o++] = hy[i] + ov[i] + (v[i] - ov[i]) * part; out[o++] = oz[i] + (z[i] - oz[i]) * part;
        out[o++] = ay * bz - az * by; out[o++] = az * bx - ax * bz; out[o++] = ax * by - ay * bx;
        out[o++] = lap[i];
      }
    },
  };
}

// CSS `background-size: cover` as a map from box pixels to picture coordinates: [scale x, scale y, shift x, shift y].
export function coverMap(boxW, boxH, imgW, imgH, posY = .5, zoom = 1) {
  const s = Math.max(boxW / imgW, boxH / imgH) * zoom, w = imgW * s, h = imgH * s;
  return [1 / w, 1 / h, -(boxW - w) / 2 / w, -(boxH - h) * posY / h];
}

const VERT = `#version 300 es
layout(location=0) in vec2 home; layout(location=1) in vec3 pos; layout(location=2) in vec3 nor; layout(location=3) in float lap;
uniform vec2 size; uniform float cell;
out vec2 vHome; out vec3 vNor; out float vLap;
void main(){
  vec2 p = pos.xy * cell - size * .5;
  float far = max(size.x, size.y) * 1.5, w = 1. - pos.z * cell / far;
  gl_Position = vec4(p.x * 2. / size.x, -p.y * 2. / size.y, -pos.z * .01 * w, w);
  vHome = home * cell; vNor = nor; vLap = lap;
}`;
const FRAG = `#version 300 es
precision highp float;
in vec2 vHome; in vec3 vNor; in float vLap;
uniform sampler2D picA, picB; uniform vec4 mapA, mapB; uniform float mixed, thread, dpr; uniform vec2 size;
out vec4 color;
float hash(float n){ return fract(sin(n * 91.345) * 47453.5453); }
// The same bottom fade as style.css (solid to 44%, gone by 94%); it stays where it is while the cloth moves behind it.
float fade(float y){ return y < .44 ? 1. : y < .68 ? mix(1., .72, (y - .44) / .24) : clamp(.72 * (.94 - y) / .26, 0., 1.); }
void main(){
  float alpha = fade(1. - gl_FragCoord.y / dpr / size.y);
  vec3 pic = mix(texture(picA, vHome * mapA.xy + mapA.zw).rgb, texture(picB, vHome * mapB.xy + mapB.zw).rgb, mixed);

  // Plain weave: threads pass over and under each other; no two are equally thick.
  vec2 t = vHome / thread, id = floor(t), f = fract(t) - .5;
  float over = mod(id.x + id.y, 2.) * 2. - 1.;
  float soft = clamp(1.6 - 2. * max(fwidth(t.x), fwidth(t.y)), 0., 1.);
  float warp = hash(id.x) - .5, weft = hash(id.y + 71.) - .5;
  vec2 round_ = vec2(over > 0. ? f.x : f.x * .35, over > 0. ? f.y * .35 : f.y) * soft;
  float grain = (warp * .5 + weft * .5 + (.25 - dot(f, f)) * .55) * soft;

  vec3 n = normalize(vNor); n = normalize(vec3(n.xy + round_ * .085, n.z));
  vec3 key = normalize(vec3(-.55, -.62, .72));                                // soft light from the upper left
  float lit = dot(n, key) / key.z;                                            // exactly 1 where the cloth lies flat
  float dark = clamp(1. - lit, 0., 1.4);
  float shade = lit < 1. ? 1. - dark * (1. - .28 * dark) * .78 : 1. + (lit - 1.) * .8;   // light also comes from the room: no fold is ever black
  shade *= 1. - clamp(vLap * .4, -.08, .24);                                 // the bottom of a fold gets less light
  float sheen = pow(max(dot(n, normalize(key + vec3(0., 0., 1.))), 0.), 14.) - pow(normalize(key + vec3(0., 0., 1.)).z, 14.);
  vec3 c = pic * shade * (1. + grain * .085) + vec3(.045, .043, .04) * max(sheen, 0.) + grain * .008;
  color = vec4(clamp(c, 0., 1.) * alpha, alpha);
}`;

function createPainter(canvas) {
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'low-power' });
  if (!gl) return null;
  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(prog, s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.warn('cloth shader', gl.getShaderInfoLog(s));
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  const at = name => gl.getUniformLocation(prog, name);
  const U = Object.fromEntries(['size', 'cell', 'picA', 'picB', 'mapA', 'mapB', 'mixed', 'thread', 'dpr'].map(k => [k, at(k)]));
  gl.uniform1i(U.picA, 0); gl.uniform1i(U.picB, 1);
  gl.enable(gl.DEPTH_TEST);
  const still = gl.createBuffer(), moving = gl.createBuffer(), order = gl.createBuffer();
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  let count = 0, data = null;
  return {
    gl,
    sheet(s) {
      const home = new Float32Array(s.n * 2), idx = new Uint32Array((s.cols - 1) * (s.rows - 1) * 6);
      for (let i = 0; i < s.n; i++) { home[i * 2] = s.hx[i]; home[i * 2 + 1] = s.hy[i]; }
      for (let r = 0, o = 0; r < s.rows - 1; r++) for (let c = 0; c < s.cols - 1; c++) { const i = r * s.cols + c; idx.set([i, i + 1, i + s.cols, i + 1, i + s.cols + 1, i + s.cols], o); o += 6; }
      data = new Float32Array(s.n * 7); count = idx.length;
      gl.bindBuffer(gl.ARRAY_BUFFER, still); gl.bufferData(gl.ARRAY_BUFFER, home, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, moving); gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
      for (const [loc, size, off] of [[1, 3, 0], [2, 3, 12], [3, 1, 24]]) { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 28, off); }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, order); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    },
    texture(img) {
      const tex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);   // throws when the picture may not be read
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, wrap, gl.MIRRORED_REPEAT);   // the hidden border
      if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 4);
      return tex;
    },
    draw(s, part, from, to, mixed, W, H, dpr) {
      s.write(data, part);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.bindBuffer(gl.ARRAY_BUFFER, moving); gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
      gl.uniform2f(U.size, W, H); gl.uniform1f(U.cell, s.cell); gl.uniform1f(U.mixed, mixed); gl.uniform1f(U.dpr, dpr);
      gl.uniform1f(U.thread, dpr >= 1.5 ? 2.6 : 4);
      for (const [k, p, unit] of [['A', from, 0], ['B', to, 1]]) {
        gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, p.tex);
        gl.uniform4fv(U['map' + k], p.map);
      }
      gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, 0);
    },
  };
}

const FADE_MS = 900;

/** One cloth for the whole visit. `attach(hero)` after every redraw of the page; it follows `.slide.on` by itself. */
export function createCloth({ paused = () => false, onGrab = () => {}, onRelease = () => {} } = {}) {
  const none = { attach() {}, detach() {} };
  if (typeof window === 'undefined' || !window.WebGL2RenderingContext) return none;
  const still = matchMedia('(prefers-reduced-motion: reduce), (hover: none), (pointer: coarse), (max-width: 820px)');
  let canvas = null, paint = null, broken = false, hero = null, sheet = null, W = 0, H = 0, dpr = 1, dprCap = 2;
  let from = null, to = null, fadeAt = 0, wanted = '', raf = 0, last = 0, debt = 0, seen = true, slow = 0;
  const images = new Map();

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
  function place(p, bg) {
    p.map = coverMap(W, H, p.img.naturalWidth, p.img.naturalHeight, (parseFloat(getComputedStyle(bg).backgroundPositionY) || 0) / 100, 1.03);
  }
  const front = () => hero?.querySelector('.slide.on .bg');
  async function sync() {
    const bg = front(); if (!bg || broken) return;
    const url = urlOf(bg);
    if (!url) return;
    if (to?.url === url) { wanted = url; place(to, bg); return; }
    if (wanted === url) return;
    wanted = url;
    let img; try { img = await load(url); } catch { if (wanted === url) { wanted = ''; hide(); } return; }
    if (wanted !== url || !hero || !front()) return;
    const p = { url, img }; try { p.tex = paint.texture(img); } catch { hide(); return; }
    place(p, front());
    if (from && from !== to) paint.gl.deleteTexture(from.tex);
    const first = !to; from = to || p; to = p; fadeAt = first ? 0 : performance.now();
    show(first);
    const next = front().closest('.slide').nextElementSibling?.querySelector('.bg');
    if (next) setTimeout(() => { const u = urlOf(next); if (u) load(u).catch(() => {}); }, 1500);
  }
  // The still picture stays underneath until the cloth has been painted over it.
  function show() {
    if (!hero) return;
    frame(performance.now(), true); canvas.classList.add('on');
    const h = hero; setTimeout(() => { if (h === hero && canvas.classList.contains('on')) h.classList.add('cloth-on'); }, 700);
    run();
  }
  function hide() { hero?.classList.remove('cloth-on'); canvas?.classList.remove('on'); }

  function resize() {
    if (!hero) return;
    const w = hero.clientWidth, h = hero.clientHeight; if (!w || !h) return;
    dpr = Math.min(dprCap, window.devicePixelRatio || 1);
    const cw = Math.round(w * dpr), ch = Math.round(h * dpr);
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
    if (w !== W || h !== H) {
      W = w; H = h; drop();
      sheet = createSheet(W, H); paint.sheet(sheet);
      for (let i = 0; i < 90; i++) sheet.step();                       // already hanging in the wind, not a stiff board
    }
    const bg = front(); if (bg && to) place(to, bg);
    if (to) frame(performance.now(), true);
  }
  function frame(now, once) {
    if (!sheet || !to) return;
    const mixed = fadeAt ? clamp((now - fadeAt) / FADE_MS, 0, 1) : 1;
    paint.draw(sheet, clamp(debt / STEP, 0, 1), from, to, mixed * mixed * (3 - 2 * mixed), W, H, dpr);
    if (mixed === 1 && from !== to) { paint.gl.deleteTexture(from.tex); from = to; }
  }
  function tick(now) {
    raf = requestAnimationFrame(tick);
    const dt = (now - last) / 1000;
    if (dt < .012) return;                                              // 60 pictures a second are enough, also on faster screens
    last = now;
    if (!to || !seen || paused()) { slow = 0; return; }
    debt += Math.min(dt, .05);
    while (debt >= STEP) { sheet.step(); debt -= STEP; }
    frame(now);
    // A computer that cannot keep up gets a slightly coarser picture instead of a stutter.
    slow = dt > .024 && dt < .2 ? slow + 1 : Math.max(0, slow - .5);
    if (slow > 45 && dprCap > 1) { dprCap = dprCap > 1.5 ? 1.5 : 1; slow = 0; resize(); }
  }
  function run() { if (!raf && hero && !broken) { last = performance.now(); raf = requestAnimationFrame(tick); } }
  function stop() { cancelAnimationFrame(raf); raf = 0; }

  // ---------- the hand (mouse or pen; a finger on a touch laptop still swipes to the next film) ----------
  let hand = null;
  const spot = e => { const b = canvas.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  function drop() { if (!hand) return; const was = hand.moved; hand = null; sheet?.release(); document.documentElement.classList.remove('cloth-drag'); if (was) onRelease(); }
  document.addEventListener('pointerdown', e => {
    if (!hero?.classList.contains('cloth-on') || e.button !== 0 || e.pointerType === 'touch' || e.ctrlKey) return;
    if (!e.target.closest?.('.hero') || e.target.closest('a,button,.desc')) return;     // buttons work as ever, and the story can be selected
    hand = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
  });
  window.addEventListener('pointermove', e => {
    if (!hand || e.pointerId !== hand.id) return;
    if (!(e.buttons & 1)) { drop(); return; }
    if (!hand.moved) {
      if (Math.hypot(e.clientX - hand.x, e.clientY - hand.y) < 6) return;   // a click, not a pull
      hand.moved = true; document.documentElement.classList.add('cloth-drag'); onGrab();
      const b = canvas.getBoundingClientRect(); sheet.grab(hand.x - b.left, hand.y - b.top);
    }
    sheet.drag(...spot(e));
  });
  for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, e => { if (hand && e.pointerId === hand.id) drop(); });
  window.addEventListener('blur', drop);
  for (const type of ['dragstart', 'selectstart']) document.addEventListener(type, e => { if (hand) e.preventDefault(); });   // no ghost of the logo, no marked text

  const sizes = new ResizeObserver(resize), changes = new MutationObserver(sync);
  const view = new IntersectionObserver(list => { seen = list.at(-1).isIntersecting; });
  function detach() { drop(); stop(); sizes.disconnect(); changes.disconnect(); view.disconnect(); canvas?.remove(); hero = null; wanted = to?.url || ''; }
  function attach(el) {
    detach();
    if (!el || broken || still.matches) return;
    if (!canvas) {
      canvas = document.createElement('canvas'); canvas.className = 'cloth'; canvas.setAttribute('aria-hidden', 'true');
      paint = createPainter(canvas);
      if (!paint) { broken = true; return; }
      canvas.addEventListener('webglcontextlost', () => { broken = true; hide(); stop(); });
    }
    hero = el; seen = true;
    const same = to && front() && urlOf(front()) === to.url;
    canvas.classList.toggle('on', !!same); hero.classList.toggle('cloth-on', !!same);
    if (!same) { from = to = null; wanted = ''; }
    hero.prepend(canvas);
    resize(); run(); sync();
    sizes.observe(hero); view.observe(hero);
    changes.observe(hero, { subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
  }
  still.addEventListener?.('change', () => { const el = hero || document.querySelector('.hero'); if (still.matches) { hide(); detach(); } else attach(el); });
  return { attach, detach, get state() { return { sheet, W, H, dpr, running: !!raf, url: to?.url }; } };
}
