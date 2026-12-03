"use strict";
// ---------------------------------------------------------------------------
// EcoFight world demo: the jungle itself. Shared by both views.
// The rules of life, the weather, the Contenders, drops, the prediction pool, the panels: everything
// except how it is drawn. The 2D view is view2d.js + scene.js; the 3D view is models3d.js + view3d.js.
// A view supplies: start, lookAt, watch, closeIn, onScreen, screenToWorld, mapChanged, emit, cineSlow.
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// EcoFight world demo. A visual prototype, not the real simulation engine:
// a large isometric jungle with free (not tile-by-tile) movement, plus stand-ins
// for the spectator features (Contenders, drops, one prediction market, the
// narrator feed, director events, The Flood). Names and prices follow
// documentation/canon.md; timings are shortened so things happen while you watch.
// URL options:  ?size=500  &animals=3700  &seed=7  &view=3d   (more in assets/README.md)
// ---------------------------------------------------------------------------
const Q = new URLSearchParams(location.search);
const N = Math.max(64, Math.min(2048, +Q.get("size") || 500));         // tiles per side; 500 is the size chosen for the game (canon section 2)
const ANIMALS = Math.max(50, Math.min(60000, +Q.get("animals") || Math.round(N * N / 68)));
const SEED = (+Q.get("seed") || 7) >>> 0;
const TW = 128, TH = 64, HW = 64, HH = 32;                              // tile diamond size in px
const $ = id => document.getElementById(id);
const VIEW3D = Q.get("view") === "3d";   // which view draws the jungle
if (VIEW3D && document.body.classList) document.body.classList.add("v3d");
let follow = -1;                          // the animal the camera is following, or -1
const calm = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------- random + noise ----------
function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const rnd = mulberry32(SEED);
function hash2(x, y) { let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(SEED, 2246822519) | 0; h = Math.imul(h ^ h >>> 13, 1274126177); return (h ^ h >>> 16) >>> 0; }
function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash2(xi, yi) / 4294967296, b = hash2(xi + 1, yi) / 4294967296, c = hash2(xi, yi + 1) / 4294967296, d = hash2(xi + 1, yi + 1) / 4294967296;
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, y, oct) { let s = 0, amp = 0.5, f = 1, norm = 0; for (let i = 0; i < oct; i++) { s += amp * vnoise(x * f, y * f); norm += amp; amp *= 0.5; f *= 2.03; } return s / norm; }

// ---------- terrain ----------
const T_JUNGLE = 0, T_GRASS = 1, T_WATER = 2, T_MUD = 3, T_ROCK = 4, T_SWAMP = 5;
const TILE_KEYS = ["jungle-floor", "grass", "water", "mud", "rock", "swamp"];
const TILE_RGB = [[84, 122, 52], [98, 176, 104], [35, 150, 176], [140, 104, 72], [123, 130, 140], [96, 116, 78]];
const terrain = new Uint8Array(N * N);
const waterDist = new Uint8Array(N * N);
// Elevation 0-3, drawn as 32px steps. Water sits lower than the plateau it crosses, so rivers cut gorges and fall where the ground steps down.
const level = new Uint8Array(N * N), floodKey = new Uint8Array(N * N), clearTile = new Uint8Array(N * N);
const LIFT = 32, LV1 = 0.6, LV2 = 0.67, LV3 = 0.745;
function generateTerrain() {
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
    const e = fbm(c / 90, r / 90, 4), m = fbm(c / 60 + 300, r / 60 + 300, 3);
    const rv1 = Math.abs(fbm(c / 230 + 50, r / 230 + 50, 3) - 0.5), rv2 = Math.abs(fbm(c / 170 + 900, r / 170 + 900, 2) - 0.5);
    let t = T_JUNGLE;
    if (rv1 < 0.0075 || rv2 < 0.0045 || e < 0.345) t = T_WATER;
    else if (e < 0.66 && vnoise(c / 9 + 700, r / 9 + 700) > 0.9) t = T_WATER;                 // watering holes, so no part of the jungle is hopelessly far from a drink
    else if (e > 0.69) t = T_ROCK;
    else if (m > 0.585 && e < 0.5) t = T_SWAMP;
    else if (m < 0.455) t = T_GRASS;
    terrain[r * N + c] = t;
    const hgt = fbm(c / 90, r / 90, 2); let lv = hgt > LV3 ? 3 : hgt > LV2 ? 2 : hgt > LV1 ? 1 : 0; if (t === T_WATER) lv >>= 1; level[r * N + c] = lv;
  }
  // distance to the nearest water tile (breadth-first), used for drinking, mud banks and the flood
  waterDist.fill(255);
  const queue = new Int32Array(N * N); let head = 0, tail = 0;
  for (let i = 0; i < N * N; i++) if (terrain[i] === T_WATER) { waterDist[i] = 0; queue[tail++] = i; }
  while (head < tail) {
    const i = queue[head++], d = waterDist[i]; if (d >= 254) continue;
    const c = i % N, r = (i / N) | 0;
    if (c > 0 && waterDist[i - 1] > d + 1) { waterDist[i - 1] = d + 1; queue[tail++] = i - 1; }
    if (c < N - 1 && waterDist[i + 1] > d + 1) { waterDist[i + 1] = d + 1; queue[tail++] = i + 1; }
    if (r > 0 && waterDist[i - N] > d + 1) { waterDist[i - N] = d + 1; queue[tail++] = i - N; }
    if (r < N - 1 && waterDist[i + N] > d + 1) { waterDist[i + N] = d + 1; queue[tail++] = i + N; }
  }
  for (let i = 0; i < N * N; i++) {
    const t = terrain[i];
    if (t !== T_WATER && t !== T_ROCK && waterDist[i] <= 2 && (hash2(i % N + 7, (i / N | 0) + 13) & 255) < (waterDist[i] === 1 ? 190 : 70)) terrain[i] = T_MUD;
  }
  for (let i = 0; i < N * N; i++) floodKey[i] = Math.min(255, waterDist[i] + level[i] * 10);   // the flood takes low ground near water first; high ground is the last dry land
}
const terrainAt = (x, y) => (x < 0 || y < 0 || x >= N || y >= N) ? T_WATER : terrain[(y | 0) * N + (x | 0)];
const levelAt = (x, y) => (x < 0 || y < 0 || x >= N || y >= N) ? 0 : level[(y | 0) * N + (x | 0)];
const floodKeyAt = (x, y) => (x < 0 || y < 0 || x >= N || y >= N) ? 0 : floodKey[(y | 0) * N + (x | 0)];
const waterDistAt = (x, y) => (x < 0 || y < 0 || x >= N || y >= N) ? 0 : waterDist[(y | 0) * N + (x | 0)];
// The flood: land within floodInt tiles of water is under water. Distance from water stands in for elevation here.
let floodLevel = 0, floodInt = 0, floodPhase = 0, floodMax = 0, floodHold = 0, floodFinale = false;
const floodedAt = (x, y) => floodInt > 0 && floodKeyAt(x, y) <= floodInt && terrainAt(x, y) !== T_WATER;

// ---------- flora: decided by a hash of the tile, placed anywhere inside it ----------
const F_NONE = 0, F_KAPOK = 1, F_FIG = 2, F_BAMBOO = 3, F_BERRY = 4, F_GLOW = 5, F_CRIMSON = 6;
const FLORA_KEYS = [null, "kapok-tree", "fig-tree", "bamboo", "berry-bush", "glowcap", "crimson-cap"];
const FLORA_TABLE = [ // cumulative chances out of 1000 per terrain: [limit, type] pairs
  [[200, F_KAPOK], [300, F_FIG], [390, F_BAMBOO], [520, F_BERRY], [535, F_GLOW], [542, F_CRIMSON]],   // jungle
  [[25, F_FIG], [150, F_BERRY], [165, F_BAMBOO], [172, F_CRIMSON]],                  // grass
  [],                                                                                // water
  [[40, F_BAMBOO], [60, F_BERRY]],                                                   // mud
  [[20, F_CRIMSON], [35, F_KAPOK]],                                                  // rock
  [[110, F_GLOW], [200, F_CRIMSON], [270, F_BAMBOO], [300, F_KAPOK]],                // swamp
];
function floraType(c, r) {
  if (c < 0 || r < 0 || c >= N || r >= N || clearTile[r * N + c]) return F_NONE;
  const table = FLORA_TABLE[terrain[r * N + c]], p = hash2(c + 1013, r + 7919) % 1000;
  for (let i = 0; i < table.length; i++) if (p < table[i][0]) return table[i][1];
  return F_NONE;
}
const floraOX = (c, r) => 0.15 + 0.7 * ((hash2(c + 31, r + 57) & 1023) / 1023);
const floraOY = (c, r) => 0.15 + 0.7 * ((hash2(c + 91, r + 17) & 1023) / 1023);
const eaten = new Map(); // tile index -> sim time when the plant has regrown
const MENU_GLOW = [F_GLOW], MENU_CRIMSON = [F_CRIMSON];

// ---------- sprites ----------
const SPRITES = {};
function defSprite(key, dir, w, h, gx, gy) { SPRITES[key] = { key, src: dir + "/" + key + ".svg", w, h, gx, gy, img: null, cache: {} }; }
TILE_KEYS.forEach(k => defSprite(k, "tiles", 128, 96, 64, 0));
defSprite("kapok-tree", "flora", 128, 192, 64, 176); defSprite("fig-tree", "flora", 128, 192, 64, 176);
["bamboo", "berry-bush", "glowcap", "crimson-cap"].forEach(k => defSprite(k, "flora", 64, 64, 32, 56));
["jaguar", "python", "crocodile", "harpy-eagle", "capybara", "tapir", "monkey"].forEach(k => defSprite(k, "fauna", 96, 96, 48, 84));
["toucan", "frog", "ant-colony", "bee-swarm"].forEach(k => defSprite(k, "fauna", 64, 64, 32, 56));
["first-aid-kit", "water-canteen", "meat-cache", "fruit-crate", "camo-paint", "fertilizer", "rain-totem", "smoke-bomb", "hornet-nest", "drop-crate"].forEach(k => defSprite(k, "items", 64, 64, 32, 56));
["health", "hunger", "thirst", "energy", "fear", "crown", "map-pin"].forEach(k => defSprite(k, "ui", 32, 32, 16, 16));
const BUCKETS = [0.125, 0.25, 0.5, 1, 2];
function spriteCanvas(sp, scale, flip) {
  let b = BUCKETS.length - 1; for (let i = 0; i < BUCKETS.length; i++) if (BUCKETS[i] >= scale) { b = i; break; }
  const id = b * 2 + (flip ? 1 : 0); let cv = sp.cache[id];
  if (!cv) {
    const s = BUCKETS[b]; cv = document.createElement("canvas"); cv.width = Math.ceil(sp.w * s); cv.height = Math.ceil(sp.h * s);
    const g = cv.getContext("2d"); if (flip) { g.translate(cv.width, 0); g.scale(-1, 1); }
    g.drawImage(sp.img, 0, 0, cv.width, cv.height); sp.cache[id] = cv;
  }
  return cv;
}
function loadSprites() {
  return Promise.all(Object.values(SPRITES).map(sp => new Promise((resolve, reject) => {
    const img = new Image(); img.onload = () => { sp.img = img; resolve(); }; img.onerror = () => { if (sp.optional) { delete SPRITES[sp.key]; resolve(); } else reject(new Error("Could not load " + sp.src)); }; img.src = sp.src;
  })));
}

