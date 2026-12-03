import { FLORA, FLORA_IDS, LANDMARK_IDS, LANDMARKS, type LandmarkId, type Tuning } from "@ecofight/shared";
import { UNIT, UNIT_SHIFT } from "./fixed";
import { NATURAL_FERTILITY } from "./flora";
import { fbm, hash2, valueNoise } from "./noise";
import { type RngState, randInt, randUnit } from "./prng";
import { T_GRASS, T_JUNGLE, T_MUD, T_ROCK, T_SWAMP, T_WATER } from "./runtime";
import type { Landmark, Tiles } from "./state";

// World generation: the ground, its regions, the plants and the landmarks, all from the seed (canon section 2).
// Shares of terrain are set by quantile, not by fixed noise thresholds, so every seed gets the same proportions of
// water, rock, swamp and high ground and the starting counts in canon fit every map.

// Region numbers, in the order of REGION_IDS.
const R_FANG_RIVER = 0;
const R_MOSS_HOLLOW = 1;
const R_CANOPY_RIDGE = 2;
const R_MUD_BASIN = 3;
const R_GLOWCAP_GROVE = 4;
const R_STONE_TEETH = 5;

/** A flood level per elevation step: a whole level goes under before the next begins. */
export const FLOOD_KEYS_PER_LEVEL = 60;

/** The values below which the given fractions of a field lie. Sorts once. */
function quantiles(field: Float64Array, fractions: readonly number[]): number[] {
  const sorted = Float64Array.from(field).sort();
  return fractions.map((f) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(f * sorted.length)))] ?? 0);
}

/** Steps to the nearest marked tile, moving up, down, left and right, capped at `cap`. `passable` limits where the search may go. */
function distanceField(size: number, sources: Uint8Array, passable: Uint8Array | null, cap: number): Uint16Array {
  const n = size * size;
  const dist = new Uint16Array(n).fill(65535);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < n; i++) {
    if ((sources[i] ?? 0) === 1) {
      dist[i] = 0;
      queue[tail++] = i;
    }
  }
  while (head < tail) {
    const i = queue[head++] ?? 0;
    const d = dist[i] ?? 0;
    if (d >= cap) continue;
    const x = i % size;
    const y = (i - x) / size;
    for (let k = 0; k < 4; k++) {
      const nx = k === 0 ? x - 1 : k === 1 ? x + 1 : x;
      const ny = k === 2 ? y - 1 : k === 3 ? y + 1 : y;
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
      const j = ny * size + nx;
      if ((dist[j] ?? 0) <= d + 1 || (passable !== null && (passable[j] ?? 0) === 0)) continue;
      dist[j] = d + 1;
      queue[tail++] = j;
    }
  }
  return dist;
}

export interface Ground {
  tiles: Tiles;
  /** How high The Flood climbs. */
  floodMaxLevel: number;
}

