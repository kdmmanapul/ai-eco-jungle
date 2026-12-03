"use strict";
// ---------------------------------------------------------------------------
// EcoFight world demo, 3D view: the land. Rolling ground shaped from the jungle's tiles, water that
// shows its bed in the shallows and the sky in the deep, The Flood, and grass that moves in the wind.
// Nothing here changes what the animals do: it only draws the tiles sim.js made, and the same seed
// gives every spectator the same hills. Sections: shared shader values · textures · heights ·
// ground · water and flood · grass.
// World units: one tile is 1 across; x is the jungle's x, z is the jungle's y, y is up.
// ---------------------------------------------------------------------------
const LV_H = 0.9;            // height of one elevation level
const WATER_DROP = 0.14;     // a river runs this far below its banks
const FLOOD_RISE = 0.3;      // The Flood stands this deep over the ground it has taken
const HN = N + 1;            // tile corners along one side of the map
let hgt = null;              // height of the ground at every tile corner

// Values every shader in the 3D view reads. They are set once a frame: the camera's in view3d.js, the light and weather in sky3d.js.
const U = { time: { value: 0 }, wind: { value: 1 }, cam: { value: null }, tgt: { value: null }, cut: { value: 0 }, sunDir: { value: null }, sunCol: { value: null }, ambCol: { value: null },
  zenith: { value: null }, horizon: { value: null }, cloudCol: { value: null }, cloudTex: { value: null }, cloudOff: { value: null }, cloudAmt: { value: 0.4 }, cover: { value: 0.5 },
  detail: { value: null }, bump: { value: null }, ground: { value: null }, mapN: { value: N }, night: { value: 0 }, wet: { value: 0 }, center: { value: null } };
// Clouds are one drifting sheet of noise. The sky draws it from below; everything on the ground is shaded by it, so a shadow on the grass has its cloud overhead.
const CLOUD_GLSL = "uniform sampler2D uCloudTex; uniform vec2 uCloudOff; uniform float uCloudAmt; uniform float uCover;\n"
  + "float cloudAt(vec2 xz) { vec2 p = xz * 0.009 + uCloudOff; float n = texture2D(uCloudTex, p).r * 0.68 + texture2D(uCloudTex, p * 0.37 + 0.31).r * 0.32; return smoothstep(uCover, uCover + 0.2, n); }\n";
const cloudUniforms = () => ({ uCloudTex: U.cloudTex, uCloudOff: U.cloudOff, uCloudAmt: U.cloudAmt, uCover: U.cover });

// Adds lines to one of Three's standard materials, at named places in its shader. Every material treated this way is also shaded by the clouds.
//   vHead/fHead: declarations · vNormal: after the normal is read · vBody: after the position is read · vColor: after the colour is read
//   fStart: first thing in the fragment · fColor: after the surface colour is known · fNormal: after the normal is known · fLight: after the lights are added up
let injected = 0;
function inject(mat, o) {
  const key = "eco" + (++injected);
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, cloudUniforms(), o.uniforms || {});
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vWorld;\n" + (o.vHead || ""))
      .replace("#include <color_vertex>", "#include <color_vertex>\n" + (o.vColor || ""))
      .replace("#include <beginnormal_vertex>", "#include <beginnormal_vertex>\n" + (o.vNormal || ""))
      .replace("#include <begin_vertex>", "#include <begin_vertex>\n" + (o.vBody || ""))
      .replace("#include <project_vertex>", "vec4 ecoW = vec4(transformed, 1.0);\n#ifdef USE_INSTANCING\n ecoW = instanceMatrix * ecoW;\n#endif\n vWorld = (modelMatrix * ecoW).xyz;\n#include <project_vertex>");
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vWorld;\n" + CLOUD_GLSL + (o.fHead || ""))
      .replace("#include <clipping_planes_fragment>", "#include <clipping_planes_fragment>\n" + (o.fStart || ""))
      .replace("#include <color_fragment>", "#include <color_fragment>\n" + (o.fColor || ""))
      .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\n" + (o.fNormal || ""))
      .replace("#include <lights_fragment_end>", "#include <lights_fragment_end>\n reflectedLight.directDiffuse *= 1.0 - uCloudAmt * cloudAt(vWorld.xz);\n" + (o.fLight || ""));
  };
  mat.customProgramCacheKey = () => key;   // Three would otherwise reuse one compiled shader for two materials whose added lines differ
  return mat;
}
const lin = (r, g, b, k) => new THREE.Color().setRGB(r / 255 * (k || 1), g / 255 * (k || 1), b / 255 * (k || 1), THREE.SRGBColorSpace);
const linHex = (hex, k) => new THREE.Color(hex).multiplyScalar(k || 1);