// ---------- species ----------
// speeds are tiles per second; "share" follows the starting counts in documentation/canon.md
const SPEC = [
  { key: "jaguar",      share: 4,  spd: 1.5, sprint: 4.4, see: 7, stam: 7,  hunts: ["capybara", "tapir", "monkey"], herd: 1, nocturnal: true, scavenges: true, fights: true, dot: "#F5B841" },
  { key: "python",      share: 6,  spd: 0.5, sprint: 2.5, see: 6, stam: 5,  hunts: ["frog", "toucan"], herd: 1, nocturnal: true, slowGut: true, dot: "#7A9A3A" },
  { key: "crocodile",   share: 5,  spd: 0.6, sprint: 3.4, see: 4, stam: 3,  hunts: ["capybara", "tapir", "monkey"], herd: 2, swims: true, maxWater: 2, nocturnal: true, slowGut: true, scavenges: true, fights: true, dot: "#1F4D33" },
  { key: "harpy-eagle", share: 4,  spd: 2.6, sprint: 6.0, see: 8, stam: 6,  hunts: ["monkey", "toucan", "frog"], herd: 1, flies: true, dot: "#F4EFE3" },
  { key: "capybara",    share: 40, spd: 1.0, sprint: 3.3, see: 6, eats: [F_BERRY], grazes: true, herd: 9, swims: true, dot: "#9C7350" },
  { key: "tapir",       share: 16, spd: 0.9, sprint: 3.1, see: 5, eats: [F_BERRY, F_BAMBOO, F_FIG], herd: 2, tough: true, dot: "#3B2A1E" },
  { key: "monkey",      share: 30, spd: 1.4, sprint: 3.7, see: 7, eats: [F_FIG, F_BERRY], herd: 7, climbs: true, dot: "#D9C08A" },
  { key: "toucan",      share: 24, spd: 2.0, sprint: 4.6, see: 7, eats: [F_FIG, F_BERRY], herd: 4, flies: true, dot: "#E4572E" },
  { key: "frog",        share: 60, spd: 0.6, sprint: 2.4, see: 3, insects: true, herd: 6, swims: true, maxWater: 5, hops: true, nocturnal: true, dot: "#8FD694" },
  { key: "ant-colony",  share: 12, spd: 0,   sprint: 0,   see: 0, colony: true, herd: 1, dot: "#6B4A32" },
  { key: "bee-swarm",   share: 8,  spd: 0.5, sprint: 0.5, see: 0, colony: true, herd: 1, flies: true, dot: "#F5B841" },
];
SPEC.forEach((s, i) => { s.id = i; s.sprite = SPRITES[s.key]; s.label = s.key.replace("-", " "); });
SPEC.forEach(s => { s.preyMask = 0; (s.hunts || []).forEach(k => { s.preyMask |= 1 << SPEC.findIndex(o => o.key === k); }); });
SPEC.forEach(s => { s.threatMask = 0; SPEC.forEach(o => { if (o.preyMask & (1 << s.id)) s.threatMask |= 1 << o.id; }); });
const ADULT = 150; // seconds of sim time until a newborn is grown

// ---------- animals (struct of arrays; positions are continuous, in tile units) ----------
const CAP = ANIMALS * 2;
const ax = new Float32Array(CAP), ay = new Float32Array(CAP), avx = new Float32Array(CAP), avy = new Float32Array(CAP);
const atx = new Float32Array(CAP), aty = new Float32Array(CAP), ahead = new Float32Array(CAP), atimer = new Float32Array(CAP);
const ahunger = new Float32Array(CAP), athirst = new Float32Array(CAP), aage = new Float32Array(CAP), astam = new Float32Array(CAP), aphase = new Float32Array(CAP);
const ahealth = new Float32Array(CAP), apoison = new Float32Array(CAP), acamo = new Float32Array(CAP), alife = new Float32Array(CAP), awet = new Float32Array(CAP), aelev = new Float32Array(CAP), aact = new Float32Array(CAP);
// The jungle advances in fixed steps of TICK seconds (10 per second, canon section 3), the way the game server will. Frames in between are drawn by
// sliding each animal from where it was one step ago (apx, apy, ape) to where it is now; rx, ry, rel hold the position to draw this frame.
const TICK = 0.1; let tickNo = 0, tickAcc = 0, tickAlpha = 0, rTime = 0, rLead = 0;
const apx = new Float32Array(CAP), apy = new Float32Array(CAP), ape = new Float32Array(CAP), rx = new Float32Array(CAP), ry = new Float32Array(CAP), rel = new Float32Array(CAP);
const akills = new Uint16Array(CAP), akids = new Uint16Array(CAP);
const asp = new Uint8Array(CAP), astate = new Uint8Array(CAP), aflip = new Uint8Array(CAP), atgt = new Int32Array(CAP), aparent = new Int32Array(CAP), aname = new Int16Array(CAP);
const S_FREE = 0, S_WANDER = 1, S_TO_WATER = 2, S_TO_FOOD = 3, S_BUSY = 4, S_FLEE = 5, S_HUNT = 6, S_REST = 7, S_DEAD = 8, S_SLEEP = 9, S_HIDE = 10, S_FIGHT = 11, S_TO_DROP = 12, S_TO_CARCASS = 13;
const STATE_NAMES = ["", "wandering", "heading to water", "heading to food", "eating or drinking", "fleeing", "hunting", "resting", "dead", "asleep", "hiding in a tree", "fighting a rival", "going for a drop", "going to a carcass"];
let highWater = 0; const freeList = []; const counts = new Int32Array(SPEC.length), startCounts = new Int32Array(SPEC.length);
let simTime = 0, births = 0, kills = 0, realNow = 0;
const deaths = { starved: 0, dehydrated: 0, killed: 0, poisoned: 0, drowned: 0, "old-age": 0 };   // the causes listed in the simulation rules

function suitable(s, x, y) {
  const t = terrainAt(x, y), wd = waterDistAt(x, y);
  if (s.key === "crocodile") return wd <= 1;
  if (s.key === "frog") return t !== T_WATER && wd <= 4;
  if (t === T_WATER) return false;
  if (s.key === "capybara") return t === T_GRASS || t === T_MUD;
  if (s.key === "python") return t === T_ROCK || t === T_JUNGLE;
  if (s.key === "ant-colony") return t === T_JUNGLE || t === T_GRASS;
  if (s.flies || s.key === "tapir") return true;
  return t === T_JUNGLE || t === T_SWAMP;
}
function spawn(spId, x, y, age) {
  const i = freeList.length ? freeList.pop() : (highWater < CAP ? highWater++ : -1); if (i < 0) return -1;
  ax[i] = x; ay[i] = y; avx[i] = avy[i] = 0; asp[i] = spId; astate[i] = S_WANDER; atgt[i] = -1; ahead[i] = rnd() * 6.283;
  ahunger[i] = rnd() * 45; athirst[i] = rnd() * 45; aage[i] = age; atimer[i] = rnd() * 3; astam[i] = 0; aphase[i] = rnd() * 6.283; aflip[i] = rnd() < 0.5 ? 1 : 0;
  aelev[i] = levelAt(x, y); aact[i] = 0; apx[i] = rx[i] = x; apy[i] = ry[i] = y; ape[i] = rel[i] = aelev[i]; akills[i] = akids[i] = 0; ahealth[i] = 100; apoison[i] = 0; acamo[i] = 0; awet[i] = 0; aparent[i] = -1; aname[i] = -1; alife[i] = 1500 + rnd() * 1200;
  counts[spId]++; return i;
}
function spawnGroup(s, n, nearX, nearY) {
  for (let tries = 0; tries < 400; tries++) {
    const x = nearX === undefined ? 2 + rnd() * (N - 4) : nearX + (rnd() - 0.5) * 30, y = nearY === undefined ? 2 + rnd() * (N - 4) : nearY + (rnd() - 0.5) * 30; if (!suitable(s, x, y)) continue;
    let made = 0;
    for (let k = 0; k < n * 6 && made < n; k++) {
      const px = x + (rnd() + rnd() - 1) * (1.5 + n * 0.25), py = y + (rnd() + rnd() - 1) * (1.5 + n * 0.25);
      if (px > 1 && py > 1 && px < N - 1 && py < N - 1 && (s.flies || s.swims || terrainAt(px, py) !== T_WATER)) { spawn(s.id, px, py, 200 + rnd() * 400); made++; }
    }
    lastGroupX = x; lastGroupY = y; return made;
  }
  return 0;
}
let lastGroupX = 0, lastGroupY = 0;
function populate() {
  const total = SPEC.reduce((a, s) => a + s.share, 0);
  for (const s of SPEC) { const want = Math.max(2, Math.round(ANIMALS * s.share / total)); let have = 0, guard = 0; while (have < want && guard++ < want * 4) have += spawnGroup(s, Math.min(want - have, Math.max(1, Math.round(s.herd * (0.6 + rnd() * 0.8))))); startCounts[s.id] = have; }
}

// ---------- spatial grid for neighbor lookups ----------
const CELL = 8, GW = Math.ceil(N / CELL), cellStart = new Int32Array(GW * GW + 1), cellItems = new Int32Array(CAP), cellOf = new Int32Array(CAP);
function rebuildGrid() {
  cellStart.fill(0);
  for (let i = 0; i < highWater; i++) { if (astate[i] === S_FREE) { cellOf[i] = -1; continue; } const c = Math.min(GW - 1, Math.max(0, (ax[i] / CELL) | 0)) + Math.min(GW - 1, Math.max(0, (ay[i] / CELL) | 0)) * GW; cellOf[i] = c; cellStart[c + 1]++; }
  for (let c = 0; c < GW * GW; c++) cellStart[c + 1] += cellStart[c];
  const fill = cellStart.slice(0, GW * GW);
  for (let i = 0; i < highWater; i++) if (cellOf[i] >= 0) cellItems[fill[cellOf[i]]++] = i;
}
function nearest(x, y, radius, test, wantDead) { // closest animal within radius that passes test(i); live ones unless wantDead
  let best = -1, bestD = radius * radius;
  const c0 = Math.max(0, ((x - radius) / CELL) | 0), c1 = Math.min(GW - 1, ((x + radius) / CELL) | 0), r0 = Math.max(0, ((y - radius) / CELL) | 0), r1 = Math.min(GW - 1, ((y + radius) / CELL) | 0);
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) { const cell = r * GW + c; for (let k = cellStart[cell]; k < cellStart[cell + 1]; k++) { const j = cellItems[k], sj = astate[j]; if (sj === S_FREE || (sj === S_DEAD) !== !!wantDead) continue; const dx = ax[j] - x, dy = ay[j] - y, d = dx * dx + dy * dy; if (d < bestD && test(j)) { bestD = d; best = j; } } }
  return best;
}
function eachNear(x, y, radius, fn) { // every live animal within radius
  const c0 = Math.max(0, ((x - radius) / CELL) | 0), c1 = Math.min(GW - 1, ((x + radius) / CELL) | 0), r0 = Math.max(0, ((y - radius) / CELL) | 0), r1 = Math.min(GW - 1, ((y + radius) / CELL) | 0), rr = radius * radius;
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) { const cell = r * GW + c; for (let k = cellStart[cell]; k < cellStart[cell + 1]; k++) { const j = cellItems[k]; if (astate[j] === S_DEAD || astate[j] === S_FREE) continue; const dx = ax[j] - x, dy = ay[j] - y; if (dx * dx + dy * dy <= rr) fn(j); } }
}
function scare(x, y, radius, seconds) { eachNear(x, y, radius, j => { const s = SPEC[asp[j]]; if (s.colony || astate[j] === S_HIDE) return; ahead[j] = Math.atan2(ay[j] - y, ax[j] - x) + (rnd() - 0.5) * 0.6; astate[j] = S_FLEE; atimer[j] = seconds * (0.7 + rnd() * 0.5); }); }

