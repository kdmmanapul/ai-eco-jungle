"use strict";
// ---------------------------------------------------------------------------
// EcoFight world demo, 3D view: the sky and everything in the air. Sun, moon and sky colour by the
// hour; clouds whose shadows cross the ground; rain, lightning and the rainbow after it; fireflies,
// butterflies, drifting pollen and falling leaves; dust and splashes; and the finishing passes
// (glow round bright things, a darker frame edge).
// All of it is decoration made on this screen. What the weather IS comes from sim.js.
// ---------------------------------------------------------------------------
let sun = null, hemi = null, moon = null, skyDome = null, rainLines = null, glowMat = null, rainbow = null, dotTex = null;
let nightF = 0, wetNow = false, wasWet = false, rainbowUntil = -1, flashUntil = 0;
const sunAt = { x: 0.4, y: 0.8, z: 0.4 };   // unit vector toward the sun (the moon at night)

function sharedValues() { // the vectors and colours behind U (land3d.js)
  for (const k of ["cam", "tgt", "sunDir"]) U[k].value = new THREE.Vector3(0, 1, 0);
  for (const k of ["sunCol", "ambCol", "zenith", "horizon", "cloudCol"]) U[k].value = new THREE.Color(1, 1, 1);
  U.cloudOff.value = new THREE.Vector2(); U.center.value = new THREE.Vector2();
  const cv = document.createElement("canvas"); cv.width = cv.height = 64; const g = cv.getContext("2d"), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.35, "rgba(255,255,255,.55)"); gr.addColorStop(1, "rgba(255,255,255,0)"); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); dotTex = new THREE.CanvasTexture(cv);
}

// ---------- the sky: a dome that is always round the camera ----------
const SKY_VERT = "varying vec3 vDir; void main() { vDir = position; vec4 p = projectionMatrix * viewMatrix * vec4(position * 400.0 + cameraPosition, 1.0); gl_Position = p.xyww; }";
const SKY_FRAG = `uniform vec3 uZenith; uniform vec3 uHorizon; uniform vec3 uSunDir; uniform vec3 uSunGlow; uniform vec3 uMoonDir; uniform vec3 uCloudCol; uniform float uNight; uniform float uTime;
varying vec3 vDir;
` + CLOUD_GLSL + `void main() {
  vec3 d = normalize(vDir); float up = max(d.y, 0.0);
  vec3 col = mix(uHorizon, uZenith, pow(up, 0.5));
  float sd = max(dot(d, uSunDir), 0.0);
  col += uSunGlow * (pow(sd, 6.0) * 0.22 + pow(sd, 80.0) * 0.5 + smoothstep(0.9993, 0.9997, sd) * 24.0);
  if (uNight > 0.01 && d.y > 0.0) {
    vec3 cell = floor(d * 190.0); float h = fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
    col += vec3(0.8, 0.86, 1.0) * step(0.9962, h) * (0.55 + 0.45 * sin(uTime * 2.0 + h * 400.0)) * uNight * smoothstep(0.0, 0.25, d.y) * 1.6;
    float md = max(dot(d, uMoonDir), 0.0); col += vec3(0.78, 0.85, 1.0) * uNight * (smoothstep(0.9990, 0.9994, md) * 2.2 + pow(md, 50.0) * 0.14);
  }
  if (d.y > 0.012) {
    float c = cloudAt(cameraPosition.xz + d.xz / d.y * 90.0) * smoothstep(0.012, 0.13, d.y);
    col = mix(col, uCloudCol * (0.78 + 0.5 * pow(sd, 3.0)), c * 0.88);
  }
  gl_FragColor = vec4(col, 1.0);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`;
// The rainbow: a ring of colour 42 degrees out from one direction, laid over whatever is there, of which the upper arc is kept.
// A real one is centred opposite the sun, which a camera looking down at the jungle would rarely face. This one is centred ahead
// of where the camera was looking when the rain stopped, and then stays put in the world like a real one.
const BOW_FRAG = `uniform vec3 uAxis; uniform float uAmt; varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir); float ang = degrees(acos(clamp(dot(d, uAxis), -1.0, 1.0))), t = (ang - 39.6) / 2.8;
  if (t < -0.25 || t > 1.25) discard;
  vec3 c = 0.5 + 0.5 * cos(6.2832 * ((1.0 - t) * 0.75 - vec3(0.0, 0.3333, 0.6667)));
  float a = uAmt * smoothstep(-0.25, 0.15, t) * smoothstep(1.25, 0.85, t) * smoothstep(uAxis.y + 0.02, uAxis.y + 0.3, d.y);
  gl_FragColor = vec4(c * a * 0.3, 1.0);
#include <colorspace_fragment>
}`;

