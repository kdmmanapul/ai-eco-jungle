"use strict";
// ---------------------------------------------------------------------------
// EcoFight world demo: the 3D view (Three.js). Loaded when the address says ?view=3d.
// It draws the same jungle as the 2D view from the same arrays in sim.js; nothing here changes
// what the animals do. Models come from models3d.js, the ground, water and grass from land3d.js, the
// sky, weather and everything in the air from sky3d.js. Sections here: camera · plants and scenery ·
// animals · drops · the overlay · the inset · input · the frame.
// World units: one tile is 1 across; x is the jungle's x, z is the jungle's y, y is up.
// ---------------------------------------------------------------------------
const view = $("view"), glCanvas = $("gl"); let ctx = view.getContext("2d");   // `view` is the see-through layer for names and markers
let W = 0, H = 0, DPR = 1, vt = 0, shake = 0;
let renderer = null, scene = null, camera = null, drawNo = 0;

// ---------- camera: a point on the ground, looked at from a distance, a turn and a tilt ----------
let tgtX = N / 2, tgtZ = N / 2, tgtY = 0, camDist = 30, camYaw = Math.PI / 4, camPitch = 0.74;
const MIN_DIST = 5, MAX_DIST = N * 1.5, MIN_PITCH = 0.14, MAX_PITCH = 1.45;   // the tilt runs from nearly level with the ground, where the horizon and sky show, to nearly straight down
function placeCamera(still) {
  const cp = Math.cos(camPitch), sp = Math.sin(camPitch); if (!still) tgtY += (groundY(tgtX, tgtZ) - tgtY) * 0.2;
  const sx = shake > 0.3 && !calm ? (Math.random() - 0.5) * shake * camDist * 0.0015 : 0, cx = tgtX + Math.sin(camYaw) * cp * camDist + sx, cz = tgtZ + Math.cos(camYaw) * cp * camDist + sx;
  camera.position.set(cx, Math.max(tgtY + sp * camDist, groundY(cx, cz) + 1.2, 0.6), cz); camera.lookAt(tgtX, tgtY, tgtZ);   // a low camera rides over hills rather than through them
  if (U.cam.value) { U.cam.value.copy(camera.position); U.tgt.value.set(tgtX, tgtY, tgtZ); U.center.value.set(tgtX, tgtZ); U.cut.value = Math.max(0, Math.min(1, (95 - camDist) / 30)); }
  camera.near = Math.max(0.3, camDist * 0.03); camera.far = camDist * 6 + 900; camera.updateProjectionMatrix(); camera.updateMatrixWorld();
}
let pv = null; const proj = [0, 0, 0];
function project(x, y, h) { pv.set(x, h, y).project(camera); proj[0] = (pv.x * 0.5 + 0.5) * W; proj[1] = (-pv.y * 0.5 + 0.5) * H; proj[2] = pv.z; return proj; }
const scrX = (x, y) => project(x, y, groundY(x, y))[0], scrY = (x, y) => project(x, y, groundY(x, y))[1];
function onScreen(x, y) { if (!camera) return false; const p = project(x, y, groundY(x, y)); return p[2] < 1 && p[0] > -150 && p[1] > -150 && p[0] < W + 150 && p[1] < H + 150; }
function screenToWorld(sx, sy) { // where a ray through this pixel meets the ground, allowing for raised ground
  const a = new THREE.Vector3(sx / W * 2 - 1, -(sy / H * 2 - 1), -1).unproject(camera), b = new THREE.Vector3(sx / W * 2 - 1, -(sy / H * 2 - 1), 1).unproject(camera).sub(a);
  let h = tgtY, x = tgtX, z = tgtZ;
  for (let k = 0; k < 3; k++) { if (Math.abs(b.y) < 1e-6) break; const t = (h - a.y) / b.y; x = a.x + b.x * t; z = a.z + b.z * t; h = groundY(x, z); }
  return [x, z];
}
const closeness = () => 26 / camDist, sceneNight = () => nightF, sceneWater = () => (terrainAt(tgtX, tgtZ) === T_WATER || waterDistAt(tgtX, tgtZ) < 6 ? 0.3 : 0.05);                                                 // how near the camera is, for sound volume
function lookAt(x, y) { manual(); tgtX = x; tgtZ = y; if (camDist > 60) camDist = 30; }
function watch(i) { manual(); follow = i; tgtX = ax[i]; tgtZ = ay[i]; if (camDist > 44) camDist = 22; }
function closeIn() { if (camDist > 48) camDist = 24; }
function centerOn(x, y) { tgtX = x; tgtZ = y; }

function mapChanged() { buildMini(); rebuildFlood(); }