/** Terrain, elevation, regions, water distance, flood order and soil for a new world. Plants and landmarks come after. */
export function generateGround(seed: number, size: number, tuning: Tuning): Ground {
  const gen = tuning.worldgen;
  const n = size * size;
  // Small test worlds get the same kinds of ground, just finer-grained, so they still have a river, rock and high ground.
  const zoom = Math.min(2.5, Math.max(1, 500 / size));
  const wet = new Float64Array(n);
  const moist = new Float64Array(n);
  const height = new Float64Array(n);
  const stone = new Float64Array(n);
  const pond = new Float64Array(n);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const u = x * zoom;
      const v = y * zoom;
      wet[i] = fbm(u / 90, v / 90, 4, seed + 11);
      moist[i] = fbm(u / 60 + 300, v / 60 + 300, 3, seed + 23);
      height[i] = fbm(u / 110 + 700, v / 110 + 900, 3, seed + 37);
      stone[i] = fbm(u / 45 + 1300, v / 45 + 500, 3, seed + 41);
      pond[i] = valueNoise(u / 9 + 700, v / 9 + 700, seed + 53);
    }
  }
  const [lakeBelow = 0, noPondAbove = 1] = quantiles(wet, [gen.lakePermille / 1000, 0.8]);
  const [pondAbove = 1] = quantiles(pond, [1 - gen.pondPermille / 1000]);
  const [rockAbove = 1, stoneRegionAbove = 1] = quantiles(stone, [
    1 - gen.rockPermille / 1000,
    1 - (gen.rockPermille * 1.6) / 1000,
  ]);
  const [grassBelow = 0, basinBelow = 0, groveAbove = 1, swampAbove = 1] = quantiles(moist, [
    gen.grassPermille / 1000,
    (gen.grassPermille * 1.25) / 1000,
    1 - (gen.swampPermille * 1.4) / 1000,
    1 - gen.swampPermille / 1000,
  ]);
  const [level1 = 1, level2 = 1, level3 = 1] = quantiles(height, [
    1 - gen.level1Permille / 1000,
    1 - gen.level2Permille / 1000,
    1 - gen.level3Permille / 1000,
  ]);

  // Fang River: one meandering channel from one side of the map to the other.
  const river = new Uint8Array(n);
  const upright = (hash2(1, 2, seed) & 1) === 1;
  const narrow = Math.min(1, Math.max(0.6, size / 250));
  let previous = -1;
  for (let a = 0; a < size; a++) {
    const centre = size * (0.5 + 0.68 * (fbm((a * zoom) / 140 + 17, 3.7, 3, seed + 67) - 0.5));
    const half = (1 + 1.4 * valueNoise((a * zoom) / 30 + 5, 9.1, seed + 71)) * narrow;
    const from = Math.floor(Math.min(previous < 0 ? centre : previous, centre) - half);
    const to = Math.ceil(Math.max(previous < 0 ? centre : previous, centre) + half);
    for (let b = Math.max(0, from); b <= Math.min(size - 1, to); b++) river[upright ? b * size + a : a * size + b] = 1;
    previous = centre;
  }

  const terrain = new Uint8Array(n);
  const elevation = new Uint8Array(n);
  const water = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const rocky = (stone[i] ?? 0) > rockAbove;
    let t = T_JUNGLE;
    if ((river[i] ?? 0) === 1 || (wet[i] ?? 0) < lakeBelow) t = T_WATER;
    // Watering holes, so no part of the jungle is hopelessly far from a drink.
    else if ((pond[i] ?? 0) > pondAbove && (wet[i] ?? 0) < noPondAbove && !rocky) t = T_WATER;
    else if (rocky) t = T_ROCK;
    else if ((moist[i] ?? 0) > swampAbove) t = T_SWAMP;
    else if ((moist[i] ?? 0) < grassBelow) t = T_GRASS;
    terrain[i] = t;
    const h = height[i] ?? 0;
    const level = h > level3 ? 3 : h > level2 ? 2 : h > level1 ? 1 : 0;
    // Water sits one or two levels below the plateau it crosses, so rivers cut gorges and fall where the ground steps down.
    elevation[i] = t === T_WATER ? level >> 1 : level;
    if (t === T_WATER) water[i] = 1;
  }

  const waterSteps = distanceField(size, water, null, 255);
  const waterDist = new Uint8Array(n);
  const floodKey = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const d = Math.min(255, waterSteps[i] ?? 255);
    waterDist[i] = d;
    const t = terrain[i] ?? T_JUNGLE;
    // Mud banks along the water.
    if (t !== T_WATER && t !== T_ROCK && d <= 2) {
      const x = i % size;
      if ((hash2(x + 7, (i - x) / size + 13, seed) & 255) < (d === 1 ? 190 : 70)) terrain[i] = T_MUD;
    }
    floodKey[i] =
      t === T_WATER ? 0 : (elevation[i] ?? 0) * FLOOD_KEYS_PER_LEVEL + Math.min(d, FLOOD_KEYS_PER_LEVEL - 1);
  }

  const riverSteps = distanceField(size, river, null, gen.riverRegionWidth);
  const region = new Uint8Array(n);
  const fertility = new Uint8Array(n);
  const grass = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    let r = R_MOSS_HOLLOW;
    if ((riverSteps[i] ?? 65535) <= gen.riverRegionWidth) r = R_FANG_RIVER;
    else if ((elevation[i] ?? 0) >= 2 && (terrain[i] ?? 0) !== T_WATER) r = R_CANOPY_RIDGE;
    else if ((height[i] ?? 0) > level2) r = R_CANOPY_RIDGE;
    else if ((stone[i] ?? 0) > stoneRegionAbove) r = R_STONE_TEETH;
    else if ((moist[i] ?? 0) > groveAbove) r = R_GLOWCAP_GROVE;
    else if ((moist[i] ?? 0) < basinBelow) r = R_MUD_BASIN;
    region[i] = r;
    const t = terrain[i] ?? T_JUNGLE;
    const x = i % size;
    const base = NATURAL_FERTILITY[t] ?? 0;
    fertility[i] = t === T_WATER ? 0 : Math.max(0, base + (hash2(x + 91, (i - x) / size + 17, seed) % 41) - 20);
    if (t === T_GRASS) grass[i] = tuning.soil.grassMax;
  }

  // The Flood stops when only this much land is left: find the flood level that leaves it dry.
  const counts = new Int32Array(256);
  let land = 0;
  for (let i = 0; i < n; i++) {
    if ((terrain[i] ?? T_WATER) === T_WATER) continue;
    land++;
    counts[floodKey[i] ?? 0] = (counts[floodKey[i] ?? 0] ?? 0) + 1;
  }
  const keep = Math.max(9, Math.floor((land * tuning.flood.dryPercent) / 100));
  let floodMaxLevel = 0;
  let dry = 0;
  for (let key = 255; key >= 1; key--) {
    dry += counts[key] ?? 0;
    if (dry >= keep) {
      floodMaxLevel = key - 1;
      break;
    }
  }
  const refuge = new Uint8Array(n);
  const walkable = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if ((terrain[i] ?? T_WATER) === T_WATER) continue;
    walkable[i] = 1;
    if ((floodKey[i] ?? 0) > floodMaxLevel) refuge[i] = 1;
  }
  const refugeDist = distanceField(size, refuge, walkable, 65534);

  return {
    tiles: {
      terrain,
      elevation,
      region,
      waterDist,
      floodKey,
      fertility,
      flora: new Uint8Array(n),
      floraFood: new Uint8Array(n),
      floraRegrowTick: new Uint32Array(n),
      blocked: new Uint8Array(n),
      grass,
      refugeDist,
    },
    floodMaxLevel,
  };
}

