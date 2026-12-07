// The shelf's pop-out as a real object: a book (cover, spine, page block), a film case or a record
// sleeve with its vinyl, lifted off the shelf in 3D, set down beside the review, and put back on close.
// Loaded on demand; the page falls back to its flat animation where WebGL is missing.
import * as THREE from './vendor/three.module.min.js';

const FOV = 26, DIST = 15;
let R, scene, cam, cv, raf = 0, last = 0, idleT = 0;
let obj = null, pose = null, live = null, tw = null, idle = false, targetEl = null, slotKind = 'face';
const off = { rx: 0, ry: 0, vx: 0, vy: 0 };
let drag = null;

// CSS-style cubic-bezier easing: soft departures and long, gentle landings
function bezier(x1, y1, x2, y2) {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx, cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const X = (t) => ((ax * t + bx) * t + cx) * t, Y = (t) => ((ay * t + by) * t + cy) * t, dX = (t) => (3 * ax * t + 2 * bx) * t + cx;
  return (x) => { if (x <= 0) return 0; if (x >= 1) return 1; let t = x; for (let i = 0; i < 6; i++) { const d = dX(t); if (Math.abs(d) < 1e-6) break; t -= (X(t) - x) / d; } return Y(Math.min(1, Math.max(0, t))); };
}
const EASE_UP = bezier(0.22, 0.72, 0.16, 1);   // picking up: moves at once, settles slowly
const EASE_DOWN = bezier(0.45, 0.02, 0.2, 1);  // putting back: eases out of your hand, glides into the gap
const smooth = (a, b, t) => { t = Math.min(1, Math.max(0, (t - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;

export function supported() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; }
}

function init() {
  cv = document.createElement('canvas');
  cv.className = 'book3d';
  const iov = document.getElementById('iov');
  iov.insertBefore(cv, iov.querySelector('.iovbox'));
  R = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true, powerPreference: 'high-performance' });
  R.setClearColor(0x000000, 0);
  R.outputColorSpace = THREE.SRGBColorSpace;
  R.toneMapping = THREE.NoToneMapping;
  scene = new THREE.Scene();
  cam = new THREE.PerspectiveCamera(FOV, 1, 0.1, 100);
  cam.position.set(0, 0, DIST);
  scene.add(new THREE.HemisphereLight(0xfff4e2, 0x1b1d2a, 1.25));
  const key = new THREE.DirectionalLight(0xffffff, 2.1); key.position.set(-5, 7, 9); scene.add(key);
  const rim = new THREE.DirectionalLight(0xbfe6ff, 0.7); rim.position.set(7, -3, -2); scene.add(rim);
  addEventListener('resize', resize);
  resize();
}
function resize() {
  if (!R) return;
  R.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5)); // full-screen canvas: 1.5× is sharp enough and much lighter
  R.setSize(innerWidth, innerHeight, false);
  cam.aspect = innerWidth / innerHeight; cam.updateProjectionMatrix();
  if (obj && targetEl && !tw) pose = targetPose();
}

// screen rectangle → position and scale on the z = 0 plane (objects are 1 unit tall)
const kpx = () => (2 * DIST * Math.tan((FOV * Math.PI) / 360)) / innerHeight;
function fromRect(r) {
  const k = kpx();
  return { x: (r.left + r.width / 2 - innerWidth / 2) * k, y: -(r.top + r.height / 2 - innerHeight / 2) * k, s: r.height * k };
}
function slotPose(r) {
  const p = fromRect(r);
  if (slotKind === 'spine') return { ...p, z: -(obj.w / 2) * p.s, rx: 0.05, ry: Math.PI / 2, rz: 0, disc: 0 };
  return { ...p, z: -(obj.d / 2) * p.s, rx: 0, ry: 0, rz: 0, disc: 0 };
}
function targetPose() {
  const r = targetEl.getBoundingClientRect(), p = fromRect(r);
  const s = p.s * (obj.kind === 'music' ? 0.86 : 0.93);
  const music = obj.kind === 'music';
  return { x: p.x - (music ? 0.12 * s : 0), y: p.y, z: 0, s, rx: music ? 0.06 : 0.1, ry: music ? 0.32 : 0.46, rz: music ? -0.02 : -0.035, disc: music ? 1 : 0 };
}