// ---------- time, weather, effects ----------
const gameHours = () => simTime / 10 + 8;                       // one in-game day = 4 real minutes at 1x in this demo (canon: 24)
function hourOfDay() { return gameHours() % 24; }
function isNight() { const h = hourOfDay(); return h >= 20 || h < 5; }
let weather = "clear", weatherUntil = 0, heatUntil = 0, bloomUntil = 0, sporeUntil = 0, boltAt = 0, flash = 0;
let thirstMul = 1, growMul = 1, seeMul = 1;
const WEATHER_TEXT = { clear: "clear", rain: "rain", fog: "fog", storm: "storm", drought: "drought" };
function setWeather(w, seconds) {
  weather = w; weatherUntil = simTime + seconds;
  if (w === "rain" || w === "storm") for (const [k, v] of eaten) eaten.set(k, simTime + (v - simTime) * 0.4);    // rain brings plants back sooner
}
function updateWeather(dt) {
  if (weather !== "clear" && simTime > weatherUntil) { weather = "clear"; say("The sky clears."); }
  const wet = weather === "rain" || weather === "storm";
  thirstMul = wet ? -1.6 : weather === "drought" ? 1.7 : simTime < heatUntil ? 1.35 : 1;
  growMul = wet ? 0.4 : weather === "drought" ? 2 : 1;
  seeMul = weather === "fog" ? 0.5 : 1;
  if (weather === "storm" && simTime > boltAt) {
    // lightning lands where the storm puts it, not where anyone is looking, so every spectator sees the same strike; a bigger map gets more of it
    boltAt = simTime + (2 + rnd() * 4) * Math.min(1, 160000 / (N * N)); const bx = 2 + rnd() * (N - 4), by = 2 + rnd() * (N - 4);
    fx("bolt", bx, by, 0.5); scare(bx, by, 5, 4); emit("bolt", bx, by);
  }
}
const effects = [];
function fx(kind, x, y, dur) { if (effects.length < 300 && (kind === "bolt" || kind === "smoke" || onScreen(x, y))) effects.push({ kind, x, y, t0: simTime, dur }); }
const zones = []; // lingering hazards from drops: { kind: "hornet" | "smoke", x, y, r, until }

// ---------- feed and banner ----------
const feedEl = $("feed"); let bannerUntil = 0;
function clockText() { const h = hourOfDay(), hh = Math.floor(h), mm = Math.floor((h - hh) * 60); return String(hh).padStart(2, "0") + ":" + String(mm).padStart(2, "0"); }
function say(text, x, y, tone) {
  const el = document.createElement("div"), t = document.createElement("small"); t.textContent = clockText(); el.appendChild(t); el.appendChild(document.createTextNode(text));
  if (tone) el.className = tone;
  if (x !== undefined) { el.classList.add("go"); el.title = "Go there"; el.addEventListener("pointerdown", () => lookAt(x, y)); }
  feedEl.prepend(el); if (feedEl.children.length > 40) feedEl.lastChild.remove();
}
function banner(text) { const b = $("banner"); b.textContent = text; b.classList.add("show"); bannerUntil = realNow + 5500; }

// ---------- Contenders ----------
const NAMES = { jaguar: ["Kira", "Onyx", "Sable"], python: ["Sombra", "Coil", "Vine"], crocodile: ["Old Snap", "Gravel", "Mudjaw"], "harpy-eagle": ["Zephyr", "Talon", "Gale"], capybara: ["Biscuit", "Mossy", "Pebble", "Dumpling"], tapir: ["Tank", "Dozer", "Bramble", "Juniper"], monkey: ["Pip", "Mango", "Fidget", "Coco"], toucan: ["Beaky", "Kiwi", "Papaya"], frog: ["Hopper", "Blip", "Puddle"] };
const LINEUP = ["jaguar", "python", "crocodile", "harpy-eagle", "capybara", "capybara", "tapir", "tapir", "monkey", "monkey", "toucan", "frog"];   // 12 per season
let contenders = [], season = 0, seasonOver = false, nextSeasonAt = 0, contendersDirty = true;
const who = c => c.name + " the " + c.label;
function newSeason() {
  for (const c of contenders) if (c.alive && aname[c.id] === contenders.indexOf(c)) aname[c.id] = -1;
  season++; seasonOver = false; contenders = []; const used = {};
  for (const key of LINEUP) {
    const s = SPEC.find(o => o.key === key), pool = [];
    for (let i = 0; i < highWater; i++) if (asp[i] === s.id && astate[i] !== S_FREE && astate[i] !== S_DEAD && aname[i] < 0 && aage[i] > ADULT) pool.push(i);
    if (!pool.length) continue;
    const id = pool[(rnd() * pool.length) | 0], n = used[key] = (used[key] || 0) + 1, list = NAMES[key];
    aname[id] = contenders.length; ahealth[id] = 100; apoison[id] = 0; alife[id] = aage[id] + 4000;
    contenders.push({ id, name: list[(season - 1 + n - 1) % list.length], label: s.label, sp: s, alive: true, since: simTime, points: 0, meals: 0, kids: 0, cause: "" });
  }
  contendersDirty = true; market = null; marketAt = simTime + 3;
  say("Season " + season + " begins. Twelve Contenders, one jungle. Do try to keep up.", undefined, undefined, "big"); banner("Season " + season + ": 12 Contenders enter the jungle");
}
function scoreContenders() { for (const c of contenders) if (c.alive) c.points = Math.floor((simTime - c.since) / 10) + 25 * c.kids + 2 * c.meals; }   // legacy points, canon section 4
function meal(i) { const c = aname[i]; if (c >= 0 && contenders[c]) contenders[c].meals++; }
function contenderFell(ci, cause, by) {
  const c = contenders[ci]; if (!c || !c.alive) return; scoreContenders(); c.alive = false; contendersDirty = true;
  const how = cause === "killed" ? (by >= 0 ? "taken by a " + SPEC[asp[by]].label : "killed") : cause === "old-age" ? "of old age" : cause;
  c.cause = how; emit("fell", c.id); say(who(c) + " has fallen: " + how + ". " + c.points + " legacy points.", ax[c.id], ay[c.id], "bad"); banner(who(c) + " has fallen");
  if (market && market.c === ci && market.state !== "settled") settleMarket(false);
  const left = contenders.filter(o => o.alive); if (left.length <= 1 && !seasonOver) endSeason();
}
function endSeason() {
  scoreContenders(); seasonOver = true; nextSeasonAt = simTime + 45; emit("win");
  const left = contenders.filter(o => o.alive).sort((a, b) => b.points - a.points), w = left[0];
  if (w) { say(who(w) + " wins season " + season + " with " + w.points + " legacy points" + (left.length > 1 ? ", ahead of " + (left.length - 1) + " other survivor" + (left.length > 2 ? "s" : "") : "") + ".", ax[w.id], ay[w.id], "big"); banner(who(w) + " wins season " + season); }
  else { say("No Contender outlived season " + season + ". The jungle keeps the crown.", undefined, undefined, "big"); banner("Season " + season + " ends with no survivor"); }
  if (market && market.state !== "settled") settleMarket(contenders[market.c].alive);
}

// ---------- one prediction market (parimutuel pool, 5% cut, whole Seeds; canon section 6) ----------
let seeds = 500, stakeSize = 50, market = null, marketAt = 3, dripAt = 300000;
function nextHour(h) { const g = gameHours(), base = Math.floor(g / 24) * 24 + h; return base > g + 6 ? base : base + 24; }
function openMarket() {
  const alive = []; contenders.forEach((c, i) => { if (c.alive) alive.push(i); }); if (alive.length < 2 || seasonOver) return;
  const c = alive[(rnd() * alive.length) | 0], settleAt = nextHour(5);
  market = { c, state: "open", lockAt: Math.max(gameHours() + 2, settleAt - 11), settleAt, yes: 150 + ((rnd() * 250) | 0), no: 150 + ((rnd() * 250) | 0), myYes: 0, myNo: 0, crowdAt: simTime, result: "" };
}
function updateMarket() {
  if (!market) { if (simTime > marketAt && contenders.length) openMarket(); return; }
  const g = gameHours();
  if (market.state === "open") {
    if (simTime > market.crowdAt) { market.crowdAt = simTime + 1; const amt = 5 + ((rnd() * 40) | 0); if (rnd() < (contenders[market.c].sp.preyMask ? 0.68 : 0.5)) market.yes += amt; else market.no += amt; }   // the other spectators, simulated
    if (g >= market.lockAt) market.state = "locked";
  } else if (market.state === "locked" && g >= market.settleAt) settleMarket(true);
  else if (market.state === "settled" && simTime > marketAt) market = null;
}
function settleMarket(survived) {
  const m = market, pool = m.yes + m.no + m.myYes + m.myNo, cut = Math.floor(pool * 0.05), winTotal = survived ? m.yes + m.myYes : m.no + m.myNo, mine = survived ? m.myYes : m.myNo, staked = m.myYes + m.myNo;
  let share = 0; if (winTotal <= 0) share = staked; else if (mine > 0) share = Math.floor(mine * (pool - cut) / winTotal);   // shares round down
  seeds += share; m.state = "settled"; marketAt = simTime + 12;
  m.result = contenders[m.c].name + (survived ? " survived." : " fell.") + (staked ? " Your share: " + share + " Seeds (you staked " + staked + ")." : "");
  if (staked) say("Prediction settled. " + m.result, undefined, undefined, share >= staked ? "good" : "bad");
}
function stake(yes) {
  const m = market; if (!m || m.state !== "open") return; const amt = Math.min(stakeSize, seeds, 1000 - m.myYes - m.myNo); if (amt < 10) return;   // minimum 10, maximum 1,000 per market
  seeds -= amt; if (yes) m.myYes += amt; else m.myNo += amt;
}

