"use strict";
// ---------------------------------------------------------------------------
// EcoFight world demo: everything the eye sees.
// Loaded by world-demo.html after the simulation code and before start().
// Nothing in this file changes what the animals do; it only draws them, so
// Math.random is fine here. The sections, in order:
//   extra art · scenery setup · light · sprites and tiles · particles and
//   ambient life · the frame · overlays · drama (slow motion, inset view)
// ---------------------------------------------------------------------------

// ---------- extra art: optional, the page still runs if a file is missing ----------
function defOptional(key, dir, w, h, gx, gy) { defSprite(key, dir, w, h, gx, gy); SPRITES[key].optional = true; }
const TILE_VARIANTS = { "grass": ["grass-2", "grass-3"], "jungle-floor": ["jungle-floor-2", "jungle-floor-3"], "mud": ["mud-2"], "rock": ["rock-2"], "swamp": ["swamp-2"], "water": ["water-2"] };
for (const k in TILE_VARIANTS) TILE_VARIANTS[k].forEach(v => defOptional(v, "tiles", 128, 96, 64, 0));
// decor per terrain: [cumulative chance out of 1000, id]; the sprite is filled in once the art has loaded
const DECOR_TABLE = [
  [[70, "fern"], [100, "flowers-ember"], [120, "flowers-bone"], [135, "mossy-stone"], [150, "fallen-log"], [160, "tree-stump"], [180, "pebbles"]],       // jungle floor
  [[110, "tall-grass"], [160, "flowers-amber"], [200, "flowers-bone"], [220, "flowers-ember"], [240, "pebbles"], [246, "termite-mound"]],             // grass
  [[45, "lily-pad"]],                                                                                                                                  // water
  [[50, "pebbles"], [110, "reeds"], [130, "driftwood"], [140, "bones"]],                                                                              // mud
  [[70, "pebbles"], [110, "mossy-stone"], [130, "bones"]],                                                                                            // rock
  [[100, "reeds"], [150, "fern"], [170, "mossy-stone"], [190, "driftwood"]],                                                                          // swamp
];
const DECOR_SWAY = { "fern": 0.03, "tall-grass": 0.07, "reeds": 0.06, "flowers-amber": 0.04, "flowers-bone": 0.04, "flowers-ember": 0.04 };
DECOR_TABLE.forEach(tb => tb.forEach(e => { if (!SPRITES[e[1]]) defOptional(e[1], "decor", 64, 64, 32, 56); }));
// landmark names are in documentation/canon.md section 2; "on" is the ground each one prefers
const LANDMARK_TYPES = [
  { type: "old-kapok", names: ["Old Kapok"], on: [T_JUNGLE, T_GRASS], glow: 0.5 },
  { type: "skull-rock", names: ["Skull Rock", "Grin Rock", "Hollow Eyes"], on: [T_ROCK, T_JUNGLE] },
  { type: "sunken-ruins", names: ["Sunken Ruins", "The Lost Steps", "Moss Temple"], on: [T_JUNGLE, T_SWAMP] },
  { type: "stone-idol", names: ["Stone Idol", "The Watcher", "Old Stoneface"], on: [T_GRASS, T_JUNGLE] },
  { type: "hollow-log", names: ["Hollow Log", "The Long Bridge", "Fallen Giant"], on: [T_JUNGLE] },
  { type: "elder-bones", names: ["Elder Bones", "The Ribcage", "Whitecage"], on: [T_GRASS, T_ROCK, T_MUD] },
  { type: "vine-arch", names: ["Vine Arch", "The Green Gate", "Needle's Eye"], on: [T_ROCK, T_JUNGLE] },
  { type: "glow-pool", names: ["Glow Pool", "Lantern Spring", "The Teal Well"], on: [T_SWAMP, T_JUNGLE], glow: 1 },
];
LANDMARK_TYPES.forEach(t => defOptional(t.type, "landmarks", 256, 288, 128, 248));
for (const s of SPEC) { if (s.colony) continue; (s.flies ? ["fly-up", "fly-down", "sleep"] : ["step", "sleep", "eat"]).forEach(p => defOptional(s.key + "-" + p, "fauna", s.sprite.w, s.sprite.h, s.sprite.gx, s.sprite.gy)); }
// where the eyes are in the base art, for the night-time eye shine
const EYES = { jaguar: [[72.5, 55], [80, 54.5]], python: [[72, 33.5]], crocodile: [[66, 58.6]] };

// ---------- scenery setup ----------
const tileSprites = [];            // per terrain: the base sprite (twice, so it stays the most common) and its variants
const landmarks = [];              // { type, name, x, y, sprite, glow }
const PRI = [4, 5, 0, 1, 3, 2];   // which ground spills over which at a border, by terrain id: grass over jungle floor over rock over swamp over mud
const EDGE_P = [[64, 0, 128, 32], [128, 32, 64, 64], [64, 64, 0, 32], [0, 32, 64, 0]];   // the diamond's edges: north-east, south-east, south-west, north-west
const EDGE_N = [[0, -1], [1, 0], [0, 1], [-1, 0]];                                      // the neighbor (column, row) across each edge
const EDGE = { spill: [], foam: [], sand: [], wet: [], shade: [], rim: [] };
let cloudCv = null, fogCv = null; const glowCv = {};

function initScene() {
  for (let t = 0; t < 6; t++) { const base = SPRITES[TILE_KEYS[t]], arr = [base, base]; (TILE_VARIANTS[TILE_KEYS[t]] || []).forEach(k => { if (SPRITES[k]) arr.push(SPRITES[k]); }); tileSprites[t] = arr.length > 2 ? arr : [base]; }
  for (const s of SPEC) { const g = n => SPRITES[s.key + "-" + n] || null; s.pose = { step: g("step"), sleep: g("sleep"), eat: g("eat"), flyUp: g("fly-up"), flyDown: g("fly-down") }; s.eyes = EYES[s.key] || null; }
  DECOR_TABLE.forEach(tb => tb.forEach(e => { e[2] = SPRITES[e[1]] || null; e[3] = DECOR_SWAY[e[1]] || 0; }));
  placeLandmarks(); buildEdges(); buildClouds(); buildGlows(); buildPlaces();
}
function placeLandmarks() {
  const R = mulberry32(SEED ^ 0x51f15e), gap = Math.max(14, N / 16), edge = Math.min(16, N / 8);
  const fits = (x, y, on) => {
    const c = x | 0, r = y | 0, i = r * N + c; if (on.indexOf(terrain[i]) < 0 || waterDist[i] < 3) return false;
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) { const j = i + dr * N + dc; if (terrain[j] === T_WATER || level[j] !== level[i]) return false; }   // flat, dry footing
    for (const m of landmarks) if (Math.hypot(m.x - x, m.y - y) < gap) return false;
    return true;
  };
  for (const t of LANDMARK_TYPES) {
    if (!SPRITES[t.type]) continue; const count = t.type === "old-kapok" ? 1 : Math.max(1, Math.min(3, Math.round(N / 420)));
    for (let k = 0; k < count; k++) for (let tries = 0; tries < 800; tries++) {
      const span = t.type === "old-kapok" ? Math.min(1, 0.12 + tries / 300) : 1;                    // Old Kapok stands as near the middle as the ground allows
      const x = N / 2 + (R() - 0.5) * (N - 2 * edge) * span, y = N / 2 + (R() - 0.5) * (N - 2 * edge) * span; if (!fits(x, y, t.on)) continue;
      const c = x | 0, r = y | 0; landmarks.push({ type: t.type, name: t.names[k % t.names.length], x: c + 0.5, y: r + 0.5, sprite: SPRITES[t.type], glow: t.glow || 0 });
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) clearTile[(r + dr) * N + c + dc] = 1;                                              // nothing grows through a landmark
      break;
    }
  }
}
function buildPlaces() {
  const box = $("placesbody"); $("plsub").textContent = landmarks.length ? landmarks.length + " landmarks" : "";
  for (const m of landmarks) { const b = document.createElement("button"); b.textContent = m.name; b.onclick = () => { manual(); if (zoom < 0.55) zoom = 0.75; centerOn(m.x, m.y); }; box.appendChild(b); }
}
function edgeCanvas(drawFn) { // a 2x picture of one tile top, clipped to the diamond
  const cv = document.createElement("canvas"); cv.width = 256; cv.height = 128; const g = cv.getContext("2d"); g.scale(2, 2);
  g.beginPath(); g.moveTo(64, 0); g.lineTo(128, 32); g.lineTo(64, 64); g.lineTo(0, 32); g.closePath(); g.clip(); drawFn(g); return cv;
}
function edgeGeom(e) { const p = EDGE_P[e], ex = p[2] - p[0], ey = p[3] - p[1], len = Math.hypot(ex, ey); let nx = -ey / len, ny = ex / len; if ((64 - (p[0] + p[2]) / 2) * nx + (32 - (p[1] + p[3]) / 2) * ny < 0) { nx = -nx; ny = -ny; } return [p[0], p[1], ex, ey, nx, ny]; }
// depth of the strip at a point along the edge: the same at both ends, so strips on neighboring tiles meet
const wob = (u, v, d0, amp) => d0 + amp * Math.sin(u * 6.283 * (v ? 3 : 2) + (v ? 1.3 : 0)) * Math.sin(u * 3.1416);
function bandPath(g, e, v, d0, amp) { const q = edgeGeom(e); g.beginPath(); g.moveTo(q[0], q[1]); g.lineTo(q[0] + q[2], q[1] + q[3]); for (let i = 16; i >= 0; i--) { const u = i / 16, d = wob(u, v, d0, amp); g.lineTo(q[0] + q[2] * u + q[4] * d, q[1] + q[3] * u + q[5] * d); } g.closePath(); }
function innerLine(g, e, v, d0, amp) { const q = edgeGeom(e); g.beginPath(); for (let i = 0; i <= 16; i++) { const u = i / 16, d = wob(u, v, d0, amp), x = q[0] + q[2] * u + q[4] * d, y = q[1] + q[3] * u + q[5] * d; if (i) g.lineTo(x, y); else g.moveTo(x, y); } }
function buildEdges() {
  for (let t = 0; t < 6; t++) { EDGE.spill[t] = []; for (let e = 0; e < 4; e++) { EDGE.spill[t][e] = []; for (let v = 0; v < 2; v++) EDGE.spill[t][e][v] = edgeCanvas(g => { g.drawImage(SPRITES[TILE_KEYS[t]].img, 0, 0, 128, 96); g.globalCompositeOperation = "destination-in"; bandPath(g, e, v, 10, 5); g.fill(); }); } }
  for (let e = 0; e < 4; e++) {
    EDGE.foam[e] = []; EDGE.sand[e] = []; EDGE.wet[e] = [];
    for (let v = 0; v < 2; v++) {
      EDGE.foam[e][v] = edgeCanvas(g => { bandPath(g, e, v, 7, 3); g.fillStyle = "rgba(127,209,222,.45)"; g.fill(); innerLine(g, e, v, 7, 3); g.strokeStyle = "rgba(244,239,227,.95)"; g.lineWidth = 2.2; g.lineCap = "round"; g.stroke(); });
      EDGE.sand[e][v] = edgeCanvas(g => { bandPath(g, e, v, 8, 3.5); g.fillStyle = "#D9C08A"; g.fill(); innerLine(g, e, v, 8, 3.5); g.strokeStyle = "rgba(156,115,80,.55)"; g.lineWidth = 1.2; g.stroke(); });
      EDGE.wet[e][v] = edgeCanvas(g => { bandPath(g, e, v, 8, 3.5); g.fillStyle = "rgba(59,42,30,.34)"; g.fill(); });
    }
    EDGE.shade[e] = edgeCanvas(g => { const q = edgeGeom(e), mx = q[0] + q[2] / 2, my = q[1] + q[3] / 2, gr = g.createLinearGradient(mx, my, mx + q[4] * 20, my + q[5] * 20); gr.addColorStop(0, "rgba(18,24,27,.5)"); gr.addColorStop(1, "rgba(18,24,27,0)"); bandPath(g, e, 0, 20, 0); g.fillStyle = gr; g.fill(); });
    EDGE.rim[e] = edgeCanvas(g => { innerLine(g, e, 0, 1.6, 0); g.strokeStyle = "rgba(244,239,227,.5)"; g.lineWidth = 2.6; g.stroke(); });
  }
}
function buildClouds() { // one soft, repeating blotch pattern, used dark for cloud shadows and pale for fog
  const S = 256, f = (x, y) => fbm(x / 52 + 11, y / 52 + 7, 3);
  const make = (r, g, b) => {
    const cv = document.createElement("canvas"); cv.width = cv.height = S; const g2 = cv.getContext("2d"), img = g2.createImageData(S, S), d = img.data;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const u = x / S, v = y / S, n = f(x, y) * (1 - u) * (1 - v) + f(x - S, y) * u * (1 - v) + f(x, y - S) * (1 - u) * v + f(x - S, y - S) * u * v;   // blended so the edges wrap
      let a = (n - 0.5) / 0.1; a = a < 0 ? 0 : a > 1 ? 1 : a; a = a * a * (3 - 2 * a); const i = (y * S + x) * 4; d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = a * 255;
    }
    g2.putImageData(img, 0, 0); return cv;
  };
  cloudCv = make(10, 16, 24); fogCv = make(226, 234, 232);
}
function buildGlows() {
  const make = rgb => { const cv = document.createElement("canvas"); cv.width = cv.height = 64; const g = cv.getContext("2d"), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, "rgba(" + rgb + ",.95)"); gr.addColorStop(0.35, "rgba(" + rgb + ",.4)"); gr.addColorStop(1, "rgba(" + rgb + ",0)"); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return cv; };
  glowCv.teal = make("92,225,198"); glowCv.amber = make("245,184,65"); glowCv.white = make("244,239,227");
}
function decorAt(c, r, t) { const tb = DECOR_TABLE[t], p = hash2(c + 4001, r + 9973) % 1000; for (let i = 0; i < tb.length; i++) if (p < tb[i][0]) return tb[i]; return null; }
function tileSprite(t, c, r) { const a = tileSprites[t]; return a.length === 1 ? a[0] : a[(hash2(c + 77, r + 191) >>> 9) % a.length]; }
const effTerrain = j => (floodInt > 0 && floodKey[j] <= floodInt) ? T_WATER : terrain[j];

