"use strict";
// ---------------------------------------------------------------------------
// EcoFight world demo, 3D view: every model, built in code from simple shapes.
// A model is a list of parts: [shape, colour, position, size, rotation, part, pivot].
//   shape    box | ball | low (a rougher ball) | cyl | cone | disc | arch (half a ring) | trunk (a tapering cylinder)
//            leafA | leafB | frond: a flat card carrying a picture of leaves (see leafAtlas below)
//   part     0 for the rigid body; animals label the bits that move:
//            1-4 legs (front-left, front-right, back-left, back-right), 5 head, 6 tail, 7 jaw,
//            8-9 wings, and 10 to 11 for the python's body from tail to head
//   pivot    the point a moving part turns about (a hip, the neck, the wing root)
// Any part may add a tenth entry, true, to wear the bark picture (trunks and limbs always do).
// A leaf card may add two more entries: the point its light is worked out from (the middle of the crown it belongs to, so
// the whole crown shades as one soft mass), and how dark it is (cards inside the crown sit in shadow).
// Animals face +X, stand on y = 0 and are sized in tiles. A proper model file can replace any of
// these later: everything else only asks MODELS for a geometry by id.
// ---------------------------------------------------------------------------
let THREE = null;   // set by view3d.js once Three.js has loaded

// the palette of assets/brand/palette.json
const C = { canopy900: 0x0F2A1D, canopy700: 0x1F4D33, canopy500: 0x2F7D4F, leaf400: 0x58B368, leaf300: 0x8FD694, moss500: 0x7A9A3A, soil800: 0x3B2A1E, soil600: 0x6B4A32, soil400: 0x9C7350, sand300: 0xD9C08A,
  water700: 0x145C73, water500: 0x2396B0, water300: 0x7FD1DE, rock700: 0x4A4F57, rock500: 0x7B828C, rock300: 0xB3B9C2, swamp600: 0x4B5D3A, swamp400: 0x76875A, ember500: 0xE4572E, amber400: 0xF5B841,
  glow400: 0x5CE1C6, crimson500: 0xC8324B, bone100: 0xF4EFE3, ink900: 0x12181B, night800: 0x1B2440 };

const baseShapes = {};
function baseShape(name) {
  if (baseShapes[name]) return baseShapes[name];
  let g;
  if (name === "box") g = new THREE.BoxGeometry(1, 1, 1);
  else if (name === "ball") g = new THREE.IcosahedronGeometry(0.5, 1);
  else if (name === "low") g = new THREE.IcosahedronGeometry(0.5, 0);
  else if (name === "cyl") g = new THREE.CylinderGeometry(0.5, 0.5, 1, 7);
  else if (name === "cone") g = new THREE.ConeGeometry(0.5, 1, 7);
  else if (name === "disc") g = new THREE.CylinderGeometry(0.5, 0.5, 1, 12);
  else if (name === "trunk") g = new THREE.CylinderGeometry(0.3, 0.5, 1, 7);
  else if (name === "leafA" || name === "leafB") g = new THREE.PlaneGeometry(1, 1);
  else if (name === "frond") g = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);   // a frond grows from the bottom edge of its card
  else g = new THREE.TorusGeometry(0.5, 0.09, 5, 9, Math.PI);   // arch: half a ring standing on its ends
  return (baseShapes[name] = g.toNonIndexed());
}
// Leaf pictures: one small sheet, painted here, that every plant shares. Its four quarters are a spray of broad leaves, a
// denser spray of small ones, a plain white square (for trunks and everything solid) and a frond. The leaves are painted
// nearly white, so the model's own palette colour decides what green they are.
const CARD = { leafA: [0, 0.5], leafB: [0.5, 0.5], frond: [0.5, 0] };
let leafSheet = null;
function leafAtlas() { // the photographed sheet if it loaded (land3d.js), otherwise one painted here
  if (typeof PHOTO === "object" && PHOTO && PHOTO.leaves) return PHOTO.leaves;
  if (leafSheet) return leafSheet;
  const cv = document.createElement("canvas"); cv.width = cv.height = 512; const g = cv.getContext("2d"), r = mulberry32(2024);
  const leaf = (x, y, len, wide, turn, v) => { // one leaf: a pointed oval with a midrib, lit on one half
    g.save(); g.translate(x, y); g.rotate(turn); const tone = k => "rgb(" + Math.round(v * k * 0.9) + "," + Math.round(v * k) + "," + Math.round(v * k * 0.82) + ")";
    g.fillStyle = tone(1); g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(wide, -len * 0.45, 0, -len); g.quadraticCurveTo(-wide, -len * 0.45, 0, 0); g.fill();
    g.fillStyle = tone(0.86); g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(-wide, -len * 0.45, 0, -len); g.closePath(); g.fill();
    g.strokeStyle = tone(0.7); g.lineWidth = Math.max(1, len * 0.035); g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -len * 0.92); g.stroke(); g.restore(); };
  // broad leaves, fanning out from the middle; the ones drawn first are darker, as if underneath
  for (let k = 0; k < 54; k++) { const a = r() * 6.283, d = Math.sqrt(r()) * 64, len = 44 + r() * 26; leaf(128 + Math.cos(a) * d, 128 + Math.sin(a) * d, len, len * 0.36, a + 1.5708 + (r() - 0.5) * 1.1, 150 + k * 1.9); }
  // small leaves, close together
  for (let k = 0; k < 150; k++) { const a = r() * 6.283, d = Math.sqrt(r()) * 96, len = 20 + r() * 12; leaf(384 + Math.cos(a) * d, 128 + Math.sin(a) * d, len, len * 0.5, r() * 6.283, 140 + k * 0.76); }
  g.fillStyle = "#fff"; g.fillRect(0, 256, 256, 256);
  // a frond: leaflets in pairs along a stem that rises from the bottom of its square
  for (let s = 0; s < 3; s++) { const lean = (s - 1) * 0.42, bx = 384, by = 506, n = 15;
    for (let k = 1; k <= n; k++) { const t = k / n, x = bx + Math.sin(lean) * t * 236 + lean * t * t * 30, y = by - Math.cos(lean) * t * 236, len = (1 - t * 0.8) * (s === 1 ? 62 : 46) + 6, v = 170 + t * 70 - (s !== 1 ? 26 : 0);
      leaf(x, y, len, len * 0.2, lean + 1.05 - t * 0.5, v); leaf(x, y, len, len * 0.2, lean - 1.05 + t * 0.5, v); }
    g.strokeStyle = "rgb(150,170,130)"; g.lineWidth = 3; g.beginPath(); g.moveTo(bx, by); g.quadraticCurveTo(bx + Math.sin(lean) * 118, by - 130, bx + Math.sin(lean) * 236 + lean * 30, by - Math.cos(lean) * 236); g.stroke(); }
  leafSheet = new THREE.CanvasTexture(cv); leafSheet.colorSpace = THREE.SRGBColorSpace; leafSheet.anisotropy = 4; return leafSheet;
}
// A crown of leaf sprays: cards set over the skin of an egg shape, with every fifth one tucked inside it.
function crown(cx, cy, cz, rx, ry, rz, count, size, shape, seed, cols) {
  const r = mulberry32(seed), out = [], q = new THREE.Quaternion(), roll = new THREE.Quaternion(), e = new THREE.Euler(), zAxis = new THREE.Vector3(0, 0, 1), n = new THREE.Vector3();
  for (let k = 0; k < count; k++) {
    const v = 1 - (k + 0.5) / count * 1.5, a = k * 2.39996 + r() * 0.5, ring = Math.sqrt(Math.max(0, 1 - v * v)), inner = k % 5 === 4 ? 0.55 : 1;   // v: 1 at the top of the crown, -0.5 at its underside
    n.set(Math.cos(a) * ring, v, Math.sin(a) * ring); const px = cx + n.x * rx * inner, py = cy + n.y * ry * inner, pz = cz + n.z * rz * inner;
    n.y += 0.55; n.x += (r() - 0.5) * 0.7; n.z += (r() - 0.5) * 0.7; n.normalize();   // face outward and a little up, so a camera looking down sees leaves, not edges
    q.setFromUnitVectors(zAxis, n); roll.setFromAxisAngle(n, r() * 6.283); q.premultiply(roll); e.setFromQuaternion(q);
    const pick = Math.min(cols.length - 1, Math.max(0, Math.floor((0.5 - 0.5 * v) * cols.length + (r() - 0.5) * 1.3))), s = size * (0.8 + r() * 0.45) * (inner < 1 ? 1.15 : 1);
    out.push([shape, cols[pick], [px, py, pz], [s, s, s], [e.x, e.y, e.z], 0, null, [cx, cy - ry * 0.5, cz], inner < 1 ? 0.68 : 1]);
  }
  return out;
}
// a branch: a tapering limb from `from`, leaning `tilt` away from upright toward the compass direction `a`
function limb(col, from, a, tilt, len, thick) { const dx = Math.sin(tilt) * Math.cos(a), dy = Math.cos(tilt), dz = Math.sin(tilt) * Math.sin(a); return ["trunk", col, [from[0] + dx * len / 2, from[1] + dy * len / 2, from[2] + dz * len / 2], [thick, len, thick], [0, -a, -tilt]]; }

