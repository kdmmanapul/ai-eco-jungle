import { FLORA_IDS, floraOffset } from "@ecofight/shared";
import * as THREE from "three";
import { T_WATER } from "../net/ground";
import { FLOOD_RISE, LV_H, WATER_DROP } from "./heights";
import { at, mulberry32 } from "./noise";
import { CLOUD_GLSL, cloudUniforms, inject, lin } from "./shader";
import type { Stage } from "./stage";

// The land: rolling ground shaped from the jungle's tiles, water that shows its bed in the shallows and the sky in the
// deep, The Flood, and grass that moves in the wind. Ported from assets/world-demo/land3d.js.

const F_KAPOK = FLORA_IDS.indexOf("kapok-tree") + 1;
const F_FIG = FLORA_IDS.indexOf("fig-tree") + 1;

// ---------- ground ----------
// Each corner carries how much of each kind of ground meets there. The shader mixes the kinds along ragged, noisy borders,
// gives each its own grain (leaf litter, cracked mud, veined rock) and shows bare earth or stone where the slope is steep.
const GROUND_HEAD = `#ifdef PHOTO_GROUND
 uniform sampler2D uTJ; uniform sampler2D uTG; uniform sampler2D uTM; uniform sampler2D uTR; uniform sampler2D uTS; uniform sampler2D uTB;
#endif
 varying float vShade; uniform sampler2D uDetail; uniform sampler2D uBump; uniform float uWet; uniform vec3 uCJ; uniform vec3 uCG; uniform vec3 uCM; uniform vec3 uCR; uniform vec3 uCS; uniform vec3 uCB; uniform vec3 uCD; uniform vec3 uLitter; uniform vec3 uEarth;
 varying vec3 vMixA; varying vec3 vMixB; varying vec3 vWN;`;
const GROUND_COLOR = `vec2 gp = vWorld.xz;
vec4 d1 = texture2D(uDetail, gp * 0.37), d2 = texture2D(uDetail, gp * 0.061 + 0.31), d3 = texture2D(uDetail, gp * 0.0113 + 0.7);
vec3 wa = vMixA * (0.3 + vec3(d2.g, d2.r * 0.6 + d1.g * 0.4, d2.g)), wb = vMixB * (0.3 + vec3(d2.b * 0.5 + d2.g * 0.5, d2.r, d2.g));
wa *= wa; wb *= wb; wa *= wa; wb *= wb;
float ws = wa.x + wa.y + wa.z + wb.x + wb.y + wb.z + 0.0001;
#ifdef PHOTO_GROUND
vec2 ua = gp * 1.7, ub = vec2(gp.y, -gp.x) * 0.61 + 0.37;   // each picture is laid twice, at two sizes and turned a quarter, so its repeat does not show
vec3 cJ = mix(texture2D(uTJ, ua).rgb, texture2D(uTJ, ub).rgb, 0.4);
vec3 cG = mix(texture2D(uTG, ua).rgb, texture2D(uTG, ub).rgb, 0.4); cG = mix(cG, vec3(dot(cG, vec3(0.3, 0.6, 0.1))), 0.22) * 0.78; cG = mix(cG, cG * vec3(1.3, 1.06, 0.6), smoothstep(0.3, 0.8, d3.g) * 0.5);   // lawn green is toned down; drier, yellower meadows here and there
vec3 cM = mix(texture2D(uTM, ua).rgb, texture2D(uTM, ub).rgb, 0.4);
vec3 cR = mix(texture2D(uTR, ua * 0.5).rgb, texture2D(uTR, ub * 0.6).rgb, 0.4);
vec3 cS = mix(texture2D(uTS, ua).rgb, texture2D(uTS, ub).rgb, 0.4);
vec3 cB = texture2D(uTB, ua).rgb;
float patchy = 0.8 + 0.4 * d2.g; cJ *= patchy; cM *= patchy; cS *= patchy;   // soft lighter and darker patches a few tiles across
vec3 cliff = mix(cM * 0.85, cR, clamp(vMixB.x * 2.0, 0.0, 1.0)) * (0.7 + 0.5 * d2.g);
#else
vec3 cJ = mix(uCJ, uLitter, smoothstep(0.42, 0.75, d1.g) * 0.6) * (0.7 + 0.6 * d1.r); cJ = mix(cJ, uCJ * 1.3, smoothstep(0.55, 0.9, d2.g) * 0.5);
vec3 cG = mix(uCG, uCD, smoothstep(0.3, 0.8, d3.g) * 0.75) * (0.78 + 0.44 * d1.r);
vec3 cM = uCM * (0.72 + 0.4 * d2.r) * (0.68 + 0.32 * smoothstep(0.02, 0.14, d2.b));
vec3 cR = uCR * (0.62 + 0.5 * d2.g + 0.2 * d1.r) * (0.5 + 0.5 * smoothstep(0.0, 0.16, d2.b)); cR = mix(cR, uCJ, smoothstep(0.62, 0.85, d1.g) * 0.35);
vec3 cS = uCS * (0.62 + 0.6 * d2.g) * (0.85 + 0.3 * d1.r);
vec3 cB = uCB * (0.8 + 0.3 * d1.r);
vec3 cliff = mix(uEarth, uCR, clamp(vMixB.x * 2.0, 0.0, 1.0)) * (0.6 + 0.5 * d2.g) * (0.55 + 0.45 * smoothstep(0.0, 0.2, d2.b));
#endif
vec3 alb = (cJ * wa.x + cG * wa.y + cM * wa.z + cR * wb.x + cS * wb.y + cB * wb.z) / ws;
float steep = smoothstep(0.1, 0.27, 1.0 - normalize(vWN).y + (d2.r - 0.5) * 0.1) * (1.0 - clamp(vMixB.z * 1.6, 0.0, 1.0));
alb = mix(alb, cliff, steep) * (0.84 + 0.32 * d3.g) * (1.0 - 0.28 * uWet) * vShade;
diffuseColor.rgb = alb;`;
const GROUND_NORMAL =
  "vec2 bm = texture2D(uBump, gp * 0.43).xy + texture2D(uBump, gp * 0.071).xy - 1.0;\n normal = normalize(normal + mat3(viewMatrix) * vec3(bm.x, 0.0, bm.y) * 1.15);";