// ---------- plants and scenery: one instanced mesh per kind and region ----------
// Each 50-tile region has its own meshes, so what is out of sight is not drawn. Trees switch to a simpler shape far from the
// camera, and small plants and clutter are only drawn near it: far away they would be smaller than a pixel.
const REGION = 50; let floraMesh = null, floraSlot = null; const plantMeshes = [], regions = [], glowPts = [];
let plantMat = null, propMat = null, dimmed = new Set();
// Plants sway in the wind, harder when a gust (the same drifting noise as the cloud shadows) passes over them, and no two of a
// kind are quite the same green. A tree standing between the camera and what it is looking at turns see-through, so the canopy
// never hides the action: a pattern of its pixels is left out (four in five at most), which needs no sorting and keeps its shadow.
const LEAF_EDGE = "#ifdef USE_MAP\n vec2 texel = vMapUv * 512.0; diffuseColor.a *= 1.0 + 0.35 * max(0.0, 0.5 * log2(max(dot(dFdx(texel), dFdx(texel)), dot(dFdy(texel), dFdy(texel)))));\n#endif";   // far away, keep the leaf pictures from thinning out
function plantify(mat) {
  return inject(mat, {
    vHead: "attribute float aBark; uniform float uTime; uniform float uWind; uniform vec3 uCam; uniform vec3 uTgt; uniform float uCut; uniform sampler2D uGust; varying float vSee; varying float vBark; varying vec3 vObj;",
    vColor: "#ifdef USE_INSTANCING\n float vary = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);\n vColor.rgb *= vec3(0.84 + 0.3 * vary, 0.88 + 0.2 * fract(vary * 7.3), 0.82 + 0.26 * fract(vary * 3.1));\n#endif",
    vBody: "vBark = aBark; vObj = position;\n vec2 sa = uCam.xz, sb = uTgt.xz - uCam.xz; float st = clamp(dot(instanceMatrix[3].xz - sa, sb) / max(dot(sb, sb), 0.0001), 0.0, 1.0);\n"
      + "float keep = mix(1.0, smoothstep(1.2, 3.6, distance(instanceMatrix[3].xz, sa + sb * st)), uCut);\n vSee = mix(1.0, keep, smoothstep(0.7, 1.3, transformed.y));\n"
      + "float gust = texture2D(uGust, instanceMatrix[3].xz * 0.021 + uTime * vec2(0.031, 0.017)).r;\n"
      + "transformed.x += (sin(uTime * 1.3 + instanceMatrix[3].x * 0.9 + instanceMatrix[3].z * 0.7) * 0.018 + (gust - 0.35) * 0.05) * uWind * transformed.y;\n transformed.z += (cos(uTime * 1.1 + instanceMatrix[3].x * 0.6) * 0.014 + (gust - 0.35) * 0.028) * uWind * transformed.y;",
    fHead: "varying float vSee; varying float vBark; varying vec3 vObj; uniform sampler2D uBark; uniform float uPhoto; uniform vec3 uSunDir; uniform vec3 uSunCol;\n const float SEE_GRID[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);",
    fStart: "if (vSee < 0.995) { int gx = int(gl_FragCoord.x) & 3, gy = int(gl_FragCoord.y) & 3; if ((SEE_GRID[gy * 4 + gx] + 0.5) / 16.0 > mix(0.15, 1.0, vSee)) discard; }",
    // a trunk or limb wears the bark picture, wrapped twice round it; its own colour only makes one tree a little lighter or darker than the next
    fColor: LEAF_EDGE + "\n if (uPhoto > 0.5 && vBark > 0.5) diffuseColor.rgb = texture2D(uBark, vec2(atan(vObj.z, vObj.x) * 0.31831, vObj.y * 0.6)).rgb * clamp(vColor.r * 7.0, 0.7, 1.35);", fNormal: "normal = normalize(vNormal);",
    // leaves let some light through: the side of a crown turned away from the sun still glows a little
    fLight: "reflectedLight.directDiffuse += uSunCol * diffuseColor.rgb * 0.2 * pow(max(dot(-normal, normalize(mat3(viewMatrix) * uSunDir)), 0.0), 1.5) * (1.0 - uCloudAmt * cloudAt(vWorld.xz));",
    uniforms: { uTime: U.time, uWind: U.wind, uCam: U.cam, uTgt: U.tgt, uCut: U.cut, uGust: U.cloudTex, uSunDir: U.sunDir, uSunCol: U.sunCol, uBark: { value: PHOTO ? PHOTO.bark : U.detail.value }, uPhoto: { value: PHOTO ? 1 : 0 } } });
}
function buildPlants() {
  const leaves = { vertexColors: true, map: leafAtlas(), alphaTest: 0.42, side: THREE.DoubleSide };   // solid parts use the sheet's plain white square
  plantMat = plantify(new THREE.MeshLambertMaterial(leaves));
  propMat = inject(new THREE.MeshLambertMaterial(leaves), { fColor: LEAF_EDGE, fNormal: "normal = normalize(vNormal);" });
  const groups = new Map(), nr = Math.ceil(N / REGION);   // "region|model id" -> list of [x, y, z, turn, size, tile]
  const add = (id, x, y, z, turn, size, tile) => { const key = (((z / REGION) | 0) * nr + ((x / REGION) | 0)) + "|" + id; let g = groups.get(key); if (!g) groups.set(key, g = []); g.push(x, y, z, turn, size, tile); };
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
    const i = r * N + c, f = floraType(c, r), hs = hash2(c + 61, r + 23), turn = (hs & 255) / 255 * 6.283, stand = (x, z) => Math.max(groundY(x, z), wetTop(x, z)) - 0.03;   // on the ground, or floating if it grows on water
    if (f !== F_NONE) { const x = c + floraOX(c, r), z = r + floraOY(c, r), y = stand(x, z); add(FLORA_KEYS[f], x, y, z, turn, (f <= F_FIG ? 0.85 : 0.9) + ((hs >> 8) & 63) / 180, i); if (f === F_GLOW) glowPts.push(x, y + 0.3, z); }
    else if (!clearTile[i]) { const d = decorAt(c, r, terrain[i]); if (d) { const x = c + 0.14 + 0.72 * ((hs & 1023) / 1023), z = r + 0.14 + 0.72 * (((hs >> 10) & 1023) / 1023); add(d[1], x, stand(x, z), z, turn, 0.85 + ((hs >> 21) & 63) / 200, -1); } }
  }
  floraMesh = new Uint16Array(N * N); floraSlot = new Uint32Array(N * N); const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), s = new THREE.Vector3();
  for (let k = 0; k < nr * nr; k++) regions.push({ x: (k % nr + 0.5) * REGION, z: (((k / nr) | 0) + 0.5) * REGION, full: [], far: [], small: [] });
  for (const [key, g] of groups) {
    const parts = key.split("|"), id = parts[1], reg = regions[+parts[0]], isFlora = FLORA_KEYS.indexOf(id) > 0, tree = id === "kapok-tree" || id === "fig-tree", count = g.length / 6;
    const mesh = new THREE.InstancedMesh(model(id), fileMat(id, plantMat, plantify), count), far = tree ? new THREE.InstancedMesh(model(id + "-far"), plantMat, count) : null, slot = plantMeshes.length + 1;
    for (let k = 0, n = 0; k < g.length; k += 6, n++) { m4.compose(p.set(g[k], g[k + 1], g[k + 2]), q.setFromAxisAngle(up, g[k + 3]), s.setScalar(g[k + 4])); mesh.setMatrixAt(n, m4); if (far) far.setMatrixAt(n, m4); if (isFlora) { floraMesh[g[k + 5]] = slot; floraSlot[g[k + 5]] = n; } }
    mesh.castShadow = tree; mesh.receiveShadow = true; mesh.computeBoundingSphere(); plantMeshes.push(mesh); scene.add(mesh); (tree ? reg.full : reg.small).push(mesh);
    if (far) { far.computeBoundingSphere(); far.visible = false; scene.add(far); reg.far.push(far); }
  }
  for (const m of landmarks) { const mesh = new THREE.Mesh(model(m.type), fileMat(m.type, propMat, mm => inject(mm, {}))); mesh.position.set(m.x, groundY(m.x, m.y), m.y); mesh.rotation.y = -Math.PI / 4; mesh.castShadow = true; mesh.receiveShadow = true; scene.add(mesh); if (m.glow) glowPts.push(m.x, groundY(m.x, m.y) + (m.type === "old-kapok" ? 5.4 : 0.4), m.y); }
}
function showRegions() { // full trees and small plants near the camera, simple trees further off
  const treeR = camDist < 140 ? (gfx === 0 ? 30 : 40) + camDist * 0.55 : -1, smallR = camDist < 110 && gfx > 0 ? Math.min(85, 36 + camDist * 0.8) : camDist < 45 ? 36 : -1;
  for (const r of regions) { const d = Math.hypot(r.x - tgtX, r.z - tgtZ) - REGION * 0.71, nearT = d < treeR, nearS = d < smallR; for (const m of r.full) m.visible = nearT; for (const m of r.far) m.visible = !nearT; for (const m of r.small) m.visible = nearS; }
}
const dimCol = [0.42, 0.4, 0.36], fullCol = [1, 1, 1]; let plantsAt = 0;
function updatePlants(now) { // an eaten plant goes dull until it has grown back
  if (now - plantsAt < 600) return; plantsAt = now; const next = new Set(), c = new THREE.Color(), touched = new Set();
  for (const [idx, back] of eaten) if (back > simTime && floraMesh[idx]) next.add(idx);
  const paint = (idx, k) => { const mesh = plantMeshes[floraMesh[idx] - 1]; mesh.setColorAt(floraSlot[idx], c.setRGB(k[0], k[1], k[2])); touched.add(mesh); };
  for (const idx of next) if (!dimmed.has(idx)) paint(idx, dimCol);
  for (const idx of dimmed) if (!next.has(idx)) paint(idx, fullCol);
  for (const mesh of touched) mesh.instanceColor.needsUpdate = true; dimmed = next;
}