/** The ground each landmark prefers, in terrain numbers. */
const LANDMARK_GROUND: Record<LandmarkId, readonly number[]> = {
  "old-kapok": [T_JUNGLE, T_GRASS],
  "skull-rock": [T_ROCK, T_JUNGLE],
  "sunken-ruins": [T_JUNGLE, T_SWAMP],
  "stone-idol": [T_GRASS, T_JUNGLE],
  "hollow-log": [T_JUNGLE],
  "elder-bones": [T_GRASS, T_ROCK, T_MUD],
  "vine-arch": [T_ROCK, T_JUNGLE],
  "glow-pool": [T_SWAMP, T_JUNGLE],
};

/** One of each landmark, on flat dry ground, Old Kapok as near the middle as the ground allows. Marks their footprints as blocked. */
export function placeLandmarks(tiles: Tiles, size: number, rng: RngState): Landmark[] {
  const landmarks: Landmark[] = [];
  const edge = Math.max(2, Math.min(16, Math.floor(size / 8)));
  const fits = (x: number, y: number, ground: readonly number[] | null, gap: number): boolean => {
    if (x < 1 || y < 1 || x >= size - 1 || y >= size - 1) return false;
    const i = y * size + x;
    if (ground !== null && (!ground.includes(tiles.terrain[i] ?? T_WATER) || (tiles.waterDist[i] ?? 0) < 3))
      return false;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const j = i + dy * size + dx;
        if ((tiles.terrain[j] ?? T_WATER) === T_WATER || (tiles.blocked[j] ?? 0) === 1) return false;
        if (ground !== null && (tiles.elevation[j] ?? 0) !== (tiles.elevation[i] ?? 0)) return false;
      }
    }
    for (const m of landmarks) {
      const dx = (m.x >> UNIT_SHIFT) - x;
      const dy = (m.y >> UNIT_SHIFT) - y;
      if (dx * dx + dy * dy < gap * gap) return false;
    }
    return true;
  };
  for (const type of LANDMARK_IDS) {
    const wide = Math.max(8, Math.floor(size / 16));
    let placed = false;
    // Three passes, each less picky: the preferred ground well apart, any dry ground closer together, then anywhere dry.
    for (let pass = 0; pass < 3 && !placed; pass++) {
      const ground = pass === 0 ? LANDMARK_GROUND[type] : null;
      const gap = pass === 0 ? Math.max(14, wide) : pass === 1 ? 6 : 3;
      for (let tries = 0; tries < 800 && !placed; tries++) {
        const span = type === "old-kapok" ? Math.min(1, 0.12 + tries / 300) : 1;
        const reach = (size - 2 * edge) * span;
        const x = Math.floor(size / 2 + (randUnit(rng) - 0.5) * reach);
        const y = Math.floor(size / 2 + (randUnit(rng) - 0.5) * reach);
        if (!fits(x, y, ground, gap)) continue;
        landmarks.push({
          type,
          name: LANDMARKS[type].name,
          x: (x << UNIT_SHIFT) + UNIT / 2,
          y: (y << UNIT_SHIFT) + UNIT / 2,
        });
        // Nothing grows through a landmark.
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) tiles.blocked[(y + dy) * size + x + dx] = 1;
        placed = true;
      }
    }
  }
  return landmarks;
}