/** How far the sandy shelf runs out from the map's edge before the sea is deep. */
const SHELF = 16;

/** Points round the edge of the map, each with the direction that leads away from it: [x, z, outX, outZ]. */
function edgeRing(N: number): [number, number, number, number][] {
  const ring: [number, number, number, number][] = [];
  for (let x = 0; x < N; x += 5) ring.push([x, 0, 0, -1]);
  for (let z = 0; z < N; z += 5) ring.push([N, z, 1, 0]);
  for (let x = N; x > 0; x -= 5) ring.push([x, N, 0, 1]);
  for (let z = N; z > 0; z -= 5) ring.push([0, z, -1, 0]);
  for (const p of ring) {
    if ((p[0] === 0 || p[0] === N) && (p[1] === 0 || p[1] === N)) {
      p[2] = p[0] === 0 ? -1 : 1;
      p[3] = p[1] === 0 ? -1 : 1;
    }
  }
  return ring;
}

function buildGround(stage: Stage): void {
  const { ground, heights, u, photos, scene } = stage;
  const N = heights.n;
  const HN = heights.hn;
  const hgt = heights.hgt;
  const { terrain, flora } = ground;
  // what meets at each corner: jungle floor, grass, mud | rock, swamp, river bed
  const mixA = new Float32Array(HN * HN * 3);
  const mixB = new Float32Array(HN * HN * 3);
  const nor = new Float32Array(HN * HN * 3);
  const slot = [0, 1, 5, 2, 3, 4];
  const under = new Float32Array(HN * HN);
  const bump = (list: Float32Array, i: number, v: number) => {
    list[i] = at(list, i) + v;
  };
  // the ground is darker under every tree, near or far, whether or not real shadows are being drawn
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      const f = flora[z * N + x];
      if (f !== F_KAPOK && f !== F_FIG) continue;
      const { ox, oy } = floraOffset(ground.seed, z * N + x);
      const c = z * HN + x;
      bump(under, c, (1 - ox) * (1 - oy));
      bump(under, c + 1, ox * (1 - oy));
      bump(under, c + HN, (1 - ox) * oy);
      bump(under, c + HN + 1, ox * oy);
    }
  }
  const clamp = (v: number, hi: number) => Math.max(0, Math.min(hi, v));
  for (let z = 0; z < HN; z++) {
    for (let x = 0; x < HN; x++) {
      const c = z * HN + x;
      for (let dz = -1; dz <= 0; dz++) {
        for (let dx = -1; dx <= 0; dx++) {
          const s = slot[at(terrain, clamp(z + dz, N - 1) * N + clamp(x + dx, N - 1))] ?? 0;
          if (s < 3) bump(mixA, c * 3 + s, 0.25);
          else bump(mixB, c * 3 + s - 3, 0.25);
        }
      }
      const nx = heights.corner(x - 1, z) - heights.corner(x + 1, z);
      const nz = heights.corner(x, z - 1) - heights.corner(x, z + 1);
      const l = Math.hypot(nx, 2, nz);
      nor[c * 3] = nx / l;
      nor[c * 3 + 1] = 2 / l;
      nor[c * 3 + 2] = nz / l;
    }
  }
  const pic = (kind: string) => ({ value: photos?.ground[kind] ?? null });
  const groundMat = inject(
    new THREE.MeshLambertMaterial(),
    {
      vHead:
        "attribute vec3 aMixA; attribute vec3 aMixB; attribute float aShade; varying vec3 vMixA; varying vec3 vMixB; varying vec3 vWN; varying float vShade;",
      vBody: "vMixA = aMixA; vMixB = aMixB; vWN = normal; vShade = aShade;",
      fHead: GROUND_HEAD,
      fColor: GROUND_COLOR,
      fNormal: GROUND_NORMAL,
      uniforms: {
        uDetail: u.detail,
        uBump: u.bump,
        uWet: u.wet,
        uCJ: { value: lin(74, 106, 48) },
        uCG: { value: lin(92, 150, 74) },
        uCM: { value: lin(126, 94, 64) },
        uCR: { value: lin(123, 130, 140) },
        uCS: { value: lin(88, 106, 70) },
        uCB: { value: lin(198, 176, 128) },
        uCD: { value: lin(132, 150, 62) },
        uLitter: { value: lin(104, 76, 48) },
        uEarth: { value: lin(112, 82, 56) },
        uTJ: pic("jungle"),
        uTG: pic("grass"),
        uTM: pic("mud"),
        uTR: pic("rock"),
        uTS: pic("swamp"),
        uTB: pic("sand"),
      },
    },
    u,
  );
  if (photos) groundMat.defines = { PHOTO_GROUND: 1 };
  const CS = 50;
  for (let cz = 0; cz < N; cz += CS) {
    for (let cx = 0; cx < N; cx += CS) {
      const w = Math.min(CS, N - cx);
      const d = Math.min(CS, N - cz);
      const n = (w + 1) * (d + 1);
      const P = new Float32Array(n * 3);
      const Nn = new Float32Array(n * 3);
      const A = new Float32Array(n * 3);
      const B = new Float32Array(n * 3);
      const Sh = new Float32Array(n);
      const I = new Uint16Array(w * d * 6);
      for (let z = 0, k = 0; z <= d; z++) {
        for (let x = 0; x <= w; x++, k++) {
          const c = (cz + z) * HN + cx + x;
          P[k * 3] = cx + x;
          P[k * 3 + 1] = at(hgt, c);
          P[k * 3 + 2] = cz + z;
          Sh[k] = 1 - 0.4 * Math.min(1, at(under, c) * 0.8);
          for (let j = 0; j < 3; j++) {
            Nn[k * 3 + j] = at(nor, c * 3 + j);
            A[k * 3 + j] = at(mixA, c * 3 + j);
            B[k * 3 + j] = at(mixB, c * 3 + j);
          }
        }
      }
      for (let z = 0, k = 0; z < d; z++) {
        for (let x = 0; x < w; x++) {
          const a = z * (w + 1) + x;
          const b = a + 1;
          const c = a + w + 1;
          const e = c + 1;
          I[k++] = a;
          I[k++] = c;
          I[k++] = e;
          I[k++] = a;
          I[k++] = e;
          I[k++] = b;
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(P, 3));
      g.setAttribute("normal", new THREE.BufferAttribute(Nn, 3));
      g.setAttribute("aMixA", new THREE.BufferAttribute(A, 3));
      g.setAttribute("aMixB", new THREE.BufferAttribute(B, 3));
      g.setAttribute("aShade", new THREE.BufferAttribute(Sh, 1));
      g.setIndex(new THREE.BufferAttribute(I, 1));
      const m = new THREE.Mesh(g, groundMat);
      m.receiveShadow = true;
      scene.add(m);
    }
  }
  // beyond the edge of the map the land slopes into the sea, so the world never just stops
  const P: number[] = [];
  const Nn: number[] = [];
  const A: number[] = [];
  const B: number[] = [];
  const Sh: number[] = [];
  const I: number[] = [];
  const ring = edgeRing(N);
  for (let k = 0; k <= ring.length; k++) {
    const p = ring[k % ring.length];
    if (!p) continue;
    P.push(p[0], at(hgt, p[1] * HN + p[0]), p[1], p[0] + p[2] * SHELF, -2.6, p[1] + p[3] * SHELF);
    Nn.push(0, 1, 0, p[2] * 0.3, 0.95, p[3] * 0.3);
    A.push(0, 0, 0, 0, 0, 0);
    B.push(0, 0, 1, 0, 0, 1);
    Sh.push(1, 1);
    if (k < ring.length) {
      const a = k * 2;
      I.push(a, a + 3, a + 1, a, a + 2, a + 3);
    }
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  sg.setAttribute("normal", new THREE.Float32BufferAttribute(Nn, 3));
  sg.setAttribute("aMixA", new THREE.Float32BufferAttribute(A, 3));
  sg.setAttribute("aMixB", new THREE.Float32BufferAttribute(B, 3));
  sg.setAttribute("aShade", new THREE.Float32BufferAttribute(Sh, 1));
  sg.setIndex(I);
  const skirt = new THREE.Mesh(sg, groundMat);
  skirt.frustumCulled = false;
  scene.add(skirt);
}

// ---------- water and flood ----------
// A sheet over the wet tiles and one tile beyond, so the shoreline is wherever the ground rises through it. Every corner
// knows how deep the water is there: that is what makes the shallows clear, the middle dark, and the foam follow the bank.
function surfaceGeometry(stage: Stage, wet: Uint8Array, top: Float32Array): THREE.BufferGeometry {
  const N = stage.heights.n;
  const HN = stage.heights.hn;
  const hgt = stage.heights.hgt;
  const sum = new Float32Array(HN * HN);
  const cnt = new Uint8Array(HN * HN);
  const cover = new Uint8Array(N * N);
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      const i = z * N + x;
      if (!wet[i]) continue;
      const t = at(top, i);
      for (const c of [z * HN + x, z * HN + x + 1, (z + 1) * HN + x, (z + 1) * HN + x + 1]) {
        sum[c] = at(sum, c) + t;
        cnt[c] = at(cnt, c) + 1;
      }
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const tx = x + dx;
          const tz = z + dz;
          if (tx >= 0 && tz >= 0 && tx < N && tz < N) cover[tz * N + tx] = 1;
        }
      }
    }
  }
  const id = new Int32Array(HN * HN).fill(-1);
  const P: number[] = [];
  const D: number[] = [];
  const I: number[] = [];
  // A corner just past the wet tiles lies level with the water beside it, so the sheet stays flat and the ground rising
  // through it makes the shore. Where the ground there is lower instead, the sheet runs down onto it: water spilling over an edge.
  const vert = (c: number): number => {
    const known = at(id, c);
    if (known >= 0) return known;
    const x = c % HN;
    const z = (c / HN) | 0;
    const h = at(hgt, c);
    let y: number;
    const here = at(cnt, c);
    if (here) y = at(sum, c) / here;
    else {
      let s = 0;
      let n = 0;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const nz = z + dz;
          if (nx < 0 || nz < 0 || nx > N || nz > N) continue;
          const k = nz * HN + nx;
          const there = at(cnt, k);
          if (there) {
            s += at(sum, k) / there;
            n++;
          }
        }
      }
      const lvl = n ? s / n : h;
      y = h > lvl - 0.02 ? lvl : h - 0.06;
    }
    const index = P.length / 3;
    id[c] = index;
    P.push(x, y, z);
    D.push(y - h);
    return index;
  };
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      if (!cover[z * N + x]) continue;
      const c = z * HN + x;
      const a = vert(c);
      const b = vert(c + 1);
      const e = vert(c + HN);
      const f = vert(c + HN + 1);
      I.push(a, e, f, a, f, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute("aDepth", new THREE.Float32BufferAttribute(D, 1));
  g.setIndex(I);
  return g;
}

