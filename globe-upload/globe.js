// 3D image globe for mothannahussein.com (Cargo). Loaded from Cargo's Custom HTML.
// Full screen on the home page; on every other page it shrinks to a small spinning
// button in the corner that takes you back. Files are served from this folder via jsDelivr.
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js';

const BASE = new URL('./', import.meta.url).href;
const isHome = () => /^\/(Home-Page)?\/?$/.test(location.pathname);

const css = document.createElement('style');
css.textContent = `
  #mh-globe { position: fixed; right: 0; bottom: 0; width: 100%; height: 100%; z-index: 1; touch-action: none; cursor: grab;
    transition: width .7s cubic-bezier(.2,.8,.2,1), height .7s cubic-bezier(.2,.8,.2,1), right .7s cubic-bezier(.2,.8,.2,1), bottom .7s cubic-bezier(.2,.8,.2,1); }
  #mh-globe.dragging { cursor: grabbing; }
  html:not(.mh-home) #mh-globe { width: 72px; height: 72px; right: 14px; bottom: 14px; z-index: 50; cursor: pointer; touch-action: manipulation; }
  html:not(.mh-home) #mh-globe:hover { transform: scale(1.08); }
  #mh-globe { transform-origin: 100% 100%; }
  html.mh-home .page_container:not(.overlay) { visibility: hidden; }
  #mh-status { position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%); z-index: 2;
    font: 12px/1 sans-serif; color: #999; transition: opacity .6s; pointer-events: none; display: none; }
  html.mh-home #mh-status { display: block; }
  #mh-lb { position: fixed; inset: 0; z-index: 9999; display: none; align-items: center; justify-content: center;
    background: rgba(255,255,255,.96); cursor: zoom-out; font: 15px/1.3 "Neue Haas Grotesk Text","Helvetica Neue",Helvetica,Arial,sans-serif; color: #000; }
  #mh-lb.open { display: flex; }
  #mh-lb img, #mh-lb .crop { max-width: calc(100vw - 32px); max-height: calc(100vh - 80px); opacity: 0; transition: opacity .25s; }
  #mh-lb img { object-fit: contain; }
  #mh-lb .crop { background-repeat: no-repeat; }
  #mh-lb .ready { opacity: 1; }
  #mh-lb .close { position: absolute; top: 12px; right: 14px; }
  #mh-lb .count { position: absolute; bottom: 14px; left: 0; right: 0; text-align: center; font-size: 12px; color: #999; }
  #mh-lb .prev, #mh-lb .next { position: absolute; top: 0; bottom: 0; width: 22%; display: flex; align-items: center;
    padding: 0 14px; font-size: 22px; cursor: pointer; user-select: none; }
  #mh-lb .prev { left: 0; } #mh-lb .next { right: 0; justify-content: flex-end; }`;
document.head.appendChild(css);
const el = document.createElement('div'); el.id = 'mh-globe'; el.title = 'Back to the globe'; document.body.appendChild(el);
const statusEl = document.createElement('div'); statusEl.id = 'mh-status'; statusEl.textContent = 'Loading…'; document.body.appendChild(statusEl);
const lbWrap = document.createElement('div'); lbWrap.id = 'mh-lb';
lbWrap.innerHTML = '<span class="close">Close</span><span class="prev">‹</span><span class="next">›</span><img alt=""><div class="crop"></div><div class="count"></div>';
document.body.appendChild(lbWrap);

let mini = false;
function route() {
  mini = !isHome();
  document.documentElement.classList.toggle('mh-home', !mini);
  el.setAttribute('role', mini ? 'link' : 'img');
  el.setAttribute('aria-label', mini ? 'Back to the globe' : 'Globe of pictures');
  if (!mini) loadSharp();
}
// go to the home page the way Cargo's own links do (no page reload), else a normal visit
function goHome() {
  const a = document.createElement('a');
  a.href = '/'; a.setAttribute('rel', 'history'); a.style.display = 'none';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => { if (!isHome()) location.href = '/'; }, 400);
}

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setClearColor(0xffffff, 0);
el.appendChild(renderer.domElement);
renderer.domElement.style.display = 'block';

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
const globe = new THREE.Group();
scene.add(globe);

const RADIUS = 1;
let zoom = 1, zoomTarget = 1;   // user zoom factor (eased)
let curW = 0, curH = 0;