function buildModel(parts) { // merge the parts into one geometry with colour, part and pivot on every corner
  const pos = [], nor = [], col = [], prt = [], piv = [], uvs = [], bark = [];
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), n = new THREE.Vector3(), nm = new THREE.Matrix3(), c = new THREE.Color();
  for (const p of parts) {
    const g = baseShape(p[0]), P = g.attributes.position, Nn = g.attributes.normal, Uv = g.attributes.uv, s = p[3], r = p[4] || [0, 0, 0], pv = p[6] || [0, 0, 0], card = CARD[p[0]], from = p[7];
    e.set(r[0], r[1], r[2]); q.setFromEuler(e); m.compose(v.set(p[2][0], p[2][1], p[2][2]), q, n.set(s[0], s[1], s[2])); nm.getNormalMatrix(m); c.setHex(p[1]); if (p[8]) c.multiplyScalar(p[8]);
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i).applyMatrix4(m); n.fromBufferAttribute(Nn, i).applyMatrix3(nm).normalize();
      if (card) { if (from) n.set(v.x - from[0], v.y - from[1], v.z - from[2]).normalize(); else n.set(n.x * 0.3, 1, n.z * 0.3).normalize(); n.y += 0.35; n.normalize(); }   // a card is lit as part of its plant, not as a flat sheet
      pos.push(v.x, v.y, v.z); nor.push(n.x, n.y, n.z); col.push(c.r, c.g, c.b); prt.push(p[5] || 0); piv.push(pv[0], pv[1], pv[2]); bark.push(p[0] === "trunk" || p[9] ? 1 : 0);
      if (card) uvs.push(card[0] + (0.02 + Uv.getX(i) * 0.96) * 0.5, card[1] + (0.02 + Uv.getY(i) * 0.96) * 0.5); else uvs.push(0.25, 0.25);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("aPart", new THREE.Float32BufferAttribute(prt, 1)); g.setAttribute("aPivot", new THREE.Float32BufferAttribute(piv, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute("aBend", new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3).fill(1), 1)); g.setAttribute("aBark", new THREE.Float32BufferAttribute(bark, 1));   // aBend: how fully a point follows its part (1 here; a one-piece model file eases it in at the joints)
  g.computeBoundingSphere(); return g;
}
// four legs at (+-x, +-z), each turning about its hip
function legs(col, x1, x2, z, len, thick) { const h = [0, len, 0]; return [
  ["cyl", col, [x1, len / 2, z], [thick, len, thick], 0, 1, [x1, len, z]], ["cyl", col, [x1, len / 2, -z], [thick, len, thick], 0, 2, [x1, len, -z]],
  ["cyl", col, [x2, len / 2, z], [thick, len, thick], 0, 3, [x2, len, z]], ["cyl", col, [x2, len / 2, -z], [thick, len, thick], 0, 4, [x2, len, -z]]]; }
function sink(dy, parts) { for (const p of parts) if (!(p[5] >= 1 && p[5] <= 4)) { p[2] = [p[2][0], p[2][1] - dy, p[2][2]]; if (p[6]) p[6] = [p[6][0], p[6][1] - dy, p[6][2]]; } return parts; }   // lower everything but the legs
function eyes(col, x, y, z, size, part, pivot) { return [["low", col, [x, y, z], [size, size, size], 0, part, pivot], ["low", col, [x, y, -z], [size, size, size], 0, part, pivot]]; }