// ---------- photographed textures: used when their files load, otherwise everything below is made from noise ----------
let PHOTO = null;   // { ground: { jungle, grass, mud, rock, swamp, sand }, bark, leaves, average }
async function loadPhotos() {
  if (typeof TEXTURE_FILES !== "object" || Q.get("photo") === "0") return;
  try {
    const loader = new THREE.TextureLoader(), get = async (url, repeat) => { const t = await loader.loadAsync(url); t.colorSpace = THREE.SRGBColorSpace; if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t; };
    const files = TEXTURE_FILES.ground, names = Object.keys(files), loaded = await Promise.all(names.map(n => get(files[n], true))), ground = {}; names.forEach((n, i) => { ground[n] = loaded[i]; });
    PHOTO = { ground, bark: await get(TEXTURE_FILES.bark, true), leaves: await get(TEXTURE_FILES.leaves, false), average: TEXTURE_FILES.average };
  } catch (err) { PHOTO = null; console.warn("The texture pictures could not be loaded (they need a web server: node assets/serve.mjs). Drawing with generated patterns instead.", err); }
}

// ---------- textures made here from noise: grain, bumps and clouds ----------
function tileNoise(size, cells, seed) { // smooth noise that repeats at the edges
  const r = mulberry32(seed), lat = new Float32Array(cells * cells); for (let i = 0; i < lat.length; i++) lat[i] = r();
  const out = new Float32Array(size * size), k = cells / size;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const fx = x * k, fy = y * k, x0 = fx | 0, y0 = fy | 0, u = fx - x0, v = fy - y0, su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v), x1 = (x0 + 1) % cells, y1 = (y0 + 1) % cells;
    const a = lat[y0 * cells + x0], b = lat[y0 * cells + x1], c = lat[y1 * cells + x0], d = lat[y1 * cells + x1]; out[y * size + x] = a + (b - a) * su + (c - a) * sv + (a - b - c + d) * su * sv;
  }
  return out;
}
function tileFbm(size, cells, oct, seed, stretch) { // several sizes of that noise added up, spread to fill 0..1
  const out = new Float32Array(size * size); let amp = 0.5, norm = 0;
  for (let o = 0; o < oct && cells <= size / 2; o++, cells *= 2, amp *= 0.5) { const n = tileNoise(size, cells, seed + o * 101); for (let i = 0; i < out.length; i++) out[i] += n[i] * amp; norm += amp; }
  for (let i = 0; i < out.length; i++) out[i] = Math.max(0, Math.min(1, (out[i] / norm - 0.5) * (stretch || 1.9) + 0.5)); return out;
}
function tileCells(size, cells, seed) { // 0 on the walls of a repeating pattern of cells, rising inside them: the cracks in mud and rock
  const r = mulberry32(seed), px = new Float32Array(cells * cells), py = new Float32Array(cells * cells); for (let i = 0; i < px.length; i++) { px[i] = r(); py[i] = r(); }
  const out = new Float32Array(size * size), k = cells / size;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const fx = x * k, fy = y * k, cx = fx | 0, cy = fy | 0; let d1 = 9, d2 = 9;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const gx = cx + dx, gy = cy + dy, j = ((gy + cells) % cells) * cells + (gx + cells) % cells, ex = gx + px[j] - fx, ey = gy + py[j] - fy, d = Math.sqrt(ex * ex + ey * ey); if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d; }
    out[y * size + x] = Math.min(1, (d2 - d1) * 2.2);
  }
  return out;
}
function noiseTexture(data, size) { const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t; }
function buildTextures() {
  const S = 256, grain = tileFbm(S, 32, 3, 11), blotch = tileFbm(S, 4, 4, 23), cells = tileCells(S, 14, 37), speck = tileNoise(S, 64, 51), d = new Uint8Array(S * S * 4);
  for (let i = 0; i < S * S; i++) { d[i * 4] = grain[i] * 255; d[i * 4 + 1] = blotch[i] * 255; d[i * 4 + 2] = cells[i] * 255; d[i * 4 + 3] = speck[i] * 255; }
  U.detail.value = noiseTexture(d, S);   // red: fine grain · green: soft blotches · blue: cells · alpha: specks
  // bumps: a height field and which way its surface leans. It roughens the light on the ground and makes the ripples on the water.
  const hf = tileFbm(S, 8, 5, 71), b = new Uint8Array(S * S * 4), lean = v => Math.max(0, Math.min(255, 128 + v * 640));
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const i = y * S + x; b[i * 4] = lean(hf[y * S + (x + 1) % S] - hf[y * S + (x + S - 1) % S]); b[i * 4 + 1] = lean(hf[((y + 1) % S) * S + x] - hf[((y + S - 1) % S) * S + x]); b[i * 4 + 2] = hf[i] * 255; b[i * 4 + 3] = 255; }
  U.bump.value = noiseTexture(b, S);
  const cf = tileFbm(S, 4, 5, 97, 2.3), c = new Uint8Array(S * S * 4); for (let i = 0; i < S * S; i++) { c[i * 4] = c[i * 4 + 1] = c[i * 4 + 2] = cf[i] * 255; c[i * 4 + 3] = 255; }
  U.cloudTex.value = noiseTexture(c, S);
}

