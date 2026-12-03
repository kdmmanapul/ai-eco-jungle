import * as THREE from "three";
import { mulberry32 } from "./noise";

// How a code-built model is put together. A model is a list of parts:
//   [shape, colour, position, size, rotation, part, pivot, lightFrom, shade, bark]
//   shape     box | ball | low (a rougher ball) | cyl | cone | disc | arch (half a ring) | trunk (a tapering cylinder)
//             leafA | leafB | frond: a flat card carrying a picture of leaves (see `leafAtlas`)
//   part      0 for the rigid body; animals label the bits that move:
//             1-4 legs (front-left, front-right, back-left, back-right), 5 head, 6 tail, 7 jaw,
//             8-9 wings, and 10 to 11 for the python's body from tail to head
//   pivot     the point a moving part turns about (a hip, the neck, the wing root)
//   lightFrom a leaf card only: the middle of the crown it belongs to, so the whole crown shades as one soft mass
//   shade     how dark it is (cards inside a crown sit in shadow)
//   bark      true to wear the bark picture (trunks always do)
// Entries after `size` may be left off. Animals face +X, stand on y = 0 and are sized in tiles.

export type Part = (string | number | boolean | null | readonly number[])[];
type V3 = readonly [number, number, number];

/** The palette of assets/brand/palette.json. */
export const C = {
  canopy900: 0x0f2a1d,
  canopy700: 0x1f4d33,
  canopy500: 0x2f7d4f,
  leaf400: 0x58b368,
  leaf300: 0x8fd694,
  moss500: 0x7a9a3a,
  soil800: 0x3b2a1e,
  soil600: 0x6b4a32,
  soil400: 0x9c7350,
  sand300: 0xd9c08a,
  water700: 0x145c73,
  water500: 0x2396b0,
  water300: 0x7fd1de,
  rock700: 0x4a4f57,
  rock500: 0x7b828c,
  rock300: 0xb3b9c2,
  swamp600: 0x4b5d3a,
  swamp400: 0x76875a,
  ember500: 0xe4572e,
  amber400: 0xf5b841,
  glow400: 0x5ce1c6,
  crimson500: 0xc8324b,
  bone100: 0xf4efe3,
  ink900: 0x12181b,
  night800: 0x1b2440,
} as const;

const ZERO: V3 = [0, 0, 0];

function vec(value: Part[number] | undefined): V3 | null {
  if (typeof value !== "object" || value === null) return null;
  return [value[0] ?? 0, value[1] ?? 0, value[2] ?? 0];
}

const baseShapes = new Map<string, THREE.BufferGeometry>();
function baseShape(name: string): THREE.BufferGeometry {
  const known = baseShapes.get(name);
  if (known) return known;
  let g: THREE.BufferGeometry;
  if (name === "box") g = new THREE.BoxGeometry(1, 1, 1);
  else if (name === "ball") g = new THREE.IcosahedronGeometry(0.5, 1);
  else if (name === "low") g = new THREE.IcosahedronGeometry(0.5, 0);
  else if (name === "cyl") g = new THREE.CylinderGeometry(0.5, 0.5, 1, 7);
  else if (name === "cone") g = new THREE.ConeGeometry(0.5, 1, 7);
  else if (name === "disc") g = new THREE.CylinderGeometry(0.5, 0.5, 1, 12);
  else if (name === "trunk") g = new THREE.CylinderGeometry(0.3, 0.5, 1, 7);
  else if (name === "leafA" || name === "leafB") g = new THREE.PlaneGeometry(1, 1);
  // a frond grows from the bottom edge of its card
  else if (name === "frond") g = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  // arch: half a ring standing on its ends
  else g = new THREE.TorusGeometry(0.5, 0.09, 5, 9, Math.PI);
  const flat = g.index ? g.toNonIndexed() : g;
  baseShapes.set(name, flat);
  return flat;
}

// Leaf pictures: one small sheet that every plant shares. Its four quarters are a spray of broad leaves, a denser spray
// of small ones, a plain white square (for trunks and everything solid) and a frond. The leaves are nearly white, so the
// model's own palette colour decides what green they are.
const CARD: Record<string, readonly [number, number]> = { leafA: [0, 0.5], leafB: [0.5, 0.5], frond: [0.5, 0] };