// ---------- drops (prices and effects from canon section 5) ----------
const ITEMS = [
  { key: "first-aid-kit", price: 150, portions: 1, tip: "Whoever claims it gains 60 health and is cured of poison" },
  { key: "water-canteen", price: 60, portions: 5, life: 30, tip: "A temporary water source: 5 drinks" },
  { key: "meat-cache", price: 120, portions: 4, tip: "4 meat portions for hunters" },
  { key: "fruit-crate", price: 80, portions: 6, tip: "6 fruit portions for plant eaters" },
  { key: "camo-paint", price: 200, portions: 1, tip: "Whoever claims it cannot be spotted by hunters for a day" },
  { key: "fertilizer", price: 100, tip: "Plants in a 5×5 area grow back at once" },
  { key: "rain-totem", price: 400, tip: "Calls rain for 6 in-game hours" },
  { key: "smoke-bomb", price: 180, tip: "Everything within 6 tiles flees; hunts are called off" },
  { key: "hornet-nest", price: 500, tip: "A hostile swarm in a 4-tile radius for 2 in-game hours" },
];
ITEMS.forEach(it => { it.label = it.key.replace(/-/g, " "); it.sprite = SPRITES[it.key]; });
const drops = [], purchases = []; let liveDrops = 0, placing = null;
const DROP_DELAY = 6; // seconds until a drop lands (canon: 10–30)
function priceOf(it) { let n = 0; for (const p of purchases) if (p.key === it.key && realNow - p.at < 600000) n++; return Math.ceil(it.price * Math.min(3, 1 + 0.15 * n)); }
function placeDrop(sx, sy) {
  const it = placing, p = screenToWorld(sx, sy), price = priceOf(it);
  if (p[0] < 1 || p[1] < 1 || p[0] > N - 1 || p[1] > N - 1 || seeds < price) return;
  seeds -= price; purchases.push({ key: it.key, at: realNow });
  let k = drops.indexOf(null); if (k < 0) k = drops.length; drops[k] = { it, x: p[0], y: p[1], landAt: simTime + DROP_DELAY, landed: false, portions: it.portions || 0, until: 0 }; liveDrops++;
  emit("launch", p[0], p[1]); say("You sent a " + it.label + ". It lands in a moment.", p[0], p[1]); setPlacing(null);
}
function landDrop(d, k) {
  d.landed = true; d.until = simTime + (d.it.life || 120); fx("ring", d.x, d.y, 1.2); const key = d.it.key; emit("land", d.x, d.y, key);
  if (d.portions) { say("A " + d.it.label + " has landed. First come, first served.", d.x, d.y); return; }
  if (key === "fertilizer") { const c0 = d.x | 0, r0 = d.y | 0; for (let r = r0 - 2; r <= r0 + 2; r++) for (let c = c0 - 2; c <= c0 + 2; c++) eaten.delete(r * N + c); fx("spark", d.x, d.y, 3); say("Fertilizer lands. The plants here are back in full.", d.x, d.y, "good"); }
  else if (key === "rain-totem") { setWeather("rain", 60); say("A rain totem takes root, and the clouds oblige.", d.x, d.y, "good"); }
  else if (key === "smoke-bomb") { scare(d.x, d.y, 6, 20); eachNear(d.x, d.y, 9, j => { if (astate[j] === S_HUNT) { astate[j] = S_REST; atimer[j] = 6; } }); zones.push({ kind: "smoke", x: d.x, y: d.y, r: 6, until: simTime + 20 }); say("Smoke! Everything nearby bolts.", d.x, d.y); }
  else if (key === "hornet-nest") { zones.push({ kind: "hornet", x: d.x, y: d.y, r: 4, until: simTime + 20 }); say("Somebody dropped a hornet nest. Charming.", d.x, d.y, "bad"); }
  drops[k] = null; liveDrops--;
}
function wantsDrop(i, s, key) {
  if (key === "first-aid-kit") return ahealth[i] < 80 || apoison[i] > 0;
  if (key === "water-canteen") return athirst[i] > 35;
  if (key === "meat-cache") return s.preyMask !== 0 && ahunger[i] > 25;
  if (key === "fruit-crate") return s.preyMask === 0 && !s.insects && ahunger[i] > 25;
  return acamo[i] <= 0;   // camo paint: whoever gets there first
}
function claimDrop(i, d, k) {
  const key = d.it.key, c = aname[i];
  if (key === "first-aid-kit") { ahealth[i] = Math.min(100, ahealth[i] + 60); apoison[i] = 0; fx("heart", ax[i], ay[i], 1.5); }
  else if (key === "water-canteen") athirst[i] = 0;
  else if (key === "meat-cache" || key === "fruit-crate") { ahunger[i] = 0; meal(i); }
  else acamo[i] = 240;
  if (c >= 0) say(who(contenders[c]) + " claimed the " + d.it.label + ".", ax[i], ay[i], "good");
  else if (d.portions === (d.it.portions || 0)) say("A " + SPEC[asp[i]].label + " got to the " + d.it.label + " first.", ax[i], ay[i]);
  if (--d.portions <= 0) { drops[k] = null; liveDrops--; }
  astate[i] = S_BUSY; atimer[i] = 2.5; emit("claim", i);
}
// In the real game the other spectators are real. Here a few made-up ones send a drop toward a Contender now and then, so the jungle feels watched.
const CROWD = ["mossfan88", "kapok_kid", "lianaqueen", "frogwatch", "tapir4ever", "nightjaguar", "seedlord", "canopy_cat", "riverrat", "ziggy", "old_snap_stan", "glowcap_gus"];
let crowdDropAt = 40;
function updateCrowd() {
  if (simTime < crowdDropAt || seasonOver) return; crowdDropAt = simTime + 35 + rnd() * 50;
  const alive = contenders.filter(c => c.alive); if (!alive.length) return;
  const c = alive[(rnd() * alive.length) | 0], i = c.id, s = c.sp, pick = rnd();
  const key = ahealth[i] < 70 || apoison[i] > 0 ? "first-aid-kit" : athirst[i] > 45 ? "water-canteen" : ahunger[i] > 40 ? (s.preyMask ? "meat-cache" : "fruit-crate") : pick < 0.12 ? "smoke-bomb" : pick < 0.3 ? "camo-paint" : pick < 0.45 ? "fertilizer" : s.preyMask ? "meat-cache" : "fruit-crate";
  const it = ITEMS.find(o => o.key === key), x = Math.max(2, Math.min(N - 2, ax[i] + (rnd() - 0.5) * 4)), y = Math.max(2, Math.min(N - 2, ay[i] + (rnd() - 0.5) * 4)), who2 = CROWD[(rnd() * CROWD.length) | 0];
  let k = drops.indexOf(null); if (k < 0) k = drops.length; drops[k] = { it, x, y, landAt: simTime + DROP_DELAY, landed: false, portions: it.portions || 0, until: 0 }; liveDrops++;
  purchases.push({ key, at: realNow }); say(who2 + " sent a " + it.label + " toward " + c.name + ".", x, y);
}
function updateDrops() {
  for (let k = 0; k < drops.length; k++) { const d = drops[k]; if (!d) continue; if (!d.landed) { if (simTime >= d.landAt) landDrop(d, k); } else if (simTime > d.until) { drops[k] = null; liveDrops--; } }
  for (let k = zones.length - 1; k >= 0; k--) if (simTime > zones[k].until) zones.splice(k, 1);
}

// ---------- director events (the list in canon section 7) ----------
let autoDirector = true, directorAt = 50, disasterDay = -1;
const MINOR = ["rain-burst", "fog-bank", "fruit-bloom", "spore-bloom", "migration", "heatwave"], DISASTER = ["drought", "storm", "river-surge"];
function startFlood(max, finale) { if (floodPhase && (floodFinale || !finale)) return false; floodPhase = 1; floodMax = max; floodFinale = finale; emit("flood"); return true; }   // the finale can take over from a river surge
function runEvent(ev) {
  if (ev === "rain-burst") { setWeather("rain", 45); say("Rain. The frogs are delighted and nobody is thirsty.", undefined, undefined, "good"); }
  else if (ev === "fog-bank") { setWeather("fog", 50); say("Fog rolls in. Nobody can see far, which suits the hunters."); }
  else if (ev === "fruit-bloom") { eaten.clear(); bloomUntil = simTime + 60; say("Fruit bloom: every fig and berry is ripe at once. Expect babies.", undefined, undefined, "good"); }
  else if (ev === "spore-bloom") { sporeUntil = simTime + 60; say("Spore bloom. The glowcaps heal; the crimson caps look far too tempting."); }
  else if (ev === "heatwave") { heatUntil = simTime + 60; say("Heatwave. Everyone is heading for water, and the crocodiles know it."); }
  else if (ev === "migration") {
    const kind = rnd() < 0.6 ? "capybara" : "tapir", s = SPEC.find(o => o.key === kind), mx = 24 + rnd() * (N - 48), my = 24 + rnd() * (N - 48); let n = 0;
    for (let g = 0; g < 8; g++) n += spawnGroup(s, 10, mx, my);
    if (n) { const herd = n + " " + s.label + (s.key === "capybara" ? "" : "s"); say("Migration: " + herd + " have wandered in. Dinner has been announced.", lastGroupX, lastGroupY); emit("migration", lastGroupX, lastGroupY, herd); }
  }
  else if (ev === "drought") { setWeather("drought", 90); say("Drought. Thirst comes faster and plants return slower.", undefined, undefined, "bad"); banner("Drought"); }
  else if (ev === "storm") { setWeather("storm", 50); boltAt = simTime + 1; say("Storm. Lightning scatters the herds.", undefined, undefined, "bad"); banner("Storm"); }
  else if (ev === "river-surge") { if (startFlood(3, false)) { say("River surge: the banks are going under.", undefined, undefined, "bad"); banner("River surge"); } }
  else if (ev === "the-flood") { if (startFlood(30, true)) { say("The Flood has begun. Get to high ground, far from the water.", undefined, undefined, "big"); banner("The Flood"); } }
}
function updateDirector() {
  if (!autoDirector || simTime < directorAt || floodPhase) return; directorAt = simTime + 70 + rnd() * 50;
  const day = Math.floor(gameHours() / 24); let ev;
  if (weather === "clear" && disasterDay !== day && rnd() < 0.22) { ev = DISASTER[(rnd() * DISASTER.length) | 0]; disasterDay = day; }   // demo: one disaster per in-game day at most
  else { ev = MINOR[(rnd() * MINOR.length) | 0]; if (weather !== "clear" && (ev === "rain-burst" || ev === "fog-bank")) ev = "fruit-bloom"; }
  runEvent(ev);
}
function updateFlood(dt) {
  if (!floodPhase) return;
  if (floodPhase === 1) { floodLevel += dt / 2; if (floodLevel >= floodMax) { floodLevel = floodMax; floodPhase = 2; floodHold = simTime + 30; } }
  else if (floodPhase === 2) { if (simTime > floodHold) floodPhase = 3; }
  else { floodLevel -= dt / 1.2; if (floodLevel <= 0) { floodLevel = 0; floodPhase = 0; say("The water is back in its banks."); if (floodFinale && !seasonOver) endSeason(); } }
  const lv = Math.floor(floodLevel); if (lv !== floodInt) { floodInt = lv; paintFlood(); }
}

