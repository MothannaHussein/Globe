// 3D image globe for mothannahussein.com (Cargo). Loaded from Cargo's Custom HTML.
// Shows only on the home page; files are served from this folder via jsDelivr.
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js';

const BASE = new URL('./', import.meta.url).href;
const isHome = () => /^\/(Home-Page)?\/?$/.test(location.pathname);

const css = document.createElement('style');
css.textContent = `
  #mh-globe { position: fixed; inset: 0; z-index: 1; touch-action: none; cursor: grab; display: none; }
  #mh-globe.dragging { cursor: grabbing; }
  html.mh-home #mh-globe { display: block; }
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
const el = document.createElement('div'); el.id = 'mh-globe'; document.body.appendChild(el);
const statusEl = document.createElement('div'); statusEl.id = 'mh-status'; statusEl.textContent = 'Loading…'; document.body.appendChild(statusEl);
const lbWrap = document.createElement('div'); lbWrap.id = 'mh-lb';
lbWrap.innerHTML = '<span class="close">Close</span><span class="prev">‹</span><span class="next">›</span><img alt=""><div class="crop"></div><div class="count"></div>';
document.body.appendChild(lbWrap);

let active = false;
function route() {
  const on = isHome();
  document.documentElement.classList.toggle('mh-home', on);
  if (on && !active) { active = true; resize(); requestAnimationFrame(frame); }
  if (!on) active = false;
}
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setClearColor(0xffffff, 0);
el.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
const globe = new THREE.Group();
scene.add(globe);

const RADIUS = 1;
let zoom = 1;               // user zoom factor
let baseDist = 4;           // camera distance that fits the globe

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  // fit the globe to ~82% of the shorter side
  const vfov = THREE.MathUtils.degToRad(camera.fov);
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * camera.aspect);
  const fitH = RADIUS / Math.sin(vfov / 2) / 0.82;
  const fitW = RADIUS / Math.sin(hfov / 2) / 0.86;
  baseDist = Math.max(fitH, fitW);
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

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
  const n = items.length;
  const cells = layout(n);
  const order = shuffled(n);
  const loader = new THREE.TextureLoader();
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
    meshes.push(mesh);

    loader.setCrossOrigin('anonymous');
    loader.load(BASE + file, tex => {
      tex.flipY = false;
      tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      mat.uniforms.map.value = tex;
      mesh.userData.bornAt = performance.now();
      loaded++;
      statusEl.textContent = loaded < manifest.atlases.length ? `Loading ${loaded}/${manifest.atlases.length}` : '';
      if (loaded === manifest.atlases.length) statusEl.style.opacity = 0;
    });
  });
}
build();

// ---------- interaction ----------
const rot = new THREE.Quaternion();
let velX = 0, velY = 0;           // radians per frame
// Spin copied from the checkered ball GIF on the old site: its pole sits up-right,
// tipped toward the viewer, and it turns once every 6.51 s (one GIF loop).
const AXIS = new THREE.Vector3(0.37, 0.56, 0.74).normalize();
const TILT = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), AXIS);
const SPEED = 2 * Math.PI / 6.51 * 0.8;   // radians per second (20% slower than the GIF, user 2026-12-08)
const UP = new THREE.Vector3(0, 1, 0);
const spinQ = new THREE.Quaternion();
const HOME = new THREE.Quaternion();
let theta = 0, autoK = 1, lastFrame = 0;
let dragging = false, moved = 0, lastX = 0, lastY = 0, lastT = 0, idleSince = 0;
const pointers = new Map();
let pinchStart = 0, zoomStart = 1;

function spin(dx, dy) {
  const qx = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), dx);
  const qy = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), dy);
  rot.premultiply(qx).premultiply(qy);
}

el.addEventListener('pointerdown', e => {
  try { el.setPointerCapture(e.pointerId); } catch (_) {}
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    pinchStart = Math.hypot(a.x - b.x, a.y - b.y); zoomStart = zoom;
  }
  dragging = true; moved = 0; lastX = e.clientX; lastY = e.clientY; lastT = performance.now();
  velX = velY = 0;
  el.classList.add('dragging');
});
el.addEventListener('pointermove', e => {
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    zoom = THREE.MathUtils.clamp(zoomStart * pinchStart / Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), 0.45, 1.6);
    moved += 10;
    return;
  }
  if (!dragging) { hover(e); return; }
  const dx = e.clientX - lastX, dy = e.clientY - lastY;
  moved += Math.abs(dx) + Math.abs(dy);
  const k = 2.6 / Math.min(innerWidth, innerHeight) * zoom;
  spin(dx * k, dy * k);
  velX = dx * k; velY = dy * k;
  lastX = e.clientX; lastY = e.clientY; lastT = performance.now();
});
function endPointer(e) {
  pointers.delete(e.pointerId);
  if (pointers.size > 0) return;
  el.classList.remove('dragging');
  if (dragging && moved < 6) pick(e);
  if (performance.now() - lastT > 80) velX = velY = 0;
  dragging = false; idleSince = performance.now();
}
el.addEventListener('pointerup', endPointer);
el.addEventListener('pointercancel', endPointer);
el.addEventListener('wheel', e => {
  e.preventDefault();
  zoom = THREE.MathUtils.clamp(zoom * Math.exp(e.deltaY * 0.0012), 0.45, 1.6);
}, { passive: false });

const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
function hit(e) {
  ndc.set(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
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
  if (!active) return;
  const dt = Math.min(0.1, (t - (lastFrame || t)) / 1000);
  lastFrame = t;
  const idle = !dragging && performance.now() - idleSince > 1500;
  autoK += ((idle ? 1 : 0) - autoK) * Math.min(1, dt * 2);   // ease the spin back in after a drag
  theta += SPEED * autoK * dt;
  if (!dragging) {
    velX *= 0.95; velY *= 0.95;
    spin(velX, velY);
    if (idle) rot.slerp(HOME, Math.min(1, dt * 0.8));        // drift back to the GIF's tilt
  }
  spinQ.setFromAxisAngle(UP, theta);
  globe.quaternion.copy(rot).multiply(TILT).multiply(spinQ);
  for (const m of meshes) {
    if (!m.userData.bornAt) continue;
    const k = Math.min(1, (t - m.userData.bornAt) / 700);
    m.material.uniforms.grow.value = 1 - Math.pow(1 - k, 3);
  }
  const dist = baseDist * zoom;
  camera.position.set(0, 0, dist);
  camera.lookAt(0, 0, 0);
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
// Cargo changes pages without reloading: watch the address and show/hide the globe
route();
let lastPath = location.pathname;
setInterval(() => { if (location.pathname !== lastPath) { lastPath = location.pathname; route(); } }, 250);
addEventListener('popstate', route);