/** How readily each plant takes to each terrain, in percent, in the order of TERRAIN_IDS (water is always 0). */
const FLORA_GROUND: readonly (readonly number[])[] = [
  [100, 0, 0, 0, 8, 15], // kapok-tree
  [100, 25, 0, 0, 0, 0], // fig-tree
  [100, 17, 0, 45, 0, 80], // bamboo
  [100, 95, 0, 15, 0, 0], // berry-bush
  [14, 0, 0, 0, 0, 100], // glowcap
  [8, 8, 0, 0, 22, 100], // crimson-cap
];

/** Scatters the starting plants and fungi: the canon count of each, on ground that suits it, at most one per tile. */
export function plantFlora(tiles: Tiles, size: number, tuning: Tuning, scale: number, rng: RngState): number[] {
  const n = size * size;
  const placed: number[] = [];
  for (let f = 0; f < FLORA_IDS.length; f++) {
    const id = FLORA_IDS[f] ?? "kapok-tree";
    const want = Math.round(FLORA[id].startingCount * scale);
    const ground = FLORA_GROUND[f] ?? [];
    const maxFood = tuning.flora[id].maxFood;
    let made = 0;
    for (let tries = 0; tries < want * 400 && made < want; tries++) {
      const i = randInt(rng, n);
      if ((tiles.flora[i] ?? 0) !== 0 || (tiles.blocked[i] ?? 0) === 1) continue;
      let odds = ground[tiles.terrain[i] ?? T_WATER] ?? 0;
      if (odds === 0) continue;
      const region = tiles.region[i] ?? 0;
      // Each region has its character: kapoks crowd the ridge, berries the hollow, fungi the grove; Stone Teeth is sparse.
      if (id === "kapok-tree" && region === R_CANOPY_RIDGE) odds *= 3;
      else if (id === "berry-bush" && region === R_MOSS_HOLLOW) odds = Math.floor(odds * 1.6);
      else if ((id === "glowcap" || id === "crimson-cap") && region === R_GLOWCAP_GROVE) odds *= 2;
      else if (region === R_STONE_TEETH) odds = Math.floor(odds / 2);
      if (randInt(rng, 100) >= odds) continue;
      tiles.flora[i] = f + 1;
      tiles.floraFood[i] = maxFood;
      made++;
    }
    placed.push(made);
  }
  return placed;
}