// ---------- light: the colour of the hour, the length of the shadows ----------
const SKY = [[0, 112, 128, 190], [4.6, 112, 128, 190], [5.6, 196, 150, 172], [6.6, 255, 212, 184], [8, 255, 255, 255], [16.2, 255, 255, 255], [17.6, 255, 220, 168], [18.7, 246, 166, 128], [19.6, 150, 124, 176], [20.6, 112, 128, 190], [24, 112, 128, 190]];
let LR = 255, LG = 255, LB = 255, nightF = 0, shX = 0, shY = 0, shA = 0, wind = 1, wetNow = false, wasWet = false, rainbowUntil = -1;
function setLight(h) {
  let k = 0; while (k < SKY.length - 2 && h >= SKY[k + 1][0]) k++;
  const a = SKY[k], b = SKY[k + 1], u = (h - a[0]) / (b[0] - a[0]); LR = a[1] + (b[1] - a[1]) * u; LG = a[2] + (b[2] - a[2]) * u; LB = a[3] + (b[3] - a[3]) * u;
  nightF = h >= 20.6 || h < 4.6 ? 1 : h >= 18.7 ? (h - 18.7) / 1.9 : h < 6.6 ? 1 - (h - 4.6) / 2 : 0;
  wetNow = weather === "rain" || weather === "storm"; if (wetNow !== wasWet) { if (!wetNow && nightF < 0.4) rainbowUntil = vt + 45; wasWet = wetNow; }
  wind = weather === "storm" ? 3.2 : weather === "rain" ? 1.8 : 1;
  let over = 1;                                                                    // overcast weather dims the light and softens the shadows
  if (weather === "storm") { LR *= 0.68; LG *= 0.72; LB *= 0.82; over = 0.25; } else if (weather === "rain") { LR *= 0.84; LG *= 0.88; LB *= 0.94; over = 0.4; }
  else if (weather === "fog") { LR *= 0.95; LG *= 0.96; LB *= 0.97; over = 0.3; } else if (weather === "drought" || simTime < heatUntil) { LG *= 0.95; LB *= 0.82; }
  if (h > 5.6 && h < 19.6) { const d = (h - 5.6) / 14, alt = Math.sin(d * 3.1416), ang = (20 + 140 * d) * 0.01745, len = Math.min(2.4, 0.42 / Math.max(0.16, alt)); shX = Math.cos(ang) * len; shY = Math.sin(ang) * len * 0.5; shA = 0.4 * Math.min(1, alt * 3) * over; }
  else { shX = 0.35; shY = 0.3; shA = 0.14 * over; }                                 // moon shadows: short and faint
}

// ---------- sprites and tiles ----------
let vt = 0, vdt = 0, inPip = false, shake = 0;
// Detail level: 2 = everything, 1 = no cast shadows or cloud shadows, 0 = also no blended borders, decor or swaying. It drops by itself when frames run slow; ?gfx=0|1|2 pins it.
let gfx = 2, gfxPinned = false, slowFor = 0, fastFor = 0; const GFX_NAME = ["low", "medium", "high"];
if (Q.get("gfx")) { gfx = Math.max(0, Math.min(2, +Q.get("gfx") || 0)); gfxPinned = true; }
function watchFrameTime(real) { if (gfxPinned || real <= 0) return; if (real > 0.03) { slowFor += real; fastFor = 0; } else if (real < 0.019) { fastFor += real; slowFor = 0; } else { slowFor = Math.max(0, slowFor - real); fastFor = 0; }
  if (slowFor > 1.5 && gfx > 0) { gfx--; slowFor = 0; } else if (fastFor > 12 && gfx < 2) { gfx++; fastFor = 0; } }                 // vt is the visual clock in real seconds; it runs even when the simulation is paused