// ---------- behavior ----------
function die(i, cause, by) {
  if (astate[i] === S_DEAD || astate[i] === S_FREE) return; astate[i] = S_DEAD; atimer[i] = 45; avx[i] = avy[i] = 0; counts[asp[i]]--; deaths[cause]++; if (typeof deathLog === "object") { const k = SPEC[asp[i]].key + ":" + cause; deathLog[k] = (deathLog[k] || 0) + 1; }
  if (cause === "killed" && by >= 0) kills++;
  emit("death", i, cause);
  if (aname[i] >= 0) contenderFell(aname[i], cause, by === undefined ? -1 : by);
}
function hurt(i, amount, cause, by) { ahealth[i] -= amount; if (ahealth[i] <= 0) die(i, apoison[i] > 0 && cause !== "killed" ? "poisoned" : cause, by); }
function findPlant(i, menu, reach) {
  const cx = ax[i] | 0, cy = ay[i] | 0; let best = -1, bestD = 1e9;
  for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
    const c = cx + dx, r = cy + dy, f = floraType(c, r); if (f === F_NONE || menu.indexOf(f) < 0) continue;
    const idx = r * N + c, regrow = eaten.get(idx); if (regrow !== undefined) { if (regrow > simTime) continue; eaten.delete(idx); }
    if (floodInt > 0 && floodKey[idx] <= floodInt) continue;
    const d = dx * dx + dy * dy; if (d < bestD) { bestD = d; best = idx; }
  }
  if (best < 0) return false;
  const c = best % N, r = (best / N) | 0; atx[i] = c + floraOX(c, r); aty[i] = r + floraOY(c, r) + 0.12; atgt[i] = best; return true;
}
function stepTowardWater(i) { // walk downhill on the distance-to-water field, a few tiles ahead
  let c = ax[i] | 0, r = ay[i] | 0;
  for (let step = 0; step < 4; step++) { let bc = c, br = r, bd = waterDistAt(c, r); for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const d = waterDistAt(c + dx, r + dy); if (d < bd) { bd = d; bc = c + dx; br = r + dy; } } c = bc; r = br; if (bd <= 1) break; }
  atx[i] = c + 0.5; aty[i] = r + 0.5;
}
function headUphill(i) { // away from water: the direction in which the distance to water grows fastest
  const x = ax[i], y = ay[i]; let best = -1, bx = 0, by = 0;
  for (let k = 0; k < 8; k++) { const a = k * 0.7854, px = x + Math.cos(a) * 3, py = y + Math.sin(a) * 3; if (px < 1 || py < 1 || px > N - 1 || py > N - 1) continue; const d = floodKeyAt(px, py) + rnd() * 0.5; if (d > best) { best = d; bx = px; by = py; } }
  if (best >= 0) ahead[i] = Math.atan2(by - y, bx - x);
}
function headForGrass(i) { // a hungry grazer off the grass walks toward the nearest patch it can find
  const x = ax[i], y = ay[i];
  for (let dist = 3; dist <= 15; dist += 4) for (let k = 0; k < 8; k++) { const a = k * 0.7854 + dist, px = x + Math.cos(a) * dist, py = y + Math.sin(a) * dist; if (terrainAt(px, py) === T_GRASS && !floodedAt(px, py)) { ahead[i] = Math.atan2(py - y, px - x); astate[i] = S_WANDER; atimer[i] = 4; return true; } }
  return false;
}
function fleeFrom(i, x, y, seconds) { ahead[i] = Math.atan2(ay[i] - y, ax[i] - x) + (rnd() - 0.5) * 0.7; astate[i] = S_FLEE; atimer[i] = seconds; }
function decide(i) {
  const s = SPEC[asp[i]], st = astate[i];
  if (s.colony || st === S_DEAD || st === S_BUSY || st === S_HIDE || st === S_FIGHT) return;
  const x = ax[i], y = ay[i], asleep = st === S_SLEEP;
  // 0. rising water
  if (floodInt > 0 && !s.swims && !s.flies && floodKeyAt(x, y) <= floodInt + 3) { headUphill(i); astate[i] = S_FLEE; atimer[i] = 2.5; return; }
  // 1. danger: a hunter of this species close by, or one already chasing; a sleeper notices much later
  if (s.threatMask && st !== S_FLEE && acamo[i] <= 0) {
    const see = s.see * seeMul * (asleep ? 0.35 : 1), close = asleep ? 1.6 : 2.6;
    const threat = nearest(x, y, see, j => (s.threatMask >> asp[j] & 1) === 1 && ((astate[j] === S_HUNT && !asleep) || Math.hypot(ax[j] - x, ay[j] - y) < close));
    if (threat >= 0) { fleeFrom(i, ax[threat], ay[threat], 2.5 + rnd() * 2); return; }
    // alarm spreads through the herd: if a neighbor bolts, bolt the same way
    if (s.herd > 2 && !asleep) { const al = nearest(x, y, 4.5, j => j !== i && asp[j] === asp[i] && astate[j] === S_FLEE && atimer[j] > 1.4); if (al >= 0) { ahead[i] = ahead[al] + (rnd() - 0.5) * 0.5; astate[i] = S_FLEE; atimer[i] = atimer[al] - 0.5; return; } }
  }
  if (st === S_FLEE || st === S_HUNT || st === S_REST || st === S_TO_DROP || st === S_TO_CARCASS) return;
  if (asleep) { if (!isNight() || ahunger[i] > 85 || athirst[i] > 70) astate[i] = S_WANDER; return; }
  // 2. a drop nearby that this animal has a use for
  if (liveDrops > 0) for (let k = 0; k < drops.length; k++) { const d = drops[k]; if (!d || !d.landed || d.portions <= 0) continue; const dx = d.x - x, dy = d.y - y; if (dx * dx + dy * dy < 81 && wantsDrop(i, s, d.it.key)) { astate[i] = S_TO_DROP; atgt[i] = k; atx[i] = d.x; aty[i] = d.y; return; } }
  // 3. hurt or poisoned: look for a glowcap, which heals
  if ((ahealth[i] < 60 || apoison[i] > 0) && !s.flies && findPlant(i, MENU_GLOW, simTime < sporeUntil ? 7 : 4)) { astate[i] = S_TO_FOOD; return; }
  // 4. thirst
  if (athirst[i] > (s.flies ? 70 : 62)) { astate[i] = S_TO_WATER; stepTowardWater(i); return; }
  // 5. hunger
  if (s.preyMask) {
    const eager = ahunger[i] > 50 || (s.key === "jaguar" && isNight() && ahunger[i] > 30);
    if (eager) {
      if (s.scavenges) { const body = nearest(x, y, s.see, j => (s.preyMask >> asp[j] & 1) === 1 && atimer[j] > 10, true); if (body >= 0) { astate[i] = S_TO_CARCASS; atgt[i] = body; return; } }
      const reach = (s.key === "crocodile" ? 4.5 : s.see * 1.4) * seeMul * (ahunger[i] > 90 ? 2 : 1), fly = s.flies;   // a starving hunter ranges wider
      const prey = nearest(x, y, reach, j => (s.preyMask >> asp[j] & 1) === 1 && aage[j] > 0 && acamo[j] <= 0 && (fly || astate[j] !== S_HIDE));
      if (prey >= 0) { astate[i] = S_HUNT; atgt[i] = prey; astam[i] = s.stam; emit("hunt", i, prey); return; }
    }
  } else if (ahunger[i] > 48) {
    if (s.grazes && terrainAt(x, y) === T_GRASS && !floodedAt(x, y)) { astate[i] = S_BUSY; atimer[i] = 3; ahunger[i] = Math.max(0, ahunger[i] - 35); meal(i); return; }
    if (s.insects) { if (waterDistAt(x, y) <= 3 || terrainAt(x, y) === T_SWAMP) { astate[i] = S_BUSY; atimer[i] = 1.5; ahunger[i] = 0; meal(i); return; } astate[i] = S_TO_WATER; stepTowardWater(i); return; }
    // crimson caps are toxic but look tempting, more so during a spore bloom
    if (s.eats && !s.flies && rnd() < (simTime < sporeUntil ? 0.12 : 0.03) && findPlant(i, MENU_CRIMSON, 3)) { astate[i] = S_TO_FOOD; return; }
    if (s.eats && findPlant(i, s.eats, ahunger[i] > 80 ? 9 : 4)) { astate[i] = S_TO_FOOD; return; }
    if (s.grazes && headForGrass(i)) return;
  }
  // 6. rivals: grown jaguars and crocodiles square up now and then when they meet
  if (s.fights && aage[i] > ADULT && rnd() < 0.004) {
    const rival = nearest(x, y, 2.2, j => j !== i && asp[j] === asp[i] && aage[j] > ADULT && (astate[j] === S_WANDER || astate[j] === S_REST));
    if (rival >= 0) { const lose = rnd() * (ahealth[i] + ahealth[rival]) < ahealth[rival] ? i : rival; astate[i] = astate[rival] = S_FIGHT; atimer[i] = atimer[rival] = 3.5; atgt[i] = rival; atgt[rival] = i; astam[i] = lose === i ? 1 : 0; astam[rival] = lose === rival ? 1 : 0; aflip[i] = (ax[rival] - x) - (ay[rival] - y) > 0 ? 0 : 1; aflip[rival] = 1 - aflip[i]; emit("fight", i, rival); return; }
  }
  // 7. night: day animals sleep
  if (!s.nocturnal && isNight() && ahunger[i] < 60 && athirst[i] < 55 && !floodPhase) { astate[i] = S_SLEEP; return; }
  // 8. otherwise wander; the young stay with their parent, the rest drift toward the herd
  if (st !== S_WANDER) astate[i] = S_WANDER;
  const p = aparent[i];
  if (p >= 0 && aage[i] < ADULT) {
    if (asp[p] !== asp[i] || astate[p] === S_FREE || astate[p] === S_DEAD || aage[p] < aage[i]) aparent[i] = -1;
    else { const d = Math.hypot(ax[p] - x, ay[p] - y); if (d > 1.1) { ahead[i] = Math.atan2(ay[p] - y, ax[p] - x) + (rnd() - 0.5) * 0.4; atimer[i] = Math.max(atimer[i], 1); } return; }
  }
  if (s.herd > 1 && rnd() < 0.5) {
    const mate = nearest(x, y, 7, j => j !== i && asp[j] === asp[i]);
    if (mate >= 0) { const d = Math.hypot(ax[mate] - x, ay[mate] - y); if (d > 2.2) ahead[i] = Math.atan2(ay[mate] - y, ax[mate] - x) + (rnd() - 0.5) * 0.8; else if (d < 0.7) ahead[i] = Math.atan2(y - ay[mate], x - ax[mate]); }
  }
}
function canStand(s, x, y) {
  if (x < 0.5 || y < 0.5 || x > N - 0.5 || y > N - 0.5) return false;
  if (s.flies) return true;
  if (s.maxWater !== undefined && waterDistAt(x, y) > s.maxWater + floodInt) return false;
  return s.swims || terrainAt(x, y) !== T_WATER;
}
function isTree(x, y) { const f = floraType(x | 0, y | 0); return f === F_KAPOK || f === F_FIG; }
function move(i, dt) {
  const s = SPEC[asp[i]], st = astate[i];
  if (st === S_DEAD) { atimer[i] -= dt; if (atimer[i] <= 0) { astate[i] = S_FREE; if (follow === i) follow = -1; freeList.push(i); } return; }
  const slow = st === S_SLEEP ? 0.4 : 1, wasYoung = aage[i] < ADULT;
  aage[i] += dt; ahunger[i] += dt * (s.slowGut ? 0.24 : s.preyMask ? 0.42 : 0.85) * slow;
  if (s.colony) { if (s.spd) { ahead[i] += (rnd() - 0.5) * dt * 2; const nx = ax[i] + Math.cos(ahead[i]) * s.spd * dt * 0.4, ny = ay[i] + Math.sin(ahead[i]) * s.spd * dt * 0.4; if (canStand(s, nx, ny)) { ax[i] = nx; ay[i] = ny; } } ahunger[i] = athirst[i] = 0; return; }
  athirst[i] = Math.max(0, athirst[i] + dt * 0.75 * (thirstMul < 0 ? thirstMul : thirstMul * slow));
  if (wasYoung && aage[i] >= ADULT) { const p = aparent[i]; if (p >= 0 && aname[p] >= 0 && asp[p] === asp[i] && contenders[aname[p]]) contenders[aname[p]].kids++; aparent[i] = -1; }
  if (ahunger[i] > 135) { die(i, "starved"); return; } if (athirst[i] > 135) { die(i, "dehydrated"); return; } if (aage[i] > alife[i]) { die(i, "old-age"); return; }
  if (acamo[i] > 0) acamo[i] -= dt;
  if (apoison[i] > 0) { apoison[i] -= dt; hurt(i, 2.5 * dt, "poisoned"); if (astate[i] === S_DEAD) return; }
  else if (ahealth[i] < 100 && ahunger[i] < 70 && athirst[i] < 70) ahealth[i] = Math.min(100, ahealth[i] + dt * (st === S_SLEEP ? 3 : 1.5));
  let wading = false;
  if (floodInt > 0 && !s.swims && !s.flies && st !== S_HIDE && floodedAt(ax[i], ay[i])) { wading = true; awet[i] += dt; if (awet[i] > 6) { die(i, "drowned"); return; } } else if (awet[i] > 0) awet[i] = Math.max(0, awet[i] - dt * 2);
  if (zones.length) for (let k = 0; k < zones.length; k++) { const z = zones[k], dx = ax[i] - z.x, dy = ay[i] - z.y; if (dx * dx + dy * dy < z.r * z.r) { if (z.kind === "hornet") { hurt(i, 3 * dt, "killed", -1); if (astate[i] === S_DEAD) return; } if (st !== S_FLEE && st !== S_HIDE) { fleeFrom(i, z.x, z.y, 3); return; } } }
  let wantX = 0, wantY = 0, speed = 0;
  if (st === S_WANDER) {
    ahead[i] += (rnd() - 0.5) * dt * 1.6; atimer[i] -= dt; if (atimer[i] < -4) atimer[i] = 2 + rnd() * 5;     // walk a while, pause a while
    speed = atimer[i] > 0 ? s.spd * 0.55 : 0; wantX = Math.cos(ahead[i]); wantY = Math.sin(ahead[i]);
  } else if (st === S_FLEE) {
    atimer[i] -= dt; if (atimer[i] <= 0) astate[i] = S_WANDER; speed = s.sprint; wantX = Math.cos(ahead[i]); wantY = Math.sin(ahead[i]);
    if (s.climbs && floodInt === 0 && isTree(ax[i], ay[i])) { astate[i] = S_HIDE; atimer[i] = 8 + rnd() * 5; avx[i] = avy[i] = 0; return; }           // up a tree, out of reach of anything on foot
  } else if (st === S_TO_WATER || st === S_TO_FOOD) {
    const dx = atx[i] - ax[i], dy = aty[i] - ay[i], d = Math.hypot(dx, dy);
    if (st === S_TO_WATER && (waterDistAt(ax[i], ay[i]) <= 1 + floodInt)) { astate[i] = S_BUSY; atimer[i] = 2.5; athirst[i] = 0; if (s.insects) { ahunger[i] = 0; meal(i); } emit("drink", i); return; }
    if (d < 0.25) {
      if (st === S_TO_FOOD) {
        const idx = atgt[i], f = floraType(idx % N, (idx / N) | 0); astate[i] = S_BUSY; atimer[i] = 3; eaten.set(idx, simTime + (50 + rnd() * 40) * growMul);
        if (f === F_GLOW) { ahealth[i] = Math.min(100, ahealth[i] + 50); apoison[i] = 0; fx("heart", ax[i], ay[i], 1.2); if (aname[i] >= 0) say(who(contenders[aname[i]]) + " found a glowcap and is on the mend.", ax[i], ay[i], "good"); }
        else if (f === F_CRIMSON) { apoison[i] = 25; ahunger[i] = Math.max(0, ahunger[i] - 30); if (aname[i] >= 0) say(who(contenders[aname[i]]) + " ate a crimson cap. That was a mistake.", ax[i], ay[i], "bad"); }
        else { ahunger[i] = Math.max(0, ahunger[i] - 70); meal(i); maybeBreed(i, s, simTime < bloomUntil ? 0.45 : 0.22); }
      } else stepTowardWater(i);
      return;
    }
    speed = athirst[i] > 90 || ahunger[i] > 100 ? s.spd * 1.5 : s.spd; wantX = dx / d; wantY = dy / d;
  } else if (st === S_TO_DROP) {
    const k = atgt[i], d = drops[k]; if (!d || d.portions <= 0) { astate[i] = S_WANDER; return; }
    const dx = d.x - ax[i], dy = d.y - ay[i], dist = Math.hypot(dx, dy); if (dist < 0.6) { claimDrop(i, d, k); return; }
    speed = s.spd * 1.5; wantX = dx / dist; wantY = dy / dist;
  } else if (st === S_TO_CARCASS) {
    const j = atgt[i]; if (j < 0 || astate[j] !== S_DEAD || atimer[j] < 3) { astate[i] = S_WANDER; return; }
    const dx = ax[j] - ax[i], dy = ay[j] - ay[i], d = Math.hypot(dx, dy);
    if (d < 0.5) { astate[i] = S_BUSY; atimer[i] = 6; ahunger[i] = 0; atimer[j] = Math.min(atimer[j], 6); meal(i); return; }
    speed = s.spd; wantX = dx / d; wantY = dy / d;
  } else if (st === S_HUNT) {
    const j = atgt[i]; astam[i] -= dt;
    if (j < 0 || astate[j] === S_DEAD || astate[j] === S_FREE || astam[i] <= 0 || (astate[j] === S_HIDE && !s.flies)) { astate[i] = S_REST; atimer[i] = 5 + rnd() * 5; return; }
    const dx = ax[j] - ax[i], dy = ay[j] - ay[i], d = Math.hypot(dx, dy);
    if (d > s.see * 2.2) { astate[i] = S_REST; atimer[i] = 4; return; }
    if (d < 0.45) { strike(i, j, s); return; }
    speed = s.sprint; wantX = dx / d; wantY = dy / d;
  } else if (st === S_FIGHT) {
    atimer[i] -= dt; const j = atgt[i];
    if (atimer[i] <= 0) {
      if (astam[i] === 1) { hurt(i, 28, "killed", j); if (astate[i] !== S_DEAD) { fleeFrom(i, ax[j], ay[j], 5); if (aname[i] >= 0) say(who(contenders[aname[i]]) + " lost a fight with a rival and is limping away.", ax[i], ay[i], "bad"); } }
      else { astate[i] = S_REST; atimer[i] = 3; if (aname[i] >= 0) say(who(contenders[aname[i]]) + " saw off a rival.", ax[i], ay[i], "good"); }
      return;
    }
    if (rnd() < dt * 2) fx("puff", ax[i], ay[i], 0.6);
  } else if (st === S_HIDE) { atimer[i] -= dt; if (atimer[i] <= 0) astate[i] = S_WANDER; return; }
  else if (st === S_SLEEP) { avx[i] = avy[i] = 0; return; }
  else { atimer[i] -= dt; if (atimer[i] <= 0) astate[i] = S_WANDER; }                                      // busy or resting
  if (ahealth[i] < 50) speed *= 0.75; if (wading) speed *= 0.5;
  // steer smoothly toward the wanted velocity: no snapping to tiles
  const k = Math.min(1, dt * (st === S_FLEE || st === S_HUNT ? 6 : 3));
  avx[i] += (wantX * speed - avx[i]) * k; avy[i] += (wantY * speed - avy[i]) * k;
  const nx = ax[i] + avx[i] * dt, ny = ay[i] + avy[i] * dt;
  if (canStand(s, nx, ny)) { ax[i] = nx; ay[i] = ny; }
  else if (canStand(s, nx, ay[i])) { ax[i] = nx; avy[i] *= 0.3; ahead[i] = Math.atan2(avy[i], avx[i]); }
  else if (canStand(s, ax[i], ny)) { ay[i] = ny; avx[i] *= 0.3; ahead[i] = Math.atan2(avy[i], avx[i]); }
  else { avx[i] = avy[i] = 0; ahead[i] += 1.5 + rnd() * 2; if (st === S_TO_FOOD || st === S_TO_DROP || st === S_TO_CARCASS) astate[i] = S_WANDER; }
  if (st !== S_FIGHT) { const sx = avx[i] - avy[i]; if (sx > 0.08) aflip[i] = 0; else if (sx < -0.08) aflip[i] = 1; }               // art faces lower-right; mirror when heading left
  aphase[i] += dt * (st === S_FIGHT ? 14 : 2 + Math.hypot(avx[i], avy[i]) * 5);
  aelev[i] += (levelAt(ax[i], ay[i]) - aelev[i]) * Math.min(1, dt * 9); if (aact[i] > 0) aact[i] -= dt;      // step up and down ledges smoothly
}
let elsewhereAt = 0;
function strike(i, j, s) { // the hunter has reached its prey: a kill, a wound, a miss, or a tapir that kicks back
  const roll = rnd(), prey = SPEC[asp[j]], ci = aname[i], cj = aname[j];
  if (prey.tough && roll < 0.2) {
    emit("strike", i, j, "kick"); hurt(i, 30, "killed", j); if (astate[i] !== S_DEAD) { astate[i] = S_REST; atimer[i] = 6; } fleeFrom(j, ax[i], ay[i], 4); fx("puff", ax[j], ay[j], 0.7);
    if (ci >= 0 || cj >= 0) say((cj >= 0 ? who(contenders[cj]) : "A tapir") + " kicked " + (ci >= 0 ? who(contenders[ci]) : "a " + s.label) + " in the teeth and walked off.", ax[j], ay[j]);
  } else if (roll < 0.62) {
    aact[i] = 0.45; akills[i]++; emit("strike", i, j, "kill"); fx("puff", ax[j], ay[j], 0.8); die(j, "killed", i); astate[i] = S_BUSY; atimer[i] = 9; ahunger[i] = 0; meal(i); maybeBreed(i, s, 0.3);
    if (ci >= 0 && cj < 0) say(who(contenders[ci]) + " took a " + prey.label + ".", ax[i], ay[i]);
    else if (ci < 0 && cj < 0 && simTime - elsewhereAt > 14 && (s.key === "jaguar" || s.key === "harpy-eagle" || s.key === "crocodile")) { elsewhereAt = simTime; say(s.key === "crocodile" ? "A crocodile pulled a " + prey.label + " off the bank." : s.key === "harpy-eagle" ? "A harpy eagle dropped out of the sky onto a " + prey.label + "." : "A jaguar brought down a " + prey.label + ".", ax[i], ay[i]); }
  } else if (roll < 0.85) {
    aact[i] = 0.45; emit("strike", i, j, "wound"); hurt(j, 40, "killed", i); astate[i] = S_REST; atimer[i] = 5; fx("puff", ax[j], ay[j], 0.6);
    if (astate[j] !== S_DEAD) { fleeFrom(j, ax[i], ay[i], 5); if (cj >= 0) say(who(contenders[cj]) + " was mauled by a " + s.label + " and got away, barely.", ax[j], ay[j], "bad"); }
  } else { aact[i] = 0.45; emit("strike", i, j, "miss"); astate[i] = S_REST; atimer[i] = 5; fleeFrom(j, ax[i], ay[i], 4); if (cj >= 0) say(who(contenders[cj]) + " slipped away from a " + s.label + ".", ax[j], ay[j], "good"); }
}
function maybeBreed(i, s, chance) {
  if (aage[i] > ADULT && counts[s.id] < startCounts[s.id] * 1.35 && rnd() < chance) {
    const bx = ax[i] + (rnd() - 0.5) * 0.6, by = ay[i] + (rnd() - 0.5) * 0.6; if (!canStand(s, bx, by)) return; const b = spawn(s.id, bx, by, 0); if (b < 0) return;
    births++; aparent[b] = i; akids[i]++; fx("heart", bx, by, 1.4); emit("birth", b); if (aname[i] >= 0) say(who(contenders[aname[i]]) + " has a newborn.", bx, by, "good");
  }
}
let frameNo = 0, migrateAt = 6, secondAt = 0, lastDawn = 0, dawnKills = 0, dawnBirths = 0, dawnOther = 0;
function tick() { apx.set(ax.subarray(0, highWater)); apy.set(ay.subarray(0, highWater)); ape.set(aelev.subarray(0, highWater)); simulate(TICK); }
function simulate(dt) {
  simTime += dt; frameNo++; tickNo++;
  rebuildGrid(); updateWeather(dt); updateFlood(dt); updateDrops();
  const slice = 5; for (let i = frameNo % slice; i < highWater; i += slice) if (astate[i] !== S_FREE) decide(i);
  for (let i = 0; i < highWater; i++) if (astate[i] !== S_FREE) move(i, dt);
  if (simTime > migrateAt) { migrateAt = simTime + 6; if (!floodPhase) for (const s of SPEC) { const herd = Math.max(1, s.herd); for (let g = Math.ceil((startCounts[s.id] * 0.75 - counts[s.id]) / (8 * herd)); g > 0; g--) spawnGroup(s, herd); } } // newcomers wander in
  if (simTime > secondAt) {
    secondAt = simTime + 1; scoreContenders(); updateMarket(); updateDirector(); updateCrowd();
    if (seasonOver && simTime > nextSeasonAt && !floodPhase) newSeason();
    const day = Math.floor((gameHours() - 5) / 24);
    if (day > lastDawn) { lastDawn = day; const other = deaths.starved + deaths.dehydrated + deaths.poisoned + deaths.drowned + deaths["old-age"]; say("Dawn, day " + (day + 1) + ". Since last dawn: " + (kills - dawnKills).toLocaleString() + " taken by hunters, " + (other - dawnOther).toLocaleString() + " lost to hunger, thirst, poison, water or age, " + (births - dawnBirths).toLocaleString() + " born."); dawnKills = kills; dawnBirths = births; dawnOther = other; }
  }
}