/* ---------- textures drawn on the fly ---------- */
const rgb = (c, f = 1) => `rgb(${c.map((v) => Math.round(Math.min(255, v * f))).join(',')})`;
const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
function avgColor(img) {
  try {
    const c = document.createElement('canvas'); c.width = c.height = 10;
    const x = c.getContext('2d'); x.drawImage(img, 0, 0, 10, 10);
    const d = x.getImageData(0, 0, 10, 10).data; let r = 0, g = 0, b = 0;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
    const n = d.length / 4; return [r / n, g / n, b / n];
  } catch { return [58, 60, 72]; }
}
function tex(c) { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = R.capabilities.getMaxAnisotropy(); return t; }
// the spine is drawn exactly like the shelf's own spines: same palette, glyph, title and author
export function filmSpineCanvas(m, P, d, img) {
  const [bg, ink, ac] = P;
  const H = 1536, W = Math.max(80, Math.round(d * H));
  const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, '#26262c'); g.addColorStop(0.14, '#0d0d10'); g.addColorStop(0.48, '#141418'); g.addColorStop(0.86, '#0c0c0f'); g.addColorStop(1, '#2a2a31');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  if (img) { // the poster continues round onto the spine, under a dark veil
    const sc = H / img.naturalHeight, pw = img.naturalWidth * sc;
    x.drawImage(img, -(pw * 0.32 - W / 2), 0, pw, H);
    const v = x.createLinearGradient(0, 0, 0, H); v.addColorStop(0, 'rgba(8,8,10,.28)'); v.addColorStop(1, 'rgba(8,8,10,.62)');
    x.fillStyle = v; x.fillRect(0, 0, W, H);
    const e = x.createLinearGradient(0, 0, W, 0); e.addColorStop(0, 'rgba(255,255,255,.16)'); e.addColorStop(0.14, 'rgba(255,255,255,0)'); e.addColorStop(0.86, 'rgba(255,255,255,0)'); e.addColorStop(1, 'rgba(255,255,255,.12)');
    x.fillStyle = e; x.fillRect(0, 0, W, H);
  }
  x.shadowColor = 'rgba(0,0,0,.85)'; x.shadowBlur = img ? W * 0.06 : 0;
  const bh = H * 0.12; x.fillStyle = bg; x.fillRect(0, 0, W, bh);            // colour band
  x.fillStyle = ac; x.fillRect(0, bh + H * 0.008, W, H * 0.0065);            // accent rule
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillStyle = ink; x.font = `400 ${Math.round(W * 0.32)}px "IBM Plex Mono", monospace`; x.fillText('▲', W / 2, bh * 0.52);
  x.save(); x.translate(W / 2, H * 0.55); x.rotate(-Math.PI / 2); x.fillStyle = '#eeeeee';
  let fs = Math.round(W * 0.48); const face = (n) => `400 ${n}px "Instrument Serif", Georgia, serif`; x.font = face(fs);
  while (x.measureText(m.title).width > H * 0.5 && fs > 12) { fs -= 2; x.font = face(fs); }
  x.fillText(m.title, 0, 0); x.restore();
  const sub = (String(m.by || '').split(',')[0].trim().split(/\s+/).pop() || m.year || '').toUpperCase();
  if (m.runtime) { x.globalAlpha = 0.8; x.fillStyle = '#eeeeee'; x.font = `600 ${Math.round(W * 0.17)}px "IBM Plex Mono", monospace`; x.fillText(`${m.runtime}′`, W / 2, H * 0.975); if (m.cc) { x.font = `500 ${Math.round(W * 0.14)}px "IBM Plex Mono", monospace`; x.fillText(m.cc, W / 2, H * 0.948); } x.globalAlpha = 1; }
  if (sub) { x.save(); x.translate(W / 2, H * (m.runtime ? 0.85 : 0.92)); x.rotate(-Math.PI / 2); x.globalAlpha = 0.75; x.fillStyle = '#eeeeee'; x.font = `500 ${Math.round(W * 0.19)}px "IBM Plex Mono", monospace`; x.fillText(sub, 0, 0); x.restore(); }
  x.fillStyle = 'rgba(255,255,255,.22)'; x.fillRect(0, 0, 2, H); x.fillStyle = 'rgba(255,255,255,.12)'; x.fillRect(W - 2, 0, 2, H); // clear plastic edges
  return c;
}
export function spineCanvas(m, P, d, kind, img) {
  const [bg, ink, ac] = P;
  const H = 1024, W = Math.max(48, Math.round(d * H));
  const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
  const film = kind === 'film', music = kind === 'music';
  x.fillStyle = film ? '#141416' : bg; x.fillRect(0, 0, W, H);
  if (film) { x.fillStyle = bg; x.fillRect(0, 0, W, H * 0.15); }
  if (img && kind === 'book' && /^#[0-9a-f]{6}$/i.test(bg)) { // the cover wraps round: its left edge, under a veil of the spine colour
    const sc = H / img.naturalHeight; x.drawImage(img, 0, 0, img.naturalWidth * sc, H);
    const v = x.createLinearGradient(0, 0, 0, H); v.addColorStop(0, bg + '8c'); v.addColorStop(1, bg + 'c4');
    x.fillStyle = v; x.fillRect(0, 0, W, H);
  }
  if (music) { const g = x.createLinearGradient(0, 0, W, 0); g.addColorStop(0, 'rgba(255,255,255,.5)'); g.addColorStop(0.3, 'rgba(255,255,255,.15)'); g.addColorStop(1, 'rgba(255,255,255,.35)'); x.fillStyle = g; x.fillRect(0, 0, W, H); }
  // the same inset light and shade as the shelf spine
  x.fillStyle = 'rgba(255,255,255,.14)'; x.fillRect(0, 0, W * 0.07, H);
  x.fillStyle = 'rgba(0,0,0,.22)'; x.fillRect(W * 0.91, 0, W * 0.09, H);
  const text = film ? '#eeeeee' : ink;
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillStyle = film ? ink : music ? ink : ac; x.font = `400 ${Math.round(W * 0.34)}px "IBM Plex Mono", monospace`;
  x.fillText(film ? '▲' : music ? '●' : '◆', W / 2, H * (film ? 0.075 : 0.05));
  // title and author read bottom-to-top, like the spines on the shelf
  x.save(); x.translate(W / 2, H * (film ? 0.52 : 0.48)); x.rotate(-Math.PI / 2);
  x.fillStyle = text;
  let fs = Math.round(W * (music ? 0.42 : 0.5)); const face = (n) => `400 ${n}px "Instrument Serif", Georgia, serif`; x.font = face(fs);
  const max = H * (music ? 0.8 : 0.62); while (x.measureText(m.title).width > max && fs > 10) { fs -= 2; x.font = face(fs); }
  x.fillText(m.title, 0, 0);
  x.restore();
  if (m.by && !music) {
    x.save(); x.translate(W / 2, H * 0.9); x.rotate(-Math.PI / 2);
    x.globalAlpha = 0.75; x.fillStyle = text; x.font = `500 ${Math.round(W * 0.2)}px "IBM Plex Mono", monospace`;
    x.fillText(String(m.by).trim().split(/\s+/).pop().toUpperCase(), 0, 0);
    x.restore();
  }
  return c;
}
function pagesTex(vertical) {
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S; const x = c.getContext('2d');
  x.fillStyle = '#ece4cd'; x.fillRect(0, 0, S, S);
  for (let i = 0; i < S; i += 2) {
    x.fillStyle = `rgba(90,78,52,${0.04 + Math.random() * 0.1})`;
    vertical ? x.fillRect(i, 0, 1, S) : x.fillRect(0, i, S, 1);
  }
  const g = vertical ? x.createLinearGradient(0, 0, S, 0) : x.createLinearGradient(0, 0, 0, S);
  g.addColorStop(0, 'rgba(0,0,0,.18)'); g.addColorStop(0.08, 'rgba(0,0,0,0)'); g.addColorStop(0.92, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.18)');
  x.fillStyle = g; x.fillRect(0, 0, S, S);
  return tex(c);
}
function discTex(col) {
  const S = 1024, c = document.createElement('canvas'); c.width = c.height = S; const x = c.getContext('2d'), h = S / 2;
  x.fillStyle = '#0c0c0e'; x.beginPath(); x.arc(h, h, h, 0, 7); x.fill();
  for (let r = h * 0.36; r < h * 0.98; r += 2.2) { x.strokeStyle = `rgba(255,255,255,${0.025 + Math.random() * 0.035})`; x.lineWidth = 1; x.beginPath(); x.arc(h, h, r, 0, 7); x.stroke(); }
  const sheen = x.createConicGradient(0.6, h, h); // the light band across the grooves
  sheen.addColorStop(0, 'rgba(255,255,255,0)'); sheen.addColorStop(0.08, 'rgba(255,255,255,.13)'); sheen.addColorStop(0.16, 'rgba(255,255,255,0)');
  sheen.addColorStop(0.5, 'rgba(255,255,255,0)'); sheen.addColorStop(0.58, 'rgba(255,255,255,.10)'); sheen.addColorStop(0.66, 'rgba(255,255,255,0)'); sheen.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = sheen; x.beginPath(); x.arc(h, h, h * 0.98, 0, 7); x.arc(h, h, h * 0.35, 0, 7, true); x.fill();
  x.fillStyle = col; x.beginPath(); x.arc(h, h, h * 0.33, 0, 7); x.fill();
  x.fillStyle = 'rgba(0,0,0,.18)'; x.beginPath(); x.arc(h, h, h * 0.33, 0, 7); x.arc(h, h, h * 0.3, 0, 7, true); x.fill();
  x.fillStyle = '#e9dbab'; x.beginPath(); x.arc(h, h, h * 0.025, 0, 7); x.fill();
  return tex(c);
}