// ---------- animals: one instanced mesh per species, moved by a few lines of shader ----------
const ANIM_HEAD = `attribute float aPart; attribute float aBend; attribute vec3 aPivot; attribute vec4 iAnim;
vec3 turnZ(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x - s * p.y, s * p.x + c * p.y, p.z); }
vec3 turnY(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z); }
vec3 turnX(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(p.x, c * p.y - s * p.z, s * p.y + c * p.z); }`;
// iAnim = (step phase, how fast it is going, pose, how far the body sinks when it lies down); pose: 0 standing, 1 eating, 2 asleep, 3 striking, 4 flying
const ANIM_BODY = `float ph = iAnim.x, gait = iAnim.y, pose = iAnim.z;
bool eat = pose > 0.5 && pose < 1.5, asleep = pose > 1.5 && pose < 2.5, strike = pose > 2.5 && pose < 3.5, flying = pose > 3.5;
if (aPart > 0.5 && aPart < 4.5) { float opp = (aPart < 1.5 || aPart > 3.5) ? 0.0 : 3.14159; float sw = sin(ph + opp) * 0.75 * gait; if (asleep) sw = aPart < 2.5 ? 1.4 : -1.4; if (flying) sw = -1.2; transformed = aPivot + turnZ(transformed - aPivot, sw * aBend); }
else if (aPart > 4.5 && aPart < 5.5) { float nod = eat ? -0.7 + 0.1 * sin(ph * 3.0) : asleep ? -0.45 : strike ? 0.2 : 0.05 * sin(ph * 0.6); transformed = aPivot + turnZ(transformed - aPivot, nod * aBend); }
else if (aPart > 5.5 && aPart < 6.5) { transformed = aPivot + turnY(transformed - aPivot, 0.45 * sin(ph * 0.7 + 1.0) * (asleep ? 0.2 : 1.0) * aBend); }
else if (aPart > 6.5 && aPart < 7.5) { float open = strike ? 0.75 : eat ? 0.22 * abs(sin(ph * 3.0)) : 0.0; transformed = aPivot + turnZ(transformed - aPivot, -open); }
else if (aPart > 7.5 && aPart < 9.5) { float side = aPart < 8.5 ? 1.0 : -1.0; float flap = flying ? sin(ph * 2.2) * 0.8 : -1.3; transformed = aPivot + turnX(transformed - aPivot, -side * flap * aBend); }
else if (aPart > 9.5) { transformed.z += sin(ph * 1.2 - (aPart - 10.0) * 8.0) * 0.1 * (0.25 + gait) * (asleep ? 0.0 : 1.0); }
if (asleep && aPart < 9.5) transformed.y = max(0.02, transformed.y - iAnim.w); else transformed.y += abs(sin(ph)) * 0.035 * gait;`;
const SINK = { jaguar: 0.25, capybara: 0.16, tapir: 0.27, monkey: 0.12, crocodile: 0.08, python: 0, frog: 0.03, toucan: 0.05, "harpy-eagle": 0.1, "ant-colony": 0, "bee-swarm": 0 };
const herd = []; let ryaw = null; const dM = [];   // per species: { mesh, mat (matrix array), anim (iAnim array), cap, n }
function buildAnimals() {
  const moving = { vHead: ANIM_HEAD, vBody: ANIM_BODY }, mat = inject(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), moving);
  ryaw = new Float32Array(CAP); for (let i = 0; i < CAP; i++) ryaw[i] = ahead[i] || 0;
  const flock = (id, cap) => { // one instanced mesh for every animal drawn with this model
    const geo = model(id), attr = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4); attr.setUsage(THREE.DynamicDrawUsage); geo.setAttribute("iAnim", attr);
    const mesh = new THREE.InstancedMesh(geo, fileMat(id, mat, m => inject(m, moving)), cap); mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); mesh.frustumCulled = false; mesh.castShadow = true; mesh.count = 0; scene.add(mesh);
    return { mesh, mat: mesh.instanceMatrix.array, anim: attr.array, attr, cap, n: 0 }; };
  for (const s of SPEC) { // a bird may have a second model, "<id>-flying", with its wings spread: it is drawn with that one while it is in the air
    const cap = startCounts[s.id] * 2 + 300; herd[s.id] = Object.assign(flock(s.key, cap), { sink: SINK[s.key] || 0, fly: MODEL_MATS[s.key + "-flying"] ? flock(s.key + "-flying", cap) : null });
  }
  dM.push(new THREE.Matrix4(), new THREE.Quaternion(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Euler());
  for (const s of SPEC) s.dot3 = new THREE.Color(s.dot);
  const dg = new THREE.BufferGeometry(); dg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(CAP * 3), 3)); dg.setAttribute("color", new THREE.BufferAttribute(new Float32Array(CAP * 3), 3));
  dotPts = new THREE.Points(dg, new THREE.PointsMaterial({ size: 3.5, sizeAttenuation: false, vertexColors: true })); dotPts.frustumCulled = false; dotPts.visible = false; scene.add(dotPts);
}
const near = [];   // animals close to the camera this frame, for the bubbles and for picking: i, height
let dotPts = null; const DOTS_FROM = 150;   // from this far out an animal is a few pixels across, so it is drawn as a dot
function updateAnimals(real) {
  for (const h of herd) { h.n = 0; if (h.fly) h.fly.n = 0; } near.length = 0;
  const dots = camDist > DOTS_FROM; dotPts.visible = dots;
  if (dots) { const P = dotPts.geometry.attributes.position.array, K = dotPts.geometry.attributes.color.array; let n = 0;
    for (let i = 0; i < highWater; i++) { const st = astate[i]; if (st === S_FREE || st === S_DEAD) continue; const s = SPEC[asp[i]], k = s.dot3; const gy = groundY(rx[i], ry[i]); P[n * 3] = rx[i]; P[n * 3 + 1] = gy + 0.6; P[n * 3 + 2] = ry[i]; K[n * 3] = k.r; K[n * 3 + 1] = k.g; K[n * 3 + 2] = k.b; n++;
      if (aname[i] >= 0 || i === follow || i === sponsored) near.push(i, gy + 0.8); }
    dotPts.geometry.setDrawRange(0, n); dotPts.geometry.attributes.position.needsUpdate = true; dotPts.geometry.attributes.color.needsUpdate = true;
    for (const h of herd) { h.mesh.count = 0; if (h.fly) h.fly.mesh.count = 0; } return; }
  const castNow = gfx === 2 && camDist < 70; for (const h of herd) { h.mesh.castShadow = castNow; if (h.fly) h.fly.mesh.castShadow = castNow; }   // animal shadows only matter up close
  const drawR = Math.max(90, camDist * 3), turnK = 1 - Math.exp(-real * 9), bubbleR = camDist < 75 ? 42 : 0, puffs = real > 0 && gfx > 0 && camDist < 55, puffR2 = camDist * camDist * 1.5;
  for (let i = 0; i < highWater; i++) {
    const st = astate[i]; if (st === S_FREE) continue;
    const x = rx[i], z = ry[i], dx = x - tgtX, dz = z - tgtZ; if (dx > drawR || dx < -drawR || dz > drawR || dz < -drawR) continue;
    const s = SPEC[asp[i]], h = herd[s.id]; if (h.n >= h.cap) continue;
    const vx = avx[i], vz = avy[i], spd = Math.hypot(vx, vz), dead = st === S_DEAD;
    if (spd > 0.08 && !dead) { let d = Math.atan2(vz, vx) - ryaw[i]; d -= Math.round(d / 6.2832) * 6.2832; ryaw[i] += d * turnK; }   // turn smoothly toward the way it is going
    const a = ryaw[i], grown = s.colony ? 1 : 0.5 + 0.5 * Math.min(1, aage[i] / ADULT); let size = grown, y = groundY(x, z), pose = 0, gait = Math.min(1.3, spd / (s.spd || 1)), ph = (aphase[i] + rLead * (2 + spd * 5)) * 1.5;
    const top = wetTop(x, z), inWater = !s.flies && !s.colony && st !== S_HIDE && top > y;
    if (st === S_SLEEP) pose = 2; else if (aact[i] > 0) { pose = 3; y += Math.sin((1 - aact[i] / 0.45) * 3.1416) * 0.3; }
    else if (st === S_FIGHT) { pose = ((ph * 0.2) | 0) & 1 ? 3 : 0; y += Math.abs(Math.sin(ph * 0.5)) * 0.1; }
    else if (st === S_BUSY) pose = 1;
    if (st === S_HIDE) { y += 2.0; size *= 0.8; }
    if (s.flies && !s.colony && !dead && spd > 0.25) { pose = 4; y += 0.7 + 0.9 * Math.min(1, spd) + Math.sin(vt * 3 + i) * 0.06; if (st === S_HUNT && atgt[i] >= 0) { const j = atgt[i]; y += Math.min(1, Math.hypot(rx[j] - x, ry[j] - z) / 7) * 2.6 - 0.6; } }
    if (s.hops && spd > 0.15) y += Math.abs(Math.sin(ph * 0.66)) * 0.28;
    if (inWater) y = Math.max(y, top - (s.key === "crocodile" ? 0.1 : s.hops ? 0.05 : 0.22) * size + Math.sin(vt * 2 + i) * 0.015);   // wading in the shallows, swimming where it is deep
    if (puffs && !dead && pose !== 4 && !s.colony && spd > (s.spd || 1) * 1.2 && ((drawNo + i) & 7) === 0 && dx * dx + dz * dz < puffR2) { if (inWater) addPuff(x, top + 0.05, z, -vx * 0.15, 1.3, -vz * 0.15, 0.08, 0.5, 1); else addPuff(x, y + 0.05, z, -vx * 0.12, 0.25, -vz * 0.12, 0.2 * size, 0.9, 0); }   // running kicks up dust, or spray
    const flock = pose === 4 && h.fly ? h.fly : h; if (flock.n >= flock.cap) continue; const o = flock.n * 16, m = flock.mat;
    if (dead) { // tumble onto its side, then sink away
      const t = Math.min(1, (45 - atimer[i]) / 0.4), fade = Math.min(1, atimer[i] / 10); dM[4].set(t * 1.45, -a, 0, "YXZ"); dM[1].setFromEuler(dM[4]);
      dM[0].compose(dM[2].set(x, y + 0.12 * t * size - (1 - fade) * 0.3, z), dM[1], dM[3].setScalar(size * (0.5 + 0.5 * fade))); dM[0].toArray(m, o); gait = 0; pose = 0;
    } else { const c = Math.cos(a) * size, sn = Math.sin(a) * size; m[o] = c; m[o + 1] = 0; m[o + 2] = sn; m[o + 3] = 0; m[o + 4] = 0; m[o + 5] = size; m[o + 6] = 0; m[o + 7] = 0; m[o + 8] = -sn; m[o + 9] = 0; m[o + 10] = c; m[o + 11] = 0; m[o + 12] = x; m[o + 13] = y; m[o + 14] = z; m[o + 15] = 1; }
    const q = flock.n * 4, an = flock.anim; an[q] = ph; an[q + 1] = gait; an[q + 2] = pose; an[q + 3] = h.sink; flock.n++;
    if (!dead && !s.colony && (dx * dx + dz * dz < bubbleR * bubbleR || aname[i] >= 0 || i === follow || i === sponsored)) near.push(i, y + (s.sprite.w > 64 ? 0.75 : 0.45) * size);
  }
  for (const h of herd) for (const f of h.fly ? [h, h.fly] : [h]) { f.mesh.count = f.n; f.mesh.instanceMatrix.needsUpdate = true; f.attr.needsUpdate = true; }
}

