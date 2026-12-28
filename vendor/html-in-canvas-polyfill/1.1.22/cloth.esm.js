// src/effects/no-target.js
var NO_TARGET_KEY = /* @__PURE__ */ Symbol.for("html-in-canvas-polyfill.effects.no-target");
var NO_TARGET = Object.freeze({ x: -1e5, y: -1e5, [NO_TARGET_KEY]: true });
function isNoTarget(point) {
  return !!point && typeof point === "object" && /** @type {any} */
  point[NO_TARGET_KEY] === true;
}

// plugin-wgsl:plugins/cloth/wgsl.js
var files = { "cloth.wgsl": "struct Globals{resolution:vec2<f32>,css:vec2<f32>,grid:vec2<f32>,camera:f32,wall:f32,light:vec3<f32>,sheen:f32,ready:f32,through:f32,shade:f32,fade:f32,backdrop:vec3<f32>,margin:f32,blur:vec2<f32>,pad:vec2<f32>,linen:vec3<f32>,pad2:f32,}@group(0)@binding(0)var<uniform>g:Globals;@group(0)@binding(1)var points:texture_2d<f32>;@group(0)@binding(2)var page:texture_2d<f32>;@group(0)@binding(3)var samp:sampler;@group(0)@binding(4)var shadow_near:texture_2d<f32>;@group(0)@binding(5)var shadow_wide:texture_2d<f32>;@group(0)@binding(6)var blur_source:texture_2d<f32>;const SUB:u32=4u;const PI:f32=3.14159265;const HEIGHT_SCALE:f32=1024.0;const ROOM:f32=0.34;const WRAP:f32=0.25;const ROOM_AXIS:vec3<f32> =vec3<f32>(0.0,-0.3714,0.9285);const TRANSMIT:f32=0.16;const FABRIC:f32=0.05;const THREAD:f32=2.4;fn bs_w(t:f32)->vec4<f32>{let t2=t*t;let t3=t2*t;let o=1.0-t;return vec4<f32>(o*o*o,3.0*t3-6.0*t2+4.0,-3.0*t3+3.0*t2+3.0*t+1.0,t3)/6.0;}fn bs_d(t:f32)->vec4<f32>{let o=1.0-t;return vec4<f32>(-0.5*o*o,1.5*t*t-2.0*t,-1.5*t*t+t+0.5,0.5*t*t);}fn bs_dd(t:f32)->vec4<f32>{return vec4<f32>(1.0-t,3.0*t-2.0,1.0-3.0*t,t);}struct Surface{p:vec3<f32>,ds:vec3<f32>,dt:vec3<f32>,dss:vec3<f32>,dtt:vec3<f32>,dst:vec3<f32>,}fn surface_at(gx:u32,gy:u32)->Surface{let cols=u32(g.grid.x);let rows=u32(g.grid.y);let ci=min(gx/SUB,cols-1u);let cj=min(gy/SUB,rows-1u);let a=f32(gx-ci*SUB)/f32(SUB);let b=f32(gy-cj*SUB)/f32(SUB);let wx=bs_w(a);let dx=bs_d(a);let ddx=bs_dd(a);let wy=bs_w(b);let dy=bs_d(b);let ddy=bs_dd(b);var s:Surface;s.p=vec3<f32>(0.0);s.ds=vec3<f32>(0.0);s.dt=vec3<f32>(0.0);s.dss=vec3<f32>(0.0);s.dtt=vec3<f32>(0.0);s.dst=vec3<f32>(0.0);for(var j=0u;j<4u;j=j+1u){var row=vec3<f32>(0.0);var row_d=vec3<f32>(0.0);var row_dd=vec3<f32>(0.0);for(var i=0u;i<4u;i=i+1u){let c=textureLoad(points,vec2<u32>(ci+i,cj+j),0).xyz;row=row+wx[i]*c;row_d=row_d+dx[i]*c;row_dd=row_dd+ddx[i]*c;}s.p=s.p+wy[j]*row;s.ds=s.ds+wy[j]*row_d;s.dt=s.dt+dy[j]*row;s.dss=s.dss+wy[j]*row_dd;s.dtt=s.dtt+ddy[j]*row;s.dst=s.dst+dy[j]*row_d;}return s;}fn strip_vertex(vertex:u32,strip:u32)->vec2<u32>{return vec2<u32>(vertex/2u,strip+(vertex%2u));}fn to_clip(p:vec3<f32>)->vec4<f32>{let d=g.camera-p.z;let w=d/g.camera;let near=0.2*g.camera;let far=4.0*g.camera;let depth=far*(d-near)/(d*(far-near));return vec4<f32>(p.x/g.css.x*2.0-1.0,1.0-p.y/g.css.y*2.0,depth*w,w);}fn to_linear(c:vec3<f32>)->vec3<f32>{return select(pow((c+vec3<f32>(0.055))/1.055,vec3<f32>(2.4)),c/12.92,c<=vec3<f32>(0.04045));}fn to_srgb(c:vec3<f32>)->vec3<f32>{let x=max(c,vec3<f32>(0.0));return select(1.055*pow(x,vec3<f32>(1.0/2.4))-vec3<f32>(0.055),x*12.92,x<=vec3<f32>(0.0031308));}fn ign(p:vec2<f32>)->f32{return fract(52.9829189*fract(dot(p,vec2<f32>(0.06711056,0.00583715))));}fn hash12(p:vec2<f32>)->f32{var h=vec2<u32>(vec2<i32>(p))*vec2<u32>(1597334673u,3812015801u);let n=(h.x^h.y)*1597334673u;return f32(n>>8u)/16777216.0;}fn vnoise(p:vec2<f32>)->f32{let i=floor(p);let f=fract(p);let w=f*f*(3.0-2.0*f);return mix(mix(hash12(i),hash12(i+vec2<f32>(1.0,0.0)),w.x),mix(hash12(i+vec2<f32>(0.0,1.0)),hash12(i+vec2<f32>(1.0,1.0)),w.x),w.y);}fn texel(i:vec2<i32>,size:vec2<i32>)->vec3<f32>{let c=textureLoad(page,clamp(i,vec2<i32>(0),size-vec2<i32>(1)),0);return to_linear(c.rgb*c.a);}fn bilinear(xy:vec2<f32>,size:vec2<i32>)->vec3<f32>{let q=xy-vec2<f32>(0.5);let i=floor(q);var f=q-i;f=select(f,round(f),abs(f-round(f))<vec2<f32>(1.0/128.0));let b=vec2<i32>(i);let top=mix(texel(b,size),texel(b+vec2<i32>(1,0),size),f.x);let bottom=mix(texel(b+vec2<i32>(0,1),size),texel(b+vec2<i32>(1,1),size),f.x);return mix(top,bottom,f.y);}fn page_color(uv:vec2<f32>)->vec3<f32>{let size=vec2<i32>(textureDimensions(page));let xy=uv*vec2<f32>(size);let ax=dpdx(xy);let ay=dpdy(xy);let lx=length(ax);let ly=length(ay);let major=select(ay,ax,lx>=ly);let minor=select(ax,ay,lx>=ly);let n=clamp(ceil(max(lx,ly)-0.05),1.0,6.0);let m=clamp(ceil(min(lx,ly)-0.05),1.0,2.0);if(n*m<=1.0){return bilinear(xy,size);}var sum=vec3<f32>(0.0);for(var j=0.0;j<m;j=j+1.0){for(var i=0.0;i<n;i=i+1.0){sum=sum+bilinear(xy+major*((i+0.5)/n-0.5)+minor*((j+0.5)/m-0.5),size);}}return sum/(n*m);}fn shadow_uv(p:vec2<f32>,h:f32)->vec2<f32>{let q=p-g.light.xy/g.light.z*h;return(q+vec2<f32>(g.margin))/(g.css+vec2<f32>(2.0*g.margin));}fn chebyshev(m:vec2<f32>,h:f32,slack:f32)->f32{let mean=m.x*HEIGHT_SCALE;let d=mean-h-slack;if(d<=0.0){return 1.0;}let variance=max(m.y*HEIGHT_SCALE*HEIGHT_SCALE-mean*mean,4.0);let p=variance/(variance+d*d);return clamp((p-0.12)/0.88,0.0,1.0);}fn wrap_light(c:f32)->f32{return max(c+WRAP,0.0)/(1.0+WRAP);}fn room_light(n:vec3<f32>)->f32{return 0.5+0.5*dot(n,ROOM_AXIS);}fn sheen_lobe(n:vec3<f32>,v:vec3<f32>,l:vec3<f32>)->f32{let nl=max(dot(n,l),0.0);let nv=max(dot(n,v),1e-3);let nh=clamp(dot(n,normalize(l+v)),0.0,1.0);let fuzz=3.8*pow(max(1.0-nh*nh,1e-4),0.9)/(2.0*PI);let a2=0.2;let k=nh*nh*(a2-1.0)+1.0;let thread=0.09*a2/(PI*k*k);return(fuzz+thread)*nl/(4.0*(nl+nv-nl*nv)+1e-3);}fn weave(uv:vec2<f32>)->f32{let t=uv*g.css/THREAD;let w=max(fwidth(t.x),fwidth(t.y));let pattern=sin(2.0*PI*t.x)*sin(2.0*PI*t.y);return 1.0+0.45*pattern*(1.0-smoothstep(0.15,0.4,w));}fn wall_color(q:vec2<f32>)->vec3<f32>{let aspect=g.css.x/g.css.y;let c=(q/g.css-vec2<f32>(0.5)-0.3*normalize(g.light.xy))*vec2<f32>(aspect,1.0);let pool=0.42+0.9*exp(-dot(c,c)*0.9);let r=mat2x2<f32>(0.8,0.6,-0.6,0.8)*q;let grain=1.0+0.10*(vnoise(r*0.011)-0.5)+0.07*(vnoise(r*0.047+31.0)-0.5)+0.04*(vnoise(r*0.31+7.0)-0.5);return g.backdrop*pool*grain;}struct FullOut{@builtin(position)position:vec4<f32>,@location(0)uv:vec2<f32>,}@vertex fn vs_full(@builtin(vertex_index)i:u32)->FullOut{var p=array<vec2<f32>,3>(vec2<f32>(-1.0,-1.0),vec2<f32>(3.0,-1.0),vec2<f32>(-1.0,3.0));var o:FullOut;o.position=vec4<f32>(p[i],1.0,1.0);o.uv=vec2<f32>((p[i].x+1.0)*0.5,(1.0-p[i].y)*0.5);return o;}@fragment fn fs_flat(v:FullOut)->@location(0)vec4<f32>{let c=textureSampleLevel(page,samp,v.uv,0.0);let src=c.rgb*c.a*g.ready;if(g.fade<=0.0){return vec4<f32>(src,1.0);}let col=mix(to_linear(src),wall_color(v.uv*g.css),g.fade);return vec4<f32>(clamp(to_srgb(col)+vec3<f32>((ign(v.position.xy)-0.5)/255.0),vec3<f32>(0.0),vec3<f32>(1.0)),1.0);}@fragment fn fs_wall(v:FullOut)->@location(0)vec4<f32>{let q=v.uv*g.css;let uv=shadow_uv(q,0.0);let wide=textureSampleLevel(shadow_wide,samp,uv,0.0).rg;let near=textureSampleLevel(shadow_near,samp,uv,0.0).rg;let closeness=1.0-smoothstep(0.1,0.6,near.x*HEIGHT_SCALE/max(-g.wall,1.0));let lit=mix(chebyshev(wide,0.0,0.0),chebyshev(near,0.0,0.0),closeness);let cover=smoothstep(0.0,1.0,wide.x*HEIGHT_SCALE/max(-g.wall,1.0));let light=ROOM*(1.0-0.45*g.shade*cover)+(1.0-ROOM)*mix(1.0,lit,g.shade);let col=wall_color(q)*light;return vec4<f32>(clamp(to_srgb(col)+vec3<f32>((ign(v.position.xy)-0.5)/255.0),vec3<f32>(0.0),vec3<f32>(1.0)),1.0);}@fragment fn fs_blur(v:FullOut)->@location(0)vec4<f32>{var sum=textureSampleLevel(blur_source,samp,v.uv,0.0)*0.2270270270;sum=sum+(textureSampleLevel(blur_source,samp,v.uv+g.blur*1.3846153846,0.0)+textureSampleLevel(blur_source,samp,v.uv-g.blur*1.3846153846,0.0))*0.3162162162;sum=sum+(textureSampleLevel(blur_source,samp,v.uv+g.blur*3.2307692308,0.0)+textureSampleLevel(blur_source,samp,v.uv-g.blur*3.2307692308,0.0))*0.0702702703;return sum;}struct ShadowOut{@builtin(position)position:vec4<f32>,@location(0)height:f32,}@vertex fn vs_shadow(@builtin(vertex_index)vertex:u32,@builtin(instance_index)strip:u32)->ShadowOut{let at=strip_vertex(vertex,strip);let p=surface_at(at.x,at.y).p;let h=p.z-g.wall;let uv=shadow_uv(p.xy,h);var o:ShadowOut;o.position=vec4<f32>(uv.x*2.0-1.0,1.0-uv.y*2.0,0.5,1.0);o.height=h/HEIGHT_SCALE;return o;}@fragment fn fs_shadow(v:ShadowOut)->@location(0)vec4<f32>{let h=max(v.height,0.0);return vec4<f32>(h,h*h,0.0,1.0);}struct ClothOut{@builtin(position)position:vec4<f32>,@location(0)uv:vec2<f32>,@location(1)world:vec3<f32>,@location(2)normal:vec3<f32>,@location(3)curvature:f32,}@vertex fn vs_cloth(@builtin(vertex_index)vertex:u32,@builtin(instance_index)strip:u32)->ClothOut{let at=strip_vertex(vertex,strip);let s=surface_at(at.x,at.y);let n=normalize(cross(s.ds,s.dt));let E=dot(s.ds,s.ds);let F=dot(s.ds,s.dt);let G=dot(s.dt,s.dt);let L=dot(s.dss,n);let M=dot(s.dst,n);let N=dot(s.dtt,n);var o:ClothOut;o.position=to_clip(s.p);o.uv=vec2<f32>(f32(at.x),f32(at.y))/(g.grid*f32(SUB));o.world=s.p;o.normal=n;o.curvature=(E*N-2.0*F*M+G*L)/max(2.0*(E*G-F*F),1e-6);return o;}@fragment fn fs_cloth(v:ClothOut,@builtin(front_facing)facing:bool)->@location(0)vec4<f32>{let albedo=page_color(v.uv)*g.ready;let printed=normalize(v.normal);let eye=vec3<f32>(g.css*0.5,g.camera);let view=normalize(eye-v.world);let n=select(-printed,printed,facing);let h=v.world.z-g.wall;let moments=textureSampleLevel(shadow_near,samp,shadow_uv(v.world.xy,h),0.0).rg;let lit=mix(1.0,chebyshev(moments,h,5.0),g.shade);let concave=max(select(-v.curvature,v.curvature,facing),0.0);let open=1.0-0.6*g.shade*(1.0-exp(-concave*55.0));let rest_n=vec3<f32>(0.0,0.0,1.0);let rest_view=normalize(eye-vec3<f32>(v.uv*g.css,0.0));let level=ROOM*room_light(rest_n)+(1.0-ROOM)*wrap_light(g.light.z);let lamp=wrap_light(dot(n,g.light))*lit;let room=room_light(n)*open;let tint=mix(vec3<f32>(1.0),albedo/max(max(albedo.r,max(albedo.g,albedo.b)),0.05),0.25)*weave(v.uv);let gloss=3.4*g.sheen;var col:vec3<f32>;var changed:f32;if(facing){let light=(ROOM*room+(1.0-ROOM)*lamp)/level;let sheen=sheen_lobe(n,view,g.light)*lit-sheen_lobe(rest_n,rest_view,g.light);let rim=pow(1.0-max(dot(n,view),0.0),4.0)*room-pow(1.0-rest_view.z,4.0)*room_light(rest_n);let gain=(albedo+vec3<f32>(FABRIC))*max(light-1.0,0.0)+tint*gloss*max(sheen+0.04*rim,0.0);let room_left=max(vec3<f32>(1.0)-albedo,vec3<f32>(1e-3));let loss=(albedo+vec3<f32>(FABRIC))*min(light-1.0,0.0)+tint*gloss*min(sheen+0.04*rim,0.0);col=albedo+room_left*(vec3<f32>(1.0)-exp(-gain/room_left))+loss;changed=clamp(abs(light-1.0)*40.0+abs(sheen)*40.0+abs(rim)*10.0,0.0,1.0);}else{let back=mix(g.linen,albedo,g.through);let through=wrap_light(dot(printed,g.light))*lit*TRANSMIT;let light=(ROOM*room*0.75+(1.0-ROOM)*(lamp+through))/level;let sheen=sheen_lobe(n,view,g.light)*lit;col=back*light+tint*gloss*0.6*sheen*dot(g.linen,vec3<f32>(1.0));changed=1.0;}return vec4<f32>(clamp(to_srgb(col)+vec3<f32>((ign(v.position.xy)-0.5)/255.0*changed),vec3<f32>(0.0),vec3<f32>(1.0)),1.0);}\n" };
async function wgsl(file) {
  if (!Object.hasOwn(files, file)) throw new Error("cloth: no " + file + " in the plugin folder");
  return files[file];
}