// ---------- things in the air that need no memory: where each one is follows from the clock ----------
// kind 0 fireflies · 1 pollen · 2 falling leaves · 3 butterflies. Each lives in a square of ground that repeats under the camera.
const AIR_VERT = `attribute vec4 aSeed; uniform sampler2D uGround; uniform vec3 uTgt; uniform vec3 uLight; uniform float uTime; uniform float uBox; uniform float uMapN; uniform float uPx; uniform float uNight; uniform float uWind; uniform float uWet; uniform float uShow;
varying vec4 vCol; varying float vFlap;
void main() {
  vec4 s = aSeed; float t = uTime, up = 0.0, size = 0.1, need = 0.0; vec2 off = vec2(0.0); vCol = vec4(1.0); vFlap = 0.0;
#if KIND == 0
  off = vec2(sin(t * 0.31 + s.w * 40.0), cos(t * 0.27 + s.w * 31.0)) * 1.6 + vec2(sin(t * 1.3 + s.x * 50.0), cos(t * 1.1 + s.z * 50.0)) * 0.25;
  up = 0.22 + s.y * 1.2 + sin(t * 0.9 + s.w * 20.0) * 0.15; size = 0.13;
  vCol = vec4(vec3(0.72, 1.0, 0.3) * 3.2, pow(max(0.0, sin(t * (1.2 + s.w * 1.6) + s.x * 60.0)), 3.0) * uNight);
#elif KIND == 1
  off = vec2(t * 0.22 * uWind + sin(t * 0.4 + s.w * 30.0) * 0.8, cos(t * 0.33 + s.w * 17.0) * 0.8);
  up = 0.15 + s.y * 2.4 + sin(t * 0.5 + s.x * 40.0) * 0.2; size = 0.05;
  vCol = vec4(vec3(1.0, 0.96, 0.78) * (0.35 + uLight), 0.55 * (1.0 - uNight) * (1.0 - uWet) * (0.35 + 0.65 * pow(sin(t * 1.7 + s.w * 90.0), 2.0)));
#elif KIND == 2
  float fall = fract(t * 0.06 * (0.6 + s.w) + s.y);
  up = (1.0 - fall) * 3.0; off = vec2(fall * 2.6 * uWind + sin(fall * 14.0 + s.w * 20.0) * 0.35, fall * 1.3 * uWind + cos(fall * 11.0 + s.x * 30.0) * 0.35); size = 0.1; need = 0.55;
  vCol = vec4(mix(mix(vec3(0.6, 0.42, 0.1), vec3(0.2, 0.45, 0.16), step(0.4, s.x)), vec3(0.62, 0.2, 0.08), step(0.85, s.x)) * uLight, smoothstep(0.0, 0.06, fall) * (1.0 - smoothstep(0.92, 1.0, fall)));
  vFlap = t * (2.0 + s.w * 3.0) + s.w * 50.0;
#else
  off = vec2(sin(t * 0.5 + s.w * 40.0) + 0.5 * sin(t * 1.7 + s.x * 20.0), cos(t * 0.43 + s.w * 23.0) + 0.5 * cos(t * 1.3 + s.z * 20.0)) * 1.8;
  up = 0.28 + 0.4 * s.y + 0.1 * sin(t * 3.1 + s.w * 30.0); size = 0.15; need = -0.2;
  vec3 wing = s.y < 0.3 ? vec3(0.92, 0.5, 0.06) : s.y < 0.55 ? vec3(0.9, 0.86, 0.72) : s.y < 0.8 ? vec3(0.76, 0.1, 0.03) : vec3(0.2, 0.62, 0.74);
  vCol = vec4(wing * uLight, (1.0 - uNight) * (1.0 - uWet)); vFlap = t * 13.0 + s.w * 70.0;
#endif
  vec2 xz = s.xz * uBox + off; xz += floor((uTgt.xz - xz) / uBox + 0.5) * uBox;
  vec4 gr = texture2D(uGround, (xz + 0.5) / (uMapN + 1.0));
  float ok = step(0.0, xz.x) * step(0.0, xz.y) * step(xz.x, uMapN) * step(xz.y, uMapN);
  if (need > 0.0) ok *= step(need, gr.b); else if (need < 0.0) ok *= step(0.2, gr.g);     // leaves fall under trees; butterflies keep to grass
  vec4 mv = viewMatrix * vec4(xz.x, gr.a + up, xz.y, 1.0);
  gl_Position = projectionMatrix * mv; gl_PointSize = size * uPx / max(0.5, -mv.z) * ok * uShow;
}`;
const AIR_FRAG = `varying vec4 vCol; varying float vFlap;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0; float a = 0.0;
#if KIND < 2
  a = max(0.0, 1.0 - length(q)); a *= a;
#elif KIND == 2
  float cs = cos(vFlap), sn = sin(vFlap); vec2 r = vec2(cs * q.x - sn * q.y, sn * q.x + cs * q.y); a = step(length(r * vec2(1.05, 2.0 + 1.2 * sin(vFlap * 0.7))), 0.95);
#else
  float open = max(0.18, abs(cos(vFlap))); vec2 w = vec2(abs(q.x) / open, q.y);
  a = max(step(length((w - vec2(0.5, -0.12)) * vec2(1.0, 1.25)), 0.5), step(length((w - vec2(0.36, 0.42)) * vec2(1.0, 1.3)), 0.34)) * step(abs(q.x), open);
  a = max(a, step(abs(q.x), 0.07) * step(abs(q.y), 0.62));
#endif
  if (a * vCol.a < 0.02) discard;
  gl_FragColor = vec4(vCol.rgb, a * vCol.a);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`;