// ---------- drops and hazards: a handful of ordinary meshes, made when needed ----------
const dropMesh = new Map(), zoneMesh = new Map();
function updateProps() {
  for (const [d, mesh] of dropMesh) if (drops.indexOf(d) < 0) { scene.remove(mesh); dropMesh.delete(d); }
  for (const d of drops) { if (!d) continue; let mesh = dropMesh.get(d); const want = d.landed ? d.it.key : "drop-crate";
    if (!mesh || mesh.userData.id !== want) { if (mesh) scene.remove(mesh); mesh = new THREE.Mesh(model(want), fileMat(want, propMat)); mesh.userData.id = want; mesh.castShadow = true; mesh.scale.setScalar(1.5); scene.add(mesh); dropMesh.set(d, mesh); }
    const fall = d.landed ? 0 : Math.max(0, (d.landAt - rTime) / DROP_DELAY); mesh.position.set(d.x, groundY(d.x, d.y) + fall * 16, d.y); mesh.rotation.z = d.landed ? 0 : Math.sin(vt * 2.5) * 0.12; }
  for (const [zn, g] of zoneMesh) if (zones.indexOf(zn) < 0) { scene.remove(g); zoneMesh.delete(zn); }
  for (const zn of zones) { let g = zoneMesh.get(zn);
    if (!g) { g = new THREE.Group(); const smoke = zn.kind === "smoke", geo = model(smoke ? "mossy-stone" : "pebbles"), mat = new THREE.MeshBasicMaterial({ color: smoke ? C.rock300 : C.amber400, transparent: true, opacity: smoke ? 0.32 : 0.9 });
      for (let k = 0; k < (smoke ? 9 : 26); k++) { const b = new THREE.Mesh(geo, mat); b.userData.a = k * 2.4; b.userData.r = (0.2 + (k * 37 % 100) / 125) * zn.r; b.scale.setScalar(smoke ? 6 + (k % 3) * 2 : 0.5); g.add(b); }
      g.position.set(zn.x, groundY(zn.x, zn.y), zn.y); scene.add(g); zoneMesh.set(zn, g); }
    for (const b of g.children) { const a = b.userData.a + vt * (zn.kind === "smoke" ? 0.25 : 2.5 + (b.userData.a % 2)); b.position.set(Math.cos(a) * b.userData.r, zn.kind === "smoke" ? 1.2 + Math.sin(a * 1.3) : 0.6 + Math.sin(a * 3) * 0.5, Math.sin(a) * b.userData.r); } }
}