const filmSpineTex = (m, P, d, img) => tex(filmSpineCanvas(m, P, d, img));
const spineTex = (m, P, d, kind, img) => tex(spineCanvas(m, P, d, kind, img));

/* ---------- films: a DVD keep-case that opens on its hinge to show the disc ---------- */
const CW = 0.71, CD = 0.074; // a DVD case is 135 × 190 × 14 mm
function cv2(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; }
function rrect(x, X, Y, W, H, r) { x.beginPath(); x.moveTo(X + r, Y); x.arcTo(X + W, Y, X + W, Y + H, r); x.arcTo(X + W, Y + H, X, Y + H, r); x.arcTo(X, Y + H, X, Y, r); x.arcTo(X, Y, X + W, Y, r); x.closePath(); }
function drawCover(x, img, X, Y, W, H) { // object-fit: cover
  const ir = img.naturalWidth / img.naturalHeight, r = W / H;
  let sw = img.naturalWidth, sh = img.naturalHeight, sx = 0, sy = 0;
  if (ir > r) { sw = sh * r; sx = (img.naturalWidth - sw) / 2; } else { sh = sw / r; sy = (img.naturalHeight - sh) / 2; }
  x.drawImage(img, sx, sy, sw, sh, X, Y, W, H);
}
function caseFront(img, P) {
  const W = 710, H = 1000, [c, x] = cv2(W, H);
  x.fillStyle = '#0b0b0e'; x.fillRect(0, 0, W, H);
  const L = 44, T = 26; // poster sits under the clear sleeve, a ridge on the hinge side
  if (img) drawCover(x, img, L, T, W - L - 22, H - T * 2); else { x.fillStyle = P[0]; x.fillRect(L, T, W - L - 22, H - T * 2); }
  const g = x.createLinearGradient(0, 0, W, H); // the plastic sleeve catches the light
  g.addColorStop(0, 'rgba(255,255,255,.16)'); g.addColorStop(0.32, 'rgba(255,255,255,.03)'); g.addColorStop(0.55, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(255,255,255,.06)');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  for (let i = 0; i < 6; i++) { x.fillStyle = i % 2 ? 'rgba(255,255,255,.07)' : 'rgba(0,0,0,.35)'; x.fillRect(8 + i * 5, 0, 3, H); }
  x.strokeStyle = 'rgba(255,255,255,.08)'; x.lineWidth = 3; x.strokeRect(L - 2, T - 2, W - L - 18, H - T * 2 + 4);
  return tex(c);
}
function caseBack(img, m, P) {
  const W = 710, H = 1000, [c, x] = cv2(W, H);
  x.fillStyle = '#0b0b0e'; x.fillRect(0, 0, W, H);
  if (img) { x.save(); x.filter = 'blur(28px) brightness(.45) saturate(1.2)'; drawCover(x, img, -40, -40, W + 80, H + 80); x.restore(); }
  else { x.fillStyle = P[0]; x.globalAlpha = 0.35; x.fillRect(0, 0, W, H); x.globalAlpha = 1; }
  x.fillStyle = '#f1ede6'; let ts = 64; x.font = `400 ${ts}px "Instrument Serif", Georgia, serif`;
  while (x.measureText(m.title).width > 590 && ts > 34) { ts -= 2; x.font = `400 ${ts}px "Instrument Serif", Georgia, serif`; }
  x.fillText(m.title, 60, 130);
  if (m.synopsis) { // the synopsis, set like the blurb on a DVD back
    let fs = 27, lines;
    const wrap = () => { x.font = `400 ${fs}px Newsreader, Georgia, serif`; const out = []; let line = '';
      for (const w of m.synopsis.split(' ')) { const t = line ? line + ' ' + w : w; if (x.measureText(t).width > 590 && line) { out.push(line); line = w; } else line = t; }
      if (line) out.push(line); return out; };
    lines = wrap(); while (lines.length * fs * 1.38 > 330 && fs > 18) { fs -= 1; lines = wrap(); }
    const max = Math.floor(330 / (fs * 1.38)); if (lines.length > max) { lines = lines.slice(0, max); lines[max - 1] = lines[max - 1].replace(/\s*\S*$/, '…'); }
    x.fillStyle = 'rgba(241,237,230,.88)'; lines.forEach((l, i) => x.fillText(l, 60, 190 + i * fs * 1.38));
  } else {
    x.fillStyle = 'rgba(241,237,230,.35)';
    for (let i = 0; i < 9; i++) x.fillRect(60, 190 + i * 34, i === 8 ? 280 : 560 - (i * 37) % 90, 12);
  }
  if (img) { x.save(); rrect(x, 60, 540, 260, 160, 6); x.clip(); drawCover(x, img, 60, 540, 260, 160); x.restore(); x.save(); rrect(x, 350, 540, 300, 160, 6); x.clip(); drawCover(x, img, 300, 470, 400, 300); x.restore(); }
  x.fillStyle = 'rgba(241,237,230,.25)'; x.fillRect(60, 900, 590, 2);
  // the credits block
  const credit = [m.by && 'A FILM BY ' + m.by.toUpperCase(), m.runtime && m.runtime + ' MINUTES', m.country && m.country.toUpperCase(), m.year].filter(Boolean).join('  ·  ') || 'WIDESCREEN';
  x.fillStyle = 'rgba(241,237,230,.6)'; let cs = 20; x.font = `500 ${cs}px "IBM Plex Mono", monospace`;
  while (x.measureText(credit).width > 590 && cs > 12) { cs -= 1; x.font = `500 ${cs}px "IBM Plex Mono", monospace`; }
  x.fillText(credit, 60, 940);
  if (m.genre) { x.fillStyle = 'rgba(241,237,230,.35)'; x.font = '500 15px "IBM Plex Mono", monospace'; x.fillText(m.genre.toUpperCase(), 60, 968); }
  for (let i = 0; i < 6; i++) { x.fillStyle = i % 2 ? 'rgba(255,255,255,.07)' : 'rgba(0,0,0,.35)'; x.fillRect(W - 30 + i * 4, 0, 2, H); }
  return tex(c);
}
function buildCase(m, img, coverUrl, P, fallbackUrl) {
  const w = CW, d = CD;
  const plastic = new THREE.MeshPhysicalMaterial({ color: 0x0c0c0f, roughness: 0.35, clearcoat: 0.6, clearcoatRoughness: 0.25 });
  const front = new THREE.MeshPhysicalMaterial({ roughness: 0.4, clearcoat: 1, clearcoatRoughness: 0.12 });
  const back = new THREE.MeshPhysicalMaterial({ roughness: 0.45, clearcoat: 0.8, clearcoatRoughness: 0.2 });
  const spineM = new THREE.MeshPhysicalMaterial({ roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.1 });
  back.color.set(0x111114);
  let backT = 0;
  const paintBack = (im) => { clearTimeout(backT); backT = setTimeout(() => (window.requestIdleCallback || setTimeout)(() => { if (!obj) return; if (back.map) back.map.dispose(); back.map = caseBack(im, m, P); back.color.set(0xffffff); back.needsUpdate = true; }), 1400); };
  const paint = (im) => { for (const [mt, t] of [[front, caseFront(im, P)], [spineM, filmSpineTex(m, P, d, im)]]) { if (mt.map) mt.map.dispose(); mt.map = t; mt.needsUpdate = true; } paintBack(im); };
  const ok = img && img.complete && img.naturalWidth;
  paint(ok ? img : null);
  if (!ok && coverUrl) { const im = new Image(); im.onload = () => paint(im); im.onerror = () => { if (fallbackUrl) { const f = new Image(); f.onload = () => paint(f); f.src = fallbackUrl; } }; im.src = coverUrl; }
  const group = new THREE.Group(); group.rotation.order = 'YXZ';
  const r = d * 0.16, inset = 0.012; // the spine side is moulded: rounded edges either side of the printed insert
  const body = new THREE.Mesh(new THREE.BoxGeometry(w - inset, 1, d), [plastic, plastic, plastic, plastic, front, back]);
  body.position.x = inset / 2; group.add(body);
  for (const z of [d / 2 - r, -d / 2 + r]) {
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 1, 24), plastic);
    rod.position.set(-w / 2 + r, 0, z); group.add(rod);
  }
  const spine = new THREE.Mesh(new THREE.PlaneGeometry(d - r * 0.8, 1), spineM);
  spine.rotation.y = -Math.PI / 2; spine.position.x = -w / 2 + 0.0015; group.add(spine);
  scene.add(group);
  return { group, body, disc: null, kind: 'film', w, d };
}

