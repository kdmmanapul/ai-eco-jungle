import type { WeatherId } from "@ecofight/shared";
import * as THREE from "three";
import { C } from "./model-shapes";
import { mulberry32 } from "./noise";
import { CLOUD_GLSL, cloudUniforms } from "./shader";
import type { Stage } from "./stage";

// The sky and everything in the air. Sun, moon and sky colour by the hour; clouds whose shadows cross the ground; rain
// and the rainbow after it; fireflies, butterflies, drifting pollen and falling leaves; dust and splashes.
// All of it is decoration made on this screen. What the hour and the weather ARE comes from the server.
// Ported from assets/world-demo/sky3d.js.

// ---------- the sky: a dome that is always round the camera ----------
const SKY_VERT =
  "varying vec3 vDir; void main() { vDir = position; vec4 p = projectionMatrix * viewMatrix * vec4(position * 400.0 + cameraPosition, 1.0); gl_Position = p.xyww; }";
const SKY_FRAG = `uniform vec3 uZenith; uniform vec3 uHorizon; uniform vec3 uSunDir; uniform vec3 uSunGlow; uniform vec3 uMoonDir; uniform vec3 uCloudCol; uniform float uNight; uniform float uTime;
varying vec3 vDir;
${CLOUD_GLSL}void main() {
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
  vec4 mv = viewMatrix * vec4(xz.x, gr.r + up, xz.y, 1.0);                                // gr.r is the height of the ground there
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

// ---------- dust, splashes and sparks: short-lived puffs thrown up by what happens ----------
const PUFFS = 900;
const PUFF_VERT = `attribute vec4 aLook; uniform float uPx; uniform vec3 uLight; varying vec4 vCol;
void main() { vec3 c = aLook.z < 0.5 ? vec3(0.62, 0.52, 0.38) : aLook.z < 1.5 ? vec3(0.86, 0.93, 0.95) : aLook.z < 2.5 ? vec3(1.0, 0.72, 0.25) * 2.5 : vec3(0.25, 0.5, 0.2);
  vCol = vec4(c * (aLook.z > 1.5 && aLook.z < 2.5 ? vec3(1.0) : uLight), aLook.y); vec4 mv = viewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = aLook.x * uPx / max(0.5, -mv.z); }`;
const PUFF_FRAG = `varying vec4 vCol;
void main() { float a = max(0.0, 1.0 - length(gl_PointCoord * 2.0 - 1.0)); a = a * a * vCol.a; if (a < 0.02) discard; gl_FragColor = vec4(vCol.rgb, a);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`;

/** Hour, then the sun's colour (0-255) at that hour. */
const SUN_BY_HOUR: readonly (readonly [number, number, number, number])[] = [
  [0, 112, 128, 190],
  [4.6, 112, 128, 190],
  [5.6, 196, 150, 172],
  [6.6, 255, 212, 184],
  [8, 255, 250, 240],
  [16.2, 255, 250, 240],
  [17.6, 255, 214, 158],
  [18.7, 246, 160, 118],
  [19.6, 150, 124, 176],
  [20.6, 112, 128, 190],
  [24, 112, 128, 190],
];

/** What a puff is made of. */
export const PUFF = { dust: 0, water: 1, spark: 2, leaf: 3 } as const;

export interface Sky {
  /** Sets the light, the sky and everything in the air for this frame. `spore` makes the mushrooms glow by day. */
  update(weather: WeatherId, hour: number, spore: boolean): void;
  addPuff(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    size: number,
    life: number,
    kind: number,
  ): void;
  /** A ring of puffs from a point on the ground or the water. */
  burst(x: number, z: number, kind: number, count: number, power: number): void;
  /** Lightning lights the whole sky for a moment. */
  flash(): void;
  startRainbow(seconds?: number): void;
  /** 0 by day, 1 at night. */
  night(): number;
}

export function buildSky(stage: Stage, glowPoints: readonly number[]): Sky {
  const { scene, u, view, heights, renderer, camera } = stage;
  const sunAt = { x: 0.4, y: 0.8, z: 0.4 };
  let nightF = 0;
  let wasWet = false;
  let knewWet = false;
  let rainbowUntil = -1;
  let rainbowSpan = 50;
  let flashUntil = 0;
  const T = new THREE.Color();
  const T2 = new THREE.Color();

  const hemi = new THREE.HemisphereLight(0xffffff, 0x556644, 1.2);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.05;
  scene.add(sun);
  scene.add(sun.target);
  const moon = new THREE.DirectionalLight(0x8fa8ff, 0);
  scene.add(moon);
  scene.add(moon.target);
  const fog = new THREE.Fog(0xffffff, 60, 400);
  scene.fog = fog;

  const skyUniforms = {
    ...cloudUniforms(u),
    uZenith: u.zenith,
    uHorizon: u.horizon,
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunGlow: { value: new THREE.Color() },
    uMoonDir: { value: new THREE.Vector3(-0.42, 0.85, 0.3).normalize() },
    uCloudCol: u.cloudCol,
    uNight: u.night,
    uTime: u.time,
  };
  const skyDome = new THREE.Mesh(
    new THREE.SphereGeometry(1, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      uniforms: skyUniforms,
    }),
  );
  skyDome.frustumCulled = false;
  skyDome.renderOrder = -10;
  scene.add(skyDome);

  const bowUniforms = { uAxis: { value: new THREE.Vector3(0, -1, 0) }, uAmt: { value: 0 } };
  const rainbow = new THREE.Mesh(
    new THREE.SphereGeometry(1, 48, 24),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      transparent: true,
      blending: THREE.AdditiveBlending,
      vertexShader: SKY_VERT,
      fragmentShader: BOW_FRAG,
      uniforms: bowUniforms,
    }),
  );
  rainbow.frustumCulled = false;
  rainbow.renderOrder = 20;
  rainbow.visible = false;
  scene.add(rainbow);

  // glowing mushrooms and the glow pool: points of light that only show after dark
  const dot = document.createElement("canvas");
  dot.width = dot.height = 64;
  const dg = dot.getContext("2d");
  if (dg) {
    const gr = dg.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, "rgba(255,255,255,1)");
    gr.addColorStop(0.35, "rgba(255,255,255,.55)");
    gr.addColorStop(1, "rgba(255,255,255,0)");
    dg.fillStyle = gr;
    dg.fillRect(0, 0, 64, 64);
  }
  const glowGeo = new THREE.BufferGeometry();
  glowGeo.setAttribute("position", new THREE.Float32BufferAttribute(glowPoints, 3));
  const glowMat = new THREE.PointsMaterial({
    color: new THREE.Color(C.glow400).multiplyScalar(2.6),
    map: new THREE.CanvasTexture(dot),
    size: 1.5,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const glow = new THREE.Points(glowGeo, glowMat);
  glow.frustumCulled = false;
  scene.add(glow);

  // rain: short streaks that fall through a box round the camera's subject
  const RAIN = 3200;
  const rainSeed = new Float32Array(RAIN * 6);
  const rainEnd = new Float32Array(RAIN * 2);
  const rr = mulberry32(8123);
  for (let k = 0; k < RAIN; k++) {
    const a = rr();
    const b = rr();
    const c = rr();
    rainSeed.set([a, b, c, a, b, c], k * 6);
    rainEnd[k * 2 + 1] = 1;
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute("position", new THREE.BufferAttribute(rainSeed, 3));
  rainGeo.setAttribute("aEnd", new THREE.BufferAttribute(rainEnd, 1));
  const rainUniforms = {
    uTgt: u.tgt,
    uTime: u.time,
    uBox: { value: 60 },
    uFall: { value: 1 },
    uLight: { value: new THREE.Color() },
  };
  const rainLines = new THREE.LineSegments(
    rainGeo,
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: rainUniforms,
      vertexShader:
        "attribute float aEnd; uniform vec3 uTgt; uniform float uTime; uniform float uBox; uniform float uFall; void main() { vec3 s = position; float y = fract(s.y - uTime * uFall * (0.8 + 0.4 * s.x)); vec2 xz = s.xz * uBox; xz += floor((uTgt.xz - xz) / uBox + 0.5) * uBox; float h = y * 26.0 + aEnd * (0.5 + uFall * 0.45); gl_Position = projectionMatrix * viewMatrix * vec4(xz.x + h * 0.16 * uFall, uTgt.y - 2.0 + h, xz.y + h * 0.07 * uFall, 1.0); }",
      fragmentShader:
        "uniform vec3 uLight; void main() { gl_FragColor = vec4(uLight, 0.34);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}",
    }),
  );
  rainLines.frustumCulled = false;
  rainLines.visible = false;
  rainLines.renderOrder = 6;
  scene.add(rainLines);

  // the four kinds of thing in the air
  const air: { points: THREE.Points; px: { value: number }; show: { value: number }; light: { value: THREE.Color } }[] =
    [];
  const airKind = (kind: number, count: number, box: number, glowing: boolean) => {
    const r = mulberry32(4001 + kind * 13);
    const seed = new Float32Array(count * 4);
    for (let i = 0; i < seed.length; i++) seed[i] = r();
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 4));
    const px = { value: 800 };
    const show = { value: 1 };
    const light = { value: new THREE.Color() };
    const mat = new THREE.ShaderMaterial({
      defines: { KIND: kind },
      vertexShader: AIR_VERT,
      fragmentShader: AIR_FRAG,
      transparent: true,
      depthWrite: false,
      blending: glowing ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: {
        uGround: u.ground,
        uTgt: u.tgt,
        uLight: light,
        uTime: u.time,
        uBox: { value: box },
        uMapN: u.mapN,
        uPx: px,
        uNight: u.night,
        uWind: u.wind,
        uWet: u.wet,
        uShow: show,
      },
    });
    const points = new THREE.Points(g, mat);
    points.frustumCulled = false;
    points.renderOrder = 5;
    scene.add(points);
    air.push({ points, px, show, light });
  };
  airKind(0, 420, 46, true);
  airKind(1, 700, 40, false);
  airKind(2, 170, 44, false);
  airKind(3, 110, 52, false);

  const puffPos = new Float32Array(PUFFS * 3);
  const puffVel = new Float32Array(PUFFS * 3);
  const puffLook = new Float32Array(PUFFS * 4);
  const puffLife = new Float32Array(PUFFS);
  const puffSpan = new Float32Array(PUFFS);
  const puffSize = new Float32Array(PUFFS);
  let puffNext = 0;
  const puffGeo = new THREE.BufferGeometry();
  const puffPosAttr = new THREE.BufferAttribute(puffPos, 3);
  const puffLookAttr = new THREE.BufferAttribute(puffLook, 4);
  puffGeo.setAttribute("position", puffPosAttr);
  puffGeo.setAttribute("aLook", puffLookAttr);
  const puffUniforms = { uPx: { value: 800 }, uLight: { value: new THREE.Color() } };
  const puffPoints = new THREE.Points(
    puffGeo,
    new THREE.ShaderMaterial({
      vertexShader: PUFF_VERT,
      fragmentShader: PUFF_FRAG,
      transparent: true,
      depthWrite: false,
      uniforms: puffUniforms,
    }),
  );
  puffPoints.frustumCulled = false;
  puffPoints.renderOrder = 7;
  scene.add(puffPoints);

  function addPuff(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    size: number,
    life: number,
    kind: number,
  ): void {
    const k = puffNext;
    puffNext = (puffNext + 1) % PUFFS;
    puffPos[k * 3] = x;
    puffPos[k * 3 + 1] = y;
    puffPos[k * 3 + 2] = z;
    puffVel[k * 3] = vx;
    puffVel[k * 3 + 1] = vy;
    puffVel[k * 3 + 2] = vz;
    puffSize[k] = size;
    puffLife[k] = life;
    puffSpan[k] = life;
    puffLook[k * 4 + 2] = kind;
  }

  function updatePuffs(real: number): void {
    for (let k = 0; k < PUFFS; k++) {
      let life = puffLife[k] ?? 0;
      if (life <= 0) continue;
      life -= real;
      puffLife[k] = life;
      const kind = puffLook[k * 4 + 2] ?? 0;
      const age = 1 - Math.max(0, life) / (puffSpan[k] || 1);
      let vx = puffVel[k * 3] ?? 0;
      let vy = puffVel[k * 3 + 1] ?? 0;
      let vz = puffVel[k * 3 + 2] ?? 0;
      if (kind === PUFF.water || kind === PUFF.spark) vy -= 5.5 * real;
      else {
        const drag = Math.max(0, 1 - 2.4 * real);
        vx *= drag;
        vy *= drag;
        vz *= drag;
      }
      puffVel[k * 3] = vx;
      puffVel[k * 3 + 1] = vy;
      puffVel[k * 3 + 2] = vz;
      puffPos[k * 3] = (puffPos[k * 3] ?? 0) + vx * real;
      puffPos[k * 3 + 1] = (puffPos[k * 3 + 1] ?? 0) + vy * real;
      puffPos[k * 3 + 2] = (puffPos[k * 3 + 2] ?? 0) + vz * real;
      puffLook[k * 4] = life <= 0 ? 0 : (puffSize[k] ?? 0) * (kind === PUFF.dust ? 1 + age * 2.2 : 1);
      puffLook[k * 4 + 1] = (kind === PUFF.dust ? 0.42 : 0.9) * (1 - age) * Math.min(1, age * 8);
    }
    puffPosAttr.needsUpdate = true;
    puffLookAttr.needsUpdate = true;
  }

  function startRainbow(seconds = 50): void {
    const down = Math.min(1.45, view.pitch + 0.52);
    const c = Math.cos(down);
    rainbowSpan = seconds;
    rainbowUntil = view.vt + seconds;
    bowUniforms.uAxis.value.set(-Math.sin(view.yaw) * c, -Math.sin(down), -Math.cos(view.yaw) * c);
  }

  return {
    addPuff,
    startRainbow,
    night: () => nightF,
    flash() {
      if (!view.calm) flashUntil = view.now + 160;
    },
    burst(x, z, kind, count, power) {
      if (view.detail === 0) return;
      const y = heights.standY(x, z) + 0.08;
      for (let k = 0; k < count; k++) {
        // which way each puff flies is decoration: every browser throws its own
        const a = Math.random() * 6.283;
        const s = (0.4 + Math.random() * 0.9) * power;
        addPuff(
          x + Math.cos(a) * 0.1,
          y,
          z + Math.sin(a) * 0.1,
          Math.cos(a) * s,
          (kind === PUFF.water ? 1.6 : 0.5) * power * (0.5 + Math.random()),
          Math.sin(a) * s,
          kind === PUFF.water ? 0.07 : kind === PUFF.spark ? 0.09 : 0.22,
          kind === PUFF.water ? 0.6 : 0.9 + Math.random() * 0.5,
          kind,
        );
      }
    },
    update(weather, h, spore) {
      const { real, vt, dist, tgtX, tgtY, tgtZ, detail } = view;
      let k = 0;
      while (k < SUN_BY_HOUR.length - 2 && h >= (SUN_BY_HOUR[k + 1]?.[0] ?? 24)) k++;
      const a = SUN_BY_HOUR[k] ?? [0, 255, 255, 255];
      const b = SUN_BY_HOUR[k + 1] ?? a;
      const mix = b[0] > a[0] ? (h - a[0]) / (b[0] - a[0]) : 0;
      nightF = h >= 20.6 || h < 4.6 ? 1 : h >= 18.7 ? (h - 18.7) / 1.9 : h < 6.6 ? 1 - (h - 4.6) / 2 : 0;
      const wetNow = weather === "rain" || weather === "storm";
      if (!knewWet) {
        knewWet = true;
        wasWet = wetNow;
      } else if (wetNow !== wasWet) {
        if (!wetNow && nightF < 0.4) startRainbow();
        wasWet = wetNow;
      }
      const dull = weather === "storm" ? 0.36 : weather === "rain" ? 0.66 : weather === "fog" ? 0.85 : 1;
      const day = 1 - nightF;
      const d = Math.min(1, Math.max(0, (h - 5.6) / 14));
      const alt = Math.max(0.12, Math.sin(d * Math.PI));
      const az = Math.PI * (1 - d) + 0.6;
      const ease = Math.min(1, real * 0.6);
      u.time.value = vt;
      u.night.value = nightF;
      u.wind.value += ((weather === "storm" ? 3.2 : weather === "rain" ? 1.8 : 1) - u.wind.value) * ease;
      u.wet.value += ((wetNow ? 1 : 0) - u.wet.value) * ease;
      // Clouds and gusts drift with the jungle's own clock, so every spectator has the same shadows; bad weather closes the
      // sky in. The offsets are wrapped where the pattern repeats, so they stay small however long the season has run.
      const jt = view.jungleTime;
      u.cloudOff.value.set((jt * 0.0042) % 100, (jt * 0.0023) % 100);
      u.gustOff.value.set((jt * 0.031) % 1, (jt * 0.017) % 1);
      const cover =
        weather === "storm"
          ? 0.2
          : weather === "rain"
            ? 0.3
            : weather === "fog"
              ? 0.36
              : weather === "drought"
                ? 0.68
                : 0.55;
      u.cover.value += (cover - u.cover.value) * ease;
      u.cloudAmt.value = (wetNow ? 0.3 : 0.5) * (0.35 + 0.65 * day);
      // the sun: warm and low at the ends of the day; its light is what casts the shadows
      const sx = Math.cos(az) * (1.1 - alt * 0.6);
      const sy = 0.4 + alt;
      const sz = Math.sin(az) * (1.1 - alt * 0.6);
      const sl = Math.hypot(sx, sy, sz);
      sunAt.x = sx / sl;
      sunAt.y = sy / sl;
      sunAt.z = sz / sl;
      sun.color.setRGB(
        (a[1] + (b[1] - a[1]) * mix) / 255,
        (a[2] + (b[2] - a[2]) * mix) / 255,
        (a[3] + (b[3] - a[3]) * mix) / 255,
        THREE.SRGBColorSpace,
      );
      sun.intensity = 4.4 * day * dull * (0.4 + 0.6 * alt);
      sun.target.position.set(tgtX, tgtY, tgtZ);
      sun.position.set(tgtX + sunAt.x * 200, tgtY + sunAt.y * 200, tgtZ + sunAt.z * 200);
      const S = Math.min(150, Math.max(26, dist * 1.15));
      const sc = sun.shadow.camera;
      sc.left = -S;
      sc.right = S;
      sc.top = S;
      sc.bottom = -S;
      sc.near = 10;
      sc.far = 520;
      sc.updateProjectionMatrix();
      sun.castShadow = detail === 2 && day > 0.2;
      moon.intensity = 0.95 * nightF * dull;
      moon.target.position.set(tgtX, tgtY, tgtZ);
      moon.position.set(tgtX - 84, tgtY + 170, tgtZ + 60);
      // the sky: blue by day, warm at its ends, deep at night, grey in bad weather. The far ground fades into the colour at the horizon.
      const warm = Math.max(0, 1 - Math.abs(h - 18.5) / 1.7, 1 - Math.abs(h - 6.1) / 1.4);
      const grey = Math.min(1, (1 - dull) * 1.5 + (weather === "fog" ? 0.55 : 0));
      u.zenith.value
        .setRGB(0.2, 0.44, 0.86, THREE.SRGBColorSpace)
        .lerp(T.setRGB(0.3, 0.33, 0.62, THREE.SRGBColorSpace), warm * 0.8)
        .multiplyScalar(0.06 + 0.94 * day)
        .lerp(T.setRGB(0.012, 0.022, 0.07), nightF * 0.9);
      u.horizon.value
        .setRGB(0.68, 0.84, 0.94, THREE.SRGBColorSpace)
        .lerp(T.setRGB(1.0, 0.62, 0.36, THREE.SRGBColorSpace), warm * 0.85)
        .multiplyScalar(0.08 + 0.92 * day)
        .lerp(T.setRGB(0.03, 0.05, 0.12), nightF * 0.9);
      T.setRGB(0.56, 0.6, 0.64, THREE.SRGBColorSpace).multiplyScalar(0.12 + 0.88 * day);
      u.zenith.value.lerp(T, grey);
      u.horizon.value.lerp(T, grey);
      u.cloudCol.value
        .setRGB(1, 1, 1)
        .lerp(T.setRGB(1.0, 0.66, 0.5, THREE.SRGBColorSpace), warm * 0.8)
        .multiplyScalar((0.1 + 0.95 * day) * (0.45 + 0.55 * dull));
      const flashing = view.now < flashUntil && !view.calm;
      if (flashing) {
        u.zenith.value.lerp(T.setRGB(1, 1, 1), 0.55);
        u.horizon.value.lerp(T, 0.55);
      }
      hemi.intensity = (0.62 + 1.0 * day) * (0.5 + 0.5 * dull) + (flashing ? 3 : 0);
      hemi.color
        .setRGB(0.74, 0.86, 1.0)
        .lerp(T.setRGB(1.0, 0.78, 0.66), warm * 0.45)
        .lerp(T.setRGB(0.3, 0.42, 0.85), nightF);
      hemi.groundColor.setRGB(0.2 + 0.18 * day, 0.24 + 0.2 * day, 0.16 + 0.1 * day);
      // eyes adjust to the dark: the night is dim, not black
      renderer.toneMappingExposure = 1 + 0.45 * nightF;
      const key = day > 0.03;
      u.sunDir.value.set(key ? sunAt.x : -0.42, key ? sunAt.y : 0.85, key ? sunAt.z : 0.3).normalize();
      u.sunCol.value
        .copy(key ? sun.color : moon.color)
        .multiplyScalar((key ? sun.intensity : moon.intensity) / Math.PI);
      u.ambCol.value.copy(hemi.color).multiplyScalar((hemi.intensity / Math.PI) * 0.8);
      skyUniforms.uSunDir.value.set(sunAt.x, sunAt.y, sunAt.z);
      skyUniforms.uSunGlow.value.copy(sun.color).multiplyScalar(day * dull * dull * (grey > 0.5 ? 0.2 : 1));
      const thick = weather === "fog" ? 0.28 : weather === "storm" ? 0.55 : weather === "rain" ? 0.8 : 1;
      fog.color.copy(u.horizon.value);
      fog.near = dist * 1.15 * thick;
      fog.far = (dist * 5.5 + 240) * thick;
      // lights that show after dark, the rain, the rainbow
      glowMat.opacity = Math.min(0.9, nightF + (spore ? 0.8 : 0)) * (0.75 + 0.25 * Math.sin(vt * 2));
      glowMat.size = 1.3 + dist * 0.02;
      // how bright a small thing in the open is right now
      T2.copy(u.ambCol.value).add(u.sunCol.value);
      rainLines.visible = u.wet.value > 0.03;
      if (rainLines.visible) {
        rainUniforms.uBox.value = Math.max(40, dist * 2.2);
        rainUniforms.uFall.value = weather === "storm" ? 1.7 : 1.1;
        rainUniforms.uLight.value
          .setRGB(0.62, 0.74, 0.86)
          .multiply(T2)
          .multiplyScalar(1.1 * u.wet.value);
      }
      if (wetNow && detail > 0 && dist < 60) {
        // raindrops landing: where each one falls is decoration
        for (let n = 0; n < 3; n++) {
          const x = tgtX + (Math.random() - 0.5) * dist * 1.6;
          const z = tgtZ + (Math.random() - 0.5) * dist * 1.6;
          addPuff(x, heights.standY(x, z) + 0.03, z, 0, 0.5, 0, 0.09, 0.3, PUFF.water);
        }
      }
      const bow =
        vt < rainbowUntil && !view.calm ? Math.sin((1 - (rainbowUntil - vt) / rainbowSpan) * Math.PI) * day : 0;
      rainbow.visible = bow > 0.01;
      bowUniforms.uAmt.value = bow;
      const px = (view.height * view.dpr) / (2 * Math.tan((camera.fov * 0.5 * Math.PI) / 180));
      const close = dist < 95 && detail > 0 ? 1 : 0;
      for (const kind of air) {
        kind.px.value = px;
        kind.show.value = close;
        kind.light.value.copy(T2);
        kind.points.visible = close > 0;
      }
      puffUniforms.uPx.value = px;
      puffUniforms.uLight.value.copy(T2);
      updatePuffs(real);
    },
  };
}