const MODEL_PARTS = {
  // ---------- animals ----------
  jaguar: () => { const n = [0.3, 0.46, 0], spots = [];
    for (let k = 0; k < 12; k++) { const a = k * 2.4, x = -0.24 + (k % 6) * 0.095, z = Math.sin(a) * 0.115, y = 0.37 + Math.sqrt(Math.max(0, 0.019 - z * z * 0.9)) * 0.92; spots.push(["low", C.soil800, [x, y, z], [0.07, 0.03, 0.06]]); }
    return sink(0.07, [["ball", C.amber400, [0, 0.37, 0], [0.7, 0.3, 0.3]], ["ball", C.sand300, [0.02, 0.3, 0], [0.54, 0.2, 0.24]], ...spots,
      ["ball", C.amber400, [0.4, 0.5, 0], [0.25, 0.23, 0.23], 0, 5, n], ["box", C.sand300, [0.52, 0.46, 0], [0.12, 0.1, 0.13], 0, 5, n], ["ball", C.ink900, [0.585, 0.485, 0], [0.04, 0.035, 0.05], 0, 5, n],
      ["cone", C.soil800, [0.36, 0.63, 0.085], [0.08, 0.09, 0.07], 0, 5, n], ["cone", C.soil800, [0.36, 0.63, -0.085], [0.08, 0.09, 0.07], 0, 5, n], ...eyes(C.ember500, 0.49, 0.545, 0.075, 0.04, 5, n),
      ["box", C.bone100, [0.5, 0.4, 0], [0.13, 0.035, 0.11], 0, 7, [0.42, 0.42, 0]],
      ...legs(C.amber400, 0.22, -0.22, 0.11, 0.24, 0.1), ["cyl", C.amber400, [-0.47, 0.44, 0], [0.055, 0.42, 0.055], [0, 0, 1.15], 6, [-0.3, 0.38, 0]], ["ball", C.soil800, [-0.66, 0.53, 0], [0.075, 0.075, 0.075], 0, 6, [-0.3, 0.38, 0]]]); },
  capybara: () => { const n = [0.24, 0.4, 0]; return [["ball", C.soil400, [0, 0.32, 0], [0.62, 0.37, 0.35]], ["ball", C.soil600, [-0.06, 0.38, 0], [0.5, 0.3, 0.3]],
    ["ball", C.soil400, [0.33, 0.43, 0], [0.27, 0.25, 0.25], 0, 5, n], ["box", C.soil600, [0.46, 0.4, 0], [0.13, 0.15, 0.19], 0, 5, n], ["ball", C.ink900, [0.53, 0.44, 0], [0.04, 0.04, 0.09], 0, 5, n],
    ["ball", C.soil800, [0.27, 0.57, 0.09], [0.06, 0.06, 0.05], 0, 5, n], ["ball", C.soil800, [0.27, 0.57, -0.09], [0.06, 0.06, 0.05], 0, 5, n], ...eyes(C.ink900, 0.41, 0.5, 0.105, 0.04, 5, n),
    ...legs(C.soil800, 0.2, -0.2, 0.11, 0.19, 0.085)]; },
  tapir: () => { const n = [0.3, 0.48, 0]; return [["ball", C.soil800, [0, 0.43, 0], [0.72, 0.43, 0.37]], ["box", C.soil600, [0.1, 0.63, 0], [0.4, 0.05, 0.05]],
    ["ball", C.soil800, [0.42, 0.5, 0], [0.29, 0.25, 0.23], 0, 5, n], ["cyl", C.soil800, [0.57, 0.4, 0], [0.085, 0.22, 0.085], [0, 0, -0.95], 5, n],
    ["ball", C.bone100, [0.34, 0.65, 0.09], [0.06, 0.07, 0.04], 0, 5, n], ["ball", C.bone100, [0.34, 0.65, -0.09], [0.06, 0.07, 0.04], 0, 5, n], ...eyes(C.bone100, 0.49, 0.54, 0.1, 0.035, 5, n),
    ...legs(C.soil800, 0.24, -0.24, 0.115, 0.32, 0.095), ["ball", C.soil800, [-0.37, 0.48, 0], [0.07, 0.07, 0.07], 0, 6, [-0.34, 0.48, 0]]]; },
  monkey: () => { const n = [0.08, 0.46, 0], t = [-0.16, 0.24, 0]; return [["ball", C.soil600, [0, 0.31, 0], [0.32, 0.36, 0.27], [0, 0, -0.25]], ["ball", C.sand300, [0.08, 0.3, 0], [0.2, 0.26, 0.2]],
    ["ball", C.soil600, [0.14, 0.57, 0], [0.23, 0.23, 0.23], 0, 5, n], ["ball", C.sand300, [0.21, 0.55, 0], [0.15, 0.16, 0.16], 0, 5, n], ...eyes(C.ink900, 0.275, 0.59, 0.045, 0.03, 5, n),
    ["ball", C.sand300, [0.13, 0.59, 0.12], [0.06, 0.08, 0.04], 0, 5, n], ["ball", C.sand300, [0.13, 0.59, -0.12], [0.06, 0.08, 0.04], 0, 5, n],
    ["cyl", C.soil600, [0.13, 0.16, 0.13], [0.06, 0.32, 0.06], 0, 1, [0.13, 0.32, 0.13]], ["cyl", C.soil600, [0.13, 0.16, -0.13], [0.06, 0.32, 0.06], 0, 2, [0.13, 0.32, -0.13]],
    ["cyl", C.soil600, [-0.09, 0.1, 0.12], [0.07, 0.2, 0.07], 0, 3, [-0.09, 0.2, 0.12]], ["cyl", C.soil600, [-0.09, 0.1, -0.12], [0.07, 0.2, 0.07], 0, 4, [-0.09, 0.2, -0.12]],
    ["cyl", C.soil600, [-0.3, 0.36, 0], [0.045, 0.36, 0.045], [0, 0, 0.9], 6, t], ["arch", C.soil600, [-0.46, 0.56, 0], [0.16, 0.16, 0.5], [0, 0, 0.6], 6, t]]; },
  crocodile: () => { const n = [0.34, 0.14, 0], ridge = []; for (let k = 0; k < 9; k++) ridge.push(["cone", C.canopy700, [-0.3 + k * 0.075, 0.25, 0], [0.06, 0.08, 0.06]]);
    const teeth = []; for (let k = 0; k < 5; k++) { teeth.push(["cone", C.bone100, [0.4 + k * 0.065, 0.085, 0.085], [0.025, 0.045, 0.025], [3.1416, 0, 0], 5, n], ["cone", C.bone100, [0.4 + k * 0.065, 0.085, -0.085], [0.025, 0.045, 0.025], [3.1416, 0, 0], 5, n]); }
    return [["ball", C.swamp400, [0, 0.14, 0], [0.74, 0.2, 0.3]], ["ball", C.sand300, [0, 0.09, 0], [0.62, 0.1, 0.24]], ...ridge,
      ["box", C.swamp400, [0.53, 0.16, 0], [0.42, 0.09, 0.2], 0, 5, n], ["ball", C.swamp400, [0.36, 0.2, 0], [0.16, 0.12, 0.22], 0, 5, n], ...eyes(C.amber400, 0.4, 0.25, 0.075, 0.05, 5, n), ...teeth,
      ["box", C.sand300, [0.52, 0.065, 0], [0.38, 0.045, 0.17], 0, 7, [0.34, 0.09, 0]],
      ...legs(C.swamp600, 0.22, -0.22, 0.17, 0.12, 0.075), ["cone", C.swamp400, [-0.64, 0.13, 0], [0.17, 0.62, 0.2], [0, 0, 1.5708], 6, [-0.34, 0.13, 0]]]; },
  python: () => { const out = []; const K = 14;
    for (let k = 0; k < K; k++) { const u = k / (K - 1), r = 0.07 + 0.075 * Math.sin(Math.min(1, u * 1.25) * 3.1416) + (k === K - 1 ? 0.04 : 0); out.push(["ball", k % 3 === 1 ? C.soil800 : C.moss500, [-0.66 + u * 1.2, r * 0.5, 0], [0.16, r, r * 1.15], 0, 10 + u]); }
    out.push(["ball", C.moss500, [0.6, 0.1, 0], [0.19, 0.12, 0.15], 0, 11], ...eyes(C.ember500, 0.64, 0.15, 0.055, 0.035, 11), ["box", C.crimson500, [0.72, 0.08, 0], [0.09, 0.012, 0.025], 0, 11]); return out; },
  frog: () => [["ball", C.leaf300, [0, 0.1, 0], [0.26, 0.17, 0.23]], ["ball", C.sand300, [0.02, 0.07, 0], [0.2, 0.1, 0.19]], ["ball", C.leaf400, [0.06, 0.13, 0], [0.18, 0.13, 0.2], 0, 5, [0, 0.1, 0]],
    ...eyes(C.amber400, 0.09, 0.2, 0.065, 0.075, 5, [0, 0.1, 0]), ...eyes(C.ink900, 0.115, 0.205, 0.07, 0.04, 5, [0, 0.1, 0]),
    ["ball", C.leaf400, [0.09, 0.03, 0.1], [0.07, 0.05, 0.06], 0, 1, [0.06, 0.06, 0.1]], ["ball", C.leaf400, [0.09, 0.03, -0.1], [0.07, 0.05, 0.06], 0, 2, [0.06, 0.06, -0.1]],
    ["ball", C.leaf400, [-0.1, 0.05, 0.12], [0.16, 0.08, 0.09], 0, 3, [-0.05, 0.08, 0.1]], ["ball", C.leaf400, [-0.1, 0.05, -0.12], [0.16, 0.08, 0.09], 0, 4, [-0.05, 0.08, -0.1]]],
  toucan: () => { const n = [0.06, 0.3, 0]; return [["ball", C.ink900, [0, 0.2, 0], [0.24, 0.22, 0.19], [0, 0, 0.35]], ["ball", C.bone100, [0.07, 0.22, 0], [0.13, 0.15, 0.15]],
    ["ball", C.ink900, [0.1, 0.36, 0], [0.15, 0.15, 0.15], 0, 5, n], ["cone", C.amber400, [0.27, 0.36, 0], [0.1, 0.26, 0.09], [0, 0, -1.5708], 5, n], ["cone", C.ember500, [0.33, 0.355, 0], [0.07, 0.13, 0.065], [0, 0, -1.5708], 5, n],
    ...eyes(C.water300, 0.15, 0.39, 0.06, 0.04, 5, n), ["box", C.ink900, [-0.17, 0.16, 0], [0.18, 0.03, 0.1], [0, 0, 0.4]], ["box", C.crimson500, [-0.1, 0.1, 0], [0.06, 0.03, 0.08]],
    ["box", C.ink900, [0, 0.25, 0.17], [0.2, 0.025, 0.24], 0, 8, [0, 0.25, 0.06]], ["box", C.ink900, [0, 0.25, -0.17], [0.2, 0.025, 0.24], 0, 9, [0, 0.25, -0.06]],
    ["cyl", C.rock500, [0.02, 0.05, 0.04], [0.02, 0.1, 0.02]], ["cyl", C.rock500, [0.02, 0.05, -0.04], [0.02, 0.1, 0.02]]]; },
  "harpy-eagle": () => { const n = [0.12, 0.5, 0]; return [["ball", C.rock700, [0, 0.34, 0], [0.36, 0.32, 0.27], [0, 0, 0.3]], ["ball", C.bone100, [0.08, 0.3, 0], [0.24, 0.3, 0.22]],
    ["ball", C.rock300, [0.16, 0.58, 0], [0.2, 0.2, 0.19], 0, 5, n], ["cone", C.rock700, [0.3, 0.56, 0], [0.08, 0.16, 0.08], [0, 0, -1.9], 5, n], ...eyes(C.ember500, 0.23, 0.61, 0.07, 0.04, 5, n),
    ["cone", C.rock700, [0.08, 0.72, 0.04], [0.05, 0.14, 0.05], [0.3, 0, 0.3], 5, n], ["cone", C.rock700, [0.08, 0.72, -0.04], [0.05, 0.14, 0.05], [-0.3, 0, 0.3], 5, n],
    ["box", C.rock700, [-0.26, 0.24, 0], [0.26, 0.03, 0.16], [0, 0, 0.35]], ["box", C.rock700, [0, 0.44, 0.34], [0.32, 0.03, 0.56], 0, 8, [0, 0.44, 0.09]], ["box", C.rock700, [0, 0.44, -0.34], [0.32, 0.03, 0.56], 0, 9, [0, 0.44, -0.09]],
    ["box", C.rock300, [0.04, 0.45, 0.52], [0.2, 0.025, 0.2], 0, 8, [0, 0.44, 0.09]], ["box", C.rock300, [0.04, 0.45, -0.52], [0.2, 0.025, 0.2], 0, 9, [0, 0.44, -0.09]],
    ["cyl", C.amber400, [0.03, 0.08, 0.06], [0.035, 0.16, 0.035]], ["cyl", C.amber400, [0.03, 0.08, -0.06], [0.035, 0.16, 0.035]]]; },
  "ant-colony": () => [["cone", C.soil600, [0, 0.2, 0], [0.62, 0.4, 0.62]], ["cone", C.soil400, [0.12, 0.13, 0.1], [0.3, 0.26, 0.3]], ["ball", C.ink900, [0, 0.4, 0], [0.07, 0.03, 0.07]], ["ball", C.soil800, [0.28, 0.02, -0.1], [0.05, 0.03, 0.05]], ["ball", C.soil800, [-0.2, 0.02, 0.24], [0.05, 0.03, 0.05]]],
  "bee-swarm": () => [["cyl", C.soil600, [0, 0.12, 0], [0.16, 0.24, 0.16]], ["ball", C.amber400, [0, 0.4, 0], [0.34, 0.4, 0.34]], ["disc", C.soil600, [0, 0.34, 0], [0.35, 0.03, 0.35]], ["disc", C.soil600, [0, 0.46, 0], [0.31, 0.03, 0.31]], ["ball", C.ink900, [0.16, 0.36, 0], [0.06, 0.07, 0.06]]],

  // ---------- plants and fungi ----------
  // a tall straight trunk on buttress roots, a few limbs, and a wide flat crown of leaf sprays round a dark heart
  "kapok-tree": () => { const out = [["trunk", C.soil600, [0, 1.02, 0], [0.34, 2.04, 0.34]]];
    for (let k = 0; k < 4; k++) { const a = k * 1.571 + 0.5; out.push(["box", C.soil600, [Math.cos(a) * 0.2, 0.2, Math.sin(a) * 0.2], [0.36, 0.4, 0.07], [0, -a, 0.55], 0, null, null, 0.8, true], limb(C.soil600, [0, 1.78, 0], a + 0.6, 0.95, 0.85, 0.13)); }
    out.push(["low", C.canopy900, [0, 2.3, 0], [1.25, 0.55, 1.25]], ...crown(0, 2.36, 0, 0.98, 0.5, 0.98, 30, 0.86, "leafA", 11, [C.leaf300, C.leaf400, C.canopy500, C.canopy500, C.canopy700])); return out; },
  // shorter and rounder, with small close leaves and figs showing through
  "fig-tree": () => { const out = [["trunk", C.soil600, [0, 0.55, 0], [0.4, 1.1, 0.4]], limb(C.soil600, [0, 0.8, 0], 0.4, 0.8, 0.6, 0.14), limb(C.soil600, [0, 0.8, 0], 2.6, 0.85, 0.6, 0.14), limb(C.soil600, [0, 0.8, 0], 4.5, 0.8, 0.55, 0.13),
      ["low", C.canopy900, [0, 1.42, 0], [1.05, 0.75, 1.05]], ...crown(0, 1.46, 0, 0.82, 0.62, 0.82, 26, 0.74, "leafB", 23, [C.leaf400, C.leaf400, C.canopy500, C.canopy500, C.canopy700])];
    for (let k = 0; k < 6; k++) { const a = k * 2.4, y = 1.15 + (k % 4) * 0.18, r = 0.66 - Math.abs(y - 1.45) * 0.3; out.push(["low", C.ember500, [Math.cos(a) * r, y, Math.sin(a) * r], [0.13, 0.13, 0.13]]); } return out; },
  bamboo: () => { const out = []; for (let k = 0; k < 5; k++) { const a = k * 1.257, r = 0.1 + (k % 2) * 0.09, h = 0.95 + (k * 37 % 5) * 0.14, x = Math.cos(a) * r, z = Math.sin(a) * r;
    out.push(["box", k % 2 ? C.leaf400 : C.moss500, [x, h / 2, z], [0.045, h, 0.045], [0.06 * Math.cos(a), 0, 0.06 * Math.sin(a)]], ["frond", C.leaf300, [x, h * 0.72, z], [0.42, 0.62, 0.42], [0, -a, -0.75]], ["frond", C.leaf400, [x, h * 0.9, z], [0.36, 0.5, 0.36], [0, -a - 2.2, -0.5]]); } return out; },
  "berry-bush": () => { const out = [["low", C.canopy900, [0, 0.18, 0], [0.44, 0.3, 0.44]], ...crown(0, 0.2, 0, 0.3, 0.2, 0.3, 14, 0.36, "leafB", 31, [C.leaf400, C.canopy500, C.canopy500, C.canopy700])];
    for (let k = 0; k < 6; k++) { const a = k * 1.05; out.push(["low", C.water700, [Math.cos(a) * 0.26, 0.2 + (k % 3) * 0.07, Math.sin(a) * 0.26], [0.08, 0.08, 0.08]]); } return out; },
  glowcap: () => [["box", C.bone100, [0, 0.12, 0], [0.07, 0.24, 0.07]], ["low", C.glow400, [0, 0.27, 0], [0.36, 0.19, 0.36]], ["box", C.bone100, [0.16, 0.06, 0.08], [0.045, 0.12, 0.045]], ["low", C.glow400, [0.16, 0.14, 0.08], [0.19, 0.11, 0.19]]],
  "crimson-cap": () => [["box", C.bone100, [0, 0.12, 0], [0.08, 0.24, 0.08]], ["low", C.crimson500, [0, 0.27, 0], [0.38, 0.21, 0.38]], ["low", C.bone100, [0.08, 0.35, 0.04], [0.06, 0.03, 0.06]], ["low", C.bone100, [-0.09, 0.33, -0.05], [0.05, 0.03, 0.05]], ["low", C.bone100, [0, 0.34, -0.11], [0.05, 0.03, 0.05]],
    ["box", C.bone100, [-0.15, 0.06, 0.1], [0.05, 0.12, 0.05]], ["low", C.crimson500, [-0.15, 0.14, 0.1], [0.19, 0.11, 0.19]]],

  // the same trees for far away: a trunk and one lump of leaves
  "kapok-tree-far": () => [["trunk", C.soil600, [0, 1.02, 0], [0.34, 2.04, 0.34]], ["low", C.canopy700, [0, 2.3, 0], [1.5, 0.62, 1.5]], ...crown(0, 2.36, 0, 0.8, 0.4, 0.8, 8, 1.4, "leafA", 11, [C.leaf400, C.canopy500, C.canopy500])],
  "fig-tree-far": () => [["trunk", C.soil600, [0, 0.55, 0], [0.4, 1.1, 0.4]], ["low", C.canopy700, [0, 1.42, 0], [1.3, 0.9, 1.3]], ...crown(0, 1.46, 0, 0.66, 0.5, 0.66, 7, 1.25, "leafB", 23, [C.leaf400, C.canopy500, C.canopy500])],

  // ---------- ground clutter ----------
  "flowers-amber": () => flowers(C.amber400), "flowers-bone": () => flowers(C.bone100), "flowers-ember": () => flowers(C.ember500),
  fern: () => { const out = []; for (let k = 0; k < 7; k++) { const a = k * 0.898; out.push(["frond", k % 2 ? C.leaf400 : C.canopy500, [Math.cos(a) * 0.03, 0.02, Math.sin(a) * 0.03], [0.3, 0.5, 0.3], [0, -a, -0.85 - (k % 3) * 0.18]]); } return out; },
  "tall-grass": () => { const out = []; for (let k = 0; k < 7; k++) { const a = k * 0.9; out.push(["cone", k % 2 ? C.leaf400 : C.moss500, [Math.cos(a) * 0.09, 0.17, Math.sin(a) * 0.09], [0.035, 0.36, 0.035], [0.2 * Math.sin(a), 0, -0.2 * Math.cos(a)]]); } return out; },
  pebbles: () => [["low", C.rock500, [0, 0.04, 0], [0.16, 0.09, 0.13]], ["low", C.rock300, [0.14, 0.03, 0.08], [0.1, 0.06, 0.09]], ["low", C.rock700, [-0.1, 0.03, 0.11], [0.09, 0.06, 0.08]]],
  "mossy-stone": () => [["low", C.rock500, [0, 0.15, 0], [0.42, 0.32, 0.38]], ["low", C.moss500, [0, 0.25, 0], [0.34, 0.16, 0.3]]],
  "fallen-log": () => [["cyl", C.soil600, [0, 0.1, 0], [0.2, 0.72, 0.2], [0, 0.5, 1.5708]], ["disc", C.sand300, [0.32, 0.1, -0.175], [0.17, 0.02, 0.17], [0, 0.5, 1.5708]], ["low", C.moss500, [-0.05, 0.19, 0.02], [0.22, 0.06, 0.14]]],
  "tree-stump": () => [["cyl", C.soil600, [0, 0.11, 0], [0.26, 0.22, 0.26]], ["disc", C.sand300, [0, 0.225, 0], [0.22, 0.02, 0.22]], ["box", C.soil600, [0.15, 0.04, 0.05], [0.16, 0.08, 0.07], [0, 0.4, 0]]],
  reeds: () => { const out = []; for (let k = 0; k < 6; k++) { const a = k * 1.1, x = Math.cos(a) * 0.1, z = Math.sin(a) * 0.1, h = 0.45 + (k % 3) * 0.08; out.push(["box", C.leaf400, [x, h / 2, z], [0.02, h, 0.02]], ["box", C.soil600, [x, h, z], [0.04, 0.12, 0.04]]); } return out; },
  "lily-pad": () => [["disc", C.leaf400, [0, 0.02, 0], [0.34, 0.02, 0.34]], ["disc", C.canopy500, [0.26, 0.02, 0.16], [0.22, 0.02, 0.22]], ["cone", C.bone100, [0.02, 0.07, 0.02], [0.1, 0.09, 0.1], [3.1416, 0, 0]], ["ball", C.amber400, [0.02, 0.08, 0.02], [0.04, 0.04, 0.04]]],
  bones: () => [["ball", C.bone100, [0.1, 0.06, 0], [0.14, 0.11, 0.11]], ["box", C.bone100, [0.19, 0.04, 0], [0.08, 0.05, 0.07]], ["arch", C.bone100, [-0.08, 0.02, 0], [0.2, 0.2, 0.2], [0, 1.57, 0]], ["arch", C.bone100, [-0.17, 0.02, 0], [0.17, 0.17, 0.17], [0, 1.57, 0]]],
  "termite-mound": () => [["cone", C.soil400, [0, 0.36, 0], [0.4, 0.72, 0.4]], ["cone", C.soil600, [0.12, 0.2, 0.08], [0.24, 0.4, 0.24]], ["ball", C.soil800, [0.06, 0.3, 0.17], [0.05, 0.05, 0.03]]],
  driftwood: () => [["cyl", C.sand300, [0, 0.06, 0], [0.11, 0.7, 0.11], [0, -0.4, 1.5708]], ["cyl", C.sand300, [0.14, 0.14, 0.02], [0.06, 0.32, 0.06], [0, 0.3, 0.9]]],

  // ---------- landmarks (about two and a half tiles across, facing the starting camera) ----------
  "old-kapok": () => { const out = [["cyl", C.soil600, [0, 2.9, 0], [1.8, 5.8, 1.8]], ["cone", C.soil600, [0, 1.0, 0], [2.8, 2.0, 2.8]], ["ball", C.soil400, [0.62, 3.25, 0], [0.9, 2.3, 1.5]]];
    for (let k = 0; k < 7; k++) { const a = k * 0.898; out.push(["box", C.soil800, [Math.cos(a) * 1.1, 0.5, Math.sin(a) * 1.1], [1.2, 1.0, 0.2], [0, -a, 0.6]]); }
    for (let k = 0; k < 6; k++) out.push(limb(C.soil600, [0, 5.2, 0], k * 1.047 + 0.3, 1.0, 2.6, 0.5));
    out.push(["low", C.canopy900, [0, 6.9, 0], [5.0, 2.0, 5.0]], ...crown(0, 7.1, 0, 3.5, 1.75, 3.5, 120, 2.3, "leafA", 5, [C.leaf300, C.leaf400, C.canopy500, C.canopy500, C.canopy700]));
    // the face looks along +X here; the whole model is turned toward the camera when it is placed
    out.push(["box", C.soil800, [1.0, 3.95, 0.4], [0.24, 0.16, 0.6], [0.28, 0, 0]], ["box", C.soil800, [1.0, 3.95, -0.4], [0.24, 0.16, 0.6], [-0.28, 0, 0]], ["ball", C.bone100, [0.98, 3.62, 0.4], [0.2, 0.3, 0.4]], ["ball", C.bone100, [0.98, 3.62, -0.4], [0.2, 0.3, 0.4]],
      ["ball", C.soil600, [1.02, 3.74, 0.4], [0.22, 0.2, 0.44]], ["ball", C.soil600, [1.02, 3.74, -0.4], [0.22, 0.2, 0.44]], ["ball", C.ink900, [1.08, 3.56, 0.4], [0.08, 0.12, 0.14]], ["ball", C.ink900, [1.08, 3.56, -0.4], [0.08, 0.12, 0.14]],
      ["cone", C.soil600, [1.14, 3.2, 0], [0.4, 0.95, 0.36]], ["box", C.soil800, [1.03, 2.56, 0], [0.1, 0.08, 0.8]], ["box", C.soil800, [1.0, 2.62, 0.43], [0.1, 0.08, 0.18], [0.5, 0, 0]], ["box", C.soil800, [1.0, 2.62, -0.43], [0.1, 0.08, 0.18], [-0.5, 0, 0]],
      ["cone", C.moss500, [0.96, 2.02, 0], [0.6, 0.9, 0.75], [3.1416, 0, 0]]);
    for (let k = 0; k < 6; k++) { const a = k * 1.05 + 0.3; out.push(["ball", C.glow400, [Math.cos(a) * 2.0, 5.3 + (k % 2) * 0.3, Math.sin(a) * 2.0], [0.18, 0.3, 0.18]]); } return out; },
  "skull-rock": () => { const out = [["low", C.rock300, [0, 1.15, 0], [2.6, 2.3, 2.3]], ["low", C.rock500, [-0.3, 0.5, 0], [2.3, 1.1, 2.1]], ["low", C.moss500, [-0.1, 2.1, 0], [1.7, 0.5, 1.6]],
    ["ball", C.ink900, [1.0, 1.3, 0.48], [0.5, 0.62, 0.6]], ["ball", C.ink900, [1.0, 1.3, -0.48], [0.5, 0.62, 0.6]], ["cone", C.ink900, [1.2, 0.82, 0], [0.26, 0.36, 0.22]], ["cyl", C.canopy500, [1.12, 1.5, -0.62], [0.05, 0.9, 0.05]]];
    for (let k = 0; k < 6; k++) out.push(["box", C.bone100, [1.0, 0.2, -0.6 + k * 0.24], [0.2, 0.4, 0.19]]); out.push(["low", C.rock500, [1.3, 0.14, 1.0], [0.5, 0.3, 0.45]], ["low", C.rock700, [0.9, 0.12, -1.2], [0.4, 0.26, 0.4]]); return out; },
  "sunken-ruins": () => { const out = [["box", C.rock500, [0, 0.3, 0], [2.8, 0.6, 2.8]], ["box", C.rock300, [-0.15, 0.85, -0.15], [2.0, 0.5, 2.0]], ["box", C.rock500, [-0.3, 1.45, -0.3], [1.2, 0.7, 1.2]], ["box", C.ink900, [0.3, 1.38, -0.3], [0.06, 0.5, 0.42]],
    ["box", C.moss500, [-0.3, 1.83, -0.3], [1.26, 0.08, 1.26]], ["low", C.canopy500, [-0.5, 2.05, -0.4], [0.6, 0.4, 0.6]], ["disc", C.amber400, [1.41, 0.32, 0.55], [0.4, 0.04, 0.4], [0, 0, 1.5708]],
    ["cyl", C.rock300, [1.15, 1.05, 1.15], [0.24, 1.3, 0.24]], ["cyl", C.rock300, [-1.15, 0.85, 1.15], [0.24, 0.9, 0.24]], ["cyl", C.rock300, [1.15, 0.8, -1.15], [0.24, 0.8, 0.24], [0.15, 0, 0.1]]];
    for (let k = 0; k < 5; k++) out.push(["box", C.rock300, [1.5 - k * 0.22, 0.1 + k * 0.2, 0], [0.24, 0.2, 0.7]]); return out; },
  "stone-idol": () => [["box", C.rock500, [0, 1.3, 0], [1.1, 2.6, 1.0], [0, 0, -0.04]], ["box", C.rock700, [0.5, 1.95, 0], [0.24, 0.22, 1.08]], ["box", C.rock300, [0.62, 1.4, 0], [0.26, 0.9, 0.3]], ["box", C.ink900, [0.53, 1.72, 0.3], [0.1, 0.14, 0.26]], ["box", C.ink900, [0.53, 1.72, -0.3], [0.1, 0.14, 0.26]],
    ["box", C.rock700, [0.56, 0.72, 0], [0.1, 0.09, 0.6]], ["box", C.rock700, [-0.05, 1.3, 0.56], [0.5, 1.2, 0.14]], ["box", C.rock700, [-0.05, 1.3, -0.56], [0.5, 1.2, 0.14]], ["low", C.moss500, [-0.05, 2.62, 0], [1.2, 0.34, 1.1]],
    ["ball", C.ember500, [0.9, 0.1, 0.3], [0.2, 0.2, 0.2]], ["ball", C.amber400, [0.95, 0.09, 0.05], [0.18, 0.18, 0.18]], ["ball", C.ember500, [0.85, 0.09, -0.3], [0.18, 0.18, 0.18]]],
  "hollow-log": () => [["cyl", C.soil600, [0, 0.75, 0], [1.5, 3.0, 1.5], [1.5708, 0, 0]], ["disc", C.ink900, [0, 0.75, 1.5], [1.2, 0.03, 1.2], [1.5708, 0, 0]], ["disc", C.sand300, [0, 0.75, 1.49], [1.5, 0.02, 1.5], [1.5708, 0, 0]], ["disc", C.ink900, [0, 0.75, -1.5], [1.2, 0.03, 1.2], [1.5708, 0, 0]],
    ["low", C.moss500, [0.1, 1.42, -0.2], [1.0, 0.3, 1.8]], ["cone", C.leaf400, [0.2, 1.75, 0.5], [0.2, 0.6, 0.1], [0, 0, -0.4]], ["cone", C.leaf400, [0.05, 1.75, 0.4], [0.2, 0.6, 0.1], [0, 1, 0.4]],
    ["cyl", C.bone100, [0.7, 0.14, 1.2], [0.07, 0.28, 0.07]], ["ball", C.glow400, [0.7, 0.3, 1.2], [0.3, 0.16, 0.3]], ["cyl", C.bone100, [-0.75, 0.1, 0.9], [0.06, 0.2, 0.06]], ["ball", C.glow400, [-0.75, 0.22, 0.9], [0.24, 0.13, 0.24]]],
  "elder-bones": () => { const out = []; for (let k = 0; k < 6; k++) out.push(["arch", C.bone100, [-1.3 + k * 0.42, 0, 0], [1.9 - Math.abs(k - 2.5) * 0.22, 2.3 - Math.abs(k - 2.5) * 0.3, 1.9], [0, 1.5708, 0]]);
    out.push(["cyl", C.bone100, [-0.25, 0.1, 0], [0.16, 2.6, 0.16], [0, 0, 1.5708]], ["ball", C.bone100, [1.45, 0.42, 0], [0.9, 0.7, 0.75]], ["box", C.bone100, [1.95, 0.3, 0], [0.5, 0.36, 0.5]], ["ball", C.ink900, [1.62, 0.56, 0.3], [0.2, 0.24, 0.2]], ["ball", C.ink900, [1.62, 0.56, -0.3], [0.2, 0.24, 0.2]],
      ["cone", C.sand300, [1.5, 0.98, 0.3], [0.16, 0.6, 0.16], [0, 0, -0.5]], ["cone", C.sand300, [1.5, 0.98, -0.3], [0.16, 0.6, 0.16], [0, 0, -0.5]], ["cone", C.sand300, [2.12, 0.62, 0], [0.14, 0.36, 0.14], [0, 0, -0.3]], ["cyl", C.canopy500, [-0.5, 0.75, 0.82], [0.05, 1.3, 0.05], [0.5, 0, 0]]); return out; },
  "vine-arch": () => { const out = [["arch", C.rock500, [0, 0, 0], [2.6, 2.9, 3.6], [0, 1.5708, 0]], ["low", C.rock700, [0, 0.35, 1.3], [0.9, 0.8, 0.9]], ["low", C.rock700, [0, 0.35, -1.3], [0.9, 0.8, 0.9]], ["low", C.moss500, [0, 1.52, 0], [0.9, 0.3, 1.9]],
    ["cyl", C.soil600, [0, 1.95, 0.1], [0.12, 0.6, 0.12]], ["low", C.canopy500, [0, 2.4, 0.1], [0.9, 0.6, 0.9]]];
    for (let k = 0; k < 6; k++) { const z = -0.75 + k * 0.3, h = 0.5 + (k * 7 % 4) * 0.2; out.push(["cyl", C.canopy500, [0.05, 1.42 - h / 2, z], [0.035, h, 0.035]], ["ball", k % 2 ? C.amber400 : C.bone100, [0.05, 1.42 - h, z], [0.09, 0.09, 0.09]]); } return out; },
  "glow-pool": () => { const out = [["disc", C.glow400, [0, 0.07, 0], [2.0, 0.06, 2.0]], ["disc", C.water300, [0, 0.085, 0], [1.2, 0.06, 1.2]], ["box", C.rock700, [-0.9, 0.9, -0.5], [0.46, 1.8, 0.4], [0, 0.4, 0.06]], ["box", C.rock700, [-0.4, 0.65, -1.05], [0.4, 1.3, 0.36], [0, 0.9, -0.05]], ["box", C.rock700, [-1.15, 0.5, 0.35], [0.36, 1.0, 0.34], [0, 0.1, 0.1]],
    ["box", C.glow400, [-0.67, 1.1, -0.42], [0.03, 0.5, 0.12], [0, 0.4, 0.06]]];
    for (let k = 0; k < 11; k++) { const a = k * 0.571; out.push(["low", k % 2 ? C.rock500 : C.rock300, [Math.cos(a) * 1.05, 0.1, Math.sin(a) * 1.05], [0.34, 0.22, 0.3]]); }
    for (let k = 0; k < 4; k++) { const a = 0.6 + k * 1.3; out.push(["cyl", C.bone100, [Math.cos(a) * 1.4, 0.1, Math.sin(a) * 1.4], [0.06, 0.2, 0.06]], ["ball", C.glow400, [Math.cos(a) * 1.4, 0.23, Math.sin(a) * 1.4], [0.26, 0.14, 0.26]]); } return out; },

  // ---------- drops ----------
  "drop-crate": () => [["box", C.sand300, [0, 0.2, 0], [0.4, 0.4, 0.4]], ["box", C.soil600, [0, 0.2, 0], [0.42, 0.07, 0.42]], ["box", C.soil600, [0, 0.2, 0], [0.07, 0.42, 0.42]], ["cone", C.bone100, [0, 1.25, 0], [1.1, 0.5, 1.1]], ["cone", C.ember500, [0, 1.3, 0], [0.6, 0.42, 0.6]],
    ["cyl", C.soil600, [0.16, 0.72, 0.16], [0.012, 0.72, 0.012], [0.25, 0, -0.25]], ["cyl", C.soil600, [-0.16, 0.72, -0.16], [0.012, 0.72, 0.012], [-0.25, 0, 0.25]], ["cyl", C.soil600, [0.16, 0.72, -0.16], [0.012, 0.72, 0.012], [-0.25, 0, -0.25]], ["cyl", C.soil600, [-0.16, 0.72, 0.16], [0.012, 0.72, 0.012], [0.25, 0, 0.25]]],
  "first-aid-kit": () => [["box", C.bone100, [0, 0.13, 0], [0.4, 0.26, 0.3]], ["box", C.crimson500, [0, 0.265, 0], [0.24, 0.02, 0.08]], ["box", C.crimson500, [0, 0.265, 0], [0.08, 0.02, 0.24]], ["box", C.rock500, [0, 0.3, 0], [0.14, 0.04, 0.04]]],
  "water-canteen": () => [["cyl", C.water500, [0, 0.19, 0], [0.26, 0.34, 0.16]], ["cyl", C.rock500, [0, 0.4, 0], [0.09, 0.08, 0.09]], ["box", C.soil600, [0, 0.19, 0], [0.28, 0.06, 0.18]]],
  "meat-cache": () => [["box", C.sand300, [0, 0.07, 0], [0.42, 0.14, 0.34]], ["ball", C.crimson500, [0, 0.2, 0], [0.32, 0.2, 0.24]], ["cyl", C.bone100, [0.2, 0.22, 0], [0.05, 0.22, 0.05], [0, 0, 1.2]], ["ball", C.bone100, [0.3, 0.26, 0], [0.09, 0.09, 0.09]]],
  "fruit-crate": () => [["box", C.soil400, [0, 0.11, 0], [0.42, 0.22, 0.34]], ["ball", C.ember500, [-0.1, 0.26, 0.05], [0.15, 0.15, 0.15]], ["ball", C.amber400, [0.08, 0.27, -0.04], [0.15, 0.15, 0.15]], ["ball", C.leaf400, [0.02, 0.25, 0.1], [0.12, 0.12, 0.12]], ["ball", C.ember500, [0.13, 0.25, 0.08], [0.11, 0.11, 0.11]]],
  "camo-paint": () => [["cyl", C.rock300, [0, 0.14, 0], [0.26, 0.28, 0.26]], ["disc", C.leaf400, [0, 0.285, 0], [0.22, 0.02, 0.22]], ["ball", C.moss500, [0.12, 0.2, 0.1], [0.1, 0.14, 0.04]], ["box", C.soil600, [0.2, 0.34, 0], [0.26, 0.03, 0.04], [0, 0, 0.5]]],
  fertilizer: () => [["ball", C.soil400, [0, 0.16, 0], [0.38, 0.34, 0.3]], ["box", C.soil600, [0, 0.33, 0], [0.16, 0.08, 0.12]], ["ball", C.leaf400, [0.12, 0.2, 0.14], [0.1, 0.1, 0.03]]],
  "rain-totem": () => [["cyl", C.rock500, [0, 0.11, 0], [0.26, 0.22, 0.26]], ["cyl", C.water500, [0, 0.3, 0], [0.22, 0.18, 0.22]], ["cyl", C.rock300, [0, 0.47, 0], [0.24, 0.16, 0.24]], ["ball", C.water300, [0, 0.64, 0], [0.18, 0.22, 0.18]], ["box", C.rock700, [0, 0.47, 0], [0.5, 0.05, 0.06]]],
  "smoke-bomb": () => [["ball", C.ink900, [0, 0.16, 0], [0.3, 0.3, 0.3]], ["cyl", C.rock500, [0, 0.33, 0], [0.08, 0.08, 0.08]], ["cyl", C.sand300, [0.03, 0.42, 0], [0.02, 0.14, 0.02], [0, 0, -0.5]], ["ball", C.ember500, [0.07, 0.49, 0], [0.05, 0.05, 0.05]]],
  "hornet-nest": () => [["ball", C.amber400, [0, 0.24, 0], [0.34, 0.46, 0.34]], ["disc", C.soil600, [0, 0.16, 0], [0.33, 0.03, 0.33]], ["disc", C.soil600, [0, 0.28, 0], [0.35, 0.03, 0.35]], ["disc", C.soil600, [0, 0.39, 0], [0.26, 0.03, 0.26]], ["ball", C.ink900, [0.15, 0.22, 0.05], [0.07, 0.09, 0.07]]],
};
function flowers(col) { const out = []; for (let k = 0; k < 3; k++) { const a = k * 2.1, r = 0.05 + (k % 3) * 0.05, h = 0.16 + (k % 2) * 0.07, x = Math.cos(a) * r, z = Math.sin(a) * r; out.push(["box", C.leaf400, [x, h / 2, z], [0.015, h, 0.015]], ["low", col, [x, h + 0.02, z], [0.1, 0.065, 0.1]]); }
  out.push(["cone", C.leaf400, [0.04, 0.05, 0.02], [0.1, 0.12, 0.03], [0, 0.6, -1.1]]); return out; }