/* ---------- the object ---------- */
function build(m, img, coverUrl, P, fallbackUrl) {
  const kind = m.type === 'music' ? 'music' : m.type === 'film' ? 'film' : 'book';
  if (kind === 'film') return buildCase(m, img, coverUrl, P || ['#3a3c48', '#f1e7c9', '#e9dbab'], fallbackUrl);
  const ok = img && img.complete && img.naturalWidth;
  P = P || ['#3a3c48', '#f1e7c9', '#e9dbab'];
  const aspect = ok ? img.naturalWidth / img.naturalHeight : kind === 'music' ? 1 : 0.667;
  const w = kind === 'music' ? 1 : Math.min(0.82, Math.max(0.56, aspect));
  const d = kind === 'music' ? 0.024 : kind === 'film' ? 0.07 : Math.min(0.24, Math.max(0.08, 0.05 + (+m.pages || 320) / 3000));
  const coverMap = ok ? Object.assign(new THREE.Texture(img), { colorSpace: THREE.SRGBColorSpace, needsUpdate: true }) : null;
  const cover = new THREE.MeshStandardMaterial({ map: coverMap, color: coverMap ? 0xffffff : new THREE.Color(P[0]), roughness: kind === 'film' ? 0.32 : 0.55, metalness: 0 });
  let spineRef = null;
  const put = (t) => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = R.capabilities.getMaxAnisotropy(); cover.map = t; cover.color.set(0xffffff); cover.needsUpdate = true;
    if (spineRef && kind === 'book' && t.image) { spineRef.map.dispose(); spineRef.map = spineTex(m, P, d, 'book', t.image); spineRef.needsUpdate = true; } };
  if (!coverMap && coverUrl) new THREE.TextureLoader().load(coverUrl, put, undefined, () => { if (fallbackUrl) new THREE.TextureLoader().load(fallbackUrl, put); });
  const back = new THREE.MeshStandardMaterial({ color: new THREE.Color(kind === 'film' ? '#141416' : P[0]), roughness: 0.6 });
  let side, top, spine;
  if (kind === 'book') {
    side = new THREE.MeshStandardMaterial({ map: pagesTex(true), roughness: 0.95 });
    top = new THREE.MeshStandardMaterial({ map: pagesTex(false), roughness: 0.95 });
    spine = new THREE.MeshStandardMaterial({ map: spineTex(m, P, d, 'book', ok ? img : null), roughness: 0.6 });
  } else if (kind === 'film') {
    side = top = new THREE.MeshStandardMaterial({ color: 0x141418, roughness: 0.4 });
    spine = new THREE.MeshStandardMaterial({ map: spineTex(m, P, d, 'film'), roughness: 0.45 });
  } else {
    side = top = new THREE.MeshStandardMaterial({ color: new THREE.Color(P[0]), roughness: 0.7 });
    spine = new THREE.MeshStandardMaterial({ map: spineTex(m, P, d, 'music'), roughness: 0.7 });
  }
  spineRef = spine;
  const group = new THREE.Group();
  group.rotation.order = 'YXZ';
  const body = new THREE.Mesh(new THREE.BoxGeometry(w, 1, d), [side, spine, top, top, cover, back]);
  group.add(body);
  let disc = null;
  if (kind === 'music') {
    const dm = new THREE.MeshStandardMaterial({ map: discTex(P[0]), roughness: 0.28, metalness: 0.15 });
    const edge = new THREE.MeshStandardMaterial({ color: 0x0a0a0c, roughness: 0.4 });
    disc = new THREE.Mesh(new THREE.CylinderGeometry(0.47, 0.47, 0.006, 128), [edge, dm, dm]);
    disc.rotation.x = Math.PI / 2;
    disc.position.z = -0.002;
    group.add(disc);
  }
  scene.add(group);
  return { group, body, disc, kind, w, d };
}
function dispose() {
  if (!obj) return;
  scene.remove(obj.group);
  obj.group.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    [].concat(o.material || []).forEach((mt) => { if (mt.map && mt.map.isCanvasTexture) mt.map.dispose(); mt.dispose(); });
  });
  obj = null;
}