const WATER_VERT = `attribute float aDepth; varying vec3 vW; varying float vDepth;
#include <common>
#include <fog_pars_vertex>
void main() { vDepth = aDepth; vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xyz; vec4 mvPosition = viewMatrix * wp; gl_Position = projectionMatrix * mvPosition;
#include <fog_vertex>
}`;
const WATER_FRAG = `uniform float uTime; uniform sampler2D uBump; uniform vec3 uSunDir; uniform vec3 uSunCol; uniform vec3 uAmbCol; uniform vec3 uZenith; uniform vec3 uHorizon; uniform vec3 uCloudCol; uniform vec3 uShallow; uniform vec3 uDeep; uniform float uClear;
varying vec3 vW; varying float vDepth;
#include <common>
#include <fog_pars_fragment>
${CLOUD_GLSL}void main() {
  vec2 p = vW.xz; float t = uTime;
  vec3 gn = normalize(cross(dFdx(vW), dFdy(vW))); if (gn.y < 0.0) gn = -gn;
  float run = smoothstep(0.015, 0.16, 1.0 - gn.y);                                     // water going downhill: rapids
  vec2 down = normalize(gn.xz + 0.0001);
  vec3 a = texture2D(uBump, p * 0.19 + t * vec2(0.021, 0.013)).xyz, b = texture2D(uBump, p * 0.47 - t * vec2(0.017, 0.029)).xyz, c = texture2D(uBump, p * 0.057 + t * vec2(-0.007, 0.005)).xyz;
  vec2 rip = (a.xy + b.xy - 1.0) * 0.3 + (c.xy - 0.5) * 0.4;
  vec3 n = normalize(vec3(rip.x, 1.0, rip.y) + vec3(gn.x, 0.0, gn.z));
  vec3 V = normalize(cameraPosition - vW);
  float fres = 0.03 + 0.97 * pow(1.0 - max(dot(n, V), 0.0), 5.0);
  vec3 R = reflect(-V, n); R.y = abs(R.y);
  vec3 sky = mix(uHorizon, uZenith, pow(R.y, 0.55));
  sky = mix(sky, uCloudCol, cloudAt(p + R.xz / max(R.y, 0.1) * 90.0) * 0.8);          // the clouds overhead, mirrored
  vec3 sunL = uSunCol * (1.0 - uCloudAmt * cloudAt(p));
  float fn = a.z * 0.55 + b.z * 0.45;
  float edge = vDepth + (fn - 0.5) * 0.1; if (edge < 0.0) discard;                      // the waterline is ragged, and laps slowly in and out
  float depth = max(vDepth, 0.0), dk = 1.0 - exp(-depth * uClear);
  vec3 body = mix(uShallow, uDeep, dk) * (uAmbCol + sunL * 0.55);
  float sd = max(dot(R, uSunDir), 0.0);
  vec3 col = mix(body, sky, fres) + sunL * (pow(sd, 420.0) * 2.2 + pow(sd, 48.0) * 0.05);
  float alpha = mix(0.34 + 0.62 * dk, 1.0, fres);
  float foam = (1.0 - smoothstep(0.0, 0.05, edge)) * 0.5;
  foam = max(foam, run * smoothstep(0.38, 0.7, texture2D(uBump, p * 0.7 + down * t * 0.5).z + 0.25 * run));
  col = mix(col, vec3(0.9, 0.94, 0.92) * (uAmbCol + sunL), foam); alpha = max(alpha, foam * 0.92);
  gl_FragColor = vec4(col, alpha);
#include <tonemapping_fragment>
#include <colorspace_fragment>
#include <fog_fragment>
}`;