// ---------- the overlay: names, crowns, bubbles, chase lines, arrows, the slow-motion bars ----------
let cineUntil = 0, cineFrom = 0, cineNext = 0, cineText = "", cineD0 = 0, cineBack = false, lastDist = 0;
const cineSlow = () => realNow < cineUntil ? 0.22 : 1;
function startCine(x, y, text) { if (realNow < cineNext) return; cineFrom = realNow; cineUntil = realNow + 1700; cineNext = realNow + 7000; cineText = text; if (!cineBack) cineD0 = camDist; cineBack = true; }
function drawOverlay() {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.clearRect(0, 0, W, H);
  // what the simulation asked to be shown: rings, hearts, lightning
  for (let k = effects.length - 1; k >= 0; k--) { const e = effects[k], t = (rTime - e.t0) / e.dur; if (t >= 1 || t < 0) { effects.splice(k, 1); continue; } const p = project(e.x, e.y, groundY(e.x, e.y)); if (p[2] >= 1) continue; const sx = p[0], sy = p[1], px = 600 / camDist;
    if (e.kind === "puff" || e.kind === "ring" || e.kind === "spark") { const big = e.kind === "spark" ? 3.5 : e.kind === "ring" ? 1.4 : 0.7; ctx.strokeStyle = (e.kind === "spark" ? "rgba(143,214,148," : e.kind === "ring" ? "rgba(245,184,65," : "rgba(244,239,227,") + (1 - t).toFixed(2) + ")"; ctx.lineWidth = 3; ctx.beginPath(); ctx.ellipse(sx, sy, (0.2 + big * t) * px, (0.2 + big * t) * px * Math.sin(camPitch), 0, 0, 6.283); ctx.stroke(); }
    else if (e.kind === "heart") { ctx.globalAlpha = 1 - t; ctx.drawImage(spriteCanvas(SPRITES.health, 1, false), sx - 9, sy - 0.8 * px - 30 * t - 9, 18, 18); ctx.globalAlpha = 1; }
    else if (e.kind === "bolt") { ctx.strokeStyle = "rgba(244,239,227," + (1 - t).toFixed(2) + ")"; ctx.lineWidth = 3; ctx.beginPath(); let bx = sx, by = sy; ctx.moveTo(bx, by); for (let n = 1; n <= 8; n++) { bx += ((hash2(n, e.t0 * 10 | 0) & 63) - 31) * 0.6; by -= Math.max(40, H / 8); ctx.lineTo(bx, by); } ctx.stroke(); } }
  // chase lines and bubbles for the animals near the camera
  let bubbles = 0;
  for (let n = 0; n < near.length; n += 2) { const i = near[n], st = astate[i], p = project(rx[i], ry[i], near[n + 1]); if (p[2] >= 1 || p[0] < -40 || p[1] < -40 || p[0] > W + 40 || p[1] > H + 40) continue; const sx = p[0], sy = p[1];
    if (st === S_HUNT && atgt[i] >= 0 && astate[atgt[i]] !== S_FREE) { const j = atgt[i], q = project(rx[j], ry[j], groundY(rx[j], ry[j]) + 0.3), star = aname[i] >= 0 || aname[j] >= 0; if (q[2] < 1) { ctx.setLineDash([5, 6]); ctx.lineDashOffset = -vt * 30; ctx.strokeStyle = star ? "rgba(245,184,65,.85)" : "rgba(228,87,46,.55)"; ctx.lineWidth = star ? 2.4 : 1.5; ctx.beginPath(); ctx.moveTo(sx, sy + 8); ctx.lineTo(q[0], q[1]); ctx.stroke(); ctx.setLineDash([]); } }
    const k = st === S_HUNT ? "hunt" : st === S_FLEE ? "fear" : st === S_FIGHT ? "fight" : apoison[i] > 0 ? "poison" : ahealth[i] < 45 ? "hurt" : athirst[i] > 95 ? "thirst" : ahunger[i] > 95 ? "hunger" : st === S_SLEEP ? "sleep" : "";
    if (k === "sleep") { if (camDist < 40) label("z z", sx + Math.sin(vt * 2 + i) * 3, sy - 4, "rgba(127,209,222,.9)", 11); }
    else if (k && bubbles < 60 && camDist < 60 && (k === "hunt" || k === "fight" || aname[i] >= 0 || i === follow || i % 3 === 0)) { bubble(sx, sy, k); bubbles++; }
    if (aname[i] >= 0 && contenders[aname[i]] && contenders[aname[i]].alive) { const top = sy - (k && k !== "sleep" ? 30 : 6) + Math.sin(vt * 2.2 + i) * 2; ctx.drawImage(spriteCanvas(SPRITES.crown, 1, false), sx - 9, top - 30, 18, 18); label(contenders[aname[i]].name, sx, top, "#F5B841"); }
    if (i === sponsored) ctx.drawImage(spriteCanvas(SPRITES["map-pin"], 1, false), sx - 10, sy - 60 + Math.sin(vt * 3) * 3, 20, 20);
    if (i === follow) { const g = project(rx[i], ry[i], groundY(rx[i], ry[i]) + 0.05), rr = Math.max(14, 520 / camDist); ctx.strokeStyle = "#F4EFE3"; ctx.lineWidth = 2; ctx.setLineDash([8, 6]); ctx.lineDashOffset = -vt * 14; ctx.beginPath(); ctx.ellipse(g[0], g[1], rr, rr * Math.sin(camPitch), 0, 0, 6.283); ctx.stroke(); ctx.setLineDash([]); }
  }
  for (const m of landmarks) { const p = project(m.x, m.y, groundY(m.x, m.y) + (m.type === "old-kapok" ? 9.4 : 3.4)); if (p[2] < 1 && p[0] > -80 && p[1] > -20 && p[0] < W + 80 && p[1] < H + 20 && camDist < 420) label(m.name, p[0], p[1], "#F4EFE3", 12); }
  for (const d of drops) if (d && !d.landed) { const p = project(d.x, d.y, groundY(d.x, d.y)); if (p[2] < 1) { const rr = Math.max(8, 500 / camDist); ctx.strokeStyle = "#F5B841"; ctx.lineWidth = 2; ctx.setLineDash([6, 5]); ctx.lineDashOffset = -vt * 20; ctx.beginPath(); ctx.ellipse(p[0], p[1], rr, rr * Math.sin(camPitch), 0, 0, 6.283); ctx.stroke(); ctx.setLineDash([]); } }
  drawArrows();
  const left = cineUntil + 500 - realNow; if (cineUntil && left > 0) { const k = Math.min(1, (realNow - cineFrom) / 250, left / 500), bar = H * 0.075 * k; ctx.fillStyle = "rgba(8,12,14,.92)"; ctx.fillRect(0, 0, W, bar); ctx.fillRect(0, H - bar, W, bar); ctx.globalAlpha = k; label(cineText, W / 2, H - bar / 2 + 6, "#F5B841", Math.min(22, 13 + W / 120)); ctx.globalAlpha = 1; }
  if (Q.get("bench")) label(renderer.info.render.calls + " draw calls · " + Math.round(renderer.info.render.triangles / 1000) + "k triangles", W / 2, 20, "#F4EFE3", 13);
}
let farThunderAt = 0;
function emit(type, a, b, c) { // the simulation says what just happened; this decides how to show it
  showEvent(type, a, b, c);
  switch (type) {
    case "strike": { const x = ax[b], y = ay[b], vis = onScreen(x, y), star = aname[a] >= 0 || aname[b] >= 0 || a === follow || b === follow || a === sponsored || b === sponsored;
      if (vis) { if (c !== "miss") { shake = Math.max(shake, c === "kill" ? 8 : 5); burst(x, y, wetTop(x, y) > groundY(x, y) ? 1 : 0, c === "kill" ? 14 : 8, 1.2); } sfx(c === "miss" ? "whiff" : "hit", x, y); if (c === "kill") sfx(SPEC[asp[a]].key === "jaguar" ? "roar" : SPEC[asp[a]].key === "harpy-eagle" ? "screech" : "squeak", x, y); }
      if (star) { const text = c === "kill" ? (aname[b] >= 0 ? nameOf(b) + " is taken" : nameOf(a) + " strikes") : c === "wound" ? (aname[b] >= 0 ? nameOf(b) + " is mauled, and breaks free" : nameOf(a) + " draws blood") : c === "kick" ? nameOf(b) + " kicks back" : (aname[b] >= 0 ? nameOf(b) + " slips away" : nameOf(a) + " misses");
        if (vis) startCine(x, y, text); else if (!dirCam) pipShow(c === "kill" ? a : b, x, y, text); }
      break; }
    case "hunt": if (aname[a] >= 0 || aname[b] >= 0) { if (dirCam) dirAt = Math.min(dirAt, realNow + 400); else if (!onScreen(ax[a], ay[a])) pipShow(a, ax[a], ay[a], aname[b] >= 0 ? nameOf(b) + " is being hunted" : nameOf(a) + " is hunting"); } if (SPEC[asp[a]].key === "jaguar") sfx("growl", ax[a], ay[a]); break;
    case "fight": if (aname[a] >= 0 || aname[b] >= 0) { if (dirCam) dirAt = Math.min(dirAt, realNow + 400); else if (!onScreen(ax[a], ay[a])) pipShow(a, ax[a], ay[a], nameOf(aname[a] >= 0 ? a : b) + " squares up to a rival"); } sfx("growl", ax[a], ay[a]); break;
    case "death": if (onScreen(ax[a], ay[a])) { sfx(b === "drowned" ? "splash" : "squeak", ax[a], ay[a]); if (b === "drowned") burst(ax[a], ay[a], 1, 10, 1); } break;
    case "drink": if (camDist < 45 && onScreen(ax[a], ay[a])) burst(ax[a], ay[a], 1, 3, 0.45); break;
    case "birth": sfx("chime", ax[a], ay[a]); break;
    case "claim": sfx("chime", ax[a], ay[a]); break;
    case "launch": sfx("whistle"); break;
    case "land": if (onScreen(a, b)) { shake = Math.max(shake, 4); burst(a, b, 0, 22, 2); } sfx("thud", a, b); break;
    case "bolt": if (onScreen(a, b)) { flashUntil = realNow + 160; shake = Math.max(shake, 6); burst(a, b, 2, 18, 2.4); sfx("thunder"); } else if (realNow - farThunderAt > 4000) { farThunderAt = realNow; sfx("rumble"); } break;
    case "fell": sfx("sting"); if (!dirCam && !onScreen(ax[a], ay[a])) pipShow(a, ax[a], ay[a], nameOf(a) + " has fallen"); break;
    case "win": sfx("fanfare"); break;
    case "flood": sfx("thunder"); break;
  }
}