function apply(p) {
  const g = obj.group;
  g.position.set(p.x, p.y, p.z);
  g.rotation.set(p.rx + off.rx, p.ry + off.ry, p.rz);
  g.scale.setScalar(p.s);
  if (obj.disc) { obj.disc.position.x = obj.w * 0.4 * p.disc; obj.disc.rotation.y = idleT * 0.35; }
}
function mix(a, b, t, arc, ease) {
  const e = ease(t);
  const o = {};
  for (const k of ['x', 'y', 'z', 's', 'rx', 'ry', 'rz']) o[k] = lerp(a[k], b[k], e);
  const bump = Math.sin(Math.PI * e);
  o.z += bump * arc.z * Math.max(a.s, b.s);                 // comes off the shelf toward you
  o.ry += bump * arc.ry; o.rz += bump * arc.rz; o.rx += bump * arc.rx; // and turns over on the way
  o.disc = lerp(a.disc, b.disc, arc.discIn ? smooth(arc.film ? 0.62 : 0.55, 1, t) : smooth(0, arc.film ? 0.4 : 0.45, t));
  return o;
}
function frame(now) {
  raf = requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000 || 0.016); last = now;
  idleT += dt;
  let p = pose;
  if (tw) {
    const t = Math.min(1, (now - tw.t0) / tw.dur);
    p = mix(tw.from, tw.to, t, tw.arc, tw.ease);
    if (t >= 1) { const done = tw.done; pose = tw.to; tw = null; p = pose; if (done) { done(); if (!obj) return; } }
  } else if (idle && pose) {
    const it = idleT - idle;
    const a = smooth(0, 1.8, it); // the float fades in after landing, so there is no kink
    p = { ...pose, y: pose.y + Math.sin(it * 1.05) * 0.035 * pose.s * a, ry: pose.ry + Math.sin(it * 0.5) * 0.09 * a, rx: pose.rx + Math.sin(it * 0.8) * 0.025 * a };
  }
  if (!drag) {
    off.rx += off.vx * dt; off.ry += off.vy * dt;
    const f = Math.pow(0.04, dt); off.vx *= f; off.vy *= f;
    const back = 1 - Math.pow(0.3, dt); off.rx -= off.rx * back; off.ry -= off.ry * back * 0.6;
  }
  live = p;
  apply(p);
  R.render(scene, cam);
}
function stop() { cancelAnimationFrame(raf); raf = 0; R.clear(); }