function waterMaterial(stage: Stage, shallow: THREE.Color, deep: THREE.Color, clear: number): THREE.ShaderMaterial {
  const u = stage.u;
  return new THREE.ShaderMaterial({
    vertexShader: WATER_VERT,
    fragmentShader: WATER_FRAG,
    transparent: true,
    depthWrite: false,
    fog: true,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      ...cloudUniforms(u),
      uTime: u.time,
      uBump: u.bump,
      uSunDir: u.sunDir,
      uSunCol: u.sunCol,
      uAmbCol: u.ambCol,
      uZenith: u.zenith,
      uHorizon: u.horizon,
      uCloudCol: u.cloudCol,
      uShallow: { value: shallow },
      uDeep: { value: deep },
      uClear: { value: clear },
    },
  });
}

function buildWater(stage: Stage): THREE.Mesh {
  const { ground, heights, scene } = stage;
  const N = heights.n;
  const HN = heights.hn;
  const waterMat = waterMaterial(stage, lin(96, 200, 186), lin(22, 106, 134), 2.8);
  // flood water carries mud
  const floodMat = waterMaterial(stage, lin(128, 132, 96), lin(46, 86, 88), 3.4);
  const wet = new Uint8Array(N * N);
  const top = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) {
    if (ground.terrain[i] !== T_WATER) continue;
    wet[i] = 1;
    top[i] = at(ground.elevation, i) * LV_H - WATER_DROP;
  }
  const waterMesh = new THREE.Mesh(surfaceGeometry(stage, wet, top), waterMat);
  waterMesh.frustumCulled = false;
  waterMesh.renderOrder = 1;
  scene.add(waterMesh);
  // the sea round the map: clear over the sandy shelf at the map's edge, deep beyond it
  const L = 3000;
  const y = -WATER_DROP;
  const P: number[] = [];
  const D: number[] = [];
  const I: number[] = [];
  const ring = edgeRing(N);
  const far = y + 2.6;
  for (let k = 0; k <= ring.length; k++) {
    const p = ring[k % ring.length];
    if (!p) continue;
    P.push(p[0], y, p[1], p[0] + p[2] * SHELF, y, p[1] + p[3] * SHELF);
    D.push(y - at(heights.hgt, p[1] * HN + p[0]), far);
    if (k < ring.length) {
      const a = k * 2;
      I.push(a, a + 3, a + 1, a, a + 2, a + 3);
    }
  }
  const quad = (x1: number, z1: number, x2: number, z2: number) => {
    const a = P.length / 3;
    P.push(x1, y, z1, x1, y, z2, x2, y, z2, x2, y, z1);
    D.push(far, far, far, far);
    I.push(a, a + 1, a + 2, a, a + 2, a + 3);
  };
  quad(-L, -L, -SHELF, N + L);
  quad(N + SHELF, -L, N + L, N + L);
  quad(-SHELF, -L, N + SHELF, -SHELF);
  quad(-SHELF, N + SHELF, N + SHELF, N + L);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute("aDepth", new THREE.Float32BufferAttribute(D, 1));
  g.setIndex(I);
  const sea = new THREE.Mesh(g, waterMat);
  sea.frustumCulled = false;
  sea.renderOrder = 1;
  scene.add(sea);
  const floodMesh = new THREE.Mesh(new THREE.BufferGeometry(), floodMat);
  floodMesh.frustumCulled = false;
  floodMesh.visible = false;
  floodMesh.renderOrder = 2;
  scene.add(floodMesh);
  return floodMesh;
}

