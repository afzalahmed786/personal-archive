// The Spines view as a real shelf in three.js: drag, swipe or scroll along it and the camera glides with
// momentum, the spines lean into the motion, and a light follows the pointer. Hover slides a spine out;
// a click hands it to the pop-out (book3d.js), which lifts it off this shelf.
import * as THREE from './vendor/three.module.min.js';
import { spineCanvas, filmSpineCanvas } from './book3d.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const damp = (k, dt) => 1 - Math.exp(-k * dt);

// items: [{ m, w, ht, q }] in the DOM spine's pixel sizes. h: { pal, cover, realCover, tint, pick, onScroll }
export function mountShelf(rail, items, h) {
  const phone = innerWidth <= 600, ppu = phone ? 112 : 145; // screen px per world unit (1 unit = 100 spine px)
  const cssH = phone ? 400 : 520;
  const cv = document.createElement('canvas');
  cv.className = 'shelf3d'; cv.style.height = cssH + 'px';
  cv.setAttribute('aria-hidden', 'true');
  rail.appendChild(cv); rail.classList.add('three');
  const R = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true, powerPreference: 'high-performance' });
  R.setClearColor(0, 0); R.outputColorSpace = THREE.SRGBColorSpace;
  R.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  const scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(22, 1, 0.1, 100);
  scene.add(new THREE.HemisphereLight(0xfff4e2, 0x1b1d2a, 1.15));
  const key = new THREE.DirectionalLight(0xffffff, 1.5); key.position.set(-3, 6, 8); scene.add(key);
  const lamp = new THREE.PointLight(0xffe9c4, 0, 7, 1.6); scene.add(lamp); // follows the pointer

  // ---- the spines ----
  const S = items.map((it, i) => {
    const kind = it.m.type === 'film' ? 'film' : it.m.type === 'music' ? 'music' : 'book';
    const w = it.w / 100, ht = it.ht / 100, depth = kind === 'music' ? ht * 0.98 : kind === 'film' ? ht * 0.71 : ht * 0.68;
    const P = h.pal(it.m);
    const g = new THREE.BoxGeometry(w, ht, depth); g.translate(0, ht / 2, -depth / 2); // pivot at the front bottom edge
    const side = new THREE.MeshStandardMaterial({ color: new THREE.Color(kind === 'film' ? '#111114' : P[0]).multiplyScalar(0.7), roughness: 0.7 });
    const top = new THREE.MeshStandardMaterial({ color: kind === 'book' ? 0xe6dcc2 : kind === 'film' ? 0x141418 : new THREE.Color(P[0]), roughness: 0.9 });
    const front = new THREE.MeshStandardMaterial({ color: new THREE.Color(kind === 'film' ? '#141416' : P[0]), roughness: kind === 'film' ? 0.35 : 0.6 });
    const back = new THREE.MeshStandardMaterial({ color: 0x0c0c0f, roughness: 0.8 });
    const mesh = new THREE.Mesh(g, [side, side, top, top, front, back]);
    mesh.userData.i = i; scene.add(mesh);
    return { ...it, kind, w, ht, depth, P, mesh, front, x: 0, tx: 0, show: true, loaded: false, rz: 0, out: 0, lift: 0, seed: 0.6 + ((i * 7919) % 100) / 250 };
  });
  const board = new THREE.Mesh(new THREE.BoxGeometry(1, 0.1, 1.5), new THREE.MeshStandardMaterial({ color: 0x24252e, roughness: 0.75 }));
  board.position.set(0, -0.05, -0.62); scene.add(board);
  const lip = new THREE.Mesh(new THREE.BoxGeometry(1, 0.02, 0.02), new THREE.MeshStandardMaterial({ color: 0x3a3b47, roughness: 0.5 }));
  lip.position.set(0, -0.005, 0.12); scene.add(lip);

  let total = 1;
  function layout(snap) {
    let x = 0.25;
    for (const s of S) { if (!s.show) continue; s.tx = x + s.w / 2; x += s.w + 0.004; if (snap) s.x = s.tx; }
    total = x + 0.25;
    board.scale.x = lip.scale.x = total + 40; board.position.x = lip.position.x = total / 2;
  }

  // ---- camera framing: spines the same size on screen as the flat version ----
  let W = 1, vh = 1, vw = 1, dist = 1, camX = 0, target = 0, vel = 0, lastX = 0;
  function size() {
    W = rail.clientWidth || 800;
    R.setSize(W, cssH, false); cv.style.width = W + 'px';
    cam.aspect = W / cssH; cam.updateProjectionMatrix();
    vh = cssH / ppu; vw = vh * cam.aspect; dist = vh / (2 * Math.tan((cam.fov * Math.PI) / 360));
    target = clamp(target, minX(), maxX()); kick();
  }
  const minX = () => vw / 2 - 0.05;
  const prog = (x) => (x - minX()) / Math.max(0.0001, maxX() - minX());
  const maxX = () => Math.max(minX(), total - vw / 2 + 0.05);

  // ---- textures, only for spines near the view ----
  function load(s) {
    s.loaded = true;
    const paint = (img) => {
      if (img && h.tint) s.P = h.tint(s.m, img) || s.P;
      const c = s.kind === 'film' ? filmSpineCanvas(s.m, s.P, s.w / s.ht, img) : spineCanvas(s.m, s.P, s.w / s.ht, s.kind, img);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = R.capabilities.getMaxAnisotropy();
      if (s.front.map) s.front.map.dispose();
      s.front.map = t; s.front.color.set(0xffffff); s.front.needsUpdate = true; kick();
    };
    paint(null);
    if (h.realCover(s.m)) { const im = new Image(); im.onload = () => paint(im); im.src = h.cover(s.m); }
  }

  // ---- input ----
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  let hover = -1, pointer = null, drag = null, visible = true, raf = 0, last = 0, settleT = 0;
  const pickAt = (e) => {
    const r = cv.getBoundingClientRect(); ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, cam); const hit = ray.intersectObjects(S.filter((s) => s.show).map((s) => s.mesh))[0];
    return hit ? hit.object.userData.i : -1;
  };
  cv.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    drag = { x: e.clientX, y: e.clientY, t0: target, moved: false, lx: e.clientX, lt: performance.now(), v: 0, id: e.pointerId };
  });
  cv.addEventListener('pointermove', (e) => {
    pointer = e; kick();
    if (!drag) { const i = pickAt(e); if (i !== hover) { hover = i; cv.style.cursor = i >= 0 ? 'pointer' : 'grab'; } return; }
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved) {
      if (Math.abs(dx) < 6) return;
      if (e.pointerType !== 'mouse' && Math.abs(dy) > Math.abs(dx)) { drag = null; return; } // a vertical swipe scrolls the page
      drag.moved = true; cv.setPointerCapture(e.pointerId); cv.style.cursor = 'grabbing'; hover = -1;
    }
    target = clamp(drag.t0 - dx / ppu, minX() - 0.6, maxX() + 0.6); // a little give past the ends
    const now = performance.now(); drag.v = (drag.lx - e.clientX) / ppu / Math.max(0.008, (now - drag.lt) / 1000); drag.lx = e.clientX; drag.lt = now;
  });
  const up = (e) => {
    if (!drag) return;
    const d = drag; drag = null; cv.style.cursor = hover >= 0 ? 'pointer' : 'grab';
    if (d.moved) { target = clamp(target + clamp(d.v, -14, 14) * 0.32, minX(), maxX()); kick(); return; } // fling
    const i = pickAt(e); if (i >= 0) pick(S[i]);
  };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', () => { drag = null; target = clamp(target, minX(), maxX()); kick(); });
  cv.addEventListener('pointerleave', () => { pointer = null; if (!drag) hover = -1; kick(); });
  cv.addEventListener('wheel', (e) => {
    const dx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.shiftKey ? e.deltaY : 0;
    if (!dx) return; e.preventDefault();
    target = clamp(target + dx / ppu, minX(), maxX()); kick();
  }, { passive: false });

  // a click: a stand-in element where the spine is on screen, so the pop-out lifts it from exactly there
  let proxy = null, picked = null;
  function pick(s) {
    const v = new THREE.Vector3(), r = cv.getBoundingClientRect();
    const pts = [[-s.w / 2, 0], [s.w / 2, 0], [-s.w / 2, s.ht], [s.w / 2, s.ht]].map(([px, py]) => {
      v.set(s.mesh.position.x + px, py + s.lift, s.out).project(cam);
      return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
    });
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    if (!proxy) { proxy = document.createElement('a'); proxy.className = 'spine shelfproxy'; proxy.setAttribute('aria-hidden', 'true'); document.body.appendChild(proxy); }
    Object.assign(proxy.style, { left: Math.min(...xs) + 'px', top: Math.min(...ys) + 'px', width: Math.max(...xs) - Math.min(...xs) + 'px', height: Math.max(...ys) - Math.min(...ys) + 'px', background: s.P[0] });
    proxy.classList.remove('out'); picked = s; hover = -1;
    h.pick(s.m, proxy);
  }
  // while it is out, its place on the shelf is empty
  const mo = new MutationObserver(() => kick());
  const watchProxy = () => { if (proxy && !proxy._w) { proxy._w = 1; mo.observe(proxy, { attributes: true, attributeFilter: ['class'] }); } };

  // ---- the loop: runs only while something is moving ----
  function kick() { if (!raf && visible) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  function frame(now) {
    raf = 0;
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016); last = now;
    // edge scrolling: the closer the mouse is to an edge, the faster the shelf glides that way
    if (pointer && !drag && pointer.pointerType === 'mouse') {
      const r = cv.getBoundingClientRect(), f = (pointer.clientX - r.left) / r.width, z = 0.22;
      const v = f < z ? -(((z - f) / z) ** 2) : f > 1 - z ? ((f - (1 - z)) / z) ** 2 : 0;
      if (v && ((v < 0 && target > minX()) || (v > 0 && target < maxX()))) { target += v * 7.5 * dt; settleT = now; }
    }
    if (!drag) target = clamp(target, minX(), maxX());
    const prev = camX; camX += (target - camX) * damp(drag ? 22 : 7.5, dt);
    vel = (camX - prev) / dt;
    const lean = clamp(-vel * 0.03, -0.14, 0.14);
    let moving = Math.abs(target - camX) > 0.0005 || Math.abs(vel) > 0.002;
    const lo = camX - vw / 2 - 1.2, hi = camX + vw / 2 + 1.2;
    watchProxy();
    for (const s of S) {
      s.x += (s.tx - s.x) * damp(10, dt);
      const isOut = picked === s && proxy && proxy.classList.contains('out');
      s.mesh.visible = s.show && !isOut;
      const near = Math.abs(s.x - camX) / (vw / 2 + 0.001);
      const rzT = lean * s.seed * (1 - clamp(near, 0, 1) * 0.35);
      s.rz += (rzT - s.rz) * damp(5 + s.seed * 2, dt);
      const hov = S.indexOf(s) === hover || isOut; // while it is out (and as it comes back) it holds its pulled-forward pose
      s.out += ((hov ? 0.34 : 0) - s.out) * damp(12, dt);
      s.lift += ((hov ? 0.07 : 0) - s.lift) * damp(12, dt);
      s.mesh.position.set(s.x, s.lift, s.out);
      s.mesh.rotation.set(0, hov ? -0.06 : 0, s.rz);
      if (Math.abs(s.tx - s.x) > 0.001 || Math.abs(rzT - s.rz) > 0.0008 || Math.abs((hov ? 0.34 : 0) - s.out) > 0.001) moving = true;
      if (!s.loaded && s.show && s.x > lo && s.x < hi) load(s);
    }
    // the camera leans into the motion; the lamp follows the pointer
    const ly = vh * 0.47;
    cam.position.set(camX, ly + 0.35, dist);
    cam.lookAt(camX + clamp(vel * 0.05, -0.6, 0.6), ly, 0);
    if (pointer) {
      const r = cv.getBoundingClientRect(), px = camX + (((pointer.clientX - r.left) / r.width) - 0.5) * vw;
      lamp.position.set(px, ly + 0.6, 2.4); lamp.intensity += (2.2 - lamp.intensity) * damp(8, dt);
      if (Math.abs(2.2 - lamp.intensity) > 0.01) moving = true;
    } else { lamp.intensity += (0 - lamp.intensity) * damp(5, dt); if (lamp.intensity > 0.01) moving = true; }
    R.render(scene, cam);
    if (h.onScroll) h.onScroll((camX - minX()) / Math.max(0.001, maxX() - minX()), Math.min(1, vw / total), camX <= minX() + 0.02, camX >= maxX() - 0.02);
    if (moving) settleT = now; // nothing redraws behind the pop-out once the gap is drawn
    if (now - settleT < 400) kick();
  }

  const io = new IntersectionObserver((es) => { visible = es[0].isIntersecting; if (visible) kick(); }, { rootMargin: '200px' });
  io.observe(rail);
  const ro = new ResizeObserver(() => size()); ro.observe(rail);
  layout(true); size(); camX = target = minX(); kick();

  return {
    scrollBy(dir) { target = clamp(target + dir * vw * 0.8, minX(), maxX()); kick(); },
    setProgress(p) { if (drag && drag.moved) return; target = minX() + clamp(p, 0, 1) * (maxX() - minX()); kick(); },
    range() { return Math.max(0, (maxX() - minX()) * ppu); },
    filter(q) { let n = 0; for (const s of S) { s.show = !q || s.q.includes(q); if (s.show) n++; } layout(false); target = minX(); kick(); return n; },
    destroy() {
      cancelAnimationFrame(raf); io.disconnect(); ro.disconnect(); mo.disconnect();
      scene.traverse((o) => { if (o.geometry) o.geometry.dispose(); [].concat(o.material || []).forEach((mt) => { if (mt.map) mt.map.dispose(); mt.dispose(); }); });
      R.dispose(); R.forceContextLoss && R.forceContextLoss(); cv.remove(); if (proxy) proxy.remove();
    },
  };
}