function bindDrag(el) {
  el.onpointerdown = (e) => {
    if (tw) return;
    drag = { x: e.clientX, y: e.clientY, t: performance.now() };
    el.setPointerCapture(e.pointerId); el.classList.add('grabbing');
  };
  el.onpointermove = (e) => {
    if (!drag) return;
    const now = performance.now(), dx = e.clientX - drag.x, dy = e.clientY - drag.y, dts = Math.max(0.008, (now - drag.t) / 1000);
    off.ry += dx * 0.009; off.rx += dy * 0.006;
    off.vy = (dx * 0.009) / dts; off.vx = (dy * 0.006) / dts;
    drag = { x: e.clientX, y: e.clientY, t: now };
  };
  el.onpointerup = el.onpointercancel = () => { drag = null; el.classList.remove('grabbing'); };
}

// open({ m, img, coverUrl, slot, kind, target }) — slot: the element on the shelf (or null), target: where it lands
export function open({ m, img, coverUrl, fallbackUrl, slot, kind, pal, target, dragEl }) {
  if (!R) init();
  if (tw && tw.done) { const d = tw.done; tw = null; d(); }
  dispose();
  targetEl = target; slotKind = kind || 'face';
  obj = build(m, img, coverUrl, pal, fallbackUrl);
  off.rx = off.ry = off.vx = off.vy = 0;
  cv.style.opacity = '1';
  const to = targetPose();
  const r = slot && slot.getBoundingClientRect();
  const from = r && r.width ? slotPose(r) : { ...to, y: to.y - 2.2 * to.s, rx: to.rx + 0.5, s: to.s * 0.9, disc: 0 };
  tw = { from, to, t0: performance.now(), ease: EASE_UP, dur: (slotKind === 'spine' ? 1150 : 1000), arc: { z: 0.75, ry: slotKind === 'spine' ? 0.3 : -0.5, rz: 0.06, rx: -0.1, discIn: true, film: obj.kind === 'film' }, done: () => { idle = idleT; } };
  idle = false; pose = to; apply(from);
  bindDrag(dragEl || target);
  if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); }
}