// ---------- grass ----------
// One patch of tufts follows the camera. Each tuft finds its own spot, height and colour from where it stands in the world, so
// the grass stays put while the patch slides under it. Gusts are the same drifting noise as the clouds, which is why the grass
// ripples in waves. There is no grass on water, rock or bare mud, less under the trees, and none beyond the patch's edge.
const GRASS_SIDE = 400;
const GRASS_CELL = 0.13;
const GRASS_HEAD = `attribute vec2 aCell; uniform sampler2D uGround; uniform sampler2D uGust; uniform vec2 uCenter; uniform float uTime; uniform vec2 uGustOff; uniform float uWind; uniform float uMapN; uniform float uPatch; uniform float uCell;
uniform vec3 uRoot; uniform vec3 uTipA; uniform vec3 uTipB; uniform vec3 uTipJ; varying vec3 vGrass;
float gh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }`;
const GRASS_BODY = `vec2 cell = aCell * uCell;
vec2 base = cell + floor((uCenter - cell) / uPatch + 0.5) * uPatch;
vec2 wc = floor(base / uCell + 0.5);
float r1 = gh(wc), r2 = gh(wc + 31.7), r3 = gh(wc + 77.3), r4 = gh(wc + 5.1), bl = position.z;
float spin = r1 * 6.2832 + bl * 2.1;
base += (vec2(r1, r2) - 0.5) * uCell + vec2(cos(spin), sin(spin)) * uCell * 0.32 * bl;
vec4 gr = texture2D(uGround, (base + 0.5) / (uMapN + 1.0));
float reach = uPatch * 0.5;
float keep = step(r4 * 0.98 + 0.01, gr.g) * smoothstep(reach, reach * 0.72, distance(base, uCenter)) * step(0.0, base.x) * step(0.0, base.y) * step(base.x, uMapN) * step(base.y, uMapN);
float tall = (0.07 + 0.15 * r2 * r2 + 0.05 * gr.b) * (0.5 + 0.5 * gr.g) * keep;
vec2 side = vec2(cos(spin), sin(spin));
float tt = position.y;
float gust = texture2D(uGust, base * 0.021 + uGustOff).r;
vec2 lean = vec2(-side.y, side.x) * (r3 - 0.5) * 0.5 + vec2(0.8, 0.45) * (0.08 + 0.75 * gust) * uWind * 0.55 + vec2(sin(uTime * 2.3 + r1 * 6.28), cos(uTime * 1.9 + r2 * 6.28)) * 0.05;
vec3 gp3 = vec3(base.x, gr.r - 0.015, base.y);
gp3.xz += side * position.x * (0.009 + 0.009 * r3) * (1.0 - tt * 0.85) * keep + lean * tt * tt * tall;
gp3.y += tall * tt * (1.0 - 0.3 * min(1.0, length(lean)) * tt);
transformed = gp3;
vec3 tip = mix(mix(uTipA, uTipB, r2 * 0.85), uTipJ, gr.b * 0.8);
vGrass = mix(uRoot * (1.0 - 0.35 * gr.b), tip, tt * (0.55 + 0.45 * tt)) * (0.86 + 0.28 * gust * tt + 0.14 * r1);`;