// plugins/_lib/number.js
function clampNum(v, lo, hi, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
}

// plugins/_lib/ui.js
function injectStyle(doc, name, css) {
  if (doc.querySelector(`style[data-hic-effect-style="${name}"]`)) return;
  const style = doc.createElement("style");
  style.dataset.hicEffectStyle = name;
  style.textContent = css;
  (doc.head || doc.documentElement).append(style);
}

// plugins/_lib/pointer.js
function pointerIn(context, canvas, clientX, clientY) {
  const r = canvas.getBoundingClientRect();
  const p = { x: clientX - r.left - canvas.clientLeft, y: clientY - r.top - canvas.clientTop };
  return typeof context.localPoint === "function" && Number.isFinite(p.x) && Number.isFinite(p.y) ? context.localPoint(p) : p;
}

// plugins/cloth/sim.js
var STEP_HZ = 480;
var STEP_S = 1 / STEP_HZ;
var STEP_MS = 1e3 / STEP_HZ;
var MAX_STEPS_PER_FRAME = 60;
var CELLS = 1040;
var MIN_SIDE = 12;
var MAX_SIDE = 72;
var GRAVITY = 13;
var WALL_GAP = 0.085;
var WALL_FRICTION = 0.25;
var SHEAR = 60;
var SQUASH = 0.25;
var CORNER_SLACK = 0.02;
var PIN_TAU = 0.11;
var GRAB_OMEGA = 250;
var GRAB_MAX_G = 120;
var GRAB_LEAN = 0.2;
var GRAB_REACH_PX = 0.25;
var GRAB_SIGMA = 0.85;
var GRAB_REACH = 2.2;
var SLEEP_SPEED = 3;
var SLEEP_S = 0.2;
var ASSIST_PX = 0.4;
var ASSIST_SPEED = 20;
var ASSIST_TAU = 0.045;
var SNAP_PX = 0.012;
var STICK_SPEED = 14;
var STICK = 0.9;
var DEPTH_SHARE = 0.4;
var SELF_GAP = 1;
var SELF_LINK = 0.6;
function gridOf(width, height) {
  const side = (v) => Math.min(MAX_SIDE, Math.max(MIN_SIDE, Math.round(v)));
  const cols = side(Math.sqrt(CELLS * Math.max(1, width) / Math.max(1, height)));
  return { cols, rows: side(CELLS / cols) };
}
function createCloth(width, height) {
  const { cols, rows } = gridOf(width, height);
  const nx = cols + 1, ny = rows + 1, n = nx * ny;
  const lx = width / cols, ly = height / rows;
  const rest = new Float64Array(3 * n);
  for (let j = 0; j < ny; j += 1) for (let i = 0; i < nx; i += 1) {
    const k = 3 * (j * nx + i);
    rest[k] = i * lx;
    rest[k + 1] = j * ly;
  }
  const a = [];
  const b = [];
  const len = [];
  const link = (i0, j0, i1, j1) => {
    a.push(j0 * nx + i0);
    b.push(j1 * nx + i1);
    len.push(Math.hypot((i1 - i0) * lx, (j1 - j0) * ly));
  };
  for (let j = 0; j < rows; j += 1) for (let i = 0; i < nx; i += 1) link(i, j, i, j + 1);
  for (let j = 0; j < ny; j += 1) for (let i = 0; i < cols; i += 1) link(i, j, i + 1, j);
  const weave = a.length;
  for (let j = 0; j < rows; j += 1) for (let i = 0; i < cols; i += 1) {
    link(i, j, i + 1, j + 1);
    link(i + 1, j, i, j + 1);
  }
  const shear = a.length;
  for (let j = 0; j < rows - 1; j += 1) for (let i = 0; i < nx; i += 1) link(i, j, i, j + 2);
  for (let j = 0; j < ny; j += 1) for (let i = 0; i < cols - 1; i += 1) link(i, j, i + 2, j);
  const reach = Math.ceil(GRAB_REACH) * 2 + 2;
  let buckets = 1024;
  while (buckets < 2 * n) buckets *= 2;
  const col = new Int32Array(n), row = new Int32Array(n);
  for (let k = 0; k < n; k += 1) {
    col[k] = k % nx;
    row[k] = (k - col[k]) / nx;
  }
  const c = {
    width,
    height,
    cols,
    rows,
    nx,
    ny,
    n,
    lx,
    ly,
    x: rest.slice(),
    p: rest.slice(),
    v: new Float64Array(3 * n),
    rest,
    w: new Float64Array(n).fill(1),
    pinAt: rest.slice(),
    nrm: new Float64Array(3 * n),
    pins: "none",
    links: { a: Int32Array.from(a), b: Int32Array.from(b), len: Float64Array.from(len), weave, shear, count: a.length },
    tethers: { pin: new Int32Array(2 * n).fill(-1), len: new Float64Array(2 * n), per: 0 },
    gravity: GRAVITY * height,
    wall: -WALL_GAP * Math.min(width, height),
    dragN: 3.5,
    dragT: 3.7,
    bend: 2100,
    wind: 0,
    gusts: [],
    grab: { idx: new Int32Array(reach * reach), wt: new Float64Array(reach * reach), count: 0, sum: 0, x: 0, y: 0, z: 0, ox: 0, oy: 0, oz: 0, on: false },
    peel: null,
    lower: null,
    time: 0,
    quiet: 0,
    asleep: true,
    flat: true,
    speed: 0,
    away: 0,
    self: { gap: SELF_GAP * Math.max(lx, ly), calm: 0.5 * Math.min((1 - SELF_LINK) * Math.min(lx, ly), Math.hypot(lx, ly) - SELF_GAP * Math.max(lx, ly)), on: true, col, row, mask: buckets - 1, cell: new Int32Array(n), start: new Int32Array(buckets + 1), next: new Int32Array(buckets), order: new Int32Array(n), seen: new Int32Array(n), at: new Int32Array(2 * n) }
  };
  for (let k = 0; k < n; k += 1) c.nrm[3 * k + 2] = 1;
  setPins(c, "top");
  layFlat(c);
  return c;
}
function setPins(c, pins) {
  const { nx, n, tethers } = c;
  c.pins = pins;
  c.peel = null;
  c.lower = null;
  c.w.fill(1);
  tethers.pin.fill(-1);
  tethers.per = pins === "top" ? 1 : pins === "corners" ? 2 : 0;
  if (pins === "top") {
    for (let i = 0; i < nx; i += 1) {
      c.w[i] = 0;
      c.pinAt[3 * i] = c.rest[3 * i];
      c.pinAt[3 * i + 1] = 0;
      c.pinAt[3 * i + 2] = 0;
    }
    for (let k = nx; k < n; k += 1) {
      tethers.pin[k] = k % nx;
      tethers.len[k] = c.rest[3 * k + 1];
    }
  } else if (pins === "corners") {
    const left = 0, right = nx - 1;
    c.w[left] = 0;
    c.w[right] = 0;
    c.pinAt[0] = CORNER_SLACK * c.width;
    c.pinAt[1] = 0;
    c.pinAt[2] = 0;
    c.pinAt[3 * right] = (1 - CORNER_SLACK) * c.width;
    c.pinAt[3 * right + 1] = 0;
    c.pinAt[3 * right + 2] = 0;
    for (let k = 0; k < n; k += 1) {
      if (k === left || k === right) continue;
      const x = c.rest[3 * k], y = c.rest[3 * k + 1];
      tethers.pin[2 * k] = left;
      tethers.len[2 * k] = Math.hypot(x, y);
      tethers.pin[2 * k + 1] = right;
      tethers.len[2 * k + 1] = Math.hypot(c.width - x, y);
      c.v[3 * k + 2] += 0.03 * c.height * Math.sin(12.9898 * k + 4.1) * Math.sin(0.37 * k);
    }
  }
  wake(c);
}
function wake(c) {
  c.asleep = false;
  c.flat = false;
  c.quiet = 0;
}
function layFlat(c) {
  c.x.set(c.rest);
  c.p.set(c.rest);
  c.v.fill(0);
  c.grab.on = false;
  c.gusts.length = 0;
  c.asleep = true;
  c.flat = true;
  c.quiet = 0;
  c.speed = 0;
  c.away = 0;
}
function push(c, s, t, radius, dx, dy, dz) {
  const { nx, ny, lx, ly, v, w } = c;
  const ri = Math.ceil(2.6 * radius / lx), rj = Math.ceil(2.6 * radius / ly);
  const i0 = Math.max(0, Math.floor(s) - ri), i1 = Math.min(nx - 1, Math.ceil(s) + ri);
  const j0 = Math.max(0, Math.floor(t) - rj), j1 = Math.min(ny - 1, Math.ceil(t) + rj);
  const k2 = 1 / (2 * radius * radius);
  for (let j = j0; j <= j1; j += 1) {
    for (let i = i0; i <= i1; i += 1) {
      const k = j * nx + i;
      if (w[k] === 0) continue;
      const g = Math.exp(-(((i - s) * lx) ** 2 + ((j - t) * ly) ** 2) * k2);
      v[3 * k] += dx * g;
      v[3 * k + 1] += dy * g;
      v[3 * k + 2] += dz * g;
    }
  }
  wake(c);
}
function take(c, s, t, x, y, z) {
  const { nx, ny, grab } = c;
  const r = Math.ceil(GRAB_REACH);
  let count = 0, sum = 0;
  for (let j = Math.max(0, Math.floor(t) - r); j <= Math.min(ny - 1, Math.ceil(t) + r); j += 1) {
    for (let i = Math.max(0, Math.floor(s) - r); i <= Math.min(nx - 1, Math.ceil(s) + r); i += 1) {
      const d2 = (i - s) ** 2 + (j - t) ** 2;
      if (d2 > GRAB_REACH * GRAB_REACH || c.w[j * nx + i] === 0 || count >= grab.idx.length) continue;
      const g = Math.exp(-d2 / (2 * GRAB_SIGMA * GRAB_SIGMA));
      grab.idx[count] = j * nx + i;
      grab.wt[count] = g;
      sum += g;
      count += 1;
    }
  }
  grab.count = count;
  grab.sum = sum;
  grab.on = count > 0;
  grab.x = x;
  grab.y = y;
  grab.z = z;
  grab.ox = 0;
  grab.oy = 0;
  grab.oz = 0;
  wake(c);
}
function holdAt(c, x, y, z) {
  c.grab.x = x;
  c.grab.y = y;
  c.grab.z = z;
  if (c.grab.on) wake(c);
}
function letGo(c) {
  if (c.grab.on) wake(c);
  c.grab.on = false;
}
function heldPoint(c, out) {
  const { grab, x } = c;
  let px = 0, py = 0, pz = 0;
  for (let m = 0; m < grab.count; m += 1) {
    const k = 3 * grab.idx[m], g = grab.wt[m];
    px += g * x[k];
    py += g * x[k + 1];
    pz += g * x[k + 2];
  }
  const inv = grab.sum > 0 ? 1 / grab.sum : 0;
  out[0] = px * inv;
  out[1] = py * inv;
  out[2] = pz * inv;
  return out;
}
function gust(c, t0, dx, dy, strength) {
  const l = Math.hypot(dx, dy);
  c.gusts.push({ t0, dx: l > 1e-9 ? dx / l : 0, dy: l > 1e-9 ? dy / l : 0, strength });
  wake(c);
}
var GUST_SPEED = 2.2;
var GUST_LENGTH = 0.4;
var GUST_WIND = 1.2;
var BREEZE_WIND = 1.7;
var gustSeconds = (g) => g.dx === 0 && g.dy === 0 ? 0.55 : (1 + 2 * GUST_LENGTH) / GUST_SPEED;
var wind3 = [0, 0, 0];
function windAt(c, x, y, t) {
  let wx = 0, wy = 0, wz = 0;
  const H = c.height, diag = Math.hypot(c.width, c.height);
  if (c.wind > 0) {
    const u = c.wind * BREEZE_WIND * H, kx = 2 * Math.PI / diag;
    const a = Math.sin(kx * (1.1 * x + 0.35 * y) - 2.3 * t), b = Math.sin(kx * (2.3 * x - 0.6 * y) - 3.7 * t + 1.3), s = Math.sin(0.83 * t + 0.4);
    wz += u * (0.34 + 0.3 * s + 0.26 * a + 0.16 * b);
    wx += u * (0.3 + 0.12 * a);
    wy += u * 0.05 * b;
  }
  for (let m = 0; m < c.gusts.length; m += 1) {
    const g = c.gusts[m];
    let e;
    if (g.dx === 0 && g.dy === 0) {
      const k = (t - g.t0) / 0.55;
      e = k > 0 && k < 1 ? Math.sin(Math.PI * k) ** 2 : 0;
    } else {
      const along = x * g.dx + y * g.dy - Math.min(0, g.dx * c.width) - Math.min(0, g.dy * c.height);
      const k = ((t - g.t0) * GUST_SPEED * diag - along) / (2 * GUST_LENGTH * diag);
      e = k > 0 && k < 1 ? Math.sin(Math.PI * k) ** 2 : 0;
    }
    if (e === 0) continue;
    const eddy = 1 + 0.5 * Math.sin(6.3 * (1.7 * x + 0.6 * y) / diag + 5 * t) + 0.32 * Math.sin(6.3 * (3.1 * x - 1.3 * y) / diag - 7.3 * t + 1.7);
    const u = g.strength * GUST_WIND * H * e * eddy * (0.55 + 0.9 * (y / H));
    wz += u;
    wx += 0.5 * u * g.dx;
    wy += 0.5 * u * g.dy;
  }
  wind3[0] = wx;
  wind3[1] = wy;
  wind3[2] = wz;
}
function normals(c) {
  const { nx, ny, x, nrm } = c;
  for (let j = 0; j < ny; j += 1) {
    const ju = (j > 0 ? j - 1 : j) * nx, jd = (j < ny - 1 ? j + 1 : j) * nx, row = j * nx;
    for (let i = 0; i < nx; i += 1) {
      const l = 3 * (row + (i > 0 ? i - 1 : i)), r = 3 * (row + (i < nx - 1 ? i + 1 : i)), u = 3 * (ju + i), d = 3 * (jd + i);
      const ax = x[r] - x[l], ay = x[r + 1] - x[l + 1], az = x[r + 2] - x[l + 2];
      const bx = x[d] - x[u], by = x[d + 1] - x[u + 1], bz = x[d + 2] - x[u + 2];
      const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
      const inv = 1 / Math.sqrt(cx * cx + cy * cy + cz * cz + 1e-18);
      const k = 3 * (row + i);
      nrm[k] = cx * inv;
      nrm[k + 1] = cy * inv;
      nrm[k + 2] = cz * inv;
    }
  }
}
function solve(x, w, a, b, len, k0, k1, soft) {
  for (let k = k0; k < k1; k += 1) {
    const i = a[k], j = b[k], i3 = 3 * i, j3 = 3 * j;
    const wi = w[i], wj = w[j], ws = wi + wj;
    if (ws === 0) continue;
    const dx = x[j3] - x[i3], dy = x[j3 + 1] - x[i3 + 1], dz = x[j3 + 2] - x[i3 + 2];
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d < 1e-9) continue;
    const s = (d - len[k]) / (d * (ws + soft));
    const si = wi * s, sj = wj * s;
    x[i3] += si * dx;
    x[i3 + 1] += si * dy;
    x[i3 + 2] += si * dz;
    x[j3] -= sj * dx;
    x[j3 + 1] -= sj * dy;
    x[j3 + 2] -= sj * dz;
  }
}
var TX = new Float64Array(MAX_SIDE);
var TY = new Float64Array(MAX_SIDE);
var TZ = new Float64Array(MAX_SIDE);
var TD = new Float64Array(MAX_SIDE);
var TE = new Float64Array(MAX_SIDE);
var TR = new Float64Array(MAX_SIDE);
function thread(x, w, first, stride, links, len) {
  let free = 0;
  for (let k = 0, i = first; k < links; k += 1, i += stride) {
    const a = 3 * i, b = a + 3 * stride;
    const dx = x[b] - x[a], dy = x[b + 1] - x[a + 1], dz = x[b + 2] - x[a + 2];
    const l = Math.sqrt(dx * dx + dy * dy + dz * dz), inv = l > 1e-9 ? 1 / l : 0;
    TX[k] = dx * inv;
    TY[k] = dy * inv;
    TZ[k] = dz * inv;
    TR[k] = len - l;
    free += w[i] + w[i + stride];
  }
  if (free === 0) return;
  for (let k = 0, i = first; k < links; k += 1, i += stride) {
    const wb = w[i + stride];
    TD[k] = w[i] + wb;
    if (TD[k] === 0) {
      TD[k] = 1;
      TR[k] = 0;
    }
    TE[k] = k < links - 1 ? -wb * (TX[k] * TX[k + 1] + TY[k] * TY[k + 1] + TZ[k] * TZ[k + 1]) : 0;
  }
  for (let k = 1; k < links; k += 1) {
    const f = TE[k - 1] / TD[k - 1];
    TD[k] -= f * TE[k - 1];
    TR[k] -= f * TR[k - 1];
  }
  TR[links - 1] /= TD[links - 1];
  for (let k = links - 2; k >= 0; k -= 1) TR[k] = (TR[k] - TE[k] * TR[k + 1]) / TD[k];
  for (let k = 0; k < links; k += 1) if (TR[k] > 0) TR[k] *= SQUASH;
  let px = 0, py = 0, pz = 0;
  for (let k = 0, i = first; k <= links; k += 1, i += stride) {
    const m = k < links ? TR[k] : 0, qx = m * TX[k], qy = m * TY[k], qz = m * TZ[k], wi = w[i], a = 3 * i;
    if (k < links) {
      x[a] += wi * (px - qx);
      x[a + 1] += wi * (py - qy);
      x[a + 2] += wi * (pz - qz);
      px = qx;
      py = qy;
      pz = qz;
    } else {
      x[a] += wi * px;
      x[a + 1] += wi * py;
      x[a + 2] += wi * pz;
    }
  }
}
function flatten(x, w, a, b, k0, k1, soft) {
  for (let k = k0; k < k1; k += 1) {
    const i = a[k], j = b[k], m = i + j >> 1, i3 = 3 * i, j3 = 3 * j, m3 = 3 * m;
    const wi = w[i], wj = w[j], wm = w[m], ws = wi + wj + 4 * wm;
    if (ws === 0) continue;
    const s = 1 / (ws + soft), si = wi * s, sj = wj * s, sm = 2 * wm * s;
    const cx = x[i3] + x[j3] - 2 * x[m3], cy = x[i3 + 1] + x[j3 + 1] - 2 * x[m3 + 1], cz = x[i3 + 2] + x[j3 + 2] - 2 * x[m3 + 2];
    x[i3] -= si * cx;
    x[i3 + 1] -= si * cy;
    x[i3 + 2] -= si * cz;
    x[j3] -= sj * cx;
    x[j3 + 1] -= sj * cy;
    x[j3 + 2] -= sj * cz;
    x[m3] += sm * cx;
    x[m3 + 1] += sm * cy;
    x[m3 + 2] += sm * cz;
  }
}
var bucket = (i, j) => Math.imul(i, 73856093) ^ Math.imul(j, 19349663);
var AHEAD = Int32Array.from([0, 0, 1, 0, -1, 1, 0, 1, 1, 1]);
function collide(c) {
  const { x, w, n, self } = c;
  const { gap, col, row, mask, cell, start, next, order, seen, at } = self;
  const inv = 1 / gap, gap2 = gap * gap, across = SELF_LINK * c.lx, down = SELF_LINK * c.ly;
  start.fill(0);
  for (let k = 0, k3 = 0; k < n; k += 1, k3 += 3) {
    const i = Math.floor(x[k3] * inv), j = Math.floor(x[k3 + 1] * inv);
    at[2 * k] = i;
    at[2 * k + 1] = j;
    const b = bucket(i, j) & mask;
    cell[k] = b;
    start[b + 1] += 1;
  }
  for (let b = 0; b <= mask; b += 1) {
    start[b + 1] += start[b];
    next[b] = start[b];
  }
  for (let k = 0; k < n; k += 1) {
    order[next[cell[k]]] = k;
    next[cell[k]] += 1;
  }
  seen.fill(-1);
  for (let k = 0, k3 = 0; k < n; k += 1, k3 += 3) {
    const i = at[2 * k], j = at[2 * k + 1], ck = col[k], rk = row[k], wk = w[k];
    for (let a = 0; a < AHEAD.length; a += 2) {
      const own = a === 0, b = own ? cell[k] : bucket(i + AHEAD[a], j + AHEAD[a + 1]) & mask;
      for (let o = start[b], end = start[b + 1]; o < end; o += 1) {
        const m = order[o];
        if (own && m <= k || m === k || seen[m] === k) continue;
        seen[m] = k;
        const m3 = 3 * m, dx = x[m3] - x[k3], dy = x[m3 + 1] - x[k3 + 1], dz = x[m3 + 2] - x[k3 + 2];
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= gap2 || d2 < 1e-12) continue;
        const ws = wk + w[m], link = Math.abs(col[m] - ck) + Math.abs(row[m] - rk) === 1, least = !link ? gap : row[m] === rk ? across : down;
        if (ws === 0 || d2 >= least * least) continue;
        const d = Math.sqrt(d2), s = (least - d) / (d * ws), sk = wk * s, sm = w[m] * s;
        x[k3] -= sk * dx;
        x[k3 + 1] -= sk * dy;
        x[k3 + 2] -= sk * dz;
        x[m3] += sm * dx;
        x[m3 + 1] += sm * dy;
        x[m3 + 2] += sm * dz;
      }
    }
  }
}
function step(c) {
  if (c.asleep) return;
  const h = STEP_S;
  const { n, nx, x, p, v, w, nrm, rest, pinAt, grab, links, tethers } = c;
  const t = c.time;
  if (c.peel) {
    const upto = Math.min(nx, Math.floor((t - c.peel.t0) / c.peel.seconds * nx) + 1);
    for (let i = c.peel.done; i < upto; i += 1) {
      w[i] = 1;
      for (let k = i; k < n; k += nx) tethers.pin[k] = -1;
    }
    c.peel.done = Math.max(c.peel.done, upto);
    if (upto >= nx) {
      c.pins = "none";
      tethers.per = 0;
      c.peel = null;
    }
  }
  if (c.lower) {
    const k = Math.min(1, (t + h - c.lower.t0) / c.lower.seconds), e = k * k * (3 - 2 * k), { from, to } = c.lower;
    for (let i = 0; i < nx; i += 1) {
      if (w[i] !== 0) continue;
      const i3 = 3 * i;
      pinAt[i3] = from[i3] + (to[i3] - from[i3]) * e;
      pinAt[i3 + 1] = from[i3 + 1] + (to[i3 + 1] - from[i3 + 1]) * e;
      pinAt[i3 + 2] = from[i3 + 2] + (to[i3 + 2] - from[i3 + 2]) * e;
      x[i3] = pinAt[i3];
      x[i3 + 1] = pinAt[i3 + 1];
      x[i3 + 2] = pinAt[i3 + 2];
    }
    if (k >= 1) c.lower = null;
  }
  normals(c);
  const windy = c.wind > 0 || c.gusts.length > 0;
  const g = c.gravity * h, cn = c.dragN * h, ct = c.dragT * h;
  for (let k = 0, k3 = 0; k < n; k += 1, k3 += 3) {
    if (w[k] === 0) continue;
    let ux = -v[k3], uy = -v[k3 + 1], uz = -v[k3 + 2];
    if (windy) {
      windAt(c, rest[k3], rest[k3 + 1], t);
      ux += wind3[0];
      uy += wind3[1];
      uz += wind3[2];
    }
    const un = (ux * nrm[k3] + uy * nrm[k3 + 1] + uz * nrm[k3 + 2]) * cn;
    v[k3] += un * nrm[k3] + ct * ux;
    v[k3 + 1] += un * nrm[k3 + 1] + ct * uy + g;
    v[k3 + 2] += un * nrm[k3 + 2] + ct * uz;
  }
  if (grab.on) {
    let px = 0, py = 0, pz = 0, qx = 0, qy = 0, qz = 0;
    for (let m = 0; m < grab.count; m += 1) {
      const k = 3 * grab.idx[m], gw = grab.wt[m];
      px += gw * x[k];
      py += gw * x[k + 1];
      pz += gw * x[k + 2];
      qx += gw * v[k];
      qy += gw * v[k + 1];
      qz += gw * v[k + 2];
    }
    const inv = 1 / grab.sum, om = GRAB_OMEGA, den = 1 + 2 * om * h + om * om * h * h;
    const ex = grab.x - px * inv, ey = grab.y - py * inv, ez = grab.z - pz * inv, lean = h / GRAB_LEAN, far2 = GRAB_REACH_PX * c.height;
    grab.ox += ex * lean;
    grab.oy += ey * lean;
    grab.oz += ez * lean;
    const ol = Math.hypot(grab.ox, grab.oy, grab.oz);
    if (ol > far2) {
      const k = far2 / ol;
      grab.ox *= k;
      grab.oy *= k;
      grab.oz *= k;
    }
    let ax = (om * om * (ex + grab.ox) - 2 * om * qx * inv) / den;
    let ay = (om * om * (ey + grab.oy) - 2 * om * qy * inv) / den;
    let az = (om * om * (ez + grab.oz) - 2 * om * qz * inv) / den;
    const al = Math.hypot(ax, ay, az), most = GRAB_MAX_G * c.gravity;
    if (al > most) {
      const s = most / al;
      ax *= s;
      ay *= s;
      az *= s;
    }
    for (let m = 0; m < grab.count; m += 1) {
      const k = 3 * grab.idx[m], gw = grab.wt[m] * h;
      v[k] += gw * ax;
      v[k + 1] += gw * ay;
      v[k + 2] += gw * az;
    }
  }
  const pinK = 1 - Math.exp(-h / PIN_TAU);
  for (let k = 0, k3 = 0; k < n; k += 1, k3 += 3) {
    p[k3] = x[k3];
    p[k3 + 1] = x[k3 + 1];
    p[k3 + 2] = x[k3 + 2];
    if (w[k] === 0) {
      const dx = pinAt[k3] - x[k3], dy = pinAt[k3 + 1] - x[k3 + 1], dz = pinAt[k3 + 2] - x[k3 + 2];
      if (dx * dx + dy * dy + dz * dz < 1e-10) {
        x[k3] = pinAt[k3];
        x[k3 + 1] = pinAt[k3 + 1];
        x[k3 + 2] = pinAt[k3 + 2];
      } else {
        x[k3] += pinK * dx;
        x[k3 + 1] += pinK * dy;
        x[k3 + 2] += pinK * dz;
      }
    } else {
      x[k3] += v[k3] * h;
      x[k3 + 1] += v[k3 + 1] * h;
      x[k3 + 2] += v[k3 + 2] * h;
    }
  }
  for (let i = 0; i < nx; i += 1) thread(x, w, i, nx, c.rows, c.ly);
  for (let j = 0; j < c.ny; j += 1) thread(x, w, j * nx, 1, c.cols, c.lx);
  solve(x, w, links.a, links.b, links.len, links.weave, links.shear, SHEAR);
  flatten(x, w, links.a, links.b, links.shear, links.count, c.bend);
  if (tethers.per === 1) {
    for (let k = nx; k < n; k += 1) {
      if (tethers.pin[k] < 0) continue;
      const k3 = 3 * k, q = 3 * tethers.pin[k];
      const dx = x[k3] - x[q], dy = x[k3 + 1] - x[q + 1], dz = x[k3 + 2] - x[q + 2];
      const d2 = dx * dx + dy * dy + dz * dz, L = tethers.len[k];
      if (d2 > L * L) {
        const s = L / Math.sqrt(d2);
        x[k3] = x[q] + dx * s;
        x[k3 + 1] = x[q + 1] + dy * s;
        x[k3 + 2] = x[q + 2] + dz * s;
      }
    }
  } else if (tethers.per === 2) {
    for (let m = 0; m < 2 * n; m += 1) {
      const pin = tethers.pin[m];
      if (pin < 0) continue;
      const k3 = 3 * (m >> 1), q = 3 * pin;
      const dx = x[k3] - x[q], dy = x[k3 + 1] - x[q + 1], dz = x[k3 + 2] - x[q + 2];
      const d2 = dx * dx + dy * dy + dz * dz, L = tethers.len[m];
      if (d2 > L * L) {
        const s = L / Math.sqrt(d2);
        x[k3] = x[q] + dx * s;
        x[k3 + 1] = x[q + 1] + dy * s;
        x[k3 + 2] = x[q + 2] + dz * s;
      }
    }
  }
  const wall = c.wall, keep = 1 - WALL_FRICTION, ih = 1 / h, sticky = c.pins === "corners" || c.grab.on;
  for (let k = 0, k3 = 0; k < n; k += 1, k3 += 3) {
    if (x[k3 + 2] < wall && w[k] !== 0) {
      x[k3 + 2] = wall;
      x[k3] = p[k3] + (x[k3] - p[k3]) * keep;
      x[k3 + 1] = p[k3 + 1] + (x[k3 + 1] - p[k3 + 1]) * keep;
    }
  }
  if (c.self.on && c.away / DEPTH_SHARE + c.speed * h > c.self.calm) collide(c);
  let fast = 0, far = 0;
  for (let k = 0, k3 = 0; k < n; k += 1, k3 += 3) {
    const vx = (x[k3] - p[k3]) * ih, vy = (x[k3 + 1] - p[k3 + 1]) * ih, vz = (x[k3 + 2] - p[k3 + 2]) * ih;
    const s2 = vx * vx + vy * vy + vz * vz;
    const hold = sticky && s2 < STICK_SPEED * STICK_SPEED ? STICK : 1;
    v[k3] = vx * hold;
    v[k3 + 1] = vy * hold;
    v[k3 + 2] = vz * hold;
    if (s2 > fast) fast = s2;
    const ex = x[k3] - rest[k3], ey = x[k3 + 1] - rest[k3 + 1], ez = (x[k3 + 2] - rest[k3 + 2]) * DEPTH_SHARE;
    const e2 = ex * ex + ey * ey + ez * ez;
    if (e2 > far) far = e2;
  }
  c.time = t + h;
  c.speed = Math.sqrt(fast);
  c.away = Math.sqrt(far);
  for (let m = c.gusts.length - 1; m >= 0; m -= 1) if (c.time > c.gusts[m].t0 + gustSeconds(c.gusts[m])) c.gusts.splice(m, 1);
  rest_(c);
}
function rest_(c) {
  if (c.wind > 0 || c.gusts.length > 0 || c.peel || c.lower) {
    c.quiet = 0;
    return;
  }
  const h = STEP_S, { x, p, v, rest, n } = c;
  if (c.pins === "top" && !c.grab.on) {
    if (c.away < ASSIST_PX && c.speed < ASSIST_SPEED) {
      if (c.away < SNAP_PX) {
        layFlat(c);
        return;
      }
      const k = 1 - Math.exp(-h / ASSIST_TAU);
      for (let i = 0; i < 3 * n; i += 1) {
        const d = (rest[i] - x[i]) * k;
        x[i] += d;
        p[i] += d;
        v[i] *= 1 - k;
      }
    }
    return;
  }
  if (c.pins === "none" && !c.grab.on) return;
  c.quiet = c.speed < SLEEP_SPEED ? c.quiet + h : 0;
  if (c.quiet >= SLEEP_S) {
    v.fill(0);
    p.set(x);
    c.asleep = true;
    c.speed = 0;
  }
}
function drop(c, seconds) {
  if (c.pins !== "top") {
    setPins(c, "none");
    return;
  }
  c.peel = { t0: c.time, seconds: Math.max(STEP_S, seconds), done: 0 };
  wake(c);
}
function hangFrom(c, y0, angle, pins, seconds) {
  const { n, x, p, v, rest, pinAt } = c;
  v.fill(0);
  setPins(c, pins);
  const ca = Math.cos(angle), sa = Math.sin(angle);
  for (let k3 = 0; k3 < 3 * n; k3 += 3) {
    x[k3] = rest[k3];
    x[k3 + 1] = y0 + rest[k3 + 1] * ca;
    x[k3 + 2] = rest[k3 + 1] * sa;
  }
  p.set(x);
  c.lower = { t0: c.time, seconds: Math.max(STEP_S, seconds), from: x.slice(0, 3 * c.nx), to: pinAt.slice(0, 3 * c.nx) };
  c.grab.on = false;
  c.gusts.length = 0;
  wake(c);
}
var lowerSeconds = (c, distance) => Math.sqrt(6 * Math.abs(distance) / (0.8 * c.gravity));