// ---------- heights: the tiles' four levels become hills, banks and river beds ----------
function buildHeights() {
  // each tile's own height: its level, lower for a river bed (deeper away from the banks), a little higher for rock
  const th = new Float32Array(N * N), deep = new Uint8Array(N * N);
  for (let i = 0; i < N * N; i++) deep[i] = terrain[i] === T_WATER ? 1 : 0;
  for (let k = 1; k < 4; k++) for (let z = 1; z < N - 1; z++) for (let x = 1; x < N - 1; x++) { const i = z * N + x; if (deep[i] === k && deep[i - 1] >= k && deep[i + 1] >= k && deep[i - N] >= k && deep[i + N] >= k) deep[i] = k + 1; }
  for (let i = 0; i < N * N; i++) th[i] = level[i] * LV_H + (terrain[i] === T_WATER ? -WATER_DROP - 0.14 - 0.17 * deep[i] : terrain[i] === T_ROCK ? 0.16 : 0);
  // a corner is the average of the tiles round it; smoothing the corners once more turns the steps between levels into slopes
  const raw = new Float32Array(HN * HN), tile = (x, z) => th[Math.max(0, Math.min(N - 1, z)) * N + Math.max(0, Math.min(N - 1, x))];
  for (let z = 0; z < HN; z++) for (let x = 0; x < HN; x++) raw[z * HN + x] = (tile(x - 1, z - 1) + tile(x, z - 1) + tile(x - 1, z) + tile(x, z)) / 4;
  hgt = new Float32Array(HN * HN); const at = (x, z) => raw[Math.max(0, Math.min(N, z)) * HN + Math.max(0, Math.min(N, x))];
  for (let z = 0; z < HN; z++) for (let x = 0; x < HN; x++) hgt[z * HN + x] = (at(x, z) * 4 + (at(x - 1, z) + at(x + 1, z) + at(x, z - 1) + at(x, z + 1)) * 2 + at(x - 1, z - 1) + at(x + 1, z - 1) + at(x - 1, z + 1) + at(x + 1, z + 1)) / 16;
  // gentle rises and hollows away from the water, rougher on rock; then the banks are held at the water's edge so a river is as wide as its tiles
  for (let z = 0; z < HN; z++) for (let x = 0; x < HN; x++) {
    let dist = 0, rock = 0, wetTop = 99, land = 0;
    for (let dz = -1; dz <= 0; dz++) for (let dx = -1; dx <= 0; dx++) { const tx = Math.max(0, Math.min(N - 1, x + dx)), tz = Math.max(0, Math.min(N - 1, z + dz)), j = tz * N + tx; dist += waterDist[j]; if (terrain[j] === T_ROCK) rock++; if (terrain[j] === T_WATER) wetTop = Math.min(wetTop, level[j] * LV_H - WATER_DROP); else land++; }
    const far = Math.max(0, Math.min(1, (dist / 4 - 0.6) / 3.5)), c = z * HN + x;
    hgt[c] += far * ((fbm(x / 17 + 40, z / 17 + 90, 3) - 0.38) * 0.5 + (vnoise(x / 2.7 + 9, z / 2.7 + 5) - 0.5) * 0.1) + rock / 4 * (Math.abs(vnoise(x / 3.3 + 70, z / 3.3 + 20) - 0.5) * 1.3 + 0.05);
    if (wetTop < 99 && land > 0) hgt[c] = Math.min(hgt[c], wetTop - (land === 3 ? 0.22 : 0.1) + (vnoise(x / 1.7 + 3, z / 1.7 + 8) - 0.5) * 0.14);   // the bank starts under water, so the waterline falls a little way into the land tiles and wanders; a one-tile pool still has some depth
    else if (wetTop < 99) hgt[c] = Math.min(hgt[c], wetTop - 0.18);
  }
}
function groundY(x, z) { // the height of the ground at any point: the same two flat triangles per tile that are drawn
  if (!hgt) return 0;
  const cx = x < 0 ? 0 : x > N ? N : x, cz = z < 0 ? 0 : z > N ? N : z, x0 = Math.min(N - 1, cx | 0), z0 = Math.min(N - 1, cz | 0), fx = cx - x0, fz = cz - z0, i = z0 * HN + x0, a = hgt[i], d = hgt[i + HN + 1];
  return fx > fz ? a + (hgt[i + 1] - a) * fx + (d - hgt[i + 1]) * fz : a + (hgt[i + HN] - a) * fz + (d - hgt[i + HN]) * fx;
}
/** The height of the water surface over this point, or -99 where the ground is dry. */
function wetTop(x, z) { const t = terrainAt(x, z), lv = levelAt(x, z) * LV_H; if (floodInt > 0 && (t === T_WATER || floodedAt(x, z))) return lv + FLOOD_RISE; return t === T_WATER ? lv - WATER_DROP : -99; }