interface Grass {
  mesh: THREE.Mesh<THREE.InstancedBufferGeometry>;
  count: number;
}

function buildGrass(stage: Stage): Grass {
  const { ground, heights, u, photos, scene } = stage;
  const N = heights.n;
  const HN = heights.hn;
  // what the grass (and anything else that hugs the ground) needs to know at each corner: height, how much grass, how dark, spare
  const data = new Uint16Array(HN * HN * 4);
  const half = THREE.DataUtils.toHalfFloat;
  const amount = [0.62, 1, 0, 0.1, 0.05, 0.5];
  const dark = [1, 0, 0, 0.5, 0.4, 0.75];
  const clamp = (v: number, hi: number) => Math.max(0, Math.min(hi, v));
  for (let z = 0; z < HN; z++) {
    for (let x = 0; x < HN; x++) {
      let am = 0;
      let dk = 0;
      let wetTiles = 0;
      for (let dz = -1; dz <= 0; dz++) {
        for (let dx = -1; dx <= 0; dx++) {
          const j = clamp(z + dz, N - 1) * N + clamp(x + dx, N - 1);
          const t = at(ground.terrain, j);
          am += ((amount[t] ?? 0) * (ground.clear[j] ? 0.45 : 1)) / 4;
          dk += (dark[t] ?? 0) / 4;
          if (t === T_WATER) wetTiles++;
        }
      }
      const slope =
        Math.hypot(
          heights.corner(x + 1, z) - heights.corner(x - 1, z),
          heights.corner(x, z + 1) - heights.corner(x, z - 1),
        ) / 2;
      const c = z * HN + x;
      if (wetTiles) am = 0;
      am *= 1 - Math.max(0, Math.min(1, (slope - 0.3) / 0.25));
      data[c * 4] = half(at(heights.hgt, c));
      data[c * 4 + 1] = half(am);
      data[c * 4 + 2] = half(dk);
      data[c * 4 + 3] = half(1);
    }
  }
  const tex = new THREE.DataTexture(data, HN, HN, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  u.ground.value = tex;
  // a tuft: three blades, each a tapering strip of three triangles. x is across the blade, y along it, z says which blade.
  const P: number[] = [];
  const I: number[] = [];
  for (let b = 0; b < 3; b++) {
    const o = b * 5;
    P.push(-1, 0, b, 1, 0, b, -1, 0.5, b, 1, 0.5, b, 0, 1, b);
    I.push(o, o + 1, o + 2, o + 1, o + 3, o + 2, o + 2, o + 3, o + 4);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(new Float32Array(45), 3));
  g.setIndex(I);
  // the cells in a shuffled order, so drawing only the first half of them thins the grass evenly
  const count = GRASS_SIDE * GRASS_SIDE;
  const cells = new Float32Array(count * 2);
  const order = new Uint32Array(count);
  const r = mulberry32(977);
  for (let i = 0; i < count; i++) order[i] = i;
  for (let i = count - 1; i > 0; i--) {
    const j = (r() * (i + 1)) | 0;
    const t = at(order, i);
    order[i] = at(order, j);
    order[j] = t;
  }
  for (let i = 0; i < count; i++) {
    cells[i * 2] = at(order, i) % GRASS_SIDE;
    cells[i * 2 + 1] = (at(order, i) / GRASS_SIDE) | 0;
  }
  g.setAttribute("aCell", new THREE.InstancedBufferAttribute(cells, 2));
  g.instanceCount = count;
  // root, two tip colours for open grass, and the tip colour under trees. With photographed ground the blades take their colour from the picture they grow from.
  const avg = photos?.average.grass;
  let tint: THREE.Color[];
  if (avg && avg.length >= 3) {
    const grey = at(avg, 0) * 0.3 + at(avg, 1) * 0.6 + at(avg, 2) * 0.1;
    const [r0 = 0, g0 = 0, b0 = 0] = avg.map((v) => (v * 0.78 + grey * 0.22) * 0.9);
    tint = [
      lin(r0, g0, b0, 0.62),
      lin(r0, g0, b0, 1.12),
      lin(Math.min(255, r0 * 1.45), Math.min(255, g0 * 1.12), b0 * 1.2),
      lin(r0 * 0.75, g0 * 0.9, b0 * 1.1),
    ];
  } else tint = [lin(46, 92, 44), lin(104, 182, 88), lin(168, 190, 78), lin(58, 128, 66)];
  const mat = inject(
    new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }),
    {
      vHead: GRASS_HEAD,
      vNormal: "objectNormal = vec3(0.0, 1.0, 0.0);",
      vBody: GRASS_BODY,
      fHead: "varying vec3 vGrass;",
      fColor: "diffuseColor.rgb = vGrass;",
      fNormal: "normal = normalize(vNormal);",
      uniforms: {
        uGround: u.ground,
        uGust: u.cloudTex,
        uCenter: u.center,
        uTime: u.time,
        uGustOff: u.gustOff,
        uWind: u.wind,
        uMapN: u.mapN,
        uPatch: { value: GRASS_SIDE * GRASS_CELL },
        uCell: { value: GRASS_CELL },
        uRoot: { value: tint[0] },
        uTipA: { value: tint[1] },
        uTipB: { value: tint[2] },
        uTipJ: { value: tint[3] },
      },
    },
    u,
  );
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  scene.add(mesh);
  return { mesh, count };
}