// plugins/cloth/surface.js
var SUB = 4;
var S = Object.freeze({ W: 0, H: 1, CAMERA: 2, COLS: 3, ROWS: 4, MODE: 5, SERIAL: 6 });
var HEAD = 8;
var FLAT = 0;
var CLOTH = 1;
var GONE = 2;
var CAMERA = 1.6;
var stateLength = (cols, rows) => HEAD + (cols + 3) * (rows + 3) * 4;
function weights(t, out, o = 0) {
  const t2 = t * t, t3 = t2 * t, u = 1 - t;
  out[o] = u * u * u / 6;
  out[o + 1] = (3 * t3 - 6 * t2 + 4) / 6;
  out[o + 2] = (-3 * t3 + 3 * t2 + 3 * t + 1) / 6;
  out[o + 3] = t3 / 6;
}
var TABLE = (() => {
  const w = new Float64Array(4 * (SUB + 1));
  for (let k = 0; k <= SUB; k += 1) weights(k / SUB, w, 4 * k);
  return w;
})();
function writeControlPoints(state, c, alpha) {
  const { x, p, nx, ny } = c;
  const pw = nx + 2, ph = ny + 2;
  for (let j = 0; j < ny; j += 1) {
    let o = HEAD + 4 * ((j + 1) * pw + 1), k = 3 * j * nx;
    for (let i = 0; i < nx; i += 1, o += 4, k += 3) {
      state[o] = p[k] + (x[k] - p[k]) * alpha;
      state[o + 1] = p[k + 1] + (x[k + 1] - p[k + 1]) * alpha;
      state[o + 2] = p[k + 2] + (x[k + 2] - p[k + 2]) * alpha;
    }
  }
  for (let j = 1; j <= ny; j += 1) {
    const l = HEAD + 4 * j * pw, r = l + 4 * (pw - 1);
    for (let a = 0; a < 3; a += 1) {
      state[l + a] = 2 * state[l + 4 + a] - state[l + 8 + a];
      state[r + a] = 2 * state[r - 4 + a] - state[r - 8 + a];
    }
  }
  const top = HEAD, bottom = HEAD + 4 * (ph - 1) * pw, row = 4 * pw;
  for (let o = 0; o < row; o += 1) {
    if ((o & 3) === 3) continue;
    state[top + o] = 2 * state[top + row + o] - state[top + 2 * row + o];
    state[bottom + o] = 2 * state[bottom - row + o] - state[bottom - 2 * row + o];
  }
}
var WX = new Float64Array(4);
var WY = new Float64Array(4);
var sights = /* @__PURE__ */ new WeakMap();
var stamps = 0;
function sightOf(state) {
  const cols = state[S.COLS], rows = state[S.ROWS];
  let g = sights.get(state);
  if (!g || g.cols !== cols || g.rows !== rows) {
    const vertices = (cols * SUB + 1) * (rows * SUB + 1);
    g = { serial: NaN, stamp: 0, cols, rows, at: new Float32Array(3 * vertices), seen: new Uint32Array(vertices), box: new Float32Array(4 * cols * rows) };
    sights.set(state, g);
  }
  if (g.serial === state[S.SERIAL]) return g;
  g.serial = state[S.SERIAL];
  g.stamp = stamps += 1;
  const W = state[S.W], H = state[S.H], D = state[S.CAMERA], cx = W / 2, cy = H / 2, pw = cols + 3, ph = rows + 3;
  const px = PROJ.length >= 2 * pw * ph ? PROJ : PROJ = new Float32Array(2 * pw * ph);
  for (let k = 0, o = HEAD; k < pw * ph; k += 1, o += 4) {
    const f = D / (D - state[o + 2]);
    px[2 * k] = cx + (state[o] - cx) * f;
    px[2 * k + 1] = cy + (state[o + 1] - cy) * f;
  }
  const box = g.box;
  for (let j = 0; j < rows; j += 1) {
    for (let i = 0; i < cols; i += 1) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let b = 0; b < 4; b += 1) {
        let k = 2 * ((j + b) * pw + i);
        for (let a = 0; a < 4; a += 1, k += 2) {
          const x = px[k], y = px[k + 1];
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
      const o = 4 * (j * cols + i);
      box[o] = x0;
      box[o + 1] = y0;
      box[o + 2] = x1;
      box[o + 3] = y1;
    }
  }
  return g;
}
var PROJ = new Float32Array(0);
function seeCell(state, g, ci, cj) {
  const { cols, rows, at, seen, stamp } = g;
  const W = state[S.W], H = state[S.H], D = state[S.CAMERA], cx = W / 2, cy = H / 2, pw = cols + 3, fw = cols * SUB + 1;
  for (let b = 0; b <= SUB; b += 1) {
    const gy = cj * SUB + b;
    for (let a = 0; a <= SUB; a += 1) {
      const gx = ci * SUB + a, v = gy * fw + gx;
      if (seen[v] === stamp) continue;
      seen[v] = stamp;
      const vi = Math.min(cols - 1, Math.floor(gx / SUB)), vj = Math.min(rows - 1, Math.floor(gy / SUB));
      const wx = 4 * (gx - vi * SUB), wy = 4 * (gy - vj * SUB);
      let x = 0, y = 0, z = 0;
      for (let n = 0; n < 4; n += 1) {
        let o = HEAD + 4 * ((vj + n) * pw + vi);
        const wn = TABLE[wy + n];
        for (let m = 0; m < 4; m += 1, o += 4) {
          const w = wn * TABLE[wx + m];
          x += w * state[o];
          y += w * state[o + 1];
          z += w * state[o + 2];
        }
      }
      const inv = 1 / (D - z), f = D * inv;
      at[3 * v] = cx + (x - cx) * f;
      at[3 * v + 1] = cy + (y - cy) * f;
      at[3 * v + 2] = inv;
    }
  }
}
function castCloth(state, px, py, hit) {
  const g = sightOf(state);
  const { cols, rows, at, box } = g;
  const fw = cols * SUB + 1, D = state[S.CAMERA];
  let best = 0, bu = 0, bv = 0, bfront = false;
  for (let cj = 0, c = 0; cj < rows; cj += 1) {
    for (let ci = 0; ci < cols; ci += 1, c += 4) {
      if (px < box[c] || px > box[c + 2] || py < box[c + 1] || py > box[c + 3]) continue;
      seeCell(state, g, ci, cj);
      for (let b = 0; b < SUB; b += 1) {
        const gy = cj * SUB + b;
        for (let a = 0; a < SUB; a += 1) {
          const gx = ci * SUB + a;
          const tl = 3 * (gy * fw + gx), tr = tl + 3, bl = tl + 3 * fw, br = bl + 3;
          const x1 = at[bl], y1 = at[bl + 1], x2 = at[tr], y2 = at[tr + 1];
          const xa = at[tl], ya = at[tl + 1], xb = at[br], yb = at[br + 1];
          if (px < xa && px < x1 && px < x2 && px < xb || px > xa && px > x1 && px > x2 && px > xb || py < ya && py < y1 && py < y2 && py < yb || py > ya && py > y1 && py > y2 && py > yb) continue;
          for (let half = 0; half < 2; half += 1) {
            const p0 = half === 0 ? tl : tr, p2 = half === 0 ? tr : br;
            const x0 = at[p0], y0 = at[p0 + 1], xc = at[p2], yc = at[p2 + 1];
            const e = (x1 - x0) * (yc - y0) - (xc - x0) * (y1 - y0);
            if (e === 0) continue;
            const w1 = ((px - x0) * (yc - y0) - (xc - x0) * (py - y0)) / e, w2 = ((x1 - x0) * (py - y0) - (px - x0) * (y1 - y0)) / e, w0 = 1 - w1 - w2;
            if (w0 < 0 || w1 < 0 || w2 < 0) continue;
            const i0 = w0 * at[p0 + 2], i1 = w1 * at[bl + 2], i2 = w2 * at[p2 + 2], inv = i0 + i1 + i2;
            if (inv <= best) continue;
            best = inv;
            bu = (i0 * (gx + half) + i1 * gx + i2 * (gx + 1)) / inv;
            bv = (i0 * gy + i1 * (gy + 1) + i2 * (gy + half)) / inv;
            bfront = e < 0;
          }
        }
      }
    }
  }
  if (best === 0) return false;
  hit.u = bu / (cols * SUB);
  hit.v = bv / (rows * SUB);
  hit.z = D - 1 / best;
  hit.front = bfront;
  return true;
}
var HIT = { u: 0, v: 0, z: 0, front: true };
function mapClothPoint(state, point) {
  const mode = state[S.MODE];
  if (mode === FLAT) return { x: point.x, y: point.y };
  if (mode === GONE) return NO_TARGET;
  const width = Math.max(1, point.width), height = Math.max(1, point.height);
  if (!castCloth(state, point.x * state[S.W] / width, point.y * state[S.H] / height, HIT) || !HIT.front) return NO_TARGET;
  return { x: HIT.u * width, y: HIT.v * height };
}