const pool = []; let poolN = 0; const order = [];
function pushItem() { let o = pool[poolN]; if (!o) o = pool[poolN] = {}; poolN++; return o; }
function pushSprite(sprite, wx, wy, elev, flip, scale, alpha, lift, key) {
  const o = pushItem(); o.kind = 0; o.sprite = sprite; o.x = isoX(wx, wy); o.y = isoY(wx, wy); o.key = key; o.flip = flip; o.scale = scale; o.alpha = alpha; o.lift = lift; o.elev = elev;
  o.rot = 0; o.sqx = 1; o.sqy = 1; o.shear = 0; o.crop = 0; o.shadow = false; return o;
}
function blitTile(sp, ix, iy, liftPx) { ctx.drawImage(spriteCanvas(sp, zoom * DPR, false), (ix - camX) * zoom - 64 * zoom, (iy - camY) * zoom - liftPx * zoom, 128 * zoom, 96 * zoom); }
function shadowCanvas(sp, scale, flip) { // the sprite's outline filled dark, made once per size
  const src = spriteCanvas(sp, scale, flip); let sh = src._sh;
  if (!sh) { sh = document.createElement("canvas"); sh.width = src.width; sh.height = src.height; const g = sh.getContext("2d"); g.drawImage(src, 0, 0); g.globalCompositeOperation = "source-in"; g.fillStyle = "#12181B"; g.fillRect(0, 0, sh.width, sh.height); src._sh = sh; }
  return sh;
}
function drawShadow(o) { // lay the outline flat on the ground, away from the sun
  const sp = o.sprite, z = zoom * o.scale, cv = shadowCanvas(sp, z * DPR, o.flip), gx = o.flip ? sp.w - sp.gx : sp.gx;
  const sx = (o.x - camX) * zoom + shX * o.lift * zoom, sy = (o.y - camY) * zoom - o.elev * zoom + shY * o.lift * zoom;
  ctx.globalAlpha = shA * o.alpha; ctx.setTransform(DPR, 0, -shX * DPR, -shY * DPR, sx * DPR, sy * DPR);
  ctx.drawImage(cv, -gx * z, -sp.gy * z, sp.w * z, sp.h * z); ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.globalAlpha = 1;
}
function drawSprite(o) {
  const sp = o.sprite, z = zoom * o.scale, cv = spriteCanvas(sp, z * DPR, o.flip), gx = o.flip ? sp.w - sp.gx : sp.gx;
  const sx = (o.x - camX) * zoom, sy = (o.y - camY) * zoom - (o.elev + o.lift) * zoom;
  if (o.alpha < 1) ctx.globalAlpha = o.alpha;
  if (o.crop > 0) { const vis = 1 - o.crop; ctx.drawImage(cv, 0, 0, cv.width, cv.height * vis, sx - gx * z, sy - sp.h * vis * z + 2 * zoom, sp.w * z, sp.h * vis * z); }   // swimming: only the top shows above the water line
  else if (o.rot === 0 && o.sqx === 1 && o.sqy === 1 && o.shear === 0) ctx.drawImage(cv, sx - gx * z, sy - sp.gy * z, sp.w * z, sp.h * z);
  else { // lean, squash and sway all pivot on the ground point
    const cs = Math.cos(o.rot), sn = Math.sin(o.rot);
    ctx.setTransform(DPR * cs * o.sqx, DPR * sn * o.sqx, DPR * (-cs * o.shear - sn * o.sqy), DPR * (-sn * o.shear + cs * o.sqy), DPR * sx, DPR * sy);
    ctx.drawImage(cv, -gx * z, -sp.gy * z, sp.w * z, sp.h * z); ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  }
  if (o.alpha < 1) ctx.globalAlpha = 1;
}
const glint = [[], [], []];
function tileTop(idx, c, r, t, L, ix, iy) { // what makes a tile more than a square of wallpaper: blended borders, shore, cliff light, moving water
  const px = (ix - camX) * zoom - 64 * zoom, py = (iy - camY) * zoom - L * LIFT * zoom, w = 128 * zoom, hh = 64 * zoom, v = (c * 7 + r * 13) & 1;
  for (let e = 0; e < 4; e++) {
    const nc = c + EDGE_N[e][0], nr = r + EDGE_N[e][1]; if (nc < 0 || nr < 0 || nc >= N || nr >= N) continue;
    const j = nr * N + nc, nL = level[j], nt = effTerrain(j);
    if (t === T_WATER && nt !== T_WATER && nL >= L) { const a = 0.5 + 0.5 * Math.sin(vt * 1.4 + c * 3 + r * 5); ctx.globalAlpha = 0.3 + 0.7 * a; ctx.drawImage(EDGE.foam[e][0], px, py, w, hh); ctx.globalAlpha = 1 - 0.7 * a; ctx.drawImage(EDGE.foam[e][1], px, py, w, hh); ctx.globalAlpha = 1; }   // foam lapping at the bank
    if (nL > L) { if (e === 0 || e === 3) ctx.drawImage(EDGE.shade[e], px, py, w, hh); continue; }          // shade at the foot of a cliff
    if (nL < L) { if (e === 1 || e === 2) ctx.drawImage(EDGE.rim[e], px, py, w, hh); continue; }            // light on the lip of a drop
    if (t !== T_WATER) { if (nt === T_WATER) ctx.drawImage((t === T_MUD || t === T_SWAMP ? EDGE.wet : EDGE.sand)[e][v], px, py, w, hh); else if (PRI[nt] > PRI[t]) ctx.drawImage(EDGE.spill[nt][e][v], px, py, w, hh); }
  }
  if (t === T_WATER) { // short glints that drift and fade, so the water never sits still
    const hsh = hash2(c + 5, r + 3);
    for (let k = 0; k < 2; k++) { const hk = hsh >>> (k * 11), a = Math.sin(vt * (0.9 + ((hk >> 8) & 3) * 0.25) + (hk & 255) * 0.0246); if (a < 0.15) continue;
      const lx = 44 + ((hk >> 3) & 31) + ((vt * 4 + (hk & 15)) % 10), ly = 22 + ((hk >> 10) & 15) * 1.3; glint[a > 0.75 ? 2 : a > 0.45 ? 1 : 0].push(px + lx * zoom, py + ly * zoom, (6 + ((hk >> 5) & 7)) * zoom); }
  }
}
function waterfall(o, right, drop) { // water tipping over the step between two levels
  const z = zoom, ox = (o.x - camX) * z - 64 * z, by = (o.y - camY) * z - o.L * LIFT * z, x1 = ox + (right ? 128 : 0) * z, y1 = by + 32 * z, x2 = ox + 64 * z, y2 = by + 64 * z, dh = drop * z;
  ctx.fillStyle = "rgba(127,209,222,.92)"; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineTo(x2, y2 + dh); ctx.lineTo(x1, y1 + dh); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = "rgba(244,239,227,.85)"; ctx.lineWidth = Math.max(1, 2.2 * z); ctx.setLineDash([7 * z, 8 * z]); ctx.lineDashOffset = -vt * 80 * z; ctx.beginPath();
  for (let k = 1; k < 7; k++) { const u = k / 7, x = x1 + (x2 - x1) * u, y = y1 + (y2 - y1) * u; ctx.moveTo(x, y); ctx.lineTo(x, y + dh); } ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = "rgba(244,239,227,.85)"; for (let k = 0; k < 5; k++) { const u = (k + 0.5) / 5, rr = (3.5 + 2 * Math.sin(vt * 6 + k * 1.7)) * z; ctx.beginPath(); ctx.ellipse(x1 + (x2 - x1) * u, y1 + (y2 - y1) * u + dh, rr * 1.7, rr, 0, 0, 6.283); ctx.fill(); }
  if (!inPip && zoom >= 0.45 && Math.random() < 0.12) { const p = part("mist", o.c + (right ? 1 : 0.5), o.r + (right ? 0.5 : 1), 4, 1.6); if (p) p.vh = 16; }
}
function drawBlock(o, tier) { // a raised tile: its cliff faces down to the lowest ground in front of it, then its top
  const c = o.c, r = o.r, L = o.L, idx = o.idx, t = o.t, sp = tileSprite(t, c, r);
  const fr = c < N - 1 ? level[idx + 1] : 0, fl = r < N - 1 ? level[idx + N] : 0, m = Math.min(L, fr, fl);
  for (let k = Math.min(L, m + 1); k <= L; k++) blitTile(sp, o.x, o.y, k * LIFT);
  if (tier > 0) tileTop(idx, c, r, t, L, o.x, o.y);
  if (t === T_WATER) { if (fr < L && c < N - 1 && effTerrain(idx + 1) === T_WATER) waterfall(o, true, (L - fr) * LIFT); if (fl < L && r < N - 1 && effTerrain(idx + N) === T_WATER) waterfall(o, false, (L - fl) * LIFT); }
}
function label(text, sx, sy, color, size) { ctx.font = "600 " + (size || 12) + "px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.lineWidth = 3; ctx.strokeStyle = "rgba(18,24,27,.85)"; ctx.strokeText(text, sx, sy); ctx.fillStyle = color; ctx.fillText(text, sx, sy); }
const scrX = (x, y) => (isoX(x, y) - camX) * zoom, scrY = (x, y) => (isoY(x, y) - levelAt(x, y) * LIFT - camY) * zoom;

// ---------- particles and ambient life ----------
// Each particle lives in the world (tile position plus a height in px), so it stays put when the camera moves.
const parts = [], pcount = { bfly: 0, fly: 0 };
function part(k, x, y, hgt, life) { if (parts.length > 800) return null; const p = { k, x, y, h: hgt, vx: 0, vy: 0, vh: 0, t: 0, life, a: Math.random() * 6.283, c: 0 }; parts.push(p); if (pcount[k] !== undefined) pcount[k]++; return p; }
function updateParts(dt) {
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i]; p.t += dt;
    if (p.t >= p.life) { if (pcount[p.k] !== undefined) pcount[p.k]--; parts[i] = parts[parts.length - 1]; parts.pop(); continue; }
    switch (p.k) {
      case "leaf": if (p.h > 0) { p.h = Math.max(0, p.h - 24 * dt); p.x += Math.sin(p.t * 3 + p.a) * 0.3 * dt * wind; p.y += 0.12 * dt * wind; } break;
      case "bfly": p.a += (Math.random() - 0.5) * 5 * dt; p.vx = Math.cos(p.a) * 0.8; p.vy = Math.sin(p.a) * 0.8; p.h = 20 + 9 * Math.sin(p.t * 2.3 + p.c); break;
      case "fly": p.a += (Math.random() - 0.5) * 3 * dt; p.vx = Math.cos(p.a) * 0.35; p.vy = Math.sin(p.a) * 0.35; p.h += Math.sin(p.t * 1.7 + p.a) * 6 * dt; break;
      case "drop": case "star": case "fish": p.vh -= 260 * dt; break;
    }
    p.x += p.vx * dt; p.y += p.vy * dt; p.h += p.vh * dt; if (p.h < 0 && p.k !== "leaf") p.h = 0;
  }
}
const BFLY = ["#F5B841", "#F4EFE3", "#E4572E", "#7FD1DE"], LEAF = ["#58B368", "#8FD694", "#F5B841", "#7A9A3A"];
function drawParts(glowPass) {
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i], k = p.k; if ((k === "fly") !== glowPass) continue;
    const sx = scrX(p.x, p.y), sy = scrY(p.x, p.y) - p.h * zoom; if (sx < -40 || sy < -40 || sx > W + 40 || sy > H + 40) continue;
    const u = p.t / p.life, z = zoom;
    switch (k) {
      case "dust": ctx.fillStyle = "rgba(217,192,138," + (0.5 * (1 - u)).toFixed(2) + ")"; ctx.beginPath(); ctx.arc(sx, sy, (4 + 12 * u) * z, 0, 6.283); ctx.fill(); break;
      case "mist": ctx.fillStyle = "rgba(244,239,227," + (0.3 * (1 - u)).toFixed(2) + ")"; ctx.beginPath(); ctx.arc(sx, sy, (6 + 14 * u) * z, 0, 6.283); ctx.fill(); break;
      case "ring": ctx.strokeStyle = "rgba(244,239,227," + (0.7 * (1 - u)).toFixed(2) + ")"; ctx.lineWidth = Math.max(1, 1.6 * z); ctx.beginPath(); ctx.ellipse(sx, sy, (4 + p.c * u) * z, (2 + p.c * 0.5 * u) * z, 0, 0, 6.283); ctx.stroke(); break;
      case "drop": ctx.fillStyle = "rgba(244,239,227," + (0.9 * (1 - u)).toFixed(2) + ")"; ctx.fillRect(sx - z, sy - z, 2.4 * z, 2.4 * z); break;
      case "star": { ctx.fillStyle = "rgba(245,184,65," + (1 - u).toFixed(2) + ")"; const rr = (5 - 3 * u) * z; ctx.beginPath(); ctx.moveTo(sx, sy - rr * 1.6); ctx.lineTo(sx + rr * 0.5, sy); ctx.lineTo(sx, sy + rr * 1.6); ctx.lineTo(sx - rr * 0.5, sy); ctx.closePath(); ctx.fill(); ctx.beginPath(); ctx.moveTo(sx - rr * 1.6, sy); ctx.lineTo(sx, sy - rr * 0.5); ctx.lineTo(sx + rr * 1.6, sy); ctx.lineTo(sx, sy + rr * 0.5); ctx.closePath(); ctx.fill(); break; }
      case "leaf": { ctx.fillStyle = LEAF[p.c]; ctx.globalAlpha = Math.min(1, (1 - u) * 3); const a = p.h > 0 ? p.t * 4 + p.a : p.a; ctx.beginPath(); ctx.ellipse(sx, sy, 4.5 * z, 2 * z, a, 0, 6.283); ctx.fill(); ctx.globalAlpha = 1; break; }
      case "bfly": { const f = Math.abs(Math.sin(p.t * 16 + p.a)), wv = (1.5 + 4.5 * f) * z, hv = 5 * z; ctx.fillStyle = BFLY[p.c]; ctx.globalAlpha = Math.min(1, u * 6, (1 - u) * 6); ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx - wv, sy - hv); ctx.lineTo(sx - wv, sy + hv * 0.6); ctx.closePath(); ctx.fill(); ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx + wv, sy - hv); ctx.lineTo(sx + wv, sy + hv * 0.6); ctx.closePath(); ctx.fill(); ctx.globalAlpha = 1; break; }
      case "fish": { ctx.fillStyle = "#B3B9C2"; ctx.beginPath(); ctx.ellipse(sx, sy, 6 * z, 2.6 * z, Math.atan2(-p.vh * 0.01, 1) * (p.c ? -1 : 1), 0, 6.283); ctx.fill(); break; }
      case "z": label("z", sx + Math.sin(p.t * 2 + p.a) * 4, sy, "rgba(127,209,222," + (1 - u).toFixed(2) + ")", 10 + 6 * u); break;
      case "fly": { const b = 0.5 + 0.5 * Math.sin(p.t * 3 + p.a * 5), rr = (5 + 5 * b) * Math.max(0.6, z); ctx.globalAlpha = Math.min(1, u * 4, (1 - u) * 4) * (0.35 + 0.65 * b); ctx.drawImage(glowCv.amber, sx - rr, sy - rr, rr * 2, rr * 2); ctx.globalAlpha = 1; break; }
    }
  }
}
// footprints left in mud: a small ring buffer of fading marks
const FP = 260, fpX = new Float32Array(FP), fpY = new Float32Array(FP), fpT = new Float32Array(FP).fill(-999); let fpN = 0;
function footprint(x, y) { fpX[fpN] = x; fpY[fpN] = y; fpT[fpN] = vt; fpN = (fpN + 1) % FP; }
// flocks crossing high overhead, with their shadows on the ground
const flocks = []; let flockAt = 5, fishAt = 2;
function updateAmbient(dt) {
  for (let i = flocks.length - 1; i >= 0; i--) { const f = flocks[i]; f.x += f.vx * dt; f.y += f.vy * dt; f.t += dt; if (f.t > f.life) flocks.splice(i, 1); }
  if (zoom < 0.25) return;
  const rs = () => screenToWorld(Math.random() * W, Math.random() * H), area = W * H / (zoom * zoom);
  if (vt > flockAt && nightF < 0.5 && weather !== "storm") {
    flockAt = vt + 12 + Math.random() * 20; const l = screenToWorld(-120, H * (0.15 + Math.random() * 0.7)), r = screenToWorld(W + 120, H * (0.15 + Math.random() * 0.7)), rev = Math.random() < 0.5, a = rev ? r : l, b = rev ? l : r;
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, v = 5 + Math.random() * 2; flocks.push({ x: a[0], y: a[1], vx: (b[0] - a[0]) / d * v, vy: (b[1] - a[1]) / d * v, n: 5 + ((Math.random() * 5) | 0), t: 0, life: d / v + 2 });
  }
  if (zoom < 0.45) return;
  if (nightF < 0.3 && !wetNow && pcount.bfly < Math.min(16, area / 2.5e5) && Math.random() < 0.2) { const p = rs(), t = terrainAt(p[0], p[1]); if (t === T_GRASS || t === T_JUNGLE) { const b = part("bfly", p[0], p[1], 20, 9 + Math.random() * 8); if (b) b.c = (Math.random() * 4) | 0; } }
  if (nightF > 0.5 && pcount.fly < Math.min(70, area / 4.5e4) && Math.random() < 0.5) { const p = rs(), t = terrainAt(p[0], p[1]); if (t !== T_WATER && t !== T_ROCK) part("fly", p[0], p[1], 12 + Math.random() * 40, 5 + Math.random() * 6); }
  if (Math.random() < dt * 3 * wind) { const p = rs(); if (isTree(p[0], p[1])) { const lf = part("leaf", (p[0] | 0) + Math.random(), (p[1] | 0) + Math.random(), 80 + Math.random() * 60, 9); if (lf) lf.c = (Math.random() * 4) | 0; } }
  if (vt > fishAt) { fishAt = vt + 0.7 + Math.random() * 2.4; const p = rs(); if (terrainAt(p[0], p[1]) === T_WATER && waterDistAt(p[0] + 1, p[1]) === 0 && waterDistAt(p[0], p[1] + 1) === 0) { const f = part("fish", p[0], p[1], 0, 0.85); if (f) { f.vh = 110; f.c = Math.random() < 0.5 ? 1 : 0; f.vx = f.c ? -0.6 : 0.6; f.vy = f.c ? 0.6 : -0.6; } const g = part("ring", p[0], p[1], 0, 1.1); if (g) g.c = 22; } }
  if (wetNow) for (let k = weather === "storm" ? 7 : 4; k > 0; k--) { const p = rs(); if (terrainAt(p[0], p[1]) === T_WATER || floodedAt(p[0], p[1])) { const g = part("ring", p[0], p[1], 0, 0.6); if (g) g.c = 10; } else { const g = part("drop", p[0], p[1], 1, 0.25); if (g) g.vh = 40; } }
}
function drawFlocks() {
  for (const f of flocks) {
    const sp = Math.hypot(f.vx, f.vy), ux = f.vx / sp, uy = f.vy / sp;
    for (let k = 0; k < f.n; k++) {
      const row = (k + 1) >> 1, side = k & 1 ? 1 : -1, x = f.x - ux * row * 0.9 - uy * side * row * 0.6, y = f.y - uy * row * 0.9 + ux * side * row * 0.6, gx = (isoX(x, y) - camX) * zoom, gy = (isoY(x, y) - camY) * zoom;
      if (gx < -60 || gx > W + 60 || gy < -60 || gy > H + 300) continue;
      ctx.fillStyle = "rgba(18,24,27," + (0.2 * (1 - nightF)).toFixed(2) + ")"; ctx.beginPath(); ctx.ellipse(gx + shX * 40 * zoom, gy + shY * 40 * zoom, 9 * zoom, 4 * zoom, 0, 0, 6.283); ctx.fill();
      const by = gy - 230 * zoom, flap = Math.sin(vt * 9 + k * 1.3) * 5 * zoom, wv = 9 * zoom; ctx.strokeStyle = "rgba(18,24,27,.9)"; ctx.lineWidth = Math.max(1.2, 2.2 * zoom); ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(gx - wv, by - flap); ctx.lineTo(gx, by); ctx.lineTo(gx + wv, by - flap); ctx.stroke();
    }
  }
}
function sparkBurst(x, y, n, withDust) {
  for (let k = 0; k < n; k++) { const p = part("star", x, y, 14, 0.5 + Math.random() * 0.3); if (!p) break; const a = Math.random() * 6.283; p.vx = Math.cos(a) * 1.6; p.vy = Math.sin(a) * 1.6; p.vh = 90 + Math.random() * 70; }
  if (withDust) for (let k = 0; k < 6; k++) { const p = part("dust", x + (Math.random() - 0.5) * 0.7, y + (Math.random() - 0.5) * 0.7, 4, 0.8 + Math.random() * 0.4); if (p) p.vh = 12; }
}
function splash(x, y, n) { for (let k = 0; k < n; k++) { const p = part("drop", x, y, 2, 0.5); if (!p) break; const a = Math.random() * 6.283; p.vx = Math.cos(a) * 0.9; p.vy = Math.sin(a) * 0.9; p.vh = 70 + Math.random() * 60; } const g = part("ring", x, y, 0, 1); if (g) g.c = 26; }