const air = [];   // the four kinds: { pts, box }
function airKind(kind, count, box, glow) {
  const r = mulberry32(4001 + kind * 13), seed = new Float32Array(count * 4); for (let i = 0; i < seed.length; i++) seed[i] = r();
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3)); g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 4));
  const mat = new THREE.ShaderMaterial({ defines: { KIND: kind }, vertexShader: AIR_VERT, fragmentShader: AIR_FRAG, transparent: true, depthWrite: false, blending: glow ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: { uGround: U.ground, uTgt: U.tgt, uLight: { value: new THREE.Color() }, uTime: U.time, uBox: { value: box }, uMapN: U.mapN, uPx: { value: 800 }, uNight: U.night, uWind: U.wind, uWet: U.wet, uShow: { value: 1 } } });
  const pts = new THREE.Points(g, mat); pts.frustumCulled = false; pts.renderOrder = 5; scene.add(pts); air.push({ pts, mat });
}

// ---------- dust, splashes and sparks: short-lived puffs thrown up by what happens ----------
const PUFFS = 900; let puffPts = null, puffNext = 0;
const puffPos = new Float32Array(PUFFS * 3), puffVel = new Float32Array(PUFFS * 3), puffLook = new Float32Array(PUFFS * 4), puffLife = new Float32Array(PUFFS), puffSpan = new Float32Array(PUFFS), puffSize = new Float32Array(PUFFS);
const PUFF_VERT = `attribute vec4 aLook; uniform float uPx; uniform vec3 uLight; varying vec4 vCol;
void main() { vec3 c = aLook.z < 0.5 ? vec3(0.62, 0.52, 0.38) : aLook.z < 1.5 ? vec3(0.86, 0.93, 0.95) : aLook.z < 2.5 ? vec3(1.0, 0.72, 0.25) * 2.5 : vec3(0.25, 0.5, 0.2);
  vCol = vec4(c * (aLook.z > 1.5 && aLook.z < 2.5 ? vec3(1.0) : uLight), aLook.y); vec4 mv = viewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = aLook.x * uPx / max(0.5, -mv.z); }`;