// close(slot, done) — puts it back in its slot, or lets it drop away if the slot is off screen
export function close(slot, done) {
  if (!obj) { done && done(); return; }
  const from = { ...(live || pose) }; from.rx += off.rx; from.ry += off.ry;
  off.rx = off.ry = off.vx = off.vy = 0; drag = null; idle = false;
  const r = slot && slot.isConnected && slot.getBoundingClientRect();
  const rail = slot && slot.closest && slot.closest('.rail'), rr = rail && rail.getBoundingClientRect();
  const visible = r && r.width && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth && (!rr || (r.right > rr.left + 8 && r.left < rr.right - 8));
  const to = visible ? slotPose(r) : { ...from, y: from.y - 3 * from.s, rx: from.rx - 0.6, s: from.s * 0.85, disc: 0 };
  if (!visible) cv.style.opacity = '0';
  tw = {
    from, to, t0: performance.now(), ease: visible ? EASE_DOWN : EASE_UP, dur: (visible ? 900 : 600),
    arc: { z: visible ? 0.35 : 0, ry: visible && slotKind === 'spine' ? 0.2 : visible ? -0.3 : 0, rz: 0.04, rx: 0, discIn: false },
    done: () => { dispose(); stop(); done && done(); },
  };
}
export const busy = () => !!tw;

// compile every material the pop-out uses ahead of time (first use otherwise stalls a few frames)
export function warm() {
  if (!R) init();
  const tx = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); tx.needsUpdate = true; tx.colorSpace = THREE.SRGBColorSpace;
  const mats = [new THREE.MeshStandardMaterial(), new THREE.MeshStandardMaterial({ map: tx }), new THREE.MeshPhysicalMaterial({ clearcoat: 1 }), new THREE.MeshPhysicalMaterial({ clearcoat: 1, map: tx })];
  const g = new THREE.BoxGeometry(0.01, 0.01, 0.01), ms = mats.map((mt) => { const o = new THREE.Mesh(g, mt); o.position.z = -50; scene.add(o); return o; });
  try { R.compile(scene, cam); R.render(scene, cam); } catch {}
  ms.forEach((o) => scene.remove(o)); g.dispose(); mats.forEach((mt) => mt.dispose()); R.clear();
}