// ---------- the map as a picture: one pixel per tile ----------
let mapBitmap = null, mapImg = null, baseData = null; // one pixel per tile, drawn through an isometric transform when zoomed far out
function buildBitmap() {
  mapBitmap = document.createElement("canvas"); mapBitmap.width = mapBitmap.height = N; const g = mapBitmap.getContext("2d"), img = g.createImageData(N, N), d = img.data;
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
    const i = r * N + c, t = terrain[i], rgb = TILE_RGB[t], f = floraType(c, r); let shade = 0.92 + (hash2(c + 5, r + 3) & 31) / 255;
    if (f === F_KAPOK || f === F_FIG) shade *= 0.62; else if (f === F_BAMBOO || f === F_BERRY) shade *= 0.82; if (t === T_WATER) shade = 0.85 + (hash2(c, r) & 15) / 120;
    d[i * 4] = rgb[0] * shade; d[i * 4 + 1] = rgb[1] * shade; d[i * 4 + 2] = rgb[2] * shade; d[i * 4 + 3] = 255;
    if (f === F_GLOW) { d[i * 4] = 92; d[i * 4 + 1] = 225; d[i * 4 + 2] = 198; }
    // relief: higher ground is lighter, the foot of a cliff is dark, its rim catches the light
    const lv = level[i]; let k = 1 + lv * 0.07; if ((c > 0 && level[i - 1] > lv) || (r > 0 && level[i - N] > lv)) k *= 0.72; else if ((c < N - 1 && level[i + 1] < lv) || (r < N - 1 && level[i + N] < lv)) k *= 1.12;
    if (k !== 1) { d[i * 4] = Math.min(255, d[i * 4] * k); d[i * 4 + 1] = Math.min(255, d[i * 4 + 1] * k); d[i * 4 + 2] = Math.min(255, d[i * 4 + 2] * k); }
  }
  g.putImageData(img, 0, 0); mapImg = img; baseData = new Uint8ClampedArray(d);
}
function paintFlood() { // repaint the far-zoom map and the minimap with the current water line
  const d = mapImg.data; d.set(baseData);
  if (floodInt > 0) for (let i = 0; i < N * N; i++) if (floodKey[i] <= floodInt && terrain[i] !== T_WATER) { d[i * 4] = 58; d[i * 4 + 1] = 160; d[i * 4 + 2] = 184; }
  mapBitmap.getContext("2d").putImageData(mapImg, 0, 0); mapChanged();
}