const PUFF_FRAG = `varying vec4 vCol;
void main() { float a = max(0.0, 1.0 - length(gl_PointCoord * 2.0 - 1.0)); a = a * a * vCol.a; if (a < 0.02) discard; gl_FragColor = vec4(vCol.rgb, a);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`;
/** kind: 0 dust · 1 water · 2 spark · 3 leaf bits */
function addPuff(x, y, z, vx, vy, vz, size, life, kind) { const k = puffNext; puffNext = (puffNext + 1) % PUFFS; puffPos[k * 3] = x; puffPos[k * 3 + 1] = y; puffPos[k * 3 + 2] = z; puffVel[k * 3] = vx; puffVel[k * 3 + 1] = vy; puffVel[k * 3 + 2] = vz; puffSize[k] = size; puffLife[k] = puffSpan[k] = life; puffLook[k * 4 + 2] = kind; }
function burst(x, z, kind, n, power) { // a ring of puffs from a point on the ground or the water
  if (!puffPts || gfx === 0) return; const y = Math.max(groundY(x, z), wetTop(x, z)) + 0.08;
  for (let k = 0; k < n; k++) { const a = Math.random() * 6.283, s = (0.4 + Math.random() * 0.9) * power; addPuff(x + Math.cos(a) * 0.1, y, z + Math.sin(a) * 0.1, Math.cos(a) * s, (kind === 1 ? 1.6 : 0.5) * power * (0.5 + Math.random()), Math.sin(a) * s, kind === 1 ? 0.07 : kind === 2 ? 0.09 : 0.22, kind === 1 ? 0.6 : 0.9 + Math.random() * 0.5, kind); }
}
function updatePuffs(real) {
  for (let k = 0; k < PUFFS; k++) {
    if (puffLife[k] <= 0) continue; puffLife[k] -= real; const kind = puffLook[k * 4 + 2], age = 1 - Math.max(0, puffLife[k]) / puffSpan[k];
    if (kind === 1 || kind === 2) puffVel[k * 3 + 1] -= 5.5 * real; else { const drag = Math.max(0, 1 - 2.4 * real); puffVel[k * 3] *= drag; puffVel[k * 3 + 2] *= drag; puffVel[k * 3 + 1] *= drag; }
    puffPos[k * 3] += puffVel[k * 3] * real; puffPos[k * 3 + 1] += puffVel[k * 3 + 1] * real; puffPos[k * 3 + 2] += puffVel[k * 3 + 2] * real;
    puffLook[k * 4] = puffLife[k] <= 0 ? 0 : puffSize[k] * (kind === 0 ? 1 + age * 2.2 : 1); puffLook[k * 4 + 1] = (kind === 0 ? 0.42 : 0.9) * (1 - age) * Math.min(1, age * 8);
  }
  puffPts.geometry.attributes.position.needsUpdate = true; puffPts.geometry.attributes.aLook.needsUpdate = true;
}

// ---------- building it ----------
function buildSky() {
  hemi = new THREE.HemisphereLight(0xffffff, 0x556644, 1.2); scene.add(hemi);
  sun = new THREE.DirectionalLight(0xffffff, 3); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.05; scene.add(sun); scene.add(sun.target);
  moon = new THREE.DirectionalLight(0x8fa8ff, 0); scene.add(moon); scene.add(moon.target);
  scene.fog = new THREE.Fog(0xffffff, 60, 400);
  skyDome = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG,
    uniforms: Object.assign(cloudUniforms(), { uZenith: U.zenith, uHorizon: U.horizon, uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunGlow: { value: new THREE.Color() }, uMoonDir: { value: new THREE.Vector3(-0.42, 0.85, 0.3).normalize() }, uCloudCol: U.cloudCol, uNight: U.night, uTime: U.time }) }));
  skyDome.frustumCulled = false; skyDome.renderOrder = -10; scene.add(skyDome);
  rainbow = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, depthTest: false, transparent: true, blending: THREE.AdditiveBlending, vertexShader: SKY_VERT, fragmentShader: BOW_FRAG,
    uniforms: { uAxis: { value: new THREE.Vector3(0, -1, 0) }, uAmt: { value: 0 } } }));
  rainbow.frustumCulled = false; rainbow.renderOrder = 20; rainbow.visible = false; scene.add(rainbow);
  // glowing mushrooms and the glow pool: points of light that only show after dark
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(glowPts, 3));
  glowMat = new THREE.PointsMaterial({ color: new THREE.Color(C.glow400).multiplyScalar(2.6), map: dotTex, size: 1.5, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }); const pts = new THREE.Points(g, glowMat); pts.frustumCulled = false; scene.add(pts);
  // rain: short streaks that fall through a box round the camera's subject
  const RAIN = 3200, seed = new Float32Array(RAIN * 6), end = new Float32Array(RAIN * 2), r = mulberry32(8123);
  for (let k = 0; k < RAIN; k++) { const a = r(), b = r(), c = r(); seed.set([a, b, c, a, b, c], k * 6); end[k * 2 + 1] = 1; }
  const rg = new THREE.BufferGeometry(); rg.setAttribute("position", new THREE.BufferAttribute(seed, 3)); rg.setAttribute("aEnd", new THREE.BufferAttribute(end, 1));
  rainLines = new THREE.LineSegments(rg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uTgt: U.tgt, uTime: U.time, uBox: { value: 60 }, uFall: { value: 1 }, uLight: { value: new THREE.Color() } },
    vertexShader: "attribute float aEnd; uniform vec3 uTgt; uniform float uTime; uniform float uBox; uniform float uFall; void main() { vec3 s = position; float y = fract(s.y - uTime * uFall * (0.8 + 0.4 * s.x)); vec2 xz = s.xz * uBox; xz += floor((uTgt.xz - xz) / uBox + 0.5) * uBox; float h = y * 26.0 + aEnd * (0.5 + uFall * 0.45); gl_Position = projectionMatrix * viewMatrix * vec4(xz.x + h * 0.16 * uFall, uTgt.y - 2.0 + h, xz.y + h * 0.07 * uFall, 1.0); }",
    fragmentShader: "uniform vec3 uLight; void main() { gl_FragColor = vec4(uLight, 0.34);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}" }));
  rainLines.frustumCulled = false; rainLines.visible = false; rainLines.renderOrder = 6; scene.add(rainLines);
  airKind(0, 420, 46, true); airKind(1, 700, 40, false); airKind(2, 170, 44, false); airKind(3, 110, 52, false);
  const pg = new THREE.BufferGeometry(); pg.setAttribute("position", new THREE.BufferAttribute(puffPos, 3)); pg.setAttribute("aLook", new THREE.BufferAttribute(puffLook, 4));
  puffPts = new THREE.Points(pg, new THREE.ShaderMaterial({ vertexShader: PUFF_VERT, fragmentShader: PUFF_FRAG, transparent: true, depthWrite: false, uniforms: { uPx: { value: 800 }, uLight: { value: new THREE.Color() } } })); puffPts.frustumCulled = false; puffPts.renderOrder = 7; scene.add(puffPts);
}