// plugins/cloth/index.js
var meta = Object.freeze({
  name: "cloth",
  title: "Cloth",
  description: "The live page printed on a sheet of fabric: it hangs from its top edge, takes a push, a pull or a gust, and settles; input is ray-cast through it.",
  defaults: Object.freeze({ weight: 0.5, wind: 0, pins: "top", sheen: 0.5 }),
  reducedMotion: "With reduced motion the cloth hangs flat and still: no push, pull, gust or breeze; drop and in crossfade; demo and gust resolve at once.",
  touch: "Drag the cloth sideways with a finger, or its lower edge any way; a vertical drag elsewhere scrolls the page. After Drop, tap the bare wall to hang it again."
});
var ACTIONS = Object.freeze(
  /** @type {const} */
  ["demo", "gust", "drop", "in"]
);
var PINS = Object.freeze(["top", "corners"]);
var UNIFORM_FLOATS = 28;
var U = Object.freeze({ RES: 0, CSS: 2, GRID: 4, CAMERA: 6, WALL: 7, LIGHT: 8, SHEEN: 11, READY: 12, THROUGH: 13, SHADE: 14, FADE: 15, BACKDROP: 16, MARGIN: 19, BLUR: 20, LINEN: 24 });
var LIGHT = Object.freeze((() => {
  const v = [-0.5, -0.68, 0.54];
  const l = Math.hypot(...v);
  return v.map((x) => x / l);
})());
var MAPPER_SLOTS = 4;
var SHADOW_PX = 3;
var SHADOW_MARGIN = 0.3;
var GRAB_SLOP = 6;
var TOUCH_SLOP = 8;
var HEM = 44;
var SIDEWAYS = 1.5;
var LIFT = 0.07;
var LIFT_TRAVEL = 70;
var HOVER_PUSH = 11;
var HOVER_STEP = 48;
var HOVER_RADIUS = 0.075;
var POKE = 0.62;
var POKE_RADIUS = 0.06;
var DEMO_GUST = Object.freeze(
  /** @type {{direction: number, strength: number}} */
  { direction: 14, strength: 1.1 }
);
var PEEL_S = 0.32;
var RISE_FROM = 1.12;
var RISE_ANGLE = 0.42;
var FALL_LIMIT_S = 4;
var FADE_MS = 260;
var RELEASE_AFTER_MS = 5e3;
var REHEARSAL_STEPS = 40;
var DRAGGED = "input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=reset]):not([type=image]),textarea,select,[contenteditable]:not([contenteditable=false]),[draggable=true],video[controls],audio[controls]";
var HANGING = 0;
var DROPPING = 1;
var DROPPED = 2;
var RISING = 3;
function fabric(weight) {
  const k = Math.min(1, Math.max(0, weight));
  return { dragN: 5 - 3 * k, dragT: 4.4 - 1.4 * k, bend: 6e3 * (1 - k) ** 2 + 600, push: 1.3 - 0.55 * k };
}
function parseColor(hex, fallback) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex ?? ""));
  if (!m) return fallback;
  const h = m[1].length === 3 ? m[1].replace(/./g, "$&$&") : m[1];
  return [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
}
function gustDirection(degrees) {
  const a = degrees * Math.PI / 180;
  return { x: Math.cos(a), y: Math.sin(a) };
}
var mapperStates = /* @__PURE__ */ new WeakMap();
var stateOf = (mapper) => mapperStates.get(mapper);
var presentedBy = /* @__PURE__ */ new WeakMap();
var presentedState = (canvas) => presentedBy.get(canvas)?.() ?? null;
function makeMapper(state) {
  const mapper = (point) => mapClothPoint(state, point);
  mapper.captureGestureSnapshot = () => {
    const frozen = new Float32Array(state);
    const still = (point) => mapClothPoint(frozen, point);
    mapperStates.set(still, frozen);
    return still;
  };
  mapperStates.set(mapper, state);
  return mapper;
}
var uiSerial = 0;
var UI_CSS = `
    .hic-cloth-ui { display:grid; grid-template-columns:repeat(3, minmax(0, 1fr)); gap:4px 12px; align-items:end; }
    .hic-cloth-ui label { display:grid; grid-template-columns:1fr auto; gap:2px 6px; min-width:0; font-size:10px; font-weight:700; }
    .hic-cloth-ui output { color:light-dark(#7a4a00, #ffd9a8); font-variant-numeric:tabular-nums; }
    .hic-cloth-ui input[type=range] { grid-column:1 / -1; width:100%; height:22px; margin:0; accent-color:light-dark(#b35f00, #ffc27a); cursor:ew-resize; }
    .hic-cloth-ui select, .hic-cloth-ui button { grid-column:1 / -1; min-height:24px; font:inherit; font-size:11px; color:light-dark(#10202e, #effcff); background:light-dark(rgba(255,255,255,.75), rgba(1,10,23,.55)); border:1px solid light-dark(rgba(122,74,0,.35), rgba(255,214,170,.3)); border-radius:8px; padding:2px 8px; }
    .hic-cloth-ui button { cursor:pointer; font-weight:700; }
    [data-hic-cloth-cursor=grabbing], [data-hic-cloth-cursor=grabbing] * { cursor:grabbing !important; }
  `;