// ---------- the frame ----------
const bubX = [], bubY = [], bubK = [], glowX = [], glowY = [], eyeX = [], eyeY = [], huntL = [], colonyL = [];
const sceneStats = { water: 0, night: 0 };     // what is on screen, for the sound
function updateScene(real) {
  vt += real; vdt = real; watchFrameTime(real); updateParts(real); updateAmbient(real); updateCine(real);
  if (shake > 0.3) shake *= Math.pow(0.02, real); else shake = 0;
  if (flash > 0.02) flash *= Math.pow(0.03, real); else flash = 0;
}
function draw() {
  let ox = 0, oy = 0; if (shake > 0.3 && !calm) { ox = (Math.random() - 0.5) * shake / zoom; oy = (Math.random() - 0.5) * shake / zoom; camX += ox; camY += oy; }
  drawWorld(); camX -= ox; camY -= oy; drawCine();
}
function drawWorld() {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over"; ctx.fillStyle = "#0b1d24"; ctx.fillRect(0, 0, W, H);
  setLight(hourOfDay());
  const x0 = camX, y0 = camY, x1 = camX + W / zoom, y1 = camY + H / zoom, tileMode = zoom >= TILE_MODE_ZOOM, tier = !tileMode ? -1 : gfx === 0 ? 0 : zoom >= 0.45 ? 2 : zoom >= 0.25 ? 1 : 0, dots = zoom < 0.11;
  poolN = 0; bubX.length = bubY.length = bubK.length = glowX.length = glowY.length = eyeX.length = eyeY.length = huntL.length = colonyL.length = 0; glint[0].length = glint[1].length = glint[2].length = 0;
  const glowing = (nightF > 0.35 || simTime < sporeUntil) && tier >= 1, treeShade = zoom >= 0.35;
  let tilesSeen = 0, waterSeen = 0;
  // trees standing in front of the animal being watched turn see-through, so the canopy never hides the story
  let seeX = -1e9, seeY = 0, seeKey = 1e9; const star = inPip ? pip.id : follow;
  if (star >= 0 && astate[star] !== S_FREE) { seeX = (isoX(rx[star], ry[star]) - camX) * zoom; seeY = (isoY(rx[star], ry[star]) - rel[star] * LIFT - camY) * zoom; seeKey = rx[star] + ry[star]; }

  if (!tileMode) { // far out: one pixel per tile, drawn through the isometric transform
    ctx.imageSmoothingEnabled = zoom * TW < 3;
    ctx.setTransform(HW * zoom * DPR, HH * zoom * DPR, -HW * zoom * DPR, HH * zoom * DPR, -camX * zoom * DPR, -camY * zoom * DPR); ctx.drawImage(mapBitmap, 0, 0);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.imageSmoothingEnabled = true;
  } else {
    const sMin = Math.floor(y0 / HH) - 3, sMax = Math.ceil(y1 / HH) + 10, dMin = Math.floor(x0 / HW) - 2, dMax = Math.ceil(x1 / HW) + 2;
    for (let s = Math.max(0, sMin); s <= Math.min(2 * N - 2, sMax); s++) for (let d = dMin; d <= dMax; d++) {
      if ((s + d) & 1) continue; const c = (s + d) >> 1, r = (s - d) >> 1; if (c < 0 || r < 0 || c >= N || r >= N) continue;
      const idx = r * N + c, L = level[idx], under = floodInt > 0 && floodKey[idx] <= floodInt, t = under ? T_WATER : terrain[idx], ix = d * HW, iy = s * HH;
      tilesSeen++; if (t === T_WATER) waterSeen++;
      if (L === 0) { blitTile(tileSprite(t, c, r), ix, iy, 0); if (tier > 0) tileTop(idx, c, r, t, 0, ix, iy); }
      else { const o = pushItem(); o.kind = 1; o.key = c + r + 0.999; o.idx = idx; o.c = c; o.r = r; o.t = t; o.L = L; o.x = ix; o.y = iy; }     // raised ground is drawn in depth order with what stands near it
      const f = floraType(c, r), elev = L * LIFT, bias = L > 0 ? 1 : 0;
      if (f !== F_NONE) {
        if (under && f > F_FIG) continue;
        const gone = eaten.has(idx) && eaten.get(idx) > simTime, fxp = c + floraOX(c, r), fyp = r + floraOY(c, r), hs = hash2(r, c), tree = f <= F_FIG;
        const o = pushSprite(SPRITES[FLORA_KEYS[f]], fxp, fyp, elev, (hash2(c, r) & 1) === 1, 0.85 + (hs & 63) / 210, gone ? 0.35 : 1, 0, fxp + fyp + bias);
        if (tree && fxp + fyp > seeKey) { const tx = (o.x - camX) * zoom, ty = (o.y - elev - camY) * zoom; if (Math.abs(tx - seeX) < 64 * zoom && ty > seeY && ty - 180 * zoom < seeY) o.alpha *= 0.25; }
        if (tier > 0) { o.shear = (tree ? 0.014 : f === F_BAMBOO ? 0.045 : f === F_BERRY ? 0.01 : 0) * wind * Math.sin(vt * (1 + (hs & 7) * 0.09) + (hs & 255) * 0.05); o.shadow = tree ? treeShade : tier === 2; }
        if (f === F_GLOW && glowing && !gone) { glowX.push((isoX(fxp, fyp) - camX) * zoom); glowY.push((isoY(fxp, fyp) - elev - camY) * zoom - 14 * zoom); }
      } else if (tier > 0 && !clearTile[idx] && !(under && terrain[idx] !== T_WATER)) {
        const dc = decorAt(c, r, terrain[idx]);
        if (dc && dc[2]) { const hs = hash2(c + 61, r + 23), dx = c + 0.14 + 0.72 * ((hs & 1023) / 1023), dy = r + 0.14 + 0.72 * (((hs >> 10) & 1023) / 1023);
          const o = pushSprite(dc[2], dx, dy, elev, (hs >> 20 & 1) === 1, 0.8 + ((hs >> 21) & 63) / 180, 1, 0, dx + dy + bias); if (dc[3]) o.shear = dc[3] * wind * Math.sin(vt * 1.6 + (hs & 255) * 0.07); o.shadow = tier === 2 && t !== T_WATER; }
      }
    }
    // water glints, drawn in three strengths
    for (let b = 0; b < 3; b++) { const g = glint[b]; if (!g.length) continue; ctx.strokeStyle = "rgba(244,239,227," + (0.22 + 0.25 * b) + ")"; ctx.lineWidth = Math.max(1, 1.7 * zoom); ctx.lineCap = "round"; ctx.beginPath(); for (let k = 0; k < g.length; k += 3) { ctx.moveTo(g[k] - g[k + 2], g[k + 1]); ctx.lineTo(g[k] + g[k + 2], g[k + 1]); } ctx.stroke(); }
    // footprints
    if (tier === 2) { ctx.fillStyle = "#3B2A1E"; for (let k = 0; k < FP; k++) { const age = vt - fpT[k]; if (age > 24) continue; const sx = (isoX(fpX[k], fpY[k]) - camX) * zoom, sy = (isoY(fpX[k], fpY[k]) - camY) * zoom; if (sx < -10 || sy < -10 || sx > W + 10 || sy > H + 10) continue; ctx.globalAlpha = 0.34 * (1 - age / 24); ctx.beginPath(); ctx.ellipse(sx - 3 * zoom, sy, 2.6 * zoom, 1.5 * zoom, 0, 0, 6.283); ctx.ellipse(sx + 3 * zoom, sy + 2 * zoom, 2.6 * zoom, 1.5 * zoom, 0, 0, 6.283); ctx.fill(); } ctx.globalAlpha = 1; }
  }
  sceneStats.water = tilesSeen ? waterSeen / tilesSeen : 0; sceneStats.night = nightF;

  // landmarks
  for (const m of landmarks) { const lv = tileMode ? levelAt(m.x, m.y) : 0, sx = (isoX(m.x, m.y) - camX) * zoom, sy = (isoY(m.x, m.y) - camY) * zoom; if (sx < -300 * zoom - 60 || sx > W + 300 * zoom + 60 || sy < -60 || sy > H + 320 * zoom + 60) continue;
    const o = pushSprite(m.sprite, m.x, m.y, lv * LIFT, false, Math.max(1, 0.11 / zoom), 1, 0, m.x + m.y + (lv > 0 ? 1 : 0) + 0.3); o.shadow = treeShade;
    if (m.glow && (nightF > 0.35 || m.type === "glow-pool")) { glowX.push(sx, sx); glowY.push(sy - (lv * LIFT + 40) * zoom, sy - (lv * LIFT + (m.type === "old-kapok" ? 150 : 40)) * zoom); } }
  // drops: a crate falling toward its mark, then the item on the ground
  for (let k = 0; k < drops.length; k++) { const d = drops[k]; if (!d || !onScreen(d.x, d.y)) continue; const sx = scrX(d.x, d.y), sy = tileMode ? scrY(d.x, d.y) : (isoY(d.x, d.y) - camY) * zoom, lv = tileMode ? levelAt(d.x, d.y) : 0;
    if (!d.landed) { ctx.strokeStyle = "#F5B841"; ctx.lineWidth = 2; ctx.setLineDash([6, 5]); ctx.lineDashOffset = -vt * 20; ctx.beginPath(); ctx.ellipse(sx, sy, Math.max(8, 40 * zoom), Math.max(4, 20 * zoom), 0, 0, 6.283); ctx.stroke(); ctx.setLineDash([]); }
    if (!dots) { const o = pushSprite(SPRITES[d.landed ? d.it.key : "drop-crate"], d.x, d.y, lv * LIFT, false, 1, 1, d.landed ? 0 : Math.max(0, (d.landAt - rTime) / DROP_DELAY) * 700, d.x + d.y + (lv > 0 ? 1 : 0)); o.shadow = tier === 2; if (!d.landed) o.rot = Math.sin(vt * 3) * 0.12; }
    else { ctx.fillStyle = "#F5B841"; ctx.fillRect(sx - 3, sy - 3, 6, 6); } }

  // animals
  const margin = 140 / zoom, fine = tier === 2, emit2 = fine && !inPip;
  for (let i = 0; i < highWater; i++) {
    const st = astate[i]; if (st === S_FREE) continue;
    const wx = rx[i], wy = ry[i], ix = isoX(wx, wy), iy = isoY(wx, wy); if (ix < x0 - margin || ix > x1 + margin || iy < y0 - margin || iy > y1 + margin + 110) continue;
    const s = SPEC[asp[i]], dead = st === S_DEAD;
    if (dots) { if (dead) continue; ctx.fillStyle = s.dot; const size = Math.max(1.5, zoom * 60); ctx.fillRect((ix - camX) * zoom - size / 2, (iy - camY) * zoom - size / 2, size, size); continue; }
    const elev = tileMode ? rel[i] * LIFT : 0, raised = tileMode && levelAt(wx, wy) > 0, grown = s.colony ? 1 : 0.5 + 0.5 * Math.min(1, aage[i] / ADULT), spd = Math.hypot(avx[i], avy[i]), moving = Math.min(1, spd), P = s.pose, ph = aphase[i] + rLead * (2 + spd * 5);
    let sp = s.sprite, flip = aflip[i] === 1, scale = grown, alpha = 1, lift = 0, rot = 0, sqx = 1, sqy = 1, crop = 0, shadow = fine;
    if (dead) { const u = Math.min(1, (45 - atimer[i]) / 0.35); rot = (flip ? -1 : 1) * 1.45 * u; lift = Math.sin(u * 3.1416) * 12; alpha = Math.min(1, atimer[i] / 12); shadow = false; }   // tumble onto its side, then fade
    else if (s.colony) { if (fine) colonyL.push(i); }
    else {
      const inWater = tileMode && !s.flies && st !== S_HIDE && (terrainAt(wx, wy) === T_WATER || floodedAt(wx, wy));
      if (st === S_SLEEP) { if (P.sleep) sp = P.sleep; sqy = 1 + 0.035 * Math.sin(vt * 1.8 + ph); if (emit2 && Math.random() < vdt * 0.4) { const p = part("z", wx, wy, sp.h * 0.5 * grown, 1.8); if (p) p.vh = 16; } }
      else if (st === S_HIDE) { lift = 74; scale = grown * 0.8; shadow = false; }
      else if (aact[i] > 0) { if (P.eat) sp = P.eat; lift = Math.sin((1 - aact[i] / 0.45) * 3.1416) * 16; sqx = 1.1; sqy = 0.92; }                                    // the pounce
      else if (st === S_FIGHT) { lift = Math.abs(Math.sin(ph)) * 7; if (P.eat && ((ph * 0.25) | 0) & 1) sp = P.eat; rot = (flip ? -1 : 1) * 0.1 * Math.sin(ph); }
      else if (s.flies) { if (spd > 0.25) { sp = (((vt * 9 + i) | 0) & 1 ? P.flyUp : P.flyDown) || sp; lift = 14 + 34 * moving + Math.sin(vt * 3 + i) * 3; rot = (flip ? -1 : 1) * 0.06;
        if (st === S_HUNT && atgt[i] >= 0) { const j = atgt[i], far = Math.min(1, Math.hypot(rx[j] - wx, ry[j] - wy) / 7); lift = 22 + far * 120; rot = (flip ? -1 : 1) * (0.06 + 0.32 * (1 - far)); } /* a hunting bird rides high, then stoops on its prey */ } else sqy = 1 + 0.014 * Math.sin(vt * 1.7 + aphase[i]); }
      else if (spd > 0.15) {
        if (P.step && ((ph * 0.35) | 0) & 1) sp = P.step;
        const run = Math.max(0, Math.min(1, (spd - s.spd) / (s.sprint - s.spd + 0.01)));
        if (s.hops) lift = Math.abs(Math.sin(ph)) * 10 * moving;
        else { const b = Math.sin(ph * 0.7); lift = Math.abs(b) * (1.2 + 5 * run); sqx = 1 + 0.07 * run * b; sqy = 1 - 0.07 * run * b; rot = (flip ? -1 : 1) * 0.09 * run; }   // stretch and lean into a sprint
        if (emit2 && !inWater) { if (spd > 2.3 && Math.random() < vdt * 9) { const p = part("dust", wx - avx[i] * 0.08, wy - avy[i] * 0.08, 3, 0.7); if (p) p.vh = 10; } if (!raised && terrainAt(wx, wy) === T_MUD && Math.random() < vdt * 3.5) footprint(wx, wy); }
      }
      else if (st === S_BUSY) { if (P.eat && ((vt * 1.6 + i) | 0) & 1) sp = P.eat; }
      else { sqy = 1 + 0.014 * Math.sin(vt * 1.7 + ph); if ((((vt * 0.4 + i * 0.37) | 0) * 7 + i) % 9 === 0) flip = !flip; }                           // idle: breathe, and glance the other way now and then
      if (inWater) { crop = s.key === "crocodile" ? 0.34 : s.hops ? 0.3 : 0.42; shadow = false; lift = Math.sin(vt * 2 + i) * 1.2; rot = 0; sqx = sqy = 1; if (emit2 && spd > 0.3 && Math.random() < vdt * 2.5) { const g = part("ring", wx, wy, 0, 1); if (g) g.c = 20; } }
      if (acamo[i] > 0) alpha = 0.5;
    }
    const o = pushSprite(sp, wx, wy, elev, flip, scale, alpha, lift, wx + wy + (raised ? 1 : 0)); o.rot = rot; o.sqx = sqx; o.sqy = sqy; o.crop = crop; o.shadow = shadow;
    if (dead || s.colony || tier < 0) continue;
    const sx = (ix - camX) * zoom, sy = (iy - camY) * zoom - (elev + lift) * zoom;
    if (st === S_HUNT && tier >= 0) { const j = atgt[i]; if (j >= 0 && astate[j] !== S_FREE) huntL.push(sx, sy - 20 * zoom, (isoX(rx[j], ry[j]) - camX) * zoom, (isoY(rx[j], ry[j]) - rel[j] * LIFT - camY) * zoom - 16 * zoom, aname[i] >= 0 || aname[j] >= 0 ? 1 : 0); }
    if (!fine) continue;
    const k = st === S_HUNT ? "hunt" : st === S_FLEE ? "fear" : st === S_FIGHT ? "fight" : apoison[i] > 0 ? "poison" : ahealth[i] < 45 ? "hurt" : athirst[i] > 95 ? "thirst" : ahunger[i] > 95 ? "hunger" : "";
    if (k && bubK.length < 70 && (k === "hunt" || k === "fight" || aname[i] >= 0 || i === follow || i % 3 === 0)) { bubX.push(sx); bubY.push(sy - sp.h * 0.8 * scale * zoom); bubK.push(k); }
    if (s.eyes && nightF > 0.5 && st !== S_SLEEP) for (const e of s.eyes) { eyeX.push(sx + (flip ? sp.gx - e[0] : e[0] - sp.gx) * scale * zoom); eyeY.push(crop ? sy + 2 * zoom - (sp.h * (1 - crop) - e[1]) * scale * zoom : sy - (sp.gy - e[1]) * scale * zoom); }
  }
  // everything standing, back to front; each thing casts its shadow just before it is drawn
  order.length = poolN; for (let i = 0; i < poolN; i++) order[i] = pool[i]; order.sort((a, b) => a.key - b.key);
  const shade = shA > 0.02 && tier >= 1 && gfx === 2;
  for (let i = 0; i < poolN; i++) { const o = order[i]; if (o.kind === 1) drawBlock(o, tier); else { if (shade && o.shadow) drawShadow(o); drawSprite(o); } }

  drawColonies(); drawZonesAndEffects(tileMode); if (tier >= 1) { drawParts(false); drawFlocks(); }
  if (huntL.length) { ctx.setLineDash([5, 6]); ctx.lineDashOffset = -vt * 30; ctx.lineCap = "round"; for (let k = 0; k < huntL.length; k += 5) { ctx.strokeStyle = huntL[k + 4] ? "rgba(245,184,65,.8)" : "rgba(228,87,46,.5)"; ctx.lineWidth = huntL[k + 4] ? 2.4 : 1.5; ctx.beginPath(); ctx.moveTo(huntL[k], huntL[k + 1]); ctx.lineTo(huntL[k + 2], huntL[k + 3]); ctx.stroke(); } ctx.setLineDash([]); }
  drawLight(tier); drawMarkers(tileMode, dots, tier);
}
function drawColonies() { // ants trailing round their mound, bees circling their swarm
  for (let n = 0; n < colonyL.length; n++) { const i = colonyL[n], bees = SPEC[asp[i]].flies, sx = (isoX(rx[i], ry[i]) - camX) * zoom, sy = (isoY(rx[i], ry[i]) - rel[i] * LIFT - camY) * zoom;
    ctx.fillStyle = bees ? "#F5B841" : "#3B2A1E";
    for (let k = 0; k < (bees ? 7 : 10); k++) { const a = vt * (bees ? 2.6 + (k % 3) : 0.6) + k * (bees ? 0.9 : 0.63) + i, rr = bees ? (14 + 8 * Math.sin(vt * 1.7 + k)) * zoom : (26 + 14 * Math.sin(k * 2.1 + i)) * zoom, hgt = bees ? (34 + 10 * Math.sin(vt * 2.3 + k * 1.4)) * zoom : 0, sz = Math.max(1.2, (bees ? 2.6 : 2) * zoom); ctx.fillRect(sx + Math.cos(a) * rr, sy + Math.sin(a) * rr * 0.5 - hgt, sz, sz); } }
}
function drawZonesAndEffects(tileMode) {
  for (const z of zones) { if (!onScreen(z.x, z.y)) continue; const sx = scrX(z.x, z.y), sy = tileMode ? scrY(z.x, z.y) : (isoY(z.x, z.y) - camY) * zoom, rx = z.r * 90 * zoom;
    if (z.kind === "smoke") { ctx.fillStyle = "rgba(179,185,194,.2)"; for (let k = 0; k < 7; k++) { const a = k * 0.9 + vt * 0.3; ctx.beginPath(); ctx.ellipse(sx + Math.cos(a) * rx * 0.45, sy + Math.sin(a * 1.3) * rx * 0.22 - 20 * zoom, rx * 0.55, rx * 0.3, 0, 0, 6.283); ctx.fill(); } }
    else { ctx.fillStyle = "#F5B841"; for (let k = 0; k < 40; k++) { const a = k * 2.4 + vt * (3 + k % 5), rr = (0.2 + (k * 37 % 100) / 125) * rx; ctx.fillRect(sx + Math.cos(a) * rr, sy + Math.sin(a) * rr * 0.5 - 24 * zoom - (k % 7) * 4 * zoom, 2.5, 2.5); } ctx.strokeStyle = "rgba(228,87,46,.6)"; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.ellipse(sx, sy, rx * 0.72, rx * 0.36, 0, 0, 6.283); ctx.stroke(); } }
  for (let k = effects.length - 1; k >= 0; k--) { const e = effects[k], t = (rTime - e.t0) / e.dur; if (t >= 1 || t < 0) { effects.splice(k, 1); continue; } const sx = scrX(e.x, e.y), sy = tileMode ? scrY(e.x, e.y) : (isoY(e.x, e.y) - camY) * zoom;
    if (e.kind === "puff") { ctx.strokeStyle = "rgba(244,239,227," + (0.9 * (1 - t)).toFixed(2) + ")"; ctx.lineWidth = 3; ctx.beginPath(); ctx.ellipse(sx, sy - 10 * zoom, (10 + 50 * t) * zoom, (5 + 25 * t) * zoom, 0, 0, 6.283); ctx.stroke(); }
    else if (e.kind === "ring" || e.kind === "spark") { ctx.strokeStyle = (e.kind === "ring" ? "rgba(245,184,65," : "rgba(143,214,148,") + (1 - t).toFixed(2) + ")"; ctx.lineWidth = 3; ctx.beginPath(); ctx.ellipse(sx, sy, (20 + (e.kind === "ring" ? 120 : 330) * t) * zoom, (10 + (e.kind === "ring" ? 60 : 165) * t) * zoom, 0, 0, 6.283); ctx.stroke(); }
    else if (e.kind === "heart" && zoom >= 0.3) { ctx.globalAlpha = 1 - t; const hs = 16 + 6 * Math.sin(t * 3.1416); ctx.drawImage(spriteCanvas(SPRITES.health, 1, false), sx - hs / 2, sy - 60 * zoom - 34 * t - hs / 2, hs, hs); ctx.globalAlpha = 1; }
    else if (e.kind === "bolt") { ctx.strokeStyle = "rgba(244,239,227," + (1 - t).toFixed(2) + ")"; ctx.lineWidth = 3; ctx.beginPath(); let bx = sx, by = sy; ctx.moveTo(bx, by); for (let n = 1; n <= 8; n++) { bx += ((hash2(n, e.t0 * 10 | 0) & 63) - 31) * 0.6; by -= Math.max(40, H / 8); ctx.lineTo(bx, by); } ctx.stroke(); } }
}