// ---------- scenery facts: where the landmarks stand, what clutter lies on each kind of ground ----------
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
const landmarks = [];              // { type, name, x, y, sprite (2D only), glow }
function placeLandmarks() {
  const R = mulberry32(SEED ^ 0x51f15e), gap = Math.max(14, N / 16), edge = Math.min(16, N / 8);
  const fits = (x, y, on) => {
    const c = x | 0, r = y | 0, i = r * N + c; if (on.indexOf(terrain[i]) < 0 || waterDist[i] < 3) return false;
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) { const j = i + dr * N + dc; if (terrain[j] === T_WATER || level[j] !== level[i]) return false; }   // flat, dry footing
    for (const m of landmarks) if (Math.hypot(m.x - x, m.y - y) < gap) return false;
    return true;
  };
  for (const t of LANDMARK_TYPES) {
    const count = t.type === "old-kapok" ? 1 : Math.max(1, Math.min(3, Math.round(N / 420)));
    for (let k = 0; k < count; k++) for (let tries = 0; tries < 800; tries++) {
      const span = t.type === "old-kapok" ? Math.min(1, 0.12 + tries / 300) : 1;                    // Old Kapok stands as near the middle as the ground allows
      const x = N / 2 + (R() - 0.5) * (N - 2 * edge) * span, y = N / 2 + (R() - 0.5) * (N - 2 * edge) * span; if (!fits(x, y, t.on)) continue;
      const c = x | 0, r = y | 0; landmarks.push({ type: t.type, name: t.names[k % t.names.length], x: c + 0.5, y: r + 0.5, sprite: null, glow: t.glow || 0 });
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) clearTile[(r + dr) * N + c + dc] = 1;                                              // nothing grows through a landmark
      break;
    }
  }
}
function buildPlaces() {
  const box = $("placesbody"); $("plsub").textContent = landmarks.length ? landmarks.length + " landmarks" : "";
  for (const m of landmarks) { const b = document.createElement("button"); b.textContent = m.name; b.onclick = () => lookAt(m.x, m.y); box.appendChild(b); }
}
// decor per terrain: [cumulative chance out of 1000, id]; the sprite is filled in once the art has loaded
const DECOR_TABLE = [
  [[70, "fern"], [100, "flowers-ember"], [120, "flowers-bone"], [135, "mossy-stone"], [150, "fallen-log"], [160, "tree-stump"], [180, "pebbles"]],       // jungle floor
  [[110, "tall-grass"], [160, "flowers-amber"], [200, "flowers-bone"], [220, "flowers-ember"], [240, "pebbles"], [246, "termite-mound"]],             // grass
  [[45, "lily-pad"]],                                                                                                                                  // water
  [[50, "pebbles"], [110, "reeds"], [130, "driftwood"], [140, "bones"]],                                                                              // mud
  [[70, "pebbles"], [110, "mossy-stone"], [130, "bones"]],                                                                                            // rock
  [[100, "reeds"], [150, "fern"], [170, "mossy-stone"], [190, "driftwood"]],                                                                          // swamp
];
function decorAt(c, r, t) { const tb = DECOR_TABLE[t], p = hash2(c + 4001, r + 9973) % 1000; for (let i = 0; i < tb.length; i++) if (p < tb[i][0]) return tb[i]; return null; }

// ---------- Director cam: follow the most dramatic thing going on ----------
let dirCam = true, dirAt = 0, dirWhy = "";
function syncDirCam() { $("dircam").classList.toggle("on", dirCam); if (!dirCam) dirWhy = ""; }
function manual() { follow = -1; if (dirCam) { dirCam = false; syncDirCam(); } }
function pickDrama() {
  let best = -1, bestScore = 0; const start = (Math.random() * highWater) | 0;
  for (let n = 0; n < highWater; n++) {
    const i = (start + n) % highWater, st = astate[i]; let sc = 0;
    if (st === S_HUNT) { const j = atgt[i]; if (j < 0 || Math.hypot(ax[j] - ax[i], ay[j] - ay[i]) > 7) continue; sc = 2 + (asp[i] === 0 ? 2 : asp[i] === 3 ? 1 : 0) + (aname[i] >= 0 || aname[j] >= 0 ? 6 : 0); }
    else if (st === S_FIGHT) sc = 3 + (aname[i] >= 0 ? 6 : 0);
    else if (aname[i] >= 0 && (st === S_FLEE || ahealth[i] < 50 || awet[i] > 1)) sc = 7;
    if (sc > bestScore) { bestScore = sc; best = i; if (sc >= 8) break; }
  }
  if (best < 0) { const alive = contenders.filter(c => c.alive); if (alive.length) best = alive[(Math.random() * alive.length) | 0].id; }
  if (best >= 0) { follow = best; const c = aname[best]; dirWhy = "Director cam: " + (c >= 0 && contenders[c] ? who(contenders[c]) : "a " + SPEC[asp[best]].label) + ", " + STATE_NAMES[astate[best]]; closeIn(); }
}
function updateDirCam() {
  if (!dirCam) return; const lost = follow < 0 || astate[follow] === S_FREE || astate[follow] === S_DEAD;
  if (realNow > dirAt || (lost && realNow > dirAt - 7000)) { dirAt = realNow + 11000; pickDrama(); }
}

// ---------- buttons that are the same in both views ----------
$("autodir").onclick = () => { autoDirector = !autoDirector; $("autodir").classList.toggle("on", autoDirector); };
$("myes").onclick = () => stake(true); $("mno").onclick = () => stake(false);
document.querySelectorAll("[data-stake]").forEach(b => b.onclick = () => { stakeSize = +b.dataset.stake; document.querySelectorAll("[data-stake]").forEach(o => o.classList.toggle("on", o === b)); });
document.querySelectorAll("[data-ev]").forEach(b => b.onclick = () => runEvent(b.dataset.ev));

// Detail level. In 2D: 2 = everything, 1 = no cast shadows or cloud shadows, 0 = also no blended borders, decor or swaying. In 3D: 2 = everything,
// 1 = under half the grass and no cast shadows or finishing passes, 0 = also no grass and nothing in the air. It drops by itself when frames run slow; ?gfx=0|1|2 pins it.
let gfx = 2, gfxPinned = false, slowFor = 0, fastFor = 0; const GFX_NAME = ["low", "medium", "high"];
if (Q.get("gfx")) { gfx = Math.max(0, Math.min(2, +Q.get("gfx") || 0)); gfxPinned = true; }
function watchFrameTime(real) { if (gfxPinned || real <= 0) return; if (real > 0.03) { slowFor += real; fastFor = 0; } else if (real < 0.019) { fastFor += real; slowFor = 0; } else { slowFor = Math.max(0, slowFor - real); fastFor = 0; }
  if (slowFor > 1.5 && gfx > 0) { gfx--; slowFor = 0; } else if (fastFor > 12 && gfx < 2) { gfx++; fastFor = 0; } }                 // vt is the visual clock in real seconds; it runs even when the simulation is paused