/** The sheet painted here, for when the photographed one has not loaded. */
export function paintLeafAtlas(): THREE.Texture {
  const cv = document.createElement("canvas");
  cv.width = cv.height = 512;
  const g = cv.getContext("2d");
  const sheet = new THREE.CanvasTexture(cv);
  sheet.colorSpace = THREE.SRGBColorSpace;
  sheet.anisotropy = 4;
  if (!g) return sheet;
  const r = mulberry32(2024);
  // one leaf: a pointed oval with a midrib, lit on one half
  const leaf = (x: number, y: number, len: number, wide: number, turn: number, v: number) => {
    g.save();
    g.translate(x, y);
    g.rotate(turn);
    const tone = (k: number) => `rgb(${Math.round(v * k * 0.9)},${Math.round(v * k)},${Math.round(v * k * 0.82)})`;
    g.fillStyle = tone(1);
    g.beginPath();
    g.moveTo(0, 0);
    g.quadraticCurveTo(wide, -len * 0.45, 0, -len);
    g.quadraticCurveTo(-wide, -len * 0.45, 0, 0);
    g.fill();
    g.fillStyle = tone(0.86);
    g.beginPath();
    g.moveTo(0, 0);
    g.quadraticCurveTo(-wide, -len * 0.45, 0, -len);
    g.closePath();
    g.fill();
    g.strokeStyle = tone(0.7);
    g.lineWidth = Math.max(1, len * 0.035);
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(0, -len * 0.92);
    g.stroke();
    g.restore();
  };
  // broad leaves, fanning out from the middle; the ones drawn first are darker, as if underneath
  for (let k = 0; k < 54; k++) {
    const a = r() * 6.283;
    const d = Math.sqrt(r()) * 64;
    const len = 44 + r() * 26;
    leaf(128 + Math.cos(a) * d, 128 + Math.sin(a) * d, len, len * 0.36, a + 1.5708 + (r() - 0.5) * 1.1, 150 + k * 1.9);
  }
  // small leaves, close together
  for (let k = 0; k < 150; k++) {
    const a = r() * 6.283;
    const d = Math.sqrt(r()) * 96;
    const len = 20 + r() * 12;
    leaf(384 + Math.cos(a) * d, 128 + Math.sin(a) * d, len, len * 0.5, r() * 6.283, 140 + k * 0.76);
  }
  g.fillStyle = "#fff";
  g.fillRect(0, 256, 256, 256);
  // a frond: leaflets in pairs along a stem that rises from the bottom of its square
  for (let s = 0; s < 3; s++) {
    const lean = (s - 1) * 0.42;
    const bx = 384;
    const by = 506;
    const n = 15;
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      const x = bx + Math.sin(lean) * t * 236 + lean * t * t * 30;
      const y = by - Math.cos(lean) * t * 236;
      const len = (1 - t * 0.8) * (s === 1 ? 62 : 46) + 6;
      const v = 170 + t * 70 - (s !== 1 ? 26 : 0);
      leaf(x, y, len, len * 0.2, lean + 1.05 - t * 0.5, v);
      leaf(x, y, len, len * 0.2, lean - 1.05 + t * 0.5, v);
    }
    g.strokeStyle = "rgb(150,170,130)";
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(bx, by);
    g.quadraticCurveTo(
      bx + Math.sin(lean) * 118,
      by - 130,
      bx + Math.sin(lean) * 236 + lean * 30,
      by - Math.cos(lean) * 236,
    );
    g.stroke();
  }
  sheet.needsUpdate = true;
  return sheet;
}

/** A crown of leaf sprays: cards set over the skin of an egg shape, with every fifth one tucked inside it. */
export function crown(
  cx: number,
  cy: number,
  cz: number,
  rx: number,
  ry: number,
  rz: number,
  count: number,
  size: number,
  shape: string,
  seed: number,
  cols: readonly number[],
): Part[] {
  const r = mulberry32(seed);
  const out: Part[] = [];
  const q = new THREE.Quaternion();
  const roll = new THREE.Quaternion();
  const e = new THREE.Euler();
  const zAxis = new THREE.Vector3(0, 0, 1);
  const n = new THREE.Vector3();
  for (let k = 0; k < count; k++) {
    // v: 1 at the top of the crown, -0.5 at its underside
    const v = 1 - ((k + 0.5) / count) * 1.5;
    const a = k * 2.39996 + r() * 0.5;
    const ring = Math.sqrt(Math.max(0, 1 - v * v));
    const inner = k % 5 === 4 ? 0.55 : 1;
    n.set(Math.cos(a) * ring, v, Math.sin(a) * ring);
    const px = cx + n.x * rx * inner;
    const py = cy + n.y * ry * inner;
    const pz = cz + n.z * rz * inner;
    // face outward and a little up, so a camera looking down sees leaves, not edges
    n.y += 0.55;
    n.x += (r() - 0.5) * 0.7;
    n.z += (r() - 0.5) * 0.7;
    n.normalize();
    q.setFromUnitVectors(zAxis, n);
    roll.setFromAxisAngle(n, r() * 6.283);
    q.premultiply(roll);
    e.setFromQuaternion(q);
    const pick = Math.min(cols.length - 1, Math.max(0, Math.floor((0.5 - 0.5 * v) * cols.length + (r() - 0.5) * 1.3)));
    const s = size * (0.8 + r() * 0.45) * (inner < 1 ? 1.15 : 1);
    out.push([
      shape,
      cols[pick] ?? C.canopy500,
      [px, py, pz],
      [s, s, s],
      [e.x, e.y, e.z],
      0,
      null,
      [cx, cy - ry * 0.5, cz],
      inner < 1 ? 0.68 : 1,
    ]);
  }
  return out;
}