// ---------- overlays: light, weather, markers ----------
function worldRect(k, ox, oy) { // the visible ground as a rectangle in pattern space (pattern pixels are k tiles wide)
  let a = 1e9, b = 1e9, c = -1e9, d = -1e9;
  for (let n = 0; n < 4; n++) { const ix = camX + (n & 1 ? W : 0) / zoom, iy = camY + (n & 2 ? H : 0) / zoom, x = (ix / HW + iy / HH) / 2 / k - ox, y = (iy / HH - ix / HW) / 2 / k - oy; if (x < a) a = x; if (x > c) c = x; if (y < b) b = y; if (y > d) d = y; }
  return [a - 2, b - 2, c - a + 4, d - b + 4];
}
function drawLight(tier) {
  // cloud shadows sliding over the ground
  const day = 1 - nightF;
  if ((weather === "clear" || weather === "drought") && gfx === 2) {
    const pat = ctx._cloud || (ctx._cloud = ctx.createPattern(cloudCv, "repeat")), k = 0.2, ox = vt * 4, oy = vt * 1.6, q = worldRect(k, ox, oy);
    ctx.setTransform(HW * zoom * DPR * k, HH * zoom * DPR * k, -HW * zoom * DPR * k, HH * zoom * DPR * k, -camX * zoom * DPR, -camY * zoom * DPR); ctx.translate(ox, oy);
    ctx.globalAlpha = 0.08 + 0.14 * day; ctx.fillStyle = pat; ctx.fillRect(q[0], q[1], q[2], q[3]); ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.globalAlpha = 1;
  }
  // the colour of the hour
  if (LR < 252 || LG < 252 || LB < 252) { ctx.globalCompositeOperation = "multiply"; ctx.fillStyle = "rgb(" + (LR | 0) + "," + (LG | 0) + "," + (LB | 0) + ")"; ctx.fillRect(0, 0, W, H); ctx.globalCompositeOperation = "source-over"; }
  // things that give off light
  ctx.globalCompositeOperation = "lighter";
  if (glowX.length) { const pulse = 0.7 + 0.3 * Math.sin(vt * 2), gr = 52 * zoom; ctx.globalAlpha = 0.75 * pulse; for (let k = 0; k < glowX.length; k++) ctx.drawImage(glowCv.teal, glowX[k] - gr, glowY[k] - gr, gr * 2, gr * 2); ctx.globalAlpha = 1; }
  if (tier >= 1) drawParts(true);
  if (eyeX.length) { const er = Math.max(2.5, 5 * zoom); ctx.globalAlpha = 0.9; for (let k = 0; k < eyeX.length; k++) ctx.drawImage(glowCv.amber, eyeX[k] - er, eyeY[k] - er, er * 2, er * 2); ctx.globalAlpha = 1; }
  for (let k = 0; k < drops.length; k++) { const d = drops[k]; if (!d || d.landed || !onScreen(d.x, d.y)) continue; const sx = scrX(d.x, d.y), sy = scrY(d.x, d.y), g = ctx.createLinearGradient(0, sy - 500, 0, sy); g.addColorStop(0, "rgba(245,184,65,0)"); g.addColorStop(1, "rgba(245,184,65,.45)"); ctx.fillStyle = g; ctx.fillRect(sx - 7, sy - 500, 14, 500); }   // a beam marking where a drop will land
  if (flash > 0.02 && !calm) { ctx.fillStyle = "rgba(244,239,227," + (flash * 0.4).toFixed(3) + ")"; ctx.fillRect(0, 0, W, H); }
  ctx.globalCompositeOperation = "source-over";
  // weather in the air
  const dawnMist = hourOfDay() > 4.8 && hourOfDay() < 7.2 && weather === "clear" ? 0.14 * Math.sin((hourOfDay() - 4.8) / 2.4 * 3.1416) : 0, fogA = weather === "fog" ? 0.36 : dawnMist;
  if (fogA > 0.01) { const pat = ctx._fog || (ctx._fog = ctx.createPattern(fogCv, "repeat")); ctx.fillStyle = "rgba(226,234,232," + (fogA * 0.3).toFixed(3) + ")"; ctx.fillRect(0, 0, W, H);
    for (let l = 0; l < 2; l++) { const sc = 4.5 + l * 3, ox = -camX * zoom * (0.45 + l * 0.3) + vt * (16 + l * 10), oy = -camY * zoom * (0.45 + l * 0.3) + vt * 3; ctx.setTransform(DPR * sc, 0, 0, DPR * sc * 0.55, DPR * ox, DPR * oy); ctx.globalAlpha = fogA * (l ? 0.7 : 1); ctx.fillStyle = pat; ctx.fillRect(-ox / sc, -oy / (sc * 0.55), W / sc, H / (sc * 0.55)); }
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.globalAlpha = 1; }
  if (wetNow) { ctx.strokeStyle = "rgba(127,209,222,.42)"; ctx.lineWidth = 1; ctx.beginPath(); const n = weather === "storm" ? 190 : 110, slant = weather === "storm" ? 12 : 5; for (let k = 0; k < n; k++) { const rx = Math.random() * (W + 40), ry = Math.random() * H; ctx.moveTo(rx, ry); ctx.lineTo(rx - slant, ry + 18); } ctx.stroke(); }
  const hr = hourOfDay(), low = weather !== "clear" || gfx < 2 ? 0 : hr > 6.2 && hr < 8.4 ? Math.sin((hr - 6.2) / 2.2 * 3.1416) : hr > 16.4 && hr < 18.8 ? Math.sin((hr - 16.4) / 2.4 * 3.1416) : 0;
  if (low > 0.02 || vt < rainbowUntil) { ctx.globalCompositeOperation = "lighter";
    if (low > 0.02) { ctx.fillStyle = "rgba(255,214,150," + (0.075 * low).toFixed(3) + ")"; const lean = hr < 12 ? -0.55 : 0.55;   // shafts of low sun, slanting the way the shadows fall
      for (let k = 0; k < 6; k++) { const x0 = (((k * 0.21 + vt * 0.003) % 1.3) - 0.15) * W, wd = 50 + 45 * (k % 3); ctx.beginPath(); ctx.moveTo(x0, 0); ctx.lineTo(x0 + wd, 0); ctx.lineTo(x0 + wd + H * lean, H); ctx.lineTo(x0 + H * lean, H); ctx.closePath(); ctx.fill(); } }
    if (vt < rainbowUntil && !inPip) { const a = Math.sin((1 - (rainbowUntil - vt) / 45) * 3.1416) * 0.34, R = Math.max(W, H) * 0.66, bands = ["200,50,75", "228,87,46", "245,184,65", "143,214,148", "127,209,222", "92,120,225"];   // a rainbow once the rain has passed
      ctx.lineWidth = 8; for (let k = 0; k < bands.length; k++) { ctx.strokeStyle = "rgba(" + bands[k] + "," + a.toFixed(3) + ")"; ctx.beginPath(); ctx.arc(W * 0.6, H * 1.12, R - k * 8, 3.1416 * 1.06, 3.1416 * 1.94); ctx.stroke(); } }
    ctx.globalCompositeOperation = "source-over"; }
  // darker toward the corners, more so at night
  const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.42, W / 2, H / 2, Math.max(W, H) * 0.78); vg.addColorStop(0, "rgba(6,12,16,0)"); vg.addColorStop(1, "rgba(6,12,16," + (0.38 + 0.22 * nightF).toFixed(2) + ")"); ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
}
function bubble(x, y, kind) { // a small speech bubble with its tail on the animal
  const w = 22, hh = 18, bx = x - w / 2, by = y - hh - 7, hot = kind === "hunt" || kind === "fight";
  ctx.fillStyle = hot ? "#E4572E" : "#F4EFE3"; ctx.strokeStyle = "rgba(18,24,27,.6)"; ctx.lineWidth = 1.5; ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(bx, by, w, hh, 6); else ctx.rect(bx, by, w, hh);
  ctx.moveTo(x - 4, by + hh - 0.5); ctx.lineTo(x, by + hh + 6); ctx.lineTo(x + 4, by + hh - 0.5); ctx.fill(); ctx.stroke();
  if (kind === "fear" || kind === "hunt" || kind === "fight") { ctx.font = "800 13px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.fillStyle = hot ? "#F4EFE3" : "#E4572E"; ctx.fillText(kind === "fight" ? "#!" : kind === "hunt" ? "!" : "!!", x, by + 13.5); }
  else if (kind === "poison") { ctx.fillStyle = "#C8324B"; ctx.beginPath(); ctx.arc(x, by + 9, 5, 0, 6.283); ctx.fill(); ctx.strokeStyle = "#F4EFE3"; ctx.beginPath(); ctx.moveTo(x - 2.5, by + 6.5); ctx.lineTo(x + 2.5, by + 11.5); ctx.moveTo(x + 2.5, by + 6.5); ctx.lineTo(x - 2.5, by + 11.5); ctx.stroke(); }
  else ctx.drawImage(spriteCanvas(SPRITES[kind === "hurt" ? "health" : kind], 1, false), x - 7, by + 2, 14, 14);
}
function drawMarkers(tileMode, dots, tier) {
  for (let k = 0; k < bubK.length; k++) bubble(bubX[k], bubY[k], bubK[k]);
  for (const m of landmarks) { const sx = (isoX(m.x, m.y) - camX) * zoom, sy = (isoY(m.x, m.y) - (tileMode ? levelAt(m.x, m.y) * LIFT : 0) - camY) * zoom; if (sx < -80 || sy < -20 || sx > W + 80 || sy > H + 260) continue; label(m.name, sx, sy - 232 * zoom * Math.max(1, 0.11 / zoom) - 6, "#F4EFE3", 12); }
  for (const c of contenders) { if (!c.alive) continue; const i = c.id, sx = (isoX(rx[i], ry[i]) - camX) * zoom, sy = (isoY(rx[i], ry[i]) - (tileMode ? rel[i] * LIFT : 0) - camY) * zoom; if (sx < -60 || sy < -60 || sx > W + 60 || sy > H + 60) continue;
    if (dots) { ctx.strokeStyle = "#F5B841"; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(sx, sy, 6, 0, 6.283); ctx.stroke(); label(c.name, sx, sy - 11, "#F5B841"); }
    else { ctx.strokeStyle = "rgba(245,184,65,.75)"; ctx.lineWidth = 2; ctx.beginPath(); ctx.ellipse(sx, sy, 30 * zoom + 4, 15 * zoom + 2, 0, 0, 6.283); ctx.stroke();
      const top = sy - (c.sp.sprite.h * 0.86 + (astate[i] === S_HIDE ? 74 : 0)) * zoom - 18 + Math.sin(vt * 2.2 + i) * 2; ctx.drawImage(spriteCanvas(SPRITES.crown, 1, false), sx - 9, top - 18, 18, 18); label(c.name, sx, top + 12, "#F5B841"); } }
  if (sponsored >= 0 && astate[sponsored] !== S_FREE && !dots) { const i = sponsored, sx = (isoX(rx[i], ry[i]) - camX) * zoom, sy = (isoY(rx[i], ry[i]) - (tileMode ? rel[i] * LIFT : 0) - camY) * zoom - (SPEC[asp[i]].sprite.h * 0.86) * zoom - 16 + Math.sin(vt * 3) * 3; if (sx > -30 && sy > -30 && sx < W + 30 && sy < H + 30) ctx.drawImage(spriteCanvas(SPRITES["map-pin"], 1, false), sx - 10, sy - 20, 20, 20); }
  if (!inPip) drawArrows();
  if (follow >= 0 && astate[follow] !== S_FREE && !inPip) { const sx = (isoX(rx[follow], ry[follow]) - camX) * zoom, sy = (isoY(rx[follow], ry[follow]) - (tileMode ? rel[follow] * LIFT : 0) - camY) * zoom; ctx.strokeStyle = "#F4EFE3"; ctx.lineWidth = 2; ctx.setLineDash([8, 6]); ctx.lineDashOffset = -vt * 14; ctx.beginPath(); ctx.ellipse(sx, sy, 36 * zoom + 7, 18 * zoom + 4, 0, 0, 6.283); ctx.stroke(); ctx.setLineDash([]); }
}

// ---------- drama: slow motion on the big moments, and an inset view for the ones off screen ----------
let cineUntil = 0, cineFrom = 0, cineNext = 0, cineText = "", cineX = 0, cineY = 0, cineZ0 = 0, cineBack = false, lastZoom = 0;
const cineSlow = () => realNow < cineUntil ? 0.22 : 1;
function startCine(x, y, text) { if (realNow < cineNext) return; cineFrom = realNow; cineUntil = realNow + 1700; cineNext = realNow + 7000; cineText = text; cineX = x; cineY = y; if (!cineBack) cineZ0 = zoom; cineBack = true; }
function updateCine(real) {
  if (lastZoom && Math.abs(zoom - lastZoom) > 1e-6) cineBack = false;                 // the spectator zoomed: leave their zoom alone
  if (realNow < cineUntil && cineBack && !calm) { if (zoom < cineZ0 * 1.28 && zoom < MAX_ZOOM) zoomAt(1 + real * 0.25, scrX(cineX, cineY), scrY(cineX, cineY)); }
  else if (cineBack) { if (zoom > cineZ0 * 1.004) zoomAt(1 - real * 0.35, W / 2, H / 2); else cineBack = false; }
  lastZoom = zoom;
  if (pip.until && realNow > pip.until) { pip.until = 0; $("pipbox").classList.remove("show"); }
}
function drawCine() { // letterbox bars and a caption while time is slowed
  const t = realNow - cineFrom, left = cineUntil + 500 - realNow; if (!cineUntil || left <= 0) return;
  const k = Math.min(1, t / 250, left / 500), bar = H * 0.075 * k; ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.fillStyle = "rgba(8,12,14,.92)"; ctx.fillRect(0, 0, W, bar); ctx.fillRect(0, H - bar, W, bar);
  ctx.globalAlpha = k; label(cineText, W / 2, H - bar / 2 + 6, "#F5B841", Math.min(22, 13 + W / 120)); ctx.globalAlpha = 1;
}
const pip = { until: 0, id: -1, x: 0, y: 0 }, pipCv = $("pip"), pipCtx = pipCv.getContext("2d");
function pipShow(id, x, y, text) { pip.id = id; pip.x = x; pip.y = y; pip.until = realNow + 7500; $("pipcap").textContent = text; $("pipbox").classList.add("show"); }
$("pipbox").addEventListener("pointerdown", () => { if (pip.id >= 0 && astate[pip.id] !== S_FREE) watch(pip.id); else { manual(); if (zoom < 0.5) zoom = 0.8; centerOn(pip.x, pip.y); } pip.until = 1; });
function drawPip() { // the same renderer, pointed somewhere else, into the small canvas
  if (!pip.until) return; if (pip.id >= 0 && astate[pip.id] !== S_FREE) { pip.x = rx[pip.id]; pip.y = ry[pip.id]; }
  const keep = [ctx, W, H, DPR, zoom, camX, camY]; ctx = pipCtx; W = 300; H = 180; DPR = 2; zoom = 0.62; centerOn(pip.x, pip.y); inPip = true;
  try { drawWorld(); } finally { inPip = false; ctx = keep[0]; W = keep[1]; H = keep[2]; DPR = keep[3]; zoom = keep[4]; camX = keep[5]; camY = keep[6]; }
}
const nameOf = i => aname[i] >= 0 && contenders[aname[i]] ? contenders[aname[i]].name : "The " + SPEC[asp[i]].label;
let farThunderAt = 0;
function emit(type, a, b, c) { // the simulation says what just happened; this decides how to show it
  showEvent(type, a, b, c);
  switch (type) {
    case "strike": {
      const x = ax[b], y = ay[b], vis = onScreen(x, y), star = aname[a] >= 0 || aname[b] >= 0 || a === follow || b === follow || a === sponsored || b === sponsored;
      if (vis) { sparkBurst(x, y, c === "miss" ? 3 : 9, true); if (c !== "miss") shake = Math.max(shake, c === "kill" ? 8 : 5); sfx(c === "miss" ? "whiff" : "hit", x, y); if (c === "kill") sfx(SPEC[asp[a]].key === "jaguar" ? "roar" : SPEC[asp[a]].key === "harpy-eagle" ? "screech" : "squeak", x, y); }
      if (star) { const text = c === "kill" ? (aname[b] >= 0 ? nameOf(b) + " is taken" : nameOf(a) + " strikes") : c === "wound" ? (aname[b] >= 0 ? nameOf(b) + " is mauled, and breaks free" : nameOf(a) + " draws blood") : c === "kick" ? nameOf(b) + " kicks back" : (aname[b] >= 0 ? nameOf(b) + " slips away" : nameOf(a) + " misses");
        if (vis) startCine(x, y, text); else if (!dirCam) pipShow(c === "kill" ? a : b, x, y, text); }
      break; }
    case "hunt": if (aname[a] >= 0 || aname[b] >= 0) { if (dirCam) dirAt = Math.min(dirAt, realNow + 400); else if (!onScreen(ax[a], ay[a])) pipShow(a, ax[a], ay[a], aname[b] >= 0 ? nameOf(b) + " is being hunted" : nameOf(a) + " is hunting"); } if (SPEC[asp[a]].key === "jaguar") sfx("growl", ax[a], ay[a]); break;
    case "fight": if (aname[a] >= 0 || aname[b] >= 0) { if (dirCam) dirAt = Math.min(dirAt, realNow + 400); else if (!onScreen(ax[a], ay[a])) pipShow(a, ax[a], ay[a], nameOf(aname[a] >= 0 ? a : b) + " squares up to a rival"); } sfx("growl", ax[a], ay[a]); break;
    case "death": if (onScreen(ax[a], ay[a])) { if (b === "drowned") { splash(ax[a], ay[a], 8); sfx("splash", ax[a], ay[a]); } else if (b !== "killed") sfx("squeak", ax[a], ay[a]); } break;
    case "birth": sfx("chime", ax[a], ay[a]); break;
    case "drink": if (onScreen(ax[a], ay[a]) && zoom >= 0.45) { const g = part("ring", ax[a], ay[a], 0, 1.2); if (g) g.c = 18; } break;
    case "claim": if (onScreen(ax[a], ay[a])) { sparkBurst(ax[a], ay[a], 7, false); sfx("chime", ax[a], ay[a]); } break;
    case "launch": sfx("whistle"); break;
    case "land": if (onScreen(a, b)) { sparkBurst(a, b, 4, true); shake = Math.max(shake, 4); } sfx("thud", a, b); break;
    case "bolt": if (onScreen(a, b)) { flash = 1; shake = Math.max(shake, 6); sfx("thunder"); } else if (realNow - farThunderAt > 4000) { farThunderAt = realNow; sfx("rumble"); } break;
    case "fell": sfx("sting"); if (!dirCam && !onScreen(ax[a], ay[a])) pipShow(a, ax[a], ay[a], nameOf(a) + " has fallen"); break;
    case "win": sfx("fanfare"); break;
    case "flood": sfx("thunder"); break;
  }
}
function sceneResize() { lastZoom = 0; }