// ---------- the inset: a second, small view of something happening out of sight ----------
// It is the same scene drawn again from another camera, into the corner of the picture that the framed box sits over.
const pip = { until: 0, id: -1, x: 0, y: 0 }, pipBox = $("pipbox");
function pipShow(id, x, y, text) { pip.id = id; pip.x = x; pip.y = y; pip.until = realNow + 7500; $("pipcap").textContent = text; pipBox.classList.add("show"); }
pipBox.addEventListener("pointerdown", () => { if (pip.id >= 0 && astate[pip.id] !== S_FREE) watch(pip.id); else lookAt(pip.x, pip.y); pip.until = 1; });
function drawPip() {
  if (!pip.until) return; if (realNow > pip.until) { pip.until = 0; pipBox.classList.remove("show"); return; }
  if (pip.id >= 0 && astate[pip.id] !== S_FREE) { pip.x = rx[pip.id]; pip.y = ry[pip.id]; }
  const b = $("pip").getBoundingClientRect(); if (b.width < 8) return;
  const keep = [tgtX, tgtZ, tgtY, camDist, camPitch, shake]; tgtX = pip.x; tgtZ = pip.y; tgtY = groundY(pip.x, pip.y); camDist = 15; camPitch = 0.7; shake = 0;
  camera.aspect = b.width / b.height; placeCamera(true); showRegions(); showGrass(); updateAnimals(0);
  renderer.setRenderTarget(null); renderer.setScissorTest(true); renderer.setViewport(b.left, H - b.bottom, b.width, b.height); renderer.setScissor(b.left, H - b.bottom, b.width, b.height); renderer.render(scene, camera);
  renderer.setScissorTest(false); renderer.setViewport(0, 0, W, H);
  tgtX = keep[0]; tgtZ = keep[1]; tgtY = keep[2]; camDist = keep[3]; camPitch = keep[4]; shake = keep[5]; camera.aspect = W / H; placeCamera(true);   // put the main camera back: clicks between frames are worked out from it
}