var SLIDERS = (
  /** @type {const} */
  [["weight", "Weight"], ["wind", "Wind"], ["sheen", "Sheen"]]
);
async function shaderModule(device, code, label) {
  const module = device.createShaderModule({ code, label });
  const info = await module.getCompilationInfo?.();
  const error = info?.messages?.find((m) => m.type === "error");
  if (error) throw new Error(`${label}:${error.lineNum}: ${error.message}`);
  return module;
}
var plugin = Object.freeze({
  type: "cloth",
  apiVersion: (
    /** @type {const} */
    2
  ),
  version: 1,
  actions: ACTIONS,
  // every pass that touches the destination only writes it as a colour attachment (directly, or as the MSAA resolve); nothing samples it
  outputCapabilities: Object.freeze({ directCanvasRenderAttachment: (
    /** @type {const} */
    true
  ) }),
  async create(context, initialOptions) {
    const { device, format, canvas, source } = context;
    const G = (
      /** @type {any} */
      globalThis
    );
    const SS = G.GPUShaderStage ?? { VERTEX: 1, FRAGMENT: 2 }, BU = G.GPUBufferUsage, TU = G.GPUTextureUsage ?? { COPY_DST: 2, TEXTURE_BINDING: 4, RENDER_ATTACHMENT: 16 };
    const module = await shaderModule(device, await wgsl("cloth.wgsl"), "cloth.wgsl");
    const uniformEntry = { binding: 0, visibility: SS.VERTEX | SS.FRAGMENT, buffer: { type: "uniform" } };
    const pointsEntry = { binding: 1, visibility: SS.VERTEX, texture: { sampleType: "unfilterable-float" } };
    const pageEntry = { binding: 2, visibility: SS.FRAGMENT, texture: { sampleType: "float" } };
    const samplerEntry = { binding: 3, visibility: SS.FRAGMENT, sampler: { type: "filtering" } };
    const mainLayout = device.createBindGroupLayout({ label: "hic-cloth", entries: [
      uniformEntry,
      pointsEntry,
      pageEntry,
      samplerEntry,
      { binding: 4, visibility: SS.FRAGMENT, texture: { sampleType: "float" } },
      { binding: 5, visibility: SS.FRAGMENT, texture: { sampleType: "float" } }
    ] });
    const flatLayout = device.createBindGroupLayout({ label: "hic-cloth-flat", entries: [uniformEntry, pageEntry, samplerEntry] });
    const shadowLayout = device.createBindGroupLayout({ label: "hic-cloth-shadow", entries: [uniformEntry, pointsEntry] });
    const blurLayout = device.createBindGroupLayout({ label: "hic-cloth-blur", entries: [uniformEntry, samplerEntry, { binding: 6, visibility: SS.FRAGMENT, texture: { sampleType: "float" } }] });
    const layoutOf = (l) => device.createPipelineLayout({ bindGroupLayouts: [l] });
    const make = (d) => device.createRenderPipelineAsync ? device.createRenderPipelineAsync(d) : device.createRenderPipeline(d);
    const strip = { topology: "triangle-strip", cullMode: "none" };
    const max = { operation: "max", srcFactor: "one", dstFactor: "one" };
    const msaa = { count: 4 };
    const [flatPipe, shadowPipe, blurPipe, clothPipe, wallPipe] = await Promise.all([
      make({ label: "hic-cloth-flat", layout: layoutOf(flatLayout), vertex: { module, entryPoint: "vs_full" }, fragment: { module, entryPoint: "fs_flat", targets: [{ format }] }, primitive: { topology: "triangle-list" } }),
      make({ label: "hic-cloth-shadow", layout: layoutOf(shadowLayout), vertex: { module, entryPoint: "vs_shadow" }, fragment: { module, entryPoint: "fs_shadow", targets: [{ format: "rg16float", blend: { color: max, alpha: max } }] }, primitive: strip }),
      make({ label: "hic-cloth-blur", layout: layoutOf(blurLayout), vertex: { module, entryPoint: "vs_full" }, fragment: { module, entryPoint: "fs_blur", targets: [{ format: "rg16float" }] }, primitive: { topology: "triangle-list" } }),
      make({
        label: "hic-cloth-sheet",
        layout: layoutOf(mainLayout),
        vertex: { module, entryPoint: "vs_cloth" },
        fragment: { module, entryPoint: "fs_cloth", targets: [{ format }] },
        primitive: strip,
        multisample: msaa,
        depthStencil: { format: "depth24plus", depthWriteEnabled: true, depthCompare: "less" }
      }),
      make({
        label: "hic-cloth-wall",
        layout: layoutOf(mainLayout),
        vertex: { module, entryPoint: "vs_full" },
        fragment: { module, entryPoint: "fs_wall", targets: [{ format }] },
        primitive: { topology: "triangle-list" },
        multisample: msaa,
        depthStencil: { format: "depth24plus", depthWriteEnabled: false, depthCompare: "less-equal" }
      })
    ]);
    const uniforms = device.createBuffer({ label: "hic-cloth", size: UNIFORM_FLOATS * 4, usage: BU.UNIFORM | BU.COPY_DST });
    const blurUniforms = Array.from({ length: 4 }, () => device.createBuffer({ label: "hic-cloth-blur", size: UNIFORM_FLOATS * 4, usage: BU.UNIFORM | BU.COPY_DST }));
    const sampler = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });
    const globals = new Float32Array(UNIFORM_FLOATS);
    const doc = canvas.ownerDocument;
    const win = (
      /** @type {any} */
      doc?.defaultView ?? globalThis
    );
    const reducedMotion = !!win.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    if (
      /** @type {any} */
      doc?.createElement
    ) injectStyle(doc, "cloth", UI_CSS);
    const o = { weight: 0.5, wind: 0, pins: (
      /** @type {'top'|'corners'} */
      "top"
    ), sheen: 0.5, shadow: 0.85, through: 0.35, backdrop: parseColor("#3f3d40", []), back: parseColor("#9b9790", []) };
    function readOptions(next) {
      if (!next) return;
      if (next.weight !== void 0) o.weight = clampNum(next.weight, 0, 1, o.weight);
      if (next.wind !== void 0) o.wind = clampNum(next.wind, 0, 1, o.wind);
      if (next.sheen !== void 0) o.sheen = clampNum(next.sheen, 0, 1, o.sheen);
      if (next.shadow !== void 0) o.shadow = clampNum(next.shadow, 0, 1, o.shadow);
      if (next.through !== void 0) o.through = clampNum(next.through, 0, 1, o.through);
      if (next.pins !== void 0) o.pins = next.pins === "corners" ? "corners" : "top";
      if (next.backdrop !== void 0) o.backdrop = parseColor(next.backdrop, o.backdrop);
      if (next.back !== void 0) o.back = parseColor(next.back, o.back);
    }
    readOptions(initialOptions);
    const pinsNow = () => reducedMotion ? "top" : o.pins;
    let cloth = null;
    let status = HANGING;
    let clock = NaN;
    let wokeAt = NaN;
    let droppedAt = 0;
    let riseNext = false;
    let demoBlows = false;
    const fade = { now: 0, to: 0, from: 0, start: NaN };
    const waiters = [];
    let current = new Float32Array(stateLength(1, 1));
    let slots = (
      /** @type {Float32Array[]} */
      []
    );
    let mappers = (
      /** @type {InputMapper[]} */
      []
    );
    let mapperSlot = 0;
    let shown = (
      /** @type {Float32Array|null} */
      null
    );
    let serial = 0;
    presentedBy.set(canvas, () => shown);
    let pointsTexture = null;
    let pointsView = null;
    let shadowGroup = null;
    const pointsCopy = { texture: (
      /** @type {any} */
      null
    ) };
    const pointsLayout = { offset: HEAD * 4, bytesPerRow: 0, rowsPerImage: 0 };
    const pointsSize = { width: 0, height: 0 };
    function applyFabric(c) {
      const f = fabric(o.weight);
      c.dragN = f.dragN;
      c.dragT = f.dragT;
      c.bend = f.bend;
      c.wind = reducedMotion || status !== HANGING ? 0 : o.wind;
    }
    function ensureCloth(W, H) {
      if (cloth && Math.abs(cloth.width - W) < 0.01 && Math.abs(cloth.height - H) < 0.01) return cloth;
      const c = createCloth(W, H);
      applyFabric(c);
      if (pinsNow() === "corners" && status !== DROPPED) setPins(c, "corners");
      else if (c.wind > 0 && status === HANGING) wake(c);
      if (cloth && status === HANGING) for (const g of cloth.gusts) gust(c, g.t0 - cloth.time, g.dx, g.dy, g.strength);
      else if (status === DROPPING || status === RISING) status = HANGING;
      cloth = c;
      clock = NaN;
      const length = stateLength(c.cols, c.rows);
      if (current.length !== length) {
        current = new Float32Array(length);
        slots = Array.from({ length: MAPPER_SLOTS }, () => new Float32Array(length));
        mappers = slots.map(makeMapper);
        shown = null;
        pointsTexture?.destroy?.();
        const pw = c.nx + 2, ph = c.ny + 2;
        pointsTexture = device.createTexture({ label: "hic-cloth-points", size: { width: pw, height: ph }, format: "rgba32float", usage: TU.TEXTURE_BINDING | TU.COPY_DST });
        pointsView = pointsTexture.createView();
        pointsCopy.texture = pointsTexture;
        pointsLayout.bytesPerRow = pw * 16;
        pointsLayout.rowsPerImage = ph;
        pointsSize.width = pw;
        pointsSize.height = ph;
        shadowGroup = device.createBindGroup({ layout: shadowLayout, entries: [{ binding: 0, resource: { buffer: uniforms } }, { binding: 1, resource: pointsView }] });
        if (sized) sized.groups = /* @__PURE__ */ new WeakMap();
      }
      return c;
    }
    const theCloth = () => {
      if (cloth) return cloth;
      const v = context.viewport?.();
      return ensureCloth(v?.cssWidth || canvas.clientWidth || 1, v?.cssHeight || canvas.clientHeight || 1);
    };
    function stir() {
      if (Number.isNaN(clock) && Number.isNaN(wokeAt)) wokeAt = performance.now();
      context.requestRender();
    }
    const moving = () => !!cloth && !cloth.asleep && status !== DROPPED || fade.now !== fade.to;
    const stateName = () => status === DROPPED || status === DROPPING ? "dropped" : "hanging";
    const still = () => !moving() && !riseNext && (status === HANGING || status === DROPPED);
    const wait = () => still() ? stateName() : new Promise((resolve) => {
      waiters.push(resolve);
    });
    function rise(c) {
      riseNext = false;
      status = RISING;
      fade.now = fade.to = 0;
      hangFrom(c, -RISE_FROM * c.height, RISE_ANGLE, pinsNow(), lowerSeconds(c, RISE_FROM * c.height));
      applyFabric(c);
      clock = NaN;
      stir();
    }
    function advance(c, now) {
      if (c.asleep) {
        clock = NaN;
        wokeAt = NaN;
        return 1;
      }
      if (Number.isNaN(clock)) {
        clock = now - wokeAt >= 0 && now - wokeAt < 100 ? wokeAt : now;
        wokeAt = NaN;
      }
      let n = Math.floor((now - clock) / STEP_MS);
      if (n > MAX_STEPS_PER_FRAME) {
        clock += (n - MAX_STEPS_PER_FRAME) * STEP_MS;
        n = MAX_STEPS_PER_FRAME;
      }
      for (let i = 0; i < n && !c.asleep; i += 1) step(c);
      clock += n * STEP_MS;
      if (status === DROPPING) {
        let top = Infinity;
        for (let k = 1; k < 3 * c.n; k += 3) if (c.x[k] < top) top = c.x[k];
        if (top > c.height + 2 || c.time - droppedAt > FALL_LIMIT_S) {
          status = DROPPED;
          c.asleep = true;
          c.gusts.length = 0;
          c.grab.on = false;
          fade.now = fade.to = 1;
          if (riseNext) rise(c);
        }
      } else if (status === RISING && c.asleep) {
        status = HANGING;
        applyFabric(c);
        if (c.wind > 0) wake(c);
      }
      if (c.gusts.length === 0) demoBlows = false;
      if (c.asleep) {
        clock = NaN;
        return 1;
      }
      return Math.min(1, Math.max(0, (now - clock) / STEP_MS));
    }
    let sized = null;
    const blurData = new Float32Array(UNIFORM_FLOATS);
    function resources(w, h, cw, ch) {
      const margin = Math.ceil(SHADOW_MARGIN * Math.max(cw, ch));
      const sw = Math.max(1, Math.ceil((cw + 2 * margin) / SHADOW_PX)), sh = Math.max(1, Math.ceil((ch + 2 * margin) / SHADOW_PX));
      if (sized && sized.w === w && sized.h === h && sized.margin === margin && sized.sw === sw && sized.sh === sh) return sized;
      releaseTargets();
      const color = device.createTexture({ label: "hic-cloth-msaa", size: [w, h], format, sampleCount: 4, usage: TU.RENDER_ATTACHMENT });
      const depth = device.createTexture({ label: "hic-cloth-depth", size: [w, h], format: "depth24plus", sampleCount: 4, usage: TU.RENDER_ATTACHMENT });
      const map = () => device.createTexture({ label: "hic-cloth-shadow", size: [sw, sh], format: "rg16float", usage: TU.RENDER_ATTACHMENT | TU.TEXTURE_BINDING });
      const sharp = map(), tmp = map(), near = map(), wide = map();
      const views = { sharp: sharp.createView(), tmp: tmp.createView(), near: near.createView(), wide: wide.createView() };
      const plan = [[views.sharp, views.tmp, 1, 0], [views.tmp, views.near, 0, 1], [views.near, views.tmp, 2.5, 0], [views.tmp, views.wide, 0, 2.5]];
      const blurs = plan.map(([src, dst, dx, dy], i) => {
        blurData[U.BLUR] = /** @type {number} */
        dx / sw;
        blurData[U.BLUR + 1] = /** @type {number} */
        dy / sh;
        device.queue.writeBuffer(blurUniforms[i], 0, blurData);
        return { dst, group: device.createBindGroup({ layout: blurLayout, entries: [{ binding: 0, resource: { buffer: blurUniforms[i] } }, { binding: 3, resource: sampler }, { binding: 6, resource: src }] }) };
      });
      sized = { w, h, sw, sh, margin, textures: [color, depth, sharp, tmp, near, wide], colorView: color.createView(), depthView: depth.createView(), views, blurs, groups: /* @__PURE__ */ new WeakMap() };
      return sized;
    }
    function releaseTargets() {
      if (sized) for (const t of sized.textures) t.destroy?.();
      sized = null;
    }
    let releaseTimer = (
      /** @type {ReturnType<typeof setTimeout>|null} */
      null
    );
    const releaseAtRest = () => {
      releaseTimer = null;
      if (still()) releaseTargets();
    };
    const flatGroups = /* @__PURE__ */ new WeakMap();
    const flatAttachment = { view: (
      /** @type {any} */
      null
    ), loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 1 } };
    const flatPass = { colorAttachments: [flatAttachment] };
    const mapAttachment = { view: (
      /** @type {any} */
      null
    ), loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 0 } };
    const mapPass = { colorAttachments: [mapAttachment] };
    const mainAttachment = { view: (
      /** @type {any} */
      null
    ), resolveTarget: (
      /** @type {any} */
      null
    ), loadOp: "clear", storeOp: "discard", clearValue: { r: 0, g: 0, b: 0, a: 1 } };
    const depthAttachment = { view: (
      /** @type {any} */
      null
    ), depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "discard" };
    const mainPass = { colorAttachments: [mainAttachment], depthStencilAttachment: depthAttachment };
    const hit = { u: 0, v: 0, z: 0, front: true };
    const held = [0, 0, 0];
    const press = { id: -1, x: 0, y: 0, u: 0, v: 0, z: 0, held: false, touch: false, travel: 0 };
    const last = { x: NaN, y: NaN };
    const finger = { id: -1, x: 0, y: 0, hem: false, claim: -1 };
    let swallowClick = false;
    let cursorOn = null;
    let captureEl = canvas;
    function local(e) {
      const p = pointerIn(context, canvas, e.clientX, e.clientY);
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
      const c = theCloth();
      p.x *= c.width / Math.max(1, canvas.clientWidth);
      p.y *= c.height / Math.max(1, canvas.clientHeight);
      return p;
    }
    function see(p) {
      const c = (
        /** @type {Cloth} */
        cloth
      );
      if (!shown || shown[S.MODE] === FLAT) {
        if (p.x < 0 || p.y < 0 || p.x > c.width || p.y > c.height) return false;
        hit.u = p.x / c.width;
        hit.v = p.y / c.height;
        hit.z = 0;
        hit.front = true;
        return true;
      }
      return shown[S.MODE] === CLOTH && castCloth(shown, p.x, p.y, hit);
    }
    const onPage = (e) => {
      const path = e.composedPath();
      return path.includes(canvas) || path.includes(source);
    };
    const swallow = (e) => {
      if (e.cancelable) e.preventDefault();
      e.stopImmediatePropagation();
    };
    function elementAt(u, v) {
      const r = canvas.getBoundingClientRect();
      return doc.elementFromPoint?.(r.left + (canvas.clientLeft || 0) + u * canvas.clientWidth, r.top + (canvas.clientTop || 0) + v * canvas.clientHeight) ?? null;
    }
    function grabCursor(on) {
      if (on === !!cursorOn) return;
      if (on) {
        cursorOn = /** @type {Element} */
        doc.documentElement;
        cursorOn.setAttribute("data-hic-cloth-cursor", "grabbing");
      } else {
        cursorOn?.removeAttribute("data-hic-cloth-cursor");
        cursorOn = null;
      }
    }
    function holdUnder(p) {
      const c = (
        /** @type {Cloth} */
        cloth
      );
      const D = CAMERA * Math.max(c.width, c.height);
      const z = press.z + LIFT * c.height * (1 - Math.exp(-press.travel / LIFT_TRAVEL));
      const k = (D - z) / D;
      holdAt(c, c.width / 2 + (p.x - c.width / 2) * k, c.height / 2 + (p.y - c.height / 2) * k, z);
    }
    function takeOver() {
      if (demoBlows && cloth) {
        cloth.gusts.length = 0;
        demoBlows = false;
      }
    }
    const interactive = () => !reducedMotion && (status === HANGING || status === RISING);
    function onDown(e) {
      swallowClick = false;
      if (!e.isPrimary || e.button !== 0 || !onPage(e)) return;
      if (status === DROPPED && !riseNext) {
        Promise.resolve(context.trigger?.("in")).catch(() => {
        });
        return;
      }
      if (!interactive() || press.id !== -1) return;
      takeOver();
      const p = local(e);
      if (!p || !see(p)) return;
      const c = (
        /** @type {Cloth} */
        cloth
      );
      const touch = e.pointerType === "touch";
      push(c, hit.u * c.cols, hit.v * c.rows, POKE_RADIUS * c.height, 0, 0, (hit.front ? -1 : 1) * POKE * c.height * fabric(o.weight).push);
      stir();
      if (elementAt(hit.u, hit.v)?.closest?.(DRAGGED)) return;
      press.id = e.pointerId;
      press.x = e.clientX;
      press.y = e.clientY;
      press.u = hit.u;
      press.v = hit.v;
      press.z = hit.z;
      press.held = false;
      press.touch = touch;
      press.travel = 0;
    }
    const onHem = () => hit.front && (1 - hit.v) * /** @type {Cloth} */
    cloth.height <= HEM;
    function onMove(e) {
      if (press.id === e.pointerId) {
        const travel = Math.hypot(e.clientX - press.x, e.clientY - press.y);
        const c2 = (
          /** @type {Cloth} */
          cloth
        );
        if (!press.held) {
          if (travel < (press.touch ? TOUCH_SLOP : GRAB_SLOP) || !interactive() || press.touch && finger.claim !== 1) return;
          press.held = true;
          take(c2, press.u * c2.cols, press.v * c2.rows, 0, 0, 0);
          heldPoint(c2, held);
          holdAt(c2, held[0], held[1], held[2]);
          press.z = held[2];
          captureEl = /** @type {Element} */
          e.target instanceof win.Element ? e.target : canvas;
          try {
            captureEl.setPointerCapture(e.pointerId);
          } catch {
          }
          grabCursor(true);
          doc.getSelection?.()?.removeAllRanges?.();
        }
        swallow(e);
        press.travel = Math.max(press.travel, travel);
        const p2 = local(e);
        if (p2) holdUnder(p2);
        stir();
        return;
      }
      if (e.pointerType === "touch" || !interactive() || e.buttons !== 0 || !onPage(e)) {
        last.x = NaN;
        return;
      }
      const p = local(e);
      if (!p || !see(p)) {
        last.x = NaN;
        return;
      }
      const c = (
        /** @type {Cloth} */
        cloth
      );
      const dx = p.x - last.x, dy = p.y - last.y, d = Math.hypot(dx, dy);
      last.x = p.x;
      last.y = p.y;
      if (!(d > 0.5) || d > 6 * HOVER_STEP) return;
      const k = HOVER_PUSH * fabric(o.weight).push * Math.min(d, HOVER_STEP) / d;
      push(c, hit.u * c.cols, hit.v * c.rows, HOVER_RADIUS * c.height, 0.25 * k * dx, 0.25 * k * dy, (hit.front ? -1 : 1) * k * d);
      stir();
    }
    function onUp(e) {
      if (press.id !== e.pointerId) return;
      press.id = -1;
      if (!press.held) return;
      press.held = false;
      swallow(e);
      swallowClick = e.type === "pointerup";
      try {
        captureEl.releasePointerCapture(e.pointerId);
      } catch {
      }
      grabCursor(false);
      if (cloth) letGo(cloth);
      stir();
    }
    function onClick(e) {
      if (!swallowClick || e.detail === 0) return;
      swallowClick = false;
      swallow(e);
    }
    const onSelect = (e) => {
      if (press.id !== -1 && onPage(e)) e.preventDefault();
    };
    const onMouse = (e) => {
      if (press.held) e.stopImmediatePropagation();
    };
    const documentListeners = reducedMotion ? [["pointerdown", onDown]] : [
      ["pointerdown", onDown],
      ["pointermove", onMove],
      ["pointerup", onUp],
      ["pointercancel", onUp],
      ["click", onClick],
      ["selectstart", onSelect],
      ["dragstart", onSelect],
      ["mousemove", onMouse],
      ["mouseup", onMouse]
    ];
    for (const [type, fn] of documentListeners) doc.addEventListener?.(type, fn, true);
    if (!reducedMotion) {
      context.listen("touchstart", (event) => {
        const e = (
          /** @type {TouchEvent} */
          event
        );
        const t = e.touches?.length === 1 ? e.touches[0] : null;
        const p = t && interactive() ? local(t) : null;
        finger.claim = p && see(p) && !elementAt(hit.u, hit.v)?.closest?.(DRAGGED) ? 0 : -1;
        if (!t || finger.claim) return;
        finger.id = t.identifier ?? 0;
        finger.x = t.clientX;
        finger.y = t.clientY;
        finger.hem = onHem();
      }, { passive: true });
      context.listen("touchmove", (event) => {
        const e = (
          /** @type {TouchEvent} */
          event
        );
        if (finger.claim === 0) {
          const t = e.touches?.length === 1 ? e.touches[0] : null;
          if (!t || !e.cancelable || (t.identifier ?? 0) !== finger.id) {
            finger.claim = -1;
            return;
          }
          const dx = Math.abs(t.clientX - finger.x), dy = Math.abs(t.clientY - finger.y);
          finger.claim = finger.hem || dx > SIDEWAYS * dy ? 1 : -1;
        }
        if (finger.claim === 1 && e.cancelable) e.preventDefault();
      }, { passive: false });
      const lift = (e) => {
        if (!/** @type {TouchEvent} */
        e.touches?.length) finger.claim = -1;
      };
      context.listen("touchend", lift, { passive: true });
      context.listen("touchcancel", lift, { passive: true });
      context.listen("pointerleave", () => {
        last.x = NaN;
      }, { passive: true });
    }
    const uiSyncs = [];
    function mountUI(root, ui) {
      const d = root.ownerDocument;
      injectStyle(d, "cloth", UI_CSS);
      const id = `hic-cloth-${++uiSerial}`;
      const box = d.createElement("div");
      box.className = "hic-cloth-ui";
      box.innerHTML = SLIDERS.map(([key, text]) => `<label><span>${text}</span><output></output><input type="range" id="${id}-${key}" data-key="${key}" min="0" max="100" step="1"></label>`).join("") + `<label><span>Pins</span><select id="${id}-pins"><option value="top">Top edge</option><option value="corners">Two corners</option></select></label><label><span>Wind</span><button type="button" data-action="gust">Gust</button></label><label><span>Cloth</span><button type="button" data-action="drop"></button></label>`;
      const ranges = (
        /** @type {HTMLInputElement[]} */
        [...box.querySelectorAll("input[type=range]")]
      );
      const select = (
        /** @type {HTMLSelectElement} */
        box.querySelector("select")
      );
      const [gustButton, dropButton] = (
        /** @type {HTMLButtonElement[]} */
        [...box.querySelectorAll("button")]
      );
      const sync = () => {
        for (const r of ranges) {
          const key = (
            /** @type {'weight'|'wind'|'sheen'} */
            r.dataset.key
          ), value = String(Math.round(o[key] * 100));
          if (r.value !== value) r.value = value;
          const out = (
            /** @type {HTMLOutputElement} */
            r.previousElementSibling
          );
          if (out.textContent !== `${value}%`) out.textContent = `${value}%`;
        }
        if (select.value !== o.pins) select.value = o.pins;
        const text = stateName() === "dropped" ? "Hang" : "Drop";
        if (dropButton.textContent !== text) dropButton.textContent = text;
      };
      const onInput = (e) => {
        const r = (
          /** @type {HTMLInputElement} */
          e.target
        );
        ui.setOptions({ [String(r.dataset.key)]: Number(r.value) / 100 });
      };
      const onPins = () => ui.setOptions({ pins: select.value });
      const onGust = () => {
        ui.trigger("gust").catch(() => {
        });
      };
      const onDrop = () => {
        ui.trigger(stateName() === "dropped" ? "in" : "drop").catch(() => {
        });
      };
      for (const r of ranges) r.addEventListener("input", onInput);
      select.addEventListener("change", onPins);
      gustButton.addEventListener("click", onGust);
      dropButton.addEventListener("click", onDrop);
      uiSyncs.push(sync);
      sync();
      root.append(box);
      return () => {
        for (const r of ranges) r.removeEventListener("input", onInput);
        select.removeEventListener("change", onPins);
        gustButton.removeEventListener("click", onGust);
        dropButton.removeEventListener("click", onDrop);
        const i = uiSyncs.indexOf(sync);
        if (i >= 0) uiSyncs.splice(i, 1);
        box.remove();
      };
    }
    let shownState = stateName();
    let rehearsing = reducedMotion ? 0 : REHEARSAL_STEPS;
    if (rehearsing > 0) {
      const idle = win.requestIdleCallback?.bind(win) ?? ((fn) => setTimeout(fn, 50));
      let r = null;
      let points = null;
      const some = () => {
        if (rehearsing <= 0) return;
        const t0 = performance.now();
        if (!r) {
          r = createCloth(canvas.clientWidth || 1, canvas.clientHeight || 1);
          gust(r, 0, 1, 0.35, 1);
          points = new Float32Array(stateLength(r.cols, r.rows));
        }
        while (rehearsing > 0 && performance.now() - t0 < 3) {
          step(r);
          writeControlPoints(
            /** @type {Float32Array} */
            points,
            r,
            0.5
          );
          rehearsing -= 1;
        }
        if (rehearsing > 0) idle(some);
        else r = points = null;
      };
      idle(some);
    }
    const syncUi = () => {
      shownState = stateName();
      for (const sync of uiSyncs) sync();
    };
    return {
      spatial: true,
      /** true while the cloth moves (or crossfades): the host then renders every capped frame, and none at rest */
      get continuous() {
        return moving();
      },
      setOptions(next) {
        const before = o.pins;
        readOptions(next);
        if (cloth) {
          applyFabric(cloth);
          if (pinsNow() !== cloth.pins && (status === HANGING || status === RISING) && !reducedMotion) {
            setPins(cloth, pinsNow());
          } else if (cloth.wind > 0 && status === HANGING) wake(cloth);
        }
        if (before !== o.pins || cloth?.wind) stir();
        syncUi();
        context.requestRender();
      },
      runAction(action, options, info) {
        const reduced = reducedMotion || info.reducedMotion;
        const c = theCloth();
        if (action === "demo" || action === "gust") {
          let direction = DEMO_GUST.direction, strength = DEMO_GUST.strength;
          if (action === "gust") {
            direction = options.direction === void 0 ? 0 : Number(options.direction);
            strength = options.strength === void 0 ? 1 : Number(options.strength);
            if (!Number.isFinite(direction)) throw new TypeError("cloth: `direction` must be a finite number of degrees (0: towards the right, 90: downwards)");
            if (!Number.isFinite(strength)) throw new TypeError("cloth: `strength` must be a finite number (0.1 to 2)");
          }
          if (!reduced && (status === HANGING || status === RISING)) {
            const d = gustDirection(direction);
            gust(c, c.time, d.x, d.y, Math.min(2, Math.max(0.1, strength)));
            demoBlows = action === "demo";
            stir();
          }
          return wait();
        }
        if (action === "drop") {
          riseNext = false;
          if (status === HANGING || status === RISING) {
            if (press.held) {
              press.id = -1;
              press.held = false;
              grabCursor(false);
            }
            if (reduced) {
              status = DROPPED;
              layFlat(c);
              c.asleep = true;
              fade.to = 1;
              fade.from = fade.now;
              fade.start = NaN;
            } else {
              status = DROPPING;
              droppedAt = c.time;
              c.wind = 0;
              letGo(c);
              drop(c, PEEL_S);
              gust(c, c.time, 1, 0.35, 0.5);
            }
            context.requestRender();
            stir();
          }
          syncUi();
          return wait();
        }
        if (status === DROPPING) riseNext = true;
        else if (status === DROPPED) {
          if (reduced) {
            status = HANGING;
            setPins(c, "top");
            layFlat(c);
            fade.to = 0;
            fade.from = fade.now;
            fade.start = NaN;
            context.requestRender();
          } else rise(c);
        }
        syncUi();
        return wait();
      },
      settled: wait,
      render(frame) {
        const W = frame.cssWidth || canvas.clientWidth || frame.width, H = frame.cssHeight || canvas.clientHeight || frame.height;
        const c = ensureCloth(W, H);
        const alpha = advance(c, frame.now);
        if (fade.now !== fade.to) {
          if (Number.isNaN(fade.start)) fade.start = frame.now;
          const k = Math.min(1, (frame.now - fade.start) / FADE_MS);
          fade.now = fade.from + (fade.to - fade.from) * k * k * (3 - 2 * k);
          if (k >= 1) fade.now = fade.to;
        }
        const mode = status === DROPPED || fade.now > 0 ? GONE : c.flat ? FLAT : CLOTH;
        const D = CAMERA * Math.max(W, H);
        current[S.W] = W;
        current[S.H] = H;
        current[S.CAMERA] = D;
        current[S.COLS] = c.cols;
        current[S.ROWS] = c.rows;
        current[S.MODE] = mode;
        current[S.SERIAL] = serial = (serial + 1) % 8388608;
        globals[U.RES] = frame.width;
        globals[U.RES + 1] = frame.height;
        globals[U.CSS] = W;
        globals[U.CSS + 1] = H;
        globals[U.GRID] = c.cols;
        globals[U.GRID + 1] = c.rows;
        globals[U.CAMERA] = D;
        globals[U.WALL] = c.wall;
        globals[U.LIGHT] = LIGHT[0];
        globals[U.LIGHT + 1] = LIGHT[1];
        globals[U.LIGHT + 2] = LIGHT[2];
        globals[U.SHEEN] = o.sheen;
        globals[U.READY] = frame.sourceReady ? 1 : 0;
        globals[U.THROUGH] = o.through;
        globals[U.SHADE] = o.shadow;
        globals[U.FADE] = fade.now;
        globals[U.BACKDROP] = o.backdrop[0];
        globals[U.BACKDROP + 1] = o.backdrop[1];
        globals[U.BACKDROP + 2] = o.backdrop[2];
        globals[U.LINEN] = o.back[0];
        globals[U.LINEN + 1] = o.back[1];
        globals[U.LINEN + 2] = o.back[2];
        const timestampWrites = frame.profiling?.timestampWrites?.("cloth");
        if (mode !== CLOTH) {
          globals[U.MARGIN] = 0;
          device.queue.writeBuffer(uniforms, 0, globals);
          let group = flatGroups.get(frame.sourceView);
          if (!group) {
            group = device.createBindGroup({ layout: flatLayout, entries: [{ binding: 0, resource: { buffer: uniforms } }, { binding: 2, resource: frame.sourceView }, { binding: 3, resource: sampler }] });
            flatGroups.set(frame.sourceView, group);
          }
          flatAttachment.view = frame.destinationView;
          flatPass.timestampWrites = timestampWrites;
          const pass = frame.encoder.beginRenderPass(flatPass);
          pass.setPipeline(flatPipe);
          pass.setBindGroup(0, group);
          pass.draw(3);
          pass.end();
          flatAttachment.view = null;
        } else {
          writeControlPoints(current, c, alpha);
          device.queue.writeTexture(pointsCopy, current, pointsLayout, pointsSize);
          const r = resources(frame.width, frame.height, W, H);
          globals[U.MARGIN] = r.margin;
          device.queue.writeBuffer(uniforms, 0, globals);
          const columns = 2 * (c.cols * SUB + 1), strips = c.rows * SUB;
          mapAttachment.view = r.views.sharp;
          const lamp = frame.encoder.beginRenderPass(mapPass);
          lamp.setPipeline(shadowPipe);
          lamp.setBindGroup(0, shadowGroup);
          lamp.draw(columns, strips);
          lamp.end();
          for (const b of r.blurs) {
            mapAttachment.view = b.dst;
            const blur = frame.encoder.beginRenderPass(mapPass);
            blur.setPipeline(blurPipe);
            blur.setBindGroup(0, b.group);
            blur.draw(3);
            blur.end();
          }
          mapAttachment.view = null;
          let group = r.groups.get(frame.sourceView);
          if (!group) {
            group = device.createBindGroup({ layout: mainLayout, entries: [
              { binding: 0, resource: { buffer: uniforms } },
              { binding: 1, resource: pointsView },
              { binding: 2, resource: frame.sourceView },
              { binding: 3, resource: sampler },
              { binding: 4, resource: r.views.near },
              { binding: 5, resource: r.views.wide }
            ] });
            r.groups.set(frame.sourceView, group);
          }
          mainAttachment.view = r.colorView;
          mainAttachment.resolveTarget = frame.destinationView;
          depthAttachment.view = r.depthView;
          mainPass.timestampWrites = timestampWrites;
          const pass = frame.encoder.beginRenderPass(mainPass);
          pass.setBindGroup(0, group);
          pass.setPipeline(clothPipe);
          pass.draw(columns, strips);
          pass.setPipeline(wallPipe);
          pass.draw(3);
          pass.end();
          mainAttachment.view = null;
          mainAttachment.resolveTarget = null;
          depthAttachment.view = null;
        }
        if (!still()) {
          if (releaseTimer !== null) {
            clearTimeout(releaseTimer);
            releaseTimer = null;
          }
        } else if (sized && releaseTimer === null) releaseTimer = setTimeout(releaseAtRest, RELEASE_AFTER_MS);
        if (shownState !== stateName()) syncUi();
        if (waiters.length && still()) {
          const state = stateName();
          for (const resolve of waiters.splice(0)) resolve(state);
        }
      },
      // called each time a frame is PRESENTED: the state of that frame is copied into one of 4 slots
      captureInputMapper() {
        mapperSlot = (mapperSlot + 1) % MAPPER_SLOTS;
        shown = slots[mapperSlot];
        if (current[S.MODE] === CLOTH) shown.set(current);
        else shown.set(current.subarray(0, HEAD));
        return mappers[mapperSlot];
      },
      mountUI,
      destroy() {
        for (const resolve of waiters.splice(0)) resolve(null);
        presentedBy.delete(canvas);
        for (const [type, fn] of documentListeners) doc.removeEventListener?.(type, fn, true);
        if (press.held) {
          try {
            captureEl.releasePointerCapture(press.id);
          } catch {
          }
        }
        grabCursor(false);
        rehearsing = 0;
        if (releaseTimer !== null) clearTimeout(releaseTimer);
        releaseTargets();
        pointsTexture?.destroy?.();
        for (const b of [uniforms, ...blurUniforms]) b.destroy?.();
      }
    };
  }
});
export {
  ACTIONS,
  DEMO_GUST,
  FADE_MS,
  GRAB_SLOP,
  HEM,
  LIFT,
  LIFT_TRAVEL,
  LIGHT,
  NO_TARGET,
  PEEL_S,
  PINS,
  RELEASE_AFTER_MS,
  SIDEWAYS,
  TOUCH_SLOP,
  UNIFORM_FLOATS,
  fabric,
  gustDirection,
  isNoTarget,
  mapClothPoint,
  meta,
  parseColor,
  plugin,
  presentedState,
  stateOf
};