/** A branch: a tapering limb from `from`, leaning `tilt` away from upright toward the compass direction `a`. */
export function limb(col: number, from: readonly number[], a: number, tilt: number, len: number, thick: number): Part {
  const dx = Math.sin(tilt) * Math.cos(a);
  const dy = Math.cos(tilt);
  const dz = Math.sin(tilt) * Math.sin(a);
  return [
    "trunk",
    col,
    [(from[0] ?? 0) + (dx * len) / 2, (from[1] ?? 0) + (dy * len) / 2, (from[2] ?? 0) + (dz * len) / 2],
    [thick, len, thick],
    [0, -a, -tilt],
  ];
}

/** Four legs at (+-x, +-z), each turning about its hip. */
export function legs(col: number, x1: number, x2: number, z: number, len: number, thick: number): Part[] {
  return [
    ["cyl", col, [x1, len / 2, z], [thick, len, thick], 0, 1, [x1, len, z]],
    ["cyl", col, [x1, len / 2, -z], [thick, len, thick], 0, 2, [x1, len, -z]],
    ["cyl", col, [x2, len / 2, z], [thick, len, thick], 0, 3, [x2, len, z]],
    ["cyl", col, [x2, len / 2, -z], [thick, len, thick], 0, 4, [x2, len, -z]],
  ];
}

/** Lowers everything but the legs. */
export function sink(dy: number, parts: Part[]): Part[] {
  for (const p of parts) {
    const part = typeof p[5] === "number" ? p[5] : 0;
    if (part >= 1 && part <= 4) continue;
    const pos = vec(p[2]) ?? ZERO;
    p[2] = [pos[0], pos[1] - dy, pos[2]];
    const pivot = vec(p[6]);
    if (pivot) p[6] = [pivot[0], pivot[1] - dy, pivot[2]];
  }
  return parts;
}

export function eyes(
  col: number,
  x: number,
  y: number,
  z: number,
  size: number,
  part = 0,
  pivot: readonly number[] | null = null,
): Part[] {
  return [
    ["low", col, [x, y, z], [size, size, size], 0, part, pivot],
    ["low", col, [x, y, -z], [size, size, size], 0, part, pivot],
  ];
}

/** Merges the parts into one geometry with colour, part and pivot on every corner. */
export function buildModel(parts: readonly Part[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const prt: number[] = [];
  const piv: number[] = [];
  const uvs: number[] = [];
  const bark: number[] = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const nm = new THREE.Matrix3();
  const c = new THREE.Color();
  for (const p of parts) {
    const shape = typeof p[0] === "string" ? p[0] : "box";
    const g = baseShape(shape);
    const P = g.getAttribute("position");
    const Nn = g.getAttribute("normal");
    const Uv = g.getAttribute("uv");
    const at = vec(p[2]) ?? ZERO;
    const s = vec(p[3]) ?? ZERO;
    const r = vec(p[4]) ?? ZERO;
    const pv = vec(p[6]) ?? ZERO;
    const from = vec(p[7]);
    const card = CARD[shape];
    const part = typeof p[5] === "number" ? p[5] : 0;
    const isBark = shape === "trunk" || p[9] === true ? 1 : 0;
    e.set(r[0], r[1], r[2]);
    q.setFromEuler(e);
    m.compose(v.set(at[0], at[1], at[2]), q, n.set(s[0], s[1], s[2]));
    nm.getNormalMatrix(m);
    c.setHex(typeof p[1] === "number" ? p[1] : C.crimson500);
    if (typeof p[8] === "number" && p[8] > 0) c.multiplyScalar(p[8]);
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i).applyMatrix4(m);
      n.fromBufferAttribute(Nn, i).applyMatrix3(nm).normalize();
      if (card) {
        // a card is lit as part of its plant, not as a flat sheet
        if (from) n.set(v.x - from[0], v.y - from[1], v.z - from[2]).normalize();
        else n.set(n.x * 0.3, 1, n.z * 0.3).normalize();
        n.y += 0.35;
        n.normalize();
      }
      pos.push(v.x, v.y, v.z);
      nor.push(n.x, n.y, n.z);
      col.push(c.r, c.g, c.b);
      prt.push(part);
      piv.push(pv[0], pv[1], pv[2]);
      bark.push(isBark);
      if (card) uvs.push(card[0] + (0.02 + Uv.getX(i) * 0.96) * 0.5, card[1] + (0.02 + Uv.getY(i) * 0.96) * 0.5);
      else uvs.push(0.25, 0.25);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("aPart", new THREE.Float32BufferAttribute(prt, 1));
  g.setAttribute("aPivot", new THREE.Float32BufferAttribute(piv, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  // aBend: how fully a point follows its part (1 here; a one-piece model file eases it in at the joints)
  g.setAttribute("aBend", new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3).fill(1), 1));
  g.setAttribute("aBark", new THREE.Float32BufferAttribute(bark, 1));
  g.computeBoundingSphere();
  return g;
}