// ---------- minimap: the same picture of the world as in 2D, with the camera marked ----------
const mini = $("mini"), mctx = mini.getContext("2d"); let miniBase = null;
const isoX = (x, y) => (x - y) * HW, isoY = (x, y) => (x + y) * HH;
function buildMini() { if (!miniBase) { miniBase = document.createElement("canvas"); miniBase.width = 400; miniBase.height = 200; } const g = miniBase.getContext("2d"), k = 400 / (N * TW); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, 400, 200); g.imageSmoothingQuality = "high"; g.setTransform(HW * k, HH * k, -HW * k, HH * k, 200, 0); g.drawImage(mapBitmap, 0, 0); }
function drawMini() {
  const k = 400 / (N * TW); mctx.clearRect(0, 0, 400, 200); mctx.drawImage(miniBase, 0, 0);
  mctx.fillStyle = "#F5B841"; for (const c of contenders) if (c.alive) mctx.fillRect(isoX(ax[c.id], ay[c.id]) * k + 200 - 3, isoY(ax[c.id], ay[c.id]) * k - 3, 6, 6);
  mctx.fillStyle = "#F4EFE3"; for (const m of landmarks) mctx.fillRect(isoX(m.x, m.y) * k + 200 - 1.5, isoY(m.x, m.y) * k - 1.5, 3, 3);
  const mx = isoX(tgtX, tgtZ) * k + 200, my = isoY(tgtX, tgtZ) * k, r = Math.max(5, camDist * 0.9 * k * TW / 2); mctx.strokeStyle = "#F4EFE3"; mctx.lineWidth = 2; mctx.beginPath(); mctx.ellipse(mx, my, r, r * 0.5, 0, 0, 6.283); mctx.stroke();
}
function miniJump(e) { const b = mini.getBoundingClientRect(), k = 400 / (N * TW), ix = ((e.clientX - b.left) / b.width * 400 - 200) / k, iy = (e.clientY - b.top) / b.height * 200 / k; manual(); tgtX = (ix / HW + iy / HH) / 2; tgtZ = (iy / HH - ix / HW) / 2; }
mini.addEventListener("pointerdown", e => { mini.setPointerCapture(e.pointerId); miniJump(e); });
mini.addEventListener("pointermove", e => { if (e.buttons) miniJump(e); });

// ---------- input: drag to pan, right-drag (or Shift-drag, or two fingers) to turn and tilt, wheel or pinch to zoom ----------
const pointers = new Map(); let dragMoved = 0, pinchDist = 0, pinchAngle = 0;
function pan(dx, dy) { const k = camDist * 2 * Math.tan(camera.fov * 0.5 * Math.PI / 180) / H, f = dy * k / Math.max(0.3, Math.sin(camPitch)), s = dx * k; tgtX -= Math.cos(camYaw) * s + Math.sin(camYaw) * f; tgtZ -= -Math.sin(camYaw) * s + Math.cos(camYaw) * f; }
function turn(dx, dy) { camYaw -= dx * 0.006; camPitch = Math.max(MIN_PITCH, Math.min(MAX_PITCH, camPitch + dy * 0.005)); }
function zoomBy(factor, sx, sy) { const before = screenToWorld(sx, sy), d = Math.max(MIN_DIST, Math.min(MAX_DIST, camDist * factor)), k = 1 - d / camDist; camDist = d; tgtX += (before[0] - tgtX) * k; tgtZ += (before[1] - tgtZ) * k; }
glCanvas.addEventListener("contextmenu", e => e.preventDefault());
glCanvas.addEventListener("pointerdown", e => { glCanvas.setPointerCapture(e.pointerId); pointers.set(e.pointerId, [e.clientX, e.clientY, e.button === 2 || e.shiftKey || e.ctrlKey]); dragMoved = 0; if (pointers.size === 2) { const p = [...pointers.values()]; pinchDist = Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]); pinchAngle = Math.atan2(p[1][1] - p[0][1], p[1][0] - p[0][0]); } });
glCanvas.addEventListener("pointermove", e => {
  const prev = pointers.get(e.pointerId); if (!prev) return; const dx = e.clientX - prev[0], dy = e.clientY - prev[1]; prev[0] = e.clientX; prev[1] = e.clientY;
  if (pointers.size === 1) { dragMoved += Math.abs(dx) + Math.abs(dy); if (prev[2]) turn(dx, dy); else if (dragMoved > 4) { manual(); pan(dx, dy); } }
  else if (pointers.size === 2) { const p = [...pointers.values()], d = Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]), a = Math.atan2(p[1][1] - p[0][1], p[1][0] - p[0][0]); if (pinchDist > 0) { zoomBy(pinchDist / d, (p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2); let da = a - pinchAngle; da -= Math.round(da / 6.2832) * 6.2832; camYaw -= da; } pinchDist = d; pinchAngle = a; dragMoved = 99; }
});
function endPointer(e) { const p = pointers.get(e.pointerId); if (!p) return; pointers.delete(e.pointerId); if (pointers.size === 0 && dragMoved <= 4 && !p[2]) { if (placing) placeDrop(e.clientX, e.clientY); else if (!hitArrow(e.clientX, e.clientY)) pick(e.clientX, e.clientY); } }
glCanvas.addEventListener("pointerup", endPointer); glCanvas.addEventListener("pointercancel", endPointer);
glCanvas.addEventListener("wheel", e => { e.preventDefault(); zoomBy(Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX, e.clientY); }, { passive: false });
const keys = new Set();
addEventListener("keydown", e => { const k = e.key.toLowerCase(); keys.add(k); if (e.key === "+" || e.key === "=") camDist = Math.max(MIN_DIST, camDist * 0.8); if (e.key === "-") camDist = Math.min(MAX_DIST, camDist * 1.25); if (k === "h") toggleUI(); if (k === "escape") setPlacing(null); if (e.code === "Space") { e.preventDefault(); goAction(-1); } });
addEventListener("keyup", e => keys.delete(e.key.toLowerCase()));
function pick(sx, sy) { // the nearest animal to the click, among those drawn near the camera
  let best = -1, bestD = 34 * 34;
  for (let i = 0; i < highWater; i++) { if (astate[i] === S_FREE || astate[i] === S_DEAD || Math.abs(rx[i] - tgtX) > camDist * 3 || Math.abs(ry[i] - tgtZ) > camDist * 3) continue; const p = project(rx[i], ry[i], groundY(rx[i], ry[i]) + 0.3); if (p[2] >= 1) continue; const d = (p[0] - sx) * (p[0] - sx) + (p[1] - sy) * (p[1] - sy); if (d < bestD) { bestD = d; best = i; } }
  manual(); follow = best;
}
$("zin").onclick = () => { camDist = Math.max(MIN_DIST, camDist / 1.5); };
$("zout").onclick = () => { camDist = Math.min(MAX_DIST, camDist * 1.5); };
$("zall").onclick = () => { manual(); camDist = N * 1.05; camPitch = 1.0; tgtX = tgtZ = N / 2; };
$("dircam").onclick = () => { dirCam = !dirCam; dirAt = 0; syncDirCam(); };