// ---------- ground ----------
// Each corner carries how much of each kind of ground meets there. The shader mixes the kinds along ragged, noisy borders,
// gives each its own grain (leaf litter, cracked mud, veined rock) and shows bare earth or stone where the slope is steep.
const GROUND_HEAD = `#ifdef PHOTO_GROUND
 uniform sampler2D uTJ; uniform sampler2D uTG; uniform sampler2D uTM; uniform sampler2D uTR; uniform sampler2D uTS; uniform sampler2D uTB;
#endif
 varying float vShade; uniform sampler2D uDetail; uniform sampler2D uBump; uniform float uWet; uniform vec3 uCJ; uniform vec3 uCG; uniform vec3 uCM; uniform vec3 uCR; uniform vec3 uCS; uniform vec3 uCB; uniform vec3 uCD; uniform vec3 uLitter; uniform vec3 uEarth;\n varying vec3 vMixA; varying vec3 vMixB; varying vec3 vWN;`;
const GROUND_COLOR = `vec2 gp = vWorld.xz;
vec4 d1 = texture2D(uDetail, gp * 0.37), d2 = texture2D(uDetail, gp * 0.061 + 0.31), d3 = texture2D(uDetail, gp * 0.0113 + 0.7);
vec3 wa = vMixA * (0.3 + vec3(d2.g, d2.r * 0.6 + d1.g * 0.4, d2.g)), wb = vMixB * (0.3 + vec3(d2.b * 0.5 + d2.g * 0.5, d2.r, d2.g));
wa *= wa; wb *= wb; wa *= wa; wb *= wb;
float ws = wa.x + wa.y + wa.z + wb.x + wb.y + wb.z + 0.0001;
#ifdef PHOTO_GROUND
vec2 ua = gp * 1.7, ub = vec2(gp.y, -gp.x) * 0.61 + 0.37;   // each picture is laid twice, at two sizes and turned a quarter, so its repeat does not show; a fallen leaf comes out a small fraction of a tile long, as it should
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
const GROUND_NORMAL = "vec2 bm = texture2D(uBump, gp * 0.43).xy + texture2D(uBump, gp * 0.071).xy - 1.0;\n normal = normalize(normal + mat3(viewMatrix) * vec3(bm.x, 0.0, bm.y) * 1.15);";
let groundMat = null, waterMesh = null, floodMesh = null, waterMat = null, floodMat = null;
const SHELF = 16;   // how far the sandy shelf runs out from the map's edge before the sea is deep
function edgeRing() { // points round the edge of the map, each with the direction that leads away from it: [x, z, outX, outZ]
  const ring = []; for (let x = 0; x < N; x += 5) ring.push([x, 0, 0, -1]); for (let z = 0; z < N; z += 5) ring.push([N, z, 1, 0]); for (let x = N; x > 0; x -= 5) ring.push([x, N, 0, 1]); for (let z = N; z > 0; z -= 5) ring.push([0, z, -1, 0]);
  for (const p of ring) if ((p[0] === 0 || p[0] === N) && (p[1] === 0 || p[1] === N)) { p[2] = p[0] === 0 ? -1 : 1; p[3] = p[1] === 0 ? -1 : 1; }
  return ring;
}
function buildGround() {
  // what meets at each corner: jungle floor, grass, mud | rock, swamp, river bed
  const mixA = new Float32Array(HN * HN * 3), mixB = new Float32Array(HN * HN * 3), nor = new Float32Array(HN * HN * 3), slot = [0, 1, 5, 2, 3, 4], under = new Float32Array(HN * HN);
  // the ground is darker under every tree, near or far, whether or not real shadows are being drawn
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) { const f = floraType(x, z); if (f !== F_KAPOK && f !== F_FIG) continue; const fx = floraOX(x, z), fz = floraOY(x, z), c = z * HN + x; under[c] += (1 - fx) * (1 - fz); under[c + 1] += fx * (1 - fz); under[c + HN] += (1 - fx) * fz; under[c + HN + 1] += fx * fz; }
  const h = (x, z) => hgt[Math.max(0, Math.min(N, z)) * HN + Math.max(0, Math.min(N, x))];
  for (let z = 0; z < HN; z++) for (let x = 0; x < HN; x++) {
    const c = z * HN + x;
    for (let dz = -1; dz <= 0; dz++) for (let dx = -1; dx <= 0; dx++) { const s = slot[terrain[Math.max(0, Math.min(N - 1, z + dz)) * N + Math.max(0, Math.min(N - 1, x + dx))]]; if (s < 3) mixA[c * 3 + s] += 0.25; else mixB[c * 3 + s - 3] += 0.25; }
    const nx = h(x - 1, z) - h(x + 1, z), nz = h(x, z - 1) - h(x, z + 1), l = Math.hypot(nx, 2, nz); nor[c * 3] = nx / l; nor[c * 3 + 1] = 2 / l; nor[c * 3 + 2] = nz / l;
  }
  groundMat = inject(new THREE.MeshLambertMaterial(), { vHead: "attribute vec3 aMixA; attribute vec3 aMixB; attribute float aShade; varying vec3 vMixA; varying vec3 vMixB; varying vec3 vWN; varying float vShade;", vBody: "vMixA = aMixA; vMixB = aMixB; vWN = normal; vShade = aShade;", fHead: GROUND_HEAD, fColor: GROUND_COLOR, fNormal: GROUND_NORMAL,
    uniforms: { uDetail: U.detail, uBump: U.bump, uWet: U.wet, uCJ: { value: lin(74, 106, 48) }, uCG: { value: lin(92, 150, 74) }, uCM: { value: lin(126, 94, 64) }, uCR: { value: lin(123, 130, 140) }, uCS: { value: lin(88, 106, 70) }, uCB: { value: lin(198, 176, 128) },
      uCD: { value: lin(132, 150, 62) }, uLitter: { value: lin(104, 76, 48) }, uEarth: { value: lin(112, 82, 56) },
      uTJ: { value: PHOTO && PHOTO.ground.jungle }, uTG: { value: PHOTO && PHOTO.ground.grass }, uTM: { value: PHOTO && PHOTO.ground.mud }, uTR: { value: PHOTO && PHOTO.ground.rock }, uTS: { value: PHOTO && PHOTO.ground.swamp }, uTB: { value: PHOTO && PHOTO.ground.sand } } });
  if (PHOTO) groundMat.defines = { PHOTO_GROUND: 1 };
  const CS = 50;
  for (let cz = 0; cz < N; cz += CS) for (let cx = 0; cx < N; cx += CS) {
    const w = Math.min(CS, N - cx), d = Math.min(CS, N - cz), n = (w + 1) * (d + 1), P = new Float32Array(n * 3), Nn = new Float32Array(n * 3), A = new Float32Array(n * 3), B = new Float32Array(n * 3), Sh = new Float32Array(n), I = new Uint16Array(w * d * 6);
    for (let z = 0, k = 0; z <= d; z++) for (let x = 0; x <= w; x++, k++) { const c = (cz + z) * HN + cx + x; P[k * 3] = cx + x; P[k * 3 + 1] = hgt[c]; P[k * 3 + 2] = cz + z; Sh[k] = 1 - 0.4 * Math.min(1, under[c] * 0.8); for (let j = 0; j < 3; j++) { Nn[k * 3 + j] = nor[c * 3 + j]; A[k * 3 + j] = mixA[c * 3 + j]; B[k * 3 + j] = mixB[c * 3 + j]; } }
    for (let z = 0, k = 0; z < d; z++) for (let x = 0; x < w; x++) { const a = z * (w + 1) + x, b = a + 1, c = a + w + 1, e = c + 1; I[k++] = a; I[k++] = c; I[k++] = e; I[k++] = a; I[k++] = e; I[k++] = b; }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(P, 3)); g.setAttribute("normal", new THREE.BufferAttribute(Nn, 3)); g.setAttribute("aMixA", new THREE.BufferAttribute(A, 3)); g.setAttribute("aMixB", new THREE.BufferAttribute(B, 3)); g.setAttribute("aShade", new THREE.BufferAttribute(Sh, 1)); g.setIndex(new THREE.BufferAttribute(I, 1));
    const m = new THREE.Mesh(g, groundMat); m.receiveShadow = true; scene.add(m);
  }
  // beyond the edge of the map the land slopes into the sea, so the world never just stops
  const P = [], Nn = [], A = [], B = [], Sh = [], I = [], ring = edgeRing();
  for (let k = 0; k <= ring.length; k++) { const p = ring[k % ring.length];
    P.push(p[0], hgt[p[1] * HN + p[0]], p[1], p[0] + p[2] * SHELF, -2.6, p[1] + p[3] * SHELF); Nn.push(0, 1, 0, p[2] * 0.3, 0.95, p[3] * 0.3); A.push(0, 0, 0, 0, 0, 0); B.push(0, 0, 1, 0, 0, 1); Sh.push(1, 1);
    if (k < ring.length) { const a = k * 2; I.push(a, a + 3, a + 1, a, a + 2, a + 3); } }
  const sg = new THREE.BufferGeometry(); sg.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); sg.setAttribute("normal", new THREE.Float32BufferAttribute(Nn, 3)); sg.setAttribute("aMixA", new THREE.Float32BufferAttribute(A, 3)); sg.setAttribute("aMixB", new THREE.Float32BufferAttribute(B, 3)); sg.setAttribute("aShade", new THREE.Float32BufferAttribute(Sh, 1)); sg.setIndex(I);
  const skirt = new THREE.Mesh(sg, groundMat); skirt.frustumCulled = false; scene.add(skirt);
}

// ---------- water and flood ----------
// A sheet over the wet tiles and one tile beyond, so the shoreline is wherever the ground rises through it. Every corner knows how
// deep the water is there: that is what makes the shallows clear, the middle dark, and the foam follow the bank.
function surfaceGeo(wet, top) {
  const sum = new Float32Array(HN * HN), cnt = new Uint8Array(HN * HN), cover = new Uint8Array(N * N);
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) { const i = z * N + x; if (!wet[i]) continue; const c = z * HN + x, t = top[i]; sum[c] += t; cnt[c]++; sum[c + 1] += t; cnt[c + 1]++; sum[c + HN] += t; cnt[c + HN]++; sum[c + HN + 1] += t; cnt[c + HN + 1]++;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) { const tx = x + dx, tz = z + dz; if (tx >= 0 && tz >= 0 && tx < N && tz < N) cover[tz * N + tx] = 1; } }
  const id = new Int32Array(HN * HN).fill(-1), P = [], D = [], I = [];
  // A corner just past the wet tiles lies level with the water beside it, so the sheet stays flat and the ground rising through it
  // makes the shore. Where the ground there is lower instead, the sheet runs down onto it: water spilling over an edge.
  const vert = c => { if (id[c] >= 0) return id[c]; const x = c % HN, z = (c / HN) | 0; let y;
    if (cnt[c]) y = sum[c] / cnt[c];
    else { let s = 0, n = 0; for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) { const nx = x + dx, nz = z + dz; if (nx < 0 || nz < 0 || nx > N || nz > N) continue; const k = nz * HN + nx; if (cnt[k]) { s += sum[k] / cnt[k]; n++; } } const lvl = n ? s / n : hgt[c]; y = hgt[c] > lvl - 0.02 ? lvl : hgt[c] - 0.06; }
    id[c] = P.length / 3; P.push(x, y, z); D.push(y - hgt[c]); return id[c]; };
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) { if (!cover[z * N + x]) continue; const c = z * HN + x, a = vert(c), b = vert(c + 1), e = vert(c + HN), f = vert(c + HN + 1); I.push(a, e, f, a, f, b); }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setAttribute("aDepth", new THREE.Float32BufferAttribute(D, 1)); g.setIndex(I); return g;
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
` + CLOUD_GLSL + `void main() {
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
function waterMaterial(shallow, deep, clear) {
  return new THREE.ShaderMaterial({ vertexShader: WATER_VERT, fragmentShader: WATER_FRAG, transparent: true, depthWrite: false, fog: true,
    uniforms: Object.assign(THREE.UniformsUtils.clone(THREE.UniformsLib.fog), cloudUniforms(), { uTime: U.time, uBump: U.bump, uSunDir: U.sunDir, uSunCol: U.sunCol, uAmbCol: U.ambCol, uZenith: U.zenith, uHorizon: U.horizon, uCloudCol: U.cloudCol, uShallow: { value: shallow }, uDeep: { value: deep }, uClear: { value: clear } }) });
}
function buildWater() {
  waterMat = waterMaterial(lin(96, 200, 186), lin(22, 106, 134), 2.8);
  floodMat = waterMaterial(lin(128, 132, 96), lin(46, 86, 88), 3.4);   // flood water carries mud
  const wet = new Uint8Array(N * N), top = new Float32Array(N * N); for (let i = 0; i < N * N; i++) if (terrain[i] === T_WATER) { wet[i] = 1; top[i] = level[i] * LV_H - WATER_DROP; }
  waterMesh = new THREE.Mesh(surfaceGeo(wet, top), waterMat); waterMesh.frustumCulled = false; waterMesh.renderOrder = 1; scene.add(waterMesh);
  // the sea round the map: clear over the sandy shelf at the map's edge, deep beyond it
  const L = 3000, y = -WATER_DROP, P = [], D = [], I = [], ring = edgeRing(), far = y + 2.6;
  for (let k = 0; k <= ring.length; k++) { const p = ring[k % ring.length]; P.push(p[0], y, p[1], p[0] + p[2] * SHELF, y, p[1] + p[3] * SHELF); D.push(y - hgt[p[1] * HN + p[0]], far); if (k < ring.length) { const a = k * 2; I.push(a, a + 3, a + 1, a, a + 2, a + 3); } }
  const quad = (x1, z1, x2, z2) => { const a = P.length / 3; P.push(x1, y, z1, x1, y, z2, x2, y, z2, x2, y, z1); D.push(far, far, far, far); I.push(a, a + 1, a + 2, a, a + 2, a + 3); };
  quad(-L, -L, -SHELF, N + L); quad(N + SHELF, -L, N + L, N + L); quad(-SHELF, -L, N + SHELF, -SHELF); quad(-SHELF, N + SHELF, N + SHELF, N + L);
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setAttribute("aDepth", new THREE.Float32BufferAttribute(D, 1)); g.setIndex(I);
  const sea = new THREE.Mesh(g, waterMat); sea.frustumCulled = false; sea.renderOrder = 1; scene.add(sea);
  floodMesh = new THREE.Mesh(new THREE.BufferGeometry(), floodMat); floodMesh.frustumCulled = false; floodMesh.visible = false; floodMesh.renderOrder = 2; scene.add(floodMesh);
}
function rebuildFlood() { // The Flood: a sheet over every tile it has reached, and the rivers risen to meet it
  if (!floodMesh) return; if (floodInt <= 0) { floodMesh.visible = false; return; }
  const wet = new Uint8Array(N * N), top = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) if (terrain[i] === T_WATER || floodKey[i] <= floodInt) { wet[i] = 1; top[i] = level[i] * LV_H + FLOOD_RISE; }
  floodMesh.geometry.dispose(); floodMesh.geometry = surfaceGeo(wet, top); floodMesh.visible = true;
}

// ---------- grass ----------
// One patch of tufts follows the camera. Each tuft finds its own spot, height and colour from where it stands in the world, so
// the grass stays put while the patch slides under it. Gusts are the same drifting noise as the clouds, which is why the grass
// ripples in waves. There is no grass on water, rock or bare mud, less under the trees, and none beyond the patch's edge.
let grass = null, grassCount = 0; const GRASS_SIDE = 400, GRASS_CELL = 0.13;
const GRASS_HEAD = `attribute vec2 aCell; uniform sampler2D uGround; uniform sampler2D uGust; uniform vec2 uCenter; uniform float uTime; uniform float uWind; uniform float uMapN; uniform float uPatch; uniform float uCell;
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
float gust = texture2D(uGust, base * 0.021 + uTime * vec2(0.031, 0.017)).r;
vec2 lean = vec2(-side.y, side.x) * (r3 - 0.5) * 0.5 + vec2(0.8, 0.45) * (0.08 + 0.75 * gust) * uWind * 0.55 + vec2(sin(uTime * 2.3 + r1 * 6.28), cos(uTime * 1.9 + r2 * 6.28)) * 0.05;
vec3 gp3 = vec3(base.x, gr.r - 0.015, base.y);
gp3.xz += side * position.x * (0.009 + 0.009 * r3) * (1.0 - tt * 0.85) * keep + lean * tt * tt * tall;
gp3.y += tall * tt * (1.0 - 0.3 * min(1.0, length(lean)) * tt);
transformed = gp3;
vec3 tip = mix(mix(uTipA, uTipB, r2 * 0.85), uTipJ, gr.b * 0.8);
vGrass = mix(uRoot * (1.0 - 0.35 * gr.b), tip, tt * (0.55 + 0.45 * tt)) * (0.86 + 0.28 * gust * tt + 0.14 * r1);`;
function buildGrass() {
  // what the grass (and anything else that hugs the ground) needs to know at each corner: height, how much grass, how dark, spare
  const data = new Uint16Array(HN * HN * 4), half = THREE.DataUtils.toHalfFloat, amount = [0.62, 1, 0, 0.1, 0.05, 0.5], dark = [1, 0, 0, 0.5, 0.4, 0.75];
  const h = (x, z) => hgt[Math.max(0, Math.min(N, z)) * HN + Math.max(0, Math.min(N, x))];
  for (let z = 0; z < HN; z++) for (let x = 0; x < HN; x++) {
    let am = 0, dk = 0, wetTiles = 0;
    for (let dz = -1; dz <= 0; dz++) for (let dx = -1; dx <= 0; dx++) { const j = Math.max(0, Math.min(N - 1, z + dz)) * N + Math.max(0, Math.min(N - 1, x + dx)), t = terrain[j]; am += amount[t] * (clearTile[j] ? 0.45 : 1) / 4; dk += dark[t] / 4; if (t === T_WATER) wetTiles++; }
    const slope = Math.hypot(h(x + 1, z) - h(x - 1, z), h(x, z + 1) - h(x, z - 1)) / 2, c = z * HN + x;
    if (wetTiles) am = 0; am *= 1 - Math.max(0, Math.min(1, (slope - 0.3) / 0.25));
    data[c * 4] = half(hgt[c]); data[c * 4 + 1] = half(am); data[c * 4 + 2] = half(dk); data[c * 4 + 3] = half(1);
  }
  const tex = new THREE.DataTexture(data, HN, HN, THREE.RGBAFormat, THREE.HalfFloatType); tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true; U.ground.value = tex;
  // a tuft: three blades, each a tapering strip of three triangles. x is across the blade, y along it, z says which blade.
  const P = [], I = [];
  for (let b = 0; b < 3; b++) { const o = b * 5; P.push(-1, 0, b, 1, 0, b, -1, 0.5, b, 1, 0.5, b, 0, 1, b); I.push(o, o + 1, o + 2, o + 1, o + 3, o + 2, o + 2, o + 3, o + 4); }
  const g = new THREE.InstancedBufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(new Float32Array(45), 3)); g.setIndex(I);
  // the cells in a shuffled order, so drawing only the first half of them thins the grass evenly
  grassCount = GRASS_SIDE * GRASS_SIDE; const cells = new Float32Array(grassCount * 2), order = new Uint32Array(grassCount), r = mulberry32(977); for (let i = 0; i < grassCount; i++) order[i] = i;
  for (let i = grassCount - 1; i > 0; i--) { const j = (r() * (i + 1)) | 0, t = order[i]; order[i] = order[j]; order[j] = t; }
  for (let i = 0; i < grassCount; i++) { cells[i * 2] = order[i] % GRASS_SIDE; cells[i * 2 + 1] = (order[i] / GRASS_SIDE) | 0; }
  g.setAttribute("aCell", new THREE.InstancedBufferAttribute(cells, 2)); g.instanceCount = grassCount;
  // root, two tip colours for open grass, and the tip colour under trees. With photographed ground the blades take their colour from the picture they grow from.
  const av = PHOTO ? PHOTO.average.grass.map((v, i, a) => (v * 0.78 + (a[0] * 0.3 + a[1] * 0.6 + a[2] * 0.1) * 0.22) * 0.9) : null, tint = av ? [lin(av[0], av[1], av[2], 0.62), lin(av[0], av[1], av[2], 1.12), lin(Math.min(255, av[0] * 1.45), Math.min(255, av[1] * 1.12), av[2] * 1.2), lin(av[0] * 0.75, av[1] * 0.9, av[2] * 1.1)] : [lin(46, 92, 44), lin(104, 182, 88), lin(168, 190, 78), lin(58, 128, 66)];
  const mat = inject(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), { vHead: GRASS_HEAD, vNormal: "objectNormal = vec3(0.0, 1.0, 0.0);", vBody: GRASS_BODY, fHead: "varying vec3 vGrass;", fColor: "diffuseColor.rgb = vGrass;", fNormal: "normal = normalize(vNormal);",
    uniforms: { uGround: U.ground, uGust: U.cloudTex, uCenter: U.center, uTime: U.time, uWind: U.wind, uMapN: U.mapN, uPatch: { value: GRASS_SIDE * GRASS_CELL }, uCell: { value: GRASS_CELL },
      uRoot: { value: tint[0] }, uTipA: { value: tint[1] }, uTipB: { value: tint[2] }, uTipJ: { value: tint[3] } } });
  grass = new THREE.Mesh(g, mat); grass.frustumCulled = false; grass.receiveShadow = true; scene.add(grass);
}
function showGrass() { // all of it at high detail, under half at medium, none at low or from far away, where a blade is smaller than a pixel
  grass.visible = gfx > 0 && camDist < 72; if (grass.visible) grass.geometry.instanceCount = Math.round(grassCount * (gfx === 2 ? 1 : 0.42));
}