function startRainbow() { const down = Math.min(1.45, camPitch + 0.52), c = Math.cos(down); rainbowUntil = vt + 50; rainbow.material.uniforms.uAxis.value.set(-Math.sin(camYaw) * c, -Math.sin(down), -Math.cos(camYaw) * c); }

// ---------- the hour and the weather, every frame ----------
const SKY3 = [[0, 112, 128, 190], [4.6, 112, 128, 190], [5.6, 196, 150, 172], [6.6, 255, 212, 184], [8, 255, 250, 240], [16.2, 255, 250, 240], [17.6, 255, 214, 158], [18.7, 246, 160, 118], [19.6, 150, 124, 176], [20.6, 112, 128, 190], [24, 112, 128, 190]];
const tmpA = { c: null, d: null };
function updateSky(real) {
  if (!tmpA.c) { tmpA.c = new THREE.Color(); tmpA.d = new THREE.Color(); }
  const h = hourOfDay(), T = tmpA.c, T2 = tmpA.d; let k = 0; while (k < SKY3.length - 2 && h >= SKY3[k + 1][0]) k++;
  const a = SKY3[k], b = SKY3[k + 1], u = (h - a[0]) / (b[0] - a[0]);
  nightF = h >= 20.6 || h < 4.6 ? 1 : h >= 18.7 ? (h - 18.7) / 1.9 : h < 6.6 ? 1 - (h - 4.6) / 2 : 0; wetNow = weather === "rain" || weather === "storm";
  if (wetNow !== wasWet) { if (!wetNow && nightF < 0.4) startRainbow(); wasWet = wetNow; }
  const dull = weather === "storm" ? 0.36 : weather === "rain" ? 0.66 : weather === "fog" ? 0.85 : 1, day = 1 - nightF, d = Math.min(1, Math.max(0, (h - 5.6) / 14)), alt = Math.max(0.12, Math.sin(d * 3.1416)), az = 3.1416 * (1 - d) + 0.6, ease = Math.min(1, real * 0.6);
  U.time.value = vt; U.night.value = nightF; U.wind.value += ((weather === "storm" ? 3.2 : weather === "rain" ? 1.8 : 1) - U.wind.value) * ease; U.wet.value += ((wetNow ? 1 : 0) - U.wet.value) * ease;
  // clouds drift with the jungle's own clock, so every spectator has the same shadows; bad weather closes the sky in
  U.cloudOff.value.set(rTime * 0.0042, rTime * 0.0023); U.cover.value += ((weather === "storm" ? 0.2 : weather === "rain" ? 0.3 : weather === "fog" ? 0.36 : weather === "drought" ? 0.68 : 0.55) - U.cover.value) * ease;
  U.cloudAmt.value = (wetNow ? 0.3 : 0.5) * (0.35 + 0.65 * day);
  // the sun: warm and low at the ends of the day; its light is what casts the shadows
  const sx = Math.cos(az) * (1.1 - alt * 0.6), sy = 0.4 + alt, sz = Math.sin(az) * (1.1 - alt * 0.6), sl = Math.hypot(sx, sy, sz); sunAt.x = sx / sl; sunAt.y = sy / sl; sunAt.z = sz / sl;
  sun.color.setRGB((a[1] + (b[1] - a[1]) * u) / 255, (a[2] + (b[2] - a[2]) * u) / 255, (a[3] + (b[3] - a[3]) * u) / 255, THREE.SRGBColorSpace); sun.intensity = 4.4 * day * dull * (0.4 + 0.6 * alt);
  sun.target.position.set(tgtX, tgtY, tgtZ); sun.position.set(tgtX + sunAt.x * 200, tgtY + sunAt.y * 200, tgtZ + sunAt.z * 200);
  const S = Math.min(150, Math.max(26, camDist * 1.15)), sc = sun.shadow.camera; sc.left = -S; sc.right = S; sc.top = S; sc.bottom = -S; sc.near = 10; sc.far = 520; sc.updateProjectionMatrix(); sun.castShadow = gfx === 2 && day > 0.2;
  moon.intensity = 0.95 * nightF * dull; moon.target.position.set(tgtX, tgtY, tgtZ); moon.position.set(tgtX - 84, tgtY + 170, tgtZ + 60);
  // the sky: blue by day, warm at its ends, deep at night, grey in bad weather. The far ground fades into the colour at the horizon.
  const warm = Math.max(0, 1 - Math.abs(h - 18.5) / 1.7, 1 - Math.abs(h - 6.1) / 1.4), grey = Math.min(1, (1 - dull) * 1.5 + (weather === "fog" ? 0.55 : 0));
  U.zenith.value.setRGB(0.2, 0.44, 0.86, THREE.SRGBColorSpace).lerp(T.setRGB(0.3, 0.33, 0.62, THREE.SRGBColorSpace), warm * 0.8).multiplyScalar(0.06 + 0.94 * day).lerp(T.setRGB(0.012, 0.022, 0.07), nightF * 0.9);
  U.horizon.value.setRGB(0.68, 0.84, 0.94, THREE.SRGBColorSpace).lerp(T.setRGB(1.0, 0.62, 0.36, THREE.SRGBColorSpace), warm * 0.85).multiplyScalar(0.08 + 0.92 * day).lerp(T.setRGB(0.03, 0.05, 0.12), nightF * 0.9);
  T.setRGB(0.56, 0.6, 0.64, THREE.SRGBColorSpace).multiplyScalar(0.12 + 0.88 * day); U.zenith.value.lerp(T, grey); U.horizon.value.lerp(T, grey);
  U.cloudCol.value.setRGB(1, 1, 1).lerp(T.setRGB(1.0, 0.66, 0.5, THREE.SRGBColorSpace), warm * 0.8).multiplyScalar((0.1 + 0.95 * day) * (0.45 + 0.55 * dull));
  const flash = realNow < flashUntil && !calm; if (flash) { U.zenith.value.lerp(T.setRGB(1, 1, 1), 0.55); U.horizon.value.lerp(T, 0.55); }
  hemi.intensity = (0.62 + 1.0 * day) * (0.5 + 0.5 * dull) + (flash ? 3 : 0); hemi.color.setRGB(0.74, 0.86, 1.0).lerp(T.setRGB(1.0, 0.78, 0.66), warm * 0.45).lerp(T.setRGB(0.3, 0.42, 0.85), nightF); hemi.groundColor.setRGB(0.2 + 0.18 * day, 0.24 + 0.2 * day, 0.16 + 0.1 * day);
  renderer.toneMappingExposure = 1 + 0.45 * nightF;   // eyes adjust to the dark: the night is dim, not black
  const key = day > 0.03; U.sunDir.value.set(key ? sunAt.x : -0.42, key ? sunAt.y : 0.85, key ? sunAt.z : 0.3).normalize();
  U.sunCol.value.copy(key ? sun.color : moon.color).multiplyScalar((key ? sun.intensity : moon.intensity) / Math.PI); U.ambCol.value.copy(hemi.color).multiplyScalar(hemi.intensity / Math.PI * 0.8);
  const sk = skyDome.material.uniforms; sk.uSunDir.value.set(sunAt.x, sunAt.y, sunAt.z); sk.uSunGlow.value.copy(sun.color).multiplyScalar(day * dull * dull * (grey > 0.5 ? 0.2 : 1));
  const thick = weather === "fog" ? 0.28 : weather === "storm" ? 0.55 : weather === "rain" ? 0.8 : 1; scene.fog.color.copy(U.horizon.value); scene.fog.near = camDist * 1.15 * thick; scene.fog.far = (camDist * 5.5 + 240) * thick;
  // lights that show after dark, the rain, the rainbow
  glowMat.opacity = Math.min(0.9, nightF + (simTime < sporeUntil ? 0.8 : 0)) * (0.75 + 0.25 * Math.sin(vt * 2)); glowMat.size = 1.3 + camDist * 0.02;
  T2.copy(U.ambCol.value).add(U.sunCol.value);   // how bright a small thing in the open is right now
  rainLines.visible = U.wet.value > 0.03; if (rainLines.visible) { const ru = rainLines.material.uniforms; ru.uBox.value = Math.max(40, camDist * 2.2); ru.uFall.value = weather === "storm" ? 1.7 : 1.1; ru.uLight.value.setRGB(0.62, 0.74, 0.86).multiply(T2).multiplyScalar(1.1 * U.wet.value); }
  if (wetNow && gfx > 0 && camDist < 60) for (let n = 0; n < 3; n++) { const x = tgtX + (Math.random() - 0.5) * camDist * 1.6, z = tgtZ + (Math.random() - 0.5) * camDist * 1.6; addPuff(x, Math.max(groundY(x, z), wetTop(x, z)) + 0.03, z, 0, 0.5, 0, 0.09, 0.3, 1); }
  const bow = vt < rainbowUntil && !calm ? Math.sin((1 - (rainbowUntil - vt) / 50) * 3.1416) * day : 0; rainbow.visible = bow > 0.01; rainbow.material.uniforms.uAmt.value = bow;
  const px = H * DPR / (2 * Math.tan(camera.fov * 0.5 * Math.PI / 180)), close = camDist < 95 && gfx > 0 ? 1 : 0;
  for (const k of air) { k.mat.uniforms.uPx.value = px; k.mat.uniforms.uShow.value = close; k.mat.uniforms.uLight.value.copy(T2); k.pts.visible = close > 0; }
  puffPts.material.uniforms.uPx.value = px; puffPts.material.uniforms.uLight.value.copy(T2); updatePuffs(real);
}