// ---------- the frame ----------
function resize() { DPR = Math.min(gfx === 0 ? 1 : 2, window.devicePixelRatio || 1); W = innerWidth; H = innerHeight; renderer.setPixelRatio(DPR); renderer.setSize(W, H, false); if (composer) { composer.setPixelRatio(Math.min(DPR, 1.5)); composer.setSize(W, H); } /* the finishing passes work on a smaller picture on very sharp screens, to spare memory */ camera.aspect = W / H; camera.updateProjectionMatrix(); view.width = Math.round(W * DPR); view.height = Math.round(H * DPR); }
let last = 0, shownGfx = 2;
function frame(now) {
  const real = Math.min(0.05, (now - last) / 1000 || 0); last = now; realNow = now; vt += real; drawNo++; renderer.info.reset(); watchFrameTime(real); if (gfx !== shownGfx) { shownGfx = gfx; resize(); }
  const step = camDist * real * 0.9; let fx2 = 0, fz = 0; if (keys.has("arrowleft") || keys.has("a")) fx2 -= 1; if (keys.has("arrowright") || keys.has("d")) fx2 += 1; if (keys.has("arrowup") || keys.has("w")) fz -= 1; if (keys.has("arrowdown") || keys.has("s")) fz += 1;
  if (fx2 || fz) { manual(); tgtX += (Math.cos(camYaw) * fx2 + Math.sin(camYaw) * fz) * step; tgtZ += (-Math.sin(camYaw) * fx2 + Math.cos(camYaw) * fz) * step; }
  if (keys.has("q")) camYaw += real * 1.4; if (keys.has("e")) camYaw -= real * 1.4;
  advance(real); updateDirCam();
  if (follow >= 0 && astate[follow] !== S_FREE) { const k = Math.hypot(rx[follow] - tgtX, ry[follow] - tgtZ) > camDist * 4 || calm ? 1 : 1 - Math.exp(-real * 5); tgtX += (rx[follow] - tgtX) * k; tgtZ += (ry[follow] - tgtZ) * k; if (dirCam && !calm) camYaw += real * 0.07; }   // the Director cam drifts slowly round its subject
  // slow motion on a big moment comes with a slow push in; afterwards the camera eases back, unless the spectator has zoomed meanwhile
  if (lastDist && Math.abs(camDist - lastDist) > 1e-6) cineBack = false;
  if (realNow < cineUntil && cineBack && !calm) { if (camDist > cineD0 * 0.78) camDist *= 1 - real * 0.22; } else if (cineBack) { if (camDist < cineD0 * 0.996) camDist *= 1 + real * 0.3; else cineBack = false; }
  lastDist = camDist; if (shake > 0.3) shake *= Math.pow(0.02, real); else shake = 0;
  tgtX = Math.max(0, Math.min(N, tgtX)); tgtZ = Math.max(0, Math.min(N, tgtZ));
  placeCamera(); showRegions(); showGrass(); updateSky(real); updateAnimals(real); updateProps(); updatePlants(now);
  drawScene(); drawOverlay(); drawPip(); drawMini(); updateUI(now); updateShow(now, real); updateAudio(real);
  requestAnimationFrame(frame);
}
async function start() {
  const loading = $("loading");
  try {
    loading.textContent = "Loading the 3D view…";
    THREE = await import("three");   // the address is in the page's import map
    await loadModelFiles(); await loadPost();
    await loadSprites(); await new Promise(r => setTimeout(r, 30));
    camera = new THREE.PerspectiveCamera(38, 1, 0.5, 2000); pv = new THREE.Vector3();
    startWorld();
    renderer = new THREE.WebGLRenderer({ canvas: glCanvas, antialias: true }); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.info.autoReset = false;   // counted per frame here, since a frame is drawn in several passes
    renderer.toneMapping = THREE.ACESFilmicToneMapping;   // bright sun and deep shade in one picture, the way a camera would take it
    scene = new THREE.Scene(); sharedValues(); buildTextures(); await loadPhotos(); buildHeights();
    buildGround(); buildWater(); buildGrass(); buildPlants(); buildAnimals(); buildSky(); buildPost(); buildMini(); rebuildFlood(); resize(); addEventListener("resize", resize);
    let home = -1; for (let i = 0; i < highWater; i++) if (SPEC[asp[i]].key === "capybara") { home = i; break; }
    if (home >= 0) { tgtX = ax[home]; tgtZ = ay[home]; }
    // address options that set up the camera: &zoom=1.2 &at=skull-rock (or &at=250,300) &cam=free &follow=jaguar &turn=40 &tilt=35
    if (Q.get("zoom")) camDist = Math.max(MIN_DIST, Math.min(MAX_DIST, 26 / (+Q.get("zoom") || 1)));
    if (Q.get("turn")) camYaw = +Q.get("turn") * Math.PI / 180; if (Q.get("tilt")) camPitch = Math.max(MIN_PITCH, Math.min(MAX_PITCH, +Q.get("tilt") * Math.PI / 180));
    if (Q.get("at")) { const at = Q.get("at"), m = landmarks.find(o => o.type === at), xy = at.split(","); dirCam = false; syncDirCam(); if (m) { tgtX = m.x; tgtZ = m.y; } else if (xy.length === 2) { tgtX = +xy[0] || N / 2; tgtZ = +xy[1] || N / 2; } }
    if (Q.get("cam") === "free") { dirCam = false; syncDirCam(); }
    if (Q.get("follow")) { const sp = SPEC.find(o => o.key === Q.get("follow")); if (sp) for (let i = 0; i < highWater; i++) if (asp[i] === sp.id && aage[i] > ADULT) { const d = camDist; watch(i); camDist = d; break; } }
    if (Q.get("show") === "cine") setTimeout(() => { cineNext = 0; startCine(tgtX, tgtZ, "Kira strikes"); }, 300);
    if (Q.get("show") === "pip") setTimeout(() => pipShow(contenders[0].id, 0, 0, contenders[0].name + " is hunting"), 300);
    if (Q.get("show") === "bow") { startRainbow(); rainbowUntil = vt + 16; }
    $("help").textContent = "Space: go to the action · drag to pan · right-drag, Shift-drag or two fingers to turn and tilt (tilt right down to see the horizon) · wheel or pinch to zoom · click an animal to follow it · H hides every panel";
    tgtY = groundY(tgtX, tgtZ); loading.remove(); requestAnimationFrame(frame);
  } catch (err) { loading.textContent = "Could not start the 3D view: " + err.message + ". It loads Three.js from the internet, so it needs a connection; the 2D view works without one."; }
}
addEventListener("error", e => { const b = $("hint"); if (b) { b.style.opacity = "1"; b.textContent = "Error: " + e.message; } });