// ---------- panels: each one minimizes, and H hides them all ----------
let panelState = {}; try { panelState = JSON.parse(localStorage.getItem("ecofight-demo-panels-v2")) || {}; } catch (err) { panelState = {}; }
function savePanels() { try { localStorage.setItem("ecofight-demo-panels-v2", JSON.stringify(panelState)); } catch (err) { /* private window: the choice just is not remembered */ } }
function toggleUI() { panelState.hidden = !document.body.classList.contains("noui"); document.body.classList.toggle("noui", panelState.hidden); savePanels(); }
document.querySelectorAll(".panel[data-panel]").forEach(p => {
  const id = p.dataset.panel, btn = p.querySelector(".min"), small = innerWidth < 760;
  const set = min => { p.classList.toggle("min", min); btn.textContent = min ? "+" : "–"; btn.title = min ? "Open" : "Minimize"; };
  set(panelState[id] !== undefined ? panelState[id] : small || !(id === "feed" || id === "map"));   // the feed and the map start open (on a phone, nothing does); everything else is a chip, one click away
  btn.onclick = () => { panelState[id] = !p.classList.contains("min"); set(panelState[id]); savePanels(); };
});
if (panelState.hidden) document.body.classList.add("noui");
$("hideui").onclick = toggleUI; $("showui").onclick = toggleUI;

// ---------- interface ----------
const countEls = [], priceEls = [], dropBtns = [];
function setPlacing(it) { placing = it; view.classList.toggle("placing", !!it); dropBtns.forEach((b, k) => b.classList.toggle("on", ITEMS[k] === it)); $("drophint").textContent = it ? "Click the map where the " + it.label + " should land. Esc cancels." : "Pick an item, then click the map. Any creature nearby can claim it."; }
function buildBars() {
  const sb = $("speciesbody");
  for (const s of SPEC) { const b = document.createElement("button"); b.title = "Jump to a " + s.label; b.innerHTML = '<img alt="" src="' + s.sprite.src + '"><span>' + s.label + "</span> <b></b>"; countEls[s.id] = b.querySelector("b");
    b.onclick = () => { const ids = []; for (let i = 0; i < highWater; i++) if (asp[i] === s.id && astate[i] !== S_FREE && astate[i] !== S_DEAD) ids.push(i); if (ids.length) watch(ids[(Math.random() * ids.length) | 0]); };
    sb.appendChild(b); }
  const db = $("dropsbody");
  ITEMS.forEach((it, k) => { const b = document.createElement("button"); b.title = it.tip; b.innerHTML = '<img alt="" src="' + it.sprite.src + '"><span>' + it.label + "</span> <b></b>"; priceEls[k] = b.querySelector("b"); dropBtns[k] = b; b.onclick = () => setPlacing(placing === it ? null : it); db.appendChild(b); });
  const refill = document.createElement("button"); refill.textContent = "+500 Seeds (demo)"; refill.title = "Only in this demo"; refill.onclick = () => { seeds += 500; }; db.appendChild(refill);
  const hint = document.createElement("div"); hint.id = "drophint"; db.appendChild(hint); setPlacing(null);
  $("clist").addEventListener("pointerdown", e => { const c = contenders[+e.target.dataset.c]; if (c && c.alive) watch(c.id); });
}
const barHtml = (v, col) => '<div class="bar"><i style="width:' + Math.max(0, Math.min(100, v)).toFixed(0) + "%;background:" + col + '"></i></div>';
let uiAt = -1e9, fpsFrames = 0, fpsAt = 0, fpsText = "";
function updateUI(now) {
  fpsFrames++; if (now - fpsAt > 1000) { fpsText = Math.round(fpsFrames * 1000 / (now - fpsAt)) + " fps"; fpsFrames = 0; fpsAt = now; }
  if (now - uiAt < 250) return; uiAt = now;
  if (bannerUntil && now > bannerUntil) { $("banner").classList.remove("show"); bannerUntil = 0; }
  if (now > dripAt) { dripAt = now + 300000; seeds += 5; }                                                   // watch-time drip: 5 Seeds per 5 minutes
  const h = hourOfDay(); let total = 0; for (const s of SPEC) { total += counts[s.id]; countEls[s.id].textContent = counts[s.id].toLocaleString(); }
  $("clock").textContent = "Day " + (1 + Math.floor(gameHours() / 24)) + ", " + clockText() + (h >= 20 || h < 5 ? " (night)" : "");
  $("wx").textContent = floodPhase ? (floodFinale ? "The Flood" : "river surge") : simTime < heatUntil && weather === "clear" ? "heatwave" : WEATHER_TEXT[weather];
  $("seeds").textContent = seeds.toLocaleString();
  $("pop").textContent = N + "×" + N + " tiles · " + total.toLocaleString() + " animals · " + births.toLocaleString() + " births · " + kills.toLocaleString() + " kills";
  $("fps").textContent = fpsText + " · detail " + GFX_NAME[gfx]; $("ssub").textContent = total.toLocaleString() + " alive"; $("dirlabel").textContent = dirWhy;
  ITEMS.forEach((it, k) => { const p = priceOf(it); priceEls[k].textContent = p; dropBtns[k].disabled = seeds < p; }); $("dsub").textContent = placing ? "placing " + placing.label : "";
  // Contenders
  const alive = contenders.filter(c => c.alive).length; $("csub").textContent = "season " + season + " · " + alive + "/" + contenders.length + " left";
  let html = ""; contenders.forEach((c, k) => { html += '<div data-c="' + k + '"' + (c.alive ? "" : ' class="out" title="' + c.cause + '"') + '><img alt="" src="' + c.sp.sprite.src + '"><span>' + c.name + '</span><span class="dim">' + (c.alive ? STATE_NAMES[astate[c.id]] : c.cause) + '</span><span class="pts">' + c.points + "</span></div>"; }); $("clist").innerHTML = html;
  // prediction market
  const m = market, yes = $("myes"), no = $("mno");
  if (!m) { $("mq").textContent = seasonOver ? "The next market opens with the new season." : "The next market opens shortly."; $("mpool").textContent = ""; $("mmine").textContent = ""; $("msub").textContent = ""; yes.disabled = no.disabled = true; }
  else { const c = contenders[m.c], pool = m.yes + m.no + m.myYes + m.myNo, ys = m.yes + m.myYes, left = g => Math.max(0, Math.ceil((g - gameHours()) * 10));
    $("mq").textContent = "Will " + who(c) + " survive until dawn?";
    $("msub").textContent = m.state === "open" ? "locks in " + left(m.lockAt) + "s" : m.state === "locked" ? "locked · settles in " + left(m.settleAt) + "s" : "settled";
    $("mpool").textContent = "Pool " + pool.toLocaleString() + " Seeds · " + Math.round(ys * 100 / pool) + "% staked on survives, " + Math.round(100 - ys * 100 / pool) + "% on falls";
    const net = pool - Math.floor(pool * 0.05), parts = []; if (m.myYes) parts.push(m.myYes + " on survives (share if right: " + Math.floor(m.myYes * net / ys) + ")"); if (m.myNo) parts.push(m.myNo + " on falls (share if right: " + Math.floor(m.myNo * net / (pool - ys)) + ")");
    $("mmine").textContent = m.state === "settled" ? m.result : parts.length ? "Your stake: " + parts.join(", ") : "Winners split the pool in proportion to their stake, after a 5% cut.";
    yes.disabled = no.disabled = m.state !== "open" || seeds < 10; }
  // the animal being watched
  const info = $("info");
  if (follow >= 0 && astate[follow] !== S_FREE) { const s = SPEC[asp[follow]], c = aname[follow] >= 0 ? contenders[aname[follow]] : null;
    info.style.display = ""; $("infosub").textContent = (c ? c.name : s.label) + ", " + STATE_NAMES[astate[follow]]; $("infobody").innerHTML = "<h2>" + (c ? c.name + " the " + s.label : s.label.charAt(0).toUpperCase() + s.label.slice(1)) + (aage[follow] < ADULT && !s.colony ? " (young)" : "") + "</h2><div>" + STATE_NAMES[astate[follow]] + (apoison[follow] > 0 ? " · poisoned" : "") + (acamo[follow] > 0 ? " · camouflaged" : "") + "</div>" + (c ? "<div class='dim'>Contender · " + c.points + " legacy points · " + c.meals + " meals · " + c.kids + " grown young</div>" : "") + (s.colony ? "" : "<div style='margin-top:6px'>Health</div>" + barHtml(ahealth[follow], "var(--crimson-500)") + "<div>Hunger</div>" + barHtml(ahunger[follow], "var(--ember-500)") + "<div>Thirst</div>" + barHtml(athirst[follow], "var(--water-500)")) + "<div class='dim'>at " + ax[follow].toFixed(1) + ", " + ay[follow].toFixed(1) + "</div>" + (s.colony ? "" : "<button data-sponsor='1' style='margin-top:6px' title='Free. Old Kapok tells you what happens to it.'>" + (sponsored === follow ? "Sponsoring ✓ (click to stop)" : "Sponsor this " + s.label) + "</button>");
  } else { info.style.display = "none"; if (follow >= 0) follow = -1; }
}


// ---------- stepping the jungle each frame (both views call this) ----------
// The jungle has one clock, the same for everyone watching, so there is no pause and no fast-forward. A big moment may play in
// slow motion on this screen only; the time it falls behind is made up straight afterwards by running a little fast.
let owed = 0;
function advance(real) { // run the steps that are due; if the machine cannot keep up, the jungle runs slower rather than the picture stuttering
  const slow = cineSlow(); let run = real * slow; owed += real - run;
  if (slow === 1 && owed > 0) { const extra = Math.min(owed, real * 0.6); run += extra; owed -= extra; }
  tickAcc += run; const t0 = performance.now(); let n = 0;
  while (tickAcc >= TICK && n < 8 && (n === 0 || performance.now() - t0 < 12)) { tick(); tickAcc -= TICK; n++; }
  if (tickAcc > TICK) tickAcc = TICK;
  // where to draw each animal this frame: part-way between where it was one step ago and where it is now
  tickAlpha = Math.min(1, tickAcc / TICK); rTime = simTime - (1 - tickAlpha) * TICK; rLead = tickAlpha * TICK;
  for (let i = 0; i < highWater; i++) { rx[i] = apx[i] + (ax[i] - apx[i]) * tickAlpha; ry[i] = apy[i] + (ay[i] - apy[i]) * tickAlpha; rel[i] = ape[i] + (aelev[i] - ape[i]) * tickAlpha; }
}
function startWorld() { // builds the jungle; the view then sets up its own drawing. Address options that change the jungle are handled here.
  generateTerrain(); placeLandmarks(); buildBitmap(); populate(); buildBars(); buildPlaces(); rebuildGrid(); newSeason();
  if (Q.get("hour")) { simTime = ((+Q.get("hour") - 8 + 24) % 24) * 10; lastDawn = Math.floor((gameHours() - 5) / 24); }
  if (WEATHER_TEXT[Q.get("weather")]) setWeather(Q.get("weather"), 600);
  if (Q.get("event")) runEvent(Q.get("event"));
  if (Q.get("skip")) for (let k = Math.min(6000, (+Q.get("skip") || 0) * 10); k > 0; k--) tick();   // run this many seconds of jungle time before the first frame
  if (Q.get("events") === "off") { autoDirector = false; $("autodir").classList.remove("on"); }
}
$("viewswitch").textContent = VIEW3D ? "Switch to 2D" : "Switch to 3D";
$("viewswitch").onclick = () => { const q = new URLSearchParams(location.search); if (VIEW3D) q.delete("view"); else q.set("view", "3d"); location.search = q.toString(); };