// ---------- finishing: glow round bright things and a darker frame edge, at high detail only ----------
let composer = null, POST = null;
const GRADE = { uniforms: { tDiffuse: { value: null } }, vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
  fragmentShader: "uniform sampler2D tDiffuse; varying vec2 vUv; void main() { vec4 c = texture2D(tDiffuse, vUv); float l = dot(c.rgb, vec3(0.299, 0.587, 0.114)); c.rgb = mix(vec3(l), c.rgb, 1.0); c.rgb *= 1.0 - 0.3 * smoothstep(0.38, 1.0, length(vUv - 0.5) * 1.3); gl_FragColor = c; }" };
async function loadPost() { // the passes come from Three.js's add-ons; without them the picture is simply drawn directly
  if (Q.get("post") === "0") return;
  try { const m = await Promise.all(["EffectComposer", "RenderPass", "UnrealBloomPass", "OutputPass", "ShaderPass"].map(n => import("three/addons/postprocessing/" + n + ".js"))); POST = Object.assign({}, ...m); } catch (err) { console.warn("The finishing passes could not be loaded; drawing without them.", err); }
}
function buildPost() {
  if (!POST) return;
  composer = new POST.EffectComposer(renderer, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 }));
  composer.addPass(new POST.RenderPass(scene, camera)); composer.addPass(new POST.UnrealBloomPass(new THREE.Vector2(4, 4), 0.3, 0.55, 1.0)); composer.addPass(new POST.OutputPass()); composer.addPass(new POST.ShaderPass(GRADE));
}
function drawScene() { if (composer && gfx === 2) composer.render(); else renderer.render(scene, camera); }