// ---------- model files: a .glb listed in assets/models/manifest.js takes the place of the code-built shape ----------
const MODEL_MATS = {};   // id -> the file's own material, for models that came from a file
async function loadModelFiles() {
  if (typeof MODEL_FILES !== "object") return; const ids = Object.keys(MODEL_FILES); if (!ids.length) return;
  const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js"), loader = new GLTFLoader();
  for (const id of ids) { const f = MODEL_FILES[id]; try { adoptModel(id, await loader.loadAsync(f.file), f); } catch (err) { console.warn("The model file for " + id + " could not be used; keeping the built-in shape.", err); } }
}
// A piece of a model file moves if its name, or the name of a group it sits in, says what it is: "leg_fl", "Leg Front Left",
// "hindLegR", "head", "tail", "jaw", "wing_l" and the like. Returns the part number (see the top of this file), or 0.
function partFromName(name) {
  const w = String(name || "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z]+/).filter(Boolean), has = (...list) => list.some(t => w.indexOf(t) >= 0);
  if (!w.length) return 0; if (has("jaw", "mouth")) return 7; if (has("head", "neck", "skull")) return 5; if (has("tail")) return 6;
  const left = has("l", "left", "fl", "bl", "hl", "rl"), back = has("back", "hind", "rear", "b", "h", "bl", "br", "hl", "hr", "rl", "rr");
  if (has("wing")) return left ? 8 : 9;
  if (has("leg", "foot", "paw", "arm", "limb", "fl", "fr", "bl", "br", "hl", "hr")) return (back ? 3 : 1) + (left ? 0 : 1);
  return 0;
}
// A model that came as one fused piece (most generated ones do) has no pieces to name, so the parts are found by where they are.
// `cuts` are fractions of the model's length from tail to nose and of its height: { legTop, tail, head } for "four" (anything on four legs),
// where tail: 0 means no tail to wag, and legOut keeps the belly of a low-slung animal still (only points further out to the side than
// that fraction of its half-width count as leg); { wing } for "wings" (a bird with its wings spread: everything further out than
// that fraction of half the wingspan flaps).
// Each point also gets a weight that eases from 0 at the joint, so the skin bends there instead of tearing.
function autoParts(kind, cuts, pos, prt, piv, bend) {
  let x0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = 0; const n = pos.length / 3;
  for (let i = 0; i < n; i++) { x0 = Math.min(x0, pos[i * 3]); x1 = Math.max(x1, pos[i * 3]); y1 = Math.max(y1, pos[i * 3 + 1]); z1 = Math.max(z1, Math.abs(pos[i * 3 + 2])); }
  const L = x1 - x0, ease = t => Math.max(0, Math.min(1, t)), set = (i, part, px, py, pz, w) => { prt[i] = part; piv[i * 3] = px; piv[i * 3 + 1] = py; piv[i * 3 + 2] = pz; bend[i] = w; };
  if (kind === "wings") { const root = (cuts.wing || 0.3) * z1; let wy = 0, wn = 0; for (let i = 0; i < n; i++) if (Math.abs(pos[i * 3 + 2]) > root) { wy += pos[i * 3 + 1]; wn++; } wy = wn ? wy / wn : y1 * 0.6;
    for (let i = 0; i < n; i++) { const z = pos[i * 3 + 2]; if (Math.abs(z) > root) set(i, z > 0 ? 8 : 9, (x0 + x1) / 2, wy, Math.sign(z) * root, ease((Math.abs(z) - root) / (0.12 * z1))); } return; }
  const pick = (v, d) => v === undefined ? d : v, legTop = pick(cuts.legTop, 0.45) * y1, tail = x0 + pick(cuts.tail, 0.12) * L, head = x0 + pick(cuts.head, 0.8) * L, out = pick(cuts.legOut, 0) * z1; let mid = 0, legs = 0;
  for (let i = 0; i < n; i++) if (pos[i * 3 + 1] < legTop && pos[i * 3] > tail) { mid += pos[i * 3]; legs++; } mid = legs ? mid / legs : (x0 + x1) / 2;   // the legs fall into a front pair and a back pair either side of their middle
  const hip = [0, 0, 0, 0], cnt = [0, 0, 0, 0], hz = [0, 0, 0, 0], which = (x, z) => (x > mid ? 0 : 2) + (z > 0 ? 0 : 1);
  for (let i = 0; i < n; i++) { const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2]; if (y < legTop && x > tail && y > legTop * 0.6) { const k = which(x, z); hip[k] += x; hz[k] += z; cnt[k]++; } }
  for (let i = 0; i < n; i++) { const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    if (x < tail) set(i, 6, tail, pos[i * 3 + 1], 0, ease((tail - x) / (0.06 * L)));
    else if (y < legTop && Math.abs(z) >= out) { const k = which(x, z); set(i, k + 1, cnt[k] ? hip[k] / cnt[k] : x, legTop, cnt[k] ? hz[k] / cnt[k] : z, ease((legTop - y) / (0.35 * legTop))); }
    else if (x > head) set(i, 5, head, (legTop + y1) / 2, 0, ease((x - head) / (0.08 * L))); }
}
function adoptModel(id, gltf, opt) { // one geometry and one material per model: every mesh that shares the first mesh's material is merged, in world position
  gltf.scene.updateMatrixWorld(true); const meshes = []; gltf.scene.traverse(o => { if (o.isMesh) meshes.push(o); }); if (!meshes.length) throw new Error("the file holds no mesh");
  const mat = meshes[0].material, pos = [], nor = [], uv = [], col = [], prt = [], piv = [], v = new THREE.Vector3(), n = new THREE.Vector3(), nm = new THREE.Matrix3(), k = opt.scale || 1;
  // `tip` lays a model that came standing on end down along the way it faces (degrees about the sideways axis); `turn` then faces it the right way
  const fix = new THREE.Matrix4().makeRotationY((opt.turn || 0) * Math.PI / 180).multiply(new THREE.Matrix4().makeRotationZ((opt.tip || 0) * Math.PI / 180)).multiply(new THREE.Matrix4().makeScale(k, k, k)), M = new THREE.Matrix4();
  for (const m of meshes) { if (m.material !== mat) continue; const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry, P = g.attributes.position, Nn = g.attributes.normal, U = g.attributes.uv, K = g.attributes.color; M.multiplyMatrices(fix, m.matrixWorld); nm.getNormalMatrix(M);
    let part = 0, joint = m; for (let o = m; o && !part; o = o.parent) { part = partFromName(o.name); joint = o; }   // the named piece's own origin is the joint it turns about
    if (part) v.setFromMatrixPosition(joint.matrixWorld).applyMatrix4(fix); else v.set(0, 0, 0); const jx = v.x, jy = v.y, jz = v.z;
    for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i).applyMatrix4(M); pos.push(v.x, v.y, v.z); if (Nn) { n.fromBufferAttribute(Nn, i).applyMatrix3(nm).normalize(); nor.push(n.x, n.y, n.z); } else nor.push(0, 1, 0);
      uv.push(U ? U.getX(i) : 0, U ? U.getY(i) : 0); col.push(K ? K.getX(i) : 1, K ? K.getY(i) : 1, K ? K.getZ(i) : 1); prt.push(part); piv.push(jx, jy, jz); } }
  const g = new THREE.BufferGeometry(), count = pos.length / 3, bend = new Float32Array(count).fill(1);
  if (opt.length || opt.height || opt.ground) { // size it, centre it and stand it on the ground: generated models come centred in a box of their own
    let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (let i = 0; i < pos.length; i++) { lo[i % 3] = Math.min(lo[i % 3], pos[i]); hi[i % 3] = Math.max(hi[i % 3], pos[i]); }
    const s = opt.length ? opt.length / (hi[0] - lo[0]) : opt.height ? opt.height / (hi[1] - lo[1]) : 1, off = [-(lo[0] + hi[0]) / 2 * s, -lo[1] * s + (opt.sink || 0), -(lo[2] + hi[2]) / 2 * s];
    for (let i = 0; i < pos.length; i++) { pos[i] = pos[i] * s + off[i % 3]; piv[i] = piv[i] * s + off[i % 3]; } }
  if (opt.walk) autoParts(opt.walk, opt.cuts || {}, pos, prt, piv, bend);
  if (opt.slither) { let lo = Infinity, hi = -Infinity; for (let i = 0; i < count; i++) { lo = Math.min(lo, pos[i * 3]); hi = Math.max(hi, pos[i * 3]); } for (let i = 0; i < count; i++) prt[i] = 10 + (pos[i * 3] - lo) / Math.max(1e-6, hi - lo); }   // a snake: every point is labelled by how far along the body it is
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("aPart", new THREE.Float32BufferAttribute(prt, 1)); g.setAttribute("aPivot", new THREE.Float32BufferAttribute(piv, 3));   // pieces without a telling name move with the body
  g.setAttribute("aBend", new THREE.BufferAttribute(bend, 1)); g.setAttribute("aBark", new THREE.Float32BufferAttribute(new Float32Array(count), 1));
  // drawn with the same simple shading as everything else, keeping the file's own picture and colour
  g.computeBoundingSphere(); const own = new THREE.MeshLambertMaterial({ map: mat.map || null, color: mat.color ? mat.color.clone() : new THREE.Color(1, 1, 1), vertexColors: true, alphaTest: mat.alphaTest || 0, side: mat.side });
  if (own.map) own.map.anisotropy = 4; MODELS[id] = g; MODEL_MATS[id] = own;
}
/** The material to draw a model with: its own if it came from a file (with `patch` applied once, for wind or movement), otherwise the shared one. */
function fileMat(id, shared, patch) { const m = MODEL_MATS[id]; if (!m) return shared; if (patch && !m.userData.patched) { patch(m); m.userData.patched = true; } return m; }

const MODELS = {};   // id -> geometry, built the first time it is asked for
function model(id) { if (!MODELS[id]) { const f = MODEL_PARTS[id]; MODELS[id] = buildModel(f ? f() : [["box", C.crimson500, [0, 0.25, 0], [0.5, 0.5, 0.5]]]); } return MODELS[id]; }