export interface Land {
  /** Redraws The Flood for a new flood level (0 for none). */
  setFlood(level: number): void;
  /** All of the grass at high detail, under half at medium, none at low or from far away, where a blade is smaller than a pixel. */
  showGrass(): void;
}

export function buildLand(stage: Stage): Land {
  const { ground, heights } = stage;
  const N = heights.n;
  buildGround(stage);
  const floodMesh = buildWater(stage);
  const grass = buildGrass(stage);
  return {
    setFlood(level) {
      heights.floodLevel = level;
      if (level <= 0) {
        floodMesh.visible = false;
        return;
      }
      // The Flood: a sheet over every tile it has reached, and the rivers risen to meet it
      const wet = new Uint8Array(N * N);
      const top = new Float32Array(N * N);
      for (let i = 0; i < N * N; i++) {
        if (ground.terrain[i] === T_WATER || at(ground.floodKey, i) <= level) {
          wet[i] = 1;
          top[i] = at(ground.elevation, i) * LV_H + FLOOD_RISE;
        }
      }
      floodMesh.geometry.dispose();
      floodMesh.geometry = surfaceGeometry(stage, wet, top);
      floodMesh.visible = true;
    },
    showGrass() {
      const { detail, dist } = stage.view;
      grass.mesh.visible = detail > 0 && dist < 72;
      if (grass.mesh.visible) grass.mesh.geometry.instanceCount = Math.round(grass.count * (detail === 2 ? 1 : 0.42));
    },
  };
}