// keep the canvas the size of its box (the box animates between full screen and the corner)
function fit() {
  const w = el.clientWidth, h = el.clientHeight;
  if (!w || !h || (w === curW && h === curH)) return;
  curW = w; curH = h;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
function baseDist() {
  const small = curW < 160;
  const vfov = THREE.MathUtils.degToRad(camera.fov);
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * camera.aspect);
  const fitH = RADIUS / Math.sin(vfov / 2) / (small ? 0.96 : 0.82);
  const fitW = RADIUS / Math.sin(hfov / 2) / (small ? 0.96 : 0.86);
  return Math.max(fitH, fitW);
}

// ---------- tiles: curved patches that cover the whole sphere, no gaps ----------
const vertexShader = /* glsl */`
  attribute vec2 st;
  varying vec2 vSt;
  void main() {
    vSt = st;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;
const fragmentShader = /* glsl */`
  uniform sampler2D map;
  uniform float grow;
  varying vec2 vSt;
  void main() {
    vec4 c = texture2D(map, vSt);
    vec3 col = mix(vec3(1.0), c.rgb, c.a);          // transparent PNGs sit on white, never holes
    gl_FragColor = vec4(mix(vec3(1.0), col, grow), 1.0);
  }`;

const meshes = [];
let items = [];
let bigSize = 3600;

// seeded shuffle so scans and website images are mixed, same order every visit
function shuffled(n, seed = 7) {
  const a = [...Array(n).keys()];
  let s = seed;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// split the sphere into rows of patches whose total is exactly n
function layout(n) {
  const side = Math.sqrt(4 * Math.PI / n);
  const rows = Math.max(3, Math.round(Math.PI / side));
  const dLat = Math.PI / rows;
  const want = [];
  for (let r = 0; r < rows; r++) {
    const lat0 = -Math.PI / 2 + r * dLat, lat1 = lat0 + dLat;
    want.push(2 * Math.PI * (Math.sin(lat1) - Math.sin(lat0)) / (side * side));   // band area / tile area
  }
  const total = want.reduce((a, b) => a + b, 0);
  const counts = want.map(w => Math.max(3, Math.floor(w * n / total)));
  let left = n - counts.reduce((a, b) => a + b, 0);
  const order = want.map((w, i) => [w * n / total - Math.floor(w * n / total), i]).sort((a, b) => b[0] - a[0]);
  for (let k = 0; left > 0; k = (k + 1) % rows, left--) counts[order[k][1]]++;
  for (let k = 0; left < 0; k = (k + 1) % rows) if (counts[order[rows - 1 - k][1]] > 3) { counts[order[rows - 1 - k][1]]--; left++; }
  const cells = [];
  counts.forEach((c, r) => {
    const lat0 = -Math.PI / 2 + r * dLat;
    const offset = (r % 2) * 0.5;                  // brick offset between rows
    for (let i = 0; i < c; i++) {
      const lon0 = (i + offset) / c * 2 * Math.PI;
      cells.push({ lat0, lat1: lat0 + dLat, lon0, lon1: lon0 + 2 * Math.PI / c });
    }
  });
  return cells;
}

const SEG = 6;  // curve resolution per tile
function patchGeometry(list, rects) {
  const per = (SEG + 1) * (SEG + 1);
  const pos = new Float32Array(list.length * per * 3);
  const st = new Float32Array(list.length * per * 2);
  const index = [];
  list.forEach((cell, t) => {
    const [ux, uy, uw, uh] = rects[t];
    const base = t * per;
    for (let j = 0; j <= SEG; j++) for (let i = 0; i <= SEG; i++) {
      const lat = cell.lat1 - (cell.lat1 - cell.lat0) * j / SEG;    // j=0 top
      const lon = cell.lon0 + (cell.lon1 - cell.lon0) * i / SEG;
      const v = base + j * (SEG + 1) + i;
      pos[v * 3] = RADIUS * Math.cos(lat) * Math.sin(lon);
      pos[v * 3 + 1] = RADIUS * Math.sin(lat);
      pos[v * 3 + 2] = RADIUS * Math.cos(lat) * Math.cos(lon);
      st[v * 2] = ux + uw * i / SEG;
      st[v * 2 + 1] = uy + uh * j / SEG;
    }
    for (let j = 0; j < SEG; j++) for (let i = 0; i < SEG; i++) {
      const a = base + j * (SEG + 1) + i, b = a + 1, c = a + SEG + 1, d = c + 1;
      index.push(a, c, b, b, c, d);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('st', new THREE.BufferAttribute(st, 2));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}

// crop the image's rect in the atlas so it fills the patch (like CSS object-fit: cover)
function coverRect(uv, imgAspect, cellAspect) {
  let [x, y, w, h] = uv;
  if (imgAspect > cellAspect) { const nw = w * cellAspect / imgAspect; x += (w - nw) / 2; w = nw; }
  else { const nh = h * imgAspect / cellAspect; y += (h - nh) / 2; h = nh; }
  // stay half a texel inside the picture so neighbours in the atlas never bleed in
  const e = 1.5 / 2048;
  return [x + e, y + e, w - 2 * e, h - 2 * e];
}

async function build() {
  const manifest = await (await fetch(BASE + 'manifest.json')).json();
  items = manifest.items;
  bigSize = manifest.bigSize;
  sharpSets = { hd: manifest.hd, md: manifest.md };
  const n = items.length;
  const cells = layout(n);
  const order = shuffled(n);
  loader.setCrossOrigin('anonymous');
  let loaded = 0;

  manifest.atlases.forEach((file, a) => {
    const idx = items.map((_, i) => i).filter(i => items[i].atlas === a);
    const list = idx.map(i => cells[order[i]]);
    const rects = idx.map((i, k) => {
      const c = list[k];
      const midLat = (c.lat0 + c.lat1) / 2;
      const cellAspect = Math.cos(midLat) * (c.lon1 - c.lon0) / (c.lat1 - c.lat0);
      return coverRect(items[i].uv, items[i].aspect, Math.max(0.2, cellAspect));
    });
    const mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: null }, grow: { value: 0 } },
      vertexShader, fragmentShader, side: THREE.FrontSide,
    });
    const mesh = new THREE.Mesh(patchGeometry(list, rects), mat);
    mesh.userData.items = idx;
    mesh.userData.facesPerTile = SEG * SEG * 2;
    globe.add(mesh);
    meshes[a] = mesh;

    loader.load(BASE + file, tex => {
      setMap(mesh, tex);
      mesh.userData.bornAt = performance.now();
      loaded++;
      statusEl.textContent = loaded < manifest.atlases.length ? `Loading ${loaded}/${manifest.atlases.length}` : '';
      if (loaded === manifest.atlases.length) { statusEl.style.opacity = 0; smallReady = true; loadSharp(); }
    });
  });
}

function setMap(mesh, tex) {
  tex.flipY = false;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.colorSpace = THREE.NoColorSpace;
  const old = mesh.material.uniforms.map.value;
  mesh.material.uniforms.map.value = tex;
  if (old) old.dispose();
}

// After the small pictures show, swap in sharp ones in the background:
// 4096px atlases on big screens, 3072px on phones. Only on the home page.
let sharpSets = null, smallReady = false, sharpStarted = false;
function loadSharp() {
  if (sharpStarted || !smallReady || mini || !sharpSets) return;
  const maxTex = renderer.capabilities.maxTextureSize;
  const px = Math.min(innerWidth, innerHeight) * Math.min(devicePixelRatio, 2);
  let set = px > 1000 && maxTex >= 4096 ? sharpSets.hd : sharpSets.md;
  if (!set || maxTex < 3072) return;
  sharpStarted = true;
  let a = 0;
  const next = () => {
    if (a >= set.length) return;
    const k = a++;
    loader.load(BASE + set[k], tex => { setMap(meshes[k], tex); next(); }, undefined, next);
  };
  next();
}
const loader = new THREE.TextureLoader();
build();

// ---------- interaction ----------
const rot = new THREE.Quaternion();
let velX = 0, velY = 0;           // momentum, radians per second
// Spin copied from the checkered ball GIF on the old site: its pole sits up-right,
// tipped toward the viewer. One slow turn every 16 s (user 2026-12-08: was too fast).
const AXIS = new THREE.Vector3(0.37, 0.56, 0.74).normalize();
const TILT = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), AXIS);
const SPEED = 2 * Math.PI / 16;
const UP = new THREE.Vector3(0, 1, 0);
const spinQ = new THREE.Quaternion();
const HOME = new THREE.Quaternion();
const qx = new THREE.Quaternion(), qy = new THREE.Quaternion();
const XA = new THREE.Vector3(1, 0, 0);
let theta = 0, autoK = 1, lastFrame = 0;
let dragging = false, moved = 0, lastX = 0, lastY = 0, idleSince = -1e9;
let pendX = 0, pendY = 0;          // drag waiting to be applied on the next frame
let samples = [];                   // recent moves, for a smooth release speed
const pointers = new Map();
let pinchStart = 0, zoomStart = 1;

function spin(dx, dy) {
  qx.setFromAxisAngle(UP, dx);
  qy.setFromAxisAngle(XA, dy);
  rot.premultiply(qx).premultiply(qy);
}
const dragScale = () => 2.4 / Math.min(curW, curH) * zoom;

el.addEventListener('pointerdown', e => {
  if (mini) return;
  try { el.setPointerCapture(e.pointerId); } catch (_) {}
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    pinchStart = Math.hypot(a.x - b.x, a.y - b.y); zoomStart = zoomTarget;
  }
  dragging = true; moved = 0; lastX = e.clientX; lastY = e.clientY;
  velX = velY = 0; samples = [];
  el.classList.add('dragging');
});
el.addEventListener('pointermove', e => {
  if (mini) return;
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    zoomTarget = THREE.MathUtils.clamp(zoomStart * pinchStart / Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), 0.45, 1.6);
    moved += 10; samples = [];
    return;
  }
  if (!dragging) { hover(e); return; }
  const dx = e.clientX - lastX, dy = e.clientY - lastY;
  lastX = e.clientX; lastY = e.clientY;
  moved += Math.abs(dx) + Math.abs(dy);
  const k = dragScale();
  pendX += dx * k; pendY += dy * k;
  const now = performance.now();
  samples.push({ t: now, x: dx * k, y: dy * k });
  while (samples.length && now - samples[0].t > 100) samples.shift();
});
function endPointer(e) {
  if (mini) return;
  pointers.delete(e.pointerId);
  if (pointers.size > 0) { samples = []; return; }
  el.classList.remove('dragging');
  if (dragging && moved < 6) pick(e);
  // release speed = average of the last ~100 ms of movement, so a flick glides and a stop stays put
  const now = performance.now();
  samples = samples.filter(s => now - s.t < 100);
  if (samples.length > 1 && now - samples[samples.length - 1].t < 50) {
    const span = Math.max(16, now - samples[0].t) / 1000;
    velX = samples.reduce((a, s) => a + s.x, 0) / span;
    velY = samples.reduce((a, s) => a + s.y, 0) / span;
    const v = Math.hypot(velX, velY), max = 9;
    if (v > max) { velX *= max / v; velY *= max / v; }
  } else velX = velY = 0;
  samples = [];
  dragging = false; idleSince = now;
}
el.addEventListener('pointerup', endPointer);
el.addEventListener('pointercancel', endPointer);
el.addEventListener('click', () => { if (mini) goHome(); });
el.addEventListener('keydown', e => { if (mini && (e.key === 'Enter' || e.key === ' ')) goHome(); });
el.tabIndex = 0;
el.addEventListener('wheel', e => {
  if (mini) return;
  e.preventDefault();
  zoomTarget = THREE.MathUtils.clamp(zoomTarget * Math.exp(e.deltaY * 0.0012), 0.45, 1.6);
}, { passive: false });

const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
function hit(e) {
  const r = el.getBoundingClientRect();
  ndc.set((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hits = ray.intersectObjects(meshes, false);
  return hits[0] || null;
}
function hover(e) {
  if (e.pointerType !== 'mouse') return;
  el.style.cursor = hit(e) ? 'pointer' : '';
}
function pick(e) {
  const h = hit(e);
  if (h) openLightbox(h.object.userData.items[Math.floor(h.faceIndex / h.object.userData.facesPerTile)]);
}

// ---------- lightbox ----------
const lb = lbWrap;
const lbCrop = lb.querySelector('.crop');
const lbImg = lb.querySelector('img');
const lbCount = lb.querySelector('.count');
let current = -1;
function openLightbox(i) {
  current = (i + items.length) % items.length;
  const it = items[current];
  lbImg.classList.remove('ready'); lbCrop.classList.remove('ready');
  if (it.large) {
    lbCrop.style.display = 'none'; lbImg.style.display = '';
    lbImg.onload = () => lbImg.classList.add('ready');
    lbImg.src = it.large;
  } else {
    // scans are packed into big sheets: show this picture's piece of its sheet
    const [b, x, y, w, h] = it.big;
    const k = Math.min((innerWidth - 32) / w, (innerHeight - 80) / h, 1.6);
    lbImg.style.display = 'none'; lbCrop.style.display = '';
    Object.assign(lbCrop.style, { width: w * k + 'px', height: h * k + 'px',
      backgroundImage: `url(${BASE}big-${b}.jpg)`, backgroundSize: `${bigSize * k}px`,
      backgroundPosition: `${-x * k}px ${-y * k}px` });
    const pre = new Image(); pre.onload = () => lbCrop.classList.add('ready'); pre.src = `${BASE}big-${b}.jpg`;
  }
  lbCount.textContent = `${current + 1} / ${items.length}`;
  lb.classList.add('open');
  // warm up neighbours
  [1, -1].forEach(d => { const j = items[(current + d + items.length) % items.length]; new Image().src = j.large || `${BASE}big-${j.big[0]}.jpg`; });
}
function closeLightbox() { lb.classList.remove('open'); current = -1; }
lb.addEventListener('click', e => {
  if (e.target.classList.contains('prev')) return openLightbox(current - 1);
  if (e.target.classList.contains('next')) return openLightbox(current + 1);
  closeLightbox();
});
addEventListener('keydown', e => {
  if (current < 0) return;
  if (e.key === 'Escape') closeLightbox();
  if (e.key === 'ArrowRight') openLightbox(current + 1);
  if (e.key === 'ArrowLeft') openLightbox(current - 1);
});
let swipeX = null;
lb.addEventListener('touchstart', e => { swipeX = e.touches[0].clientX; }, { passive: true });
lb.addEventListener('touchend', e => {
  if (swipeX == null) return;
  const dx = e.changedTouches[0].clientX - swipeX; swipeX = null;
  if (Math.abs(dx) > 50) { e.preventDefault(); openLightbox(current + (dx < 0 ? 1 : -1)); }
});

// ---------- loop ----------
function frame(t) {
  const dt = Math.min(0.05, (t - (lastFrame || t)) / 1000);
  lastFrame = t;
  fit();
  if (mini) { el.style.cursor = ''; }
  // drag: applied once per frame, so it follows the finger exactly and never stutters
  if (pendX || pendY) { spin(pendX, pendY); pendX = pendY = 0; }
  if (!dragging) {
    spin(velX * dt, velY * dt);
    const f = Math.exp(-dt * 2.2);                 // momentum fades out over about a second
    velX *= f; velY *= f;
  }
  const idleFor = performance.now() - idleSince;
  const idle = !dragging && idleFor > 1200 && Math.hypot(velX, velY) < 0.4;
  autoK += ((idle ? 1 : 0) - autoK) * Math.min(1, dt * 1.2);   // spin eases back in
  theta += SPEED * autoK * dt;
  if (!dragging && idleFor > 4000) rot.slerp(HOME, Math.min(1, dt * 0.25));  // slowly return to the GIF's tilt
  spinQ.setFromAxisAngle(UP, theta);
  globe.quaternion.copy(rot).multiply(TILT).multiply(spinQ);
  zoom += (zoomTarget - zoom) * Math.min(1, dt * 10);
  for (const m of meshes) {
    if (!m || !m.userData.bornAt) continue;
    const k = Math.min(1, (t - m.userData.bornAt) / 700);
    m.material.uniforms.grow.value = 1 - Math.pow(1 - k, 3);
  }
  camera.position.set(0, 0, baseDist() * (mini ? 1 : zoom));
  camera.lookAt(0, 0, 0);
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
// Cargo changes pages without reloading: watch the address and switch full / corner
route();
requestAnimationFrame(frame);
let lastPath = location.pathname;
setInterval(() => { if (location.pathname !== lastPath) { lastPath = location.pathname; route(); } }, 250);
addEventListener('popstate', route);
