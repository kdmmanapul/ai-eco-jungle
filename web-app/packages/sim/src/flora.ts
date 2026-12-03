import { TIME } from "@ecofight/shared";
import { UNIT_SHIFT } from "./fixed";
import { chance, randInt, randRange } from "./prng";
import { F_BERRY, F_FIG, type Runtime, T_GRASS, T_WATER } from "./runtime";
import type { World } from "./state";

// Stage 8 of the tick: flora, fungi and soil (game design, section 5). Plants live in the tile arrays, at most one
// per tile, and which plant stands where is fixed for the season; what changes is the food on it and the soil under it.
// A rotating slice of the map is visited each tick, so every tile gets a turn once per in-game hour.

/** What each terrain's soil settles at with nothing feeding or draining it, in the order of TERRAIN_IDS. */
export const NATURAL_FERTILITY = [150, 130, 0, 110, 40, 170] as const;

/** Ticks until the plant on this tile has grown a portion back: quicker on rich soil, three times quicker on fertilized soil. */
export function regrowDelay(world: World, rt: Runtime, tile: number, plant: number): number {
  const base = rt.floraSpec[plant]?.regrowTicks ?? 0;
  const fertility = rt.tiles.fertility[tile] ?? 0;
  const jitter = world.tuning.soil.regrowJitterPercent;
  let ticks = fertility >= 240 ? Math.floor(base / 3) : Math.floor((base * 192) / (64 + fertility));
  ticks = Math.floor((ticks * (100 + randRange(rt.rngFlora, -jitter, jitter))) / 100);
  return Math.max(ticks, 1);
}

/** Puts the full crop back on the plant of one tile, entering the growth in the ledger. */
function ripen(world: World, rt: Runtime, tile: number): void {
  const spec = rt.floraSpec[rt.tiles.flora[tile] ?? 0];
  const food = rt.tiles.floraFood[tile] ?? 0;
  if (spec === undefined || food >= spec.maxFood) return;
  world.ledger.growth += (spec.maxFood - food) * spec.foodEnergy;
  rt.tiles.floraFood[tile] = spec.maxFood;
}

/** A director bloom: every plant of the given kinds in a region is ripe at once. `mask` has bit `f` set for flora number `f`. */
export function bloomRegion(world: World, rt: Runtime, region: number, mask: number): void {
  const tiles = rt.tiles;
  for (let tile = 0; tile < rt.tileCount; tile++) {
    if ((tiles.region[tile] ?? 0) !== region) continue;
    if (((mask >> (tiles.flora[tile] ?? 0)) & 1) === 1) ripen(world, rt, tile);
  }
}

/** Fertilizer: the tiles around a point get the richest soil there is, and what grows there is back in full. */
export function fertilize(world: World, rt: Runtime, x: number, y: number): void {
  const flora = world.tuning.soil;
  const radius = world.tuning.drops.fertilizerRadius;
  const tx = x >> UNIT_SHIFT;
  const ty = y >> UNIT_SHIFT;
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const nx = tx + dx;
      const ny = ty + dy;
      if (nx < 0 || ny < 0 || nx >= rt.size || ny >= rt.size) continue;
      const tile = ny * rt.size + nx;
      const terrain = rt.tiles.terrain[tile] ?? T_WATER;
      if (terrain === T_WATER) continue;
      rt.tiles.fertility[tile] = 255;
      ripen(world, rt, tile);
      const cover = rt.tiles.grass[tile] ?? 0;
      if (terrain === T_GRASS && cover < flora.grassMax) {
        world.ledger.growth += (flora.grassMax - cover) * flora.grassEnergy;
        rt.tiles.grass[tile] = flora.grassMax;
      }
    }
  }
}

/** A rotting carcass feeds the soil under it and, half as much, the tiles around it. */
export function enrichSoil(rt: Runtime, tile: number, amount: number): void {
  const size = rt.size;
  const tx = tile % size;
  const ty = (tile - tx) / size;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const nx = tx + dx;
      const ny = ty + dy;
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
      const at = ny * size + nx;
      const richer = (rt.tiles.fertility[at] ?? 0) + (dx === 0 && dy === 0 ? amount : amount >> 1);
      rt.tiles.fertility[at] = Math.min(richer, 255);
    }
  }
}

/** Toucans spread seeds: now and then a fruit meal brings a bare fig tree or berry bush nearby back into fruit. */
export function reseedNear(world: World, rt: Runtime, tile: number): void {
  const flora = world.tuning.soil;
  const rng = rt.rngFlora;
  if (!chance(rng, flora.seedPermille)) return;
  const size = rt.size;
  const span = flora.seedRadius * 2 + 1;
  const tx = (tile % size) + randInt(rng, span) - flora.seedRadius;
  const ty = Math.floor(tile / size) + randInt(rng, span) - flora.seedRadius;
  if (tx < 0 || ty < 0 || tx >= size || ty >= size) return;
  const at = ty * size + tx;
  const plant = rt.tiles.flora[at] ?? 0;
  if ((plant !== F_FIG && plant !== F_BERRY) || (rt.tiles.floraFood[at] ?? 0) !== 0) return;
  const floodLevel = world.env.floodLevel;
  if (floodLevel > 0 && (rt.tiles.floodKey[at] ?? 0) <= floodLevel) return;
  rt.tiles.floraFood[at] = 1;
  world.ledger.growth += rt.floraSpec[plant]?.foodEnergy ?? 0;
}

/** Visits this tick's slice of the map: soil settles, grass grows back, and plants whose time has come bear food again. */
export function growFlora(world: World, rt: Runtime): void {
  const tick = world.meta.tick;
  const tuning = world.tuning.soil;
  const tiles = rt.tiles;
  const count = rt.tileCount;
  const perTick = Math.ceil(count / TIME.ticksPerHour);
  const floodLevel = world.env.floodLevel;
  const hour = Math.floor(tick / TIME.ticksPerHour);
  const rng = rt.rngFlora;
  let tile = (tick * perTick) % count;
  for (let k = 0; k < perTick; k++, tile++) {
    if (tile === count) tile = 0;
    const terrain = tiles.terrain[tile] ?? T_WATER;
    if (terrain === T_WATER) continue;
    // Nothing grows under the flood.
    if (floodLevel > 0 && (tiles.floodKey[tile] ?? 0) <= floodLevel) continue;
    const grow = rt.regionGrow[tiles.region[tile] ?? 0] ?? 100;
    let fertility = tiles.fertility[tile] ?? 0;
    if (fertility > tuning.fertilityCap) {
      fertility -= 2;
      tiles.fertility[tile] = fertility;
    } else if (fertility < (NATURAL_FERTILITY[terrain] ?? 0) && ((hour + tile) & 1) === 0) {
      fertility += 1;
      tiles.fertility[tile] = fertility;
    }

    if (terrain === T_GRASS) {
      const cover = tiles.grass[tile] ?? 0;
      if (cover < tuning.grassMax) {
        const odds = Math.floor((tuning.grassRegrowPermille * grow * (64 + fertility)) / 19200);
        if (chance(rng, odds)) {
          tiles.grass[tile] = cover + 1;
          world.ledger.growth += tuning.grassEnergy;
        }
      }
    }

    const plant = tiles.flora[tile] ?? 0;
    if (plant === 0) continue;
    const spec = rt.floraSpec[plant];
    if (spec === undefined || spec.maxFood === 0) continue;
    const food = tiles.floraFood[tile] ?? 0;
    if (food >= spec.maxFood || (spec.cycle && food > 0)) continue;
    // Weather moves the day a plant is back: rain brings it forward, drought pushes it away.
    let due = tiles.floraRegrowTick[tile] ?? 0;
    if (grow !== 100) due += Math.floor((TIME.ticksPerHour * (100 - grow)) / 100);
    if (due < 0) due = 0;
    if (tick < due) {
      tiles.floraRegrowTick[tile] = due;
      continue;
    }
    const add = spec.cycle ? spec.maxFood - food : 1;
    tiles.floraFood[tile] = food + add;
    world.ledger.growth += add * spec.foodEnergy;
    const drawn = fertility - tuning.fertilityDraw * add;
    tiles.fertility[tile] = Math.max(drawn, 0);
    if (food + add < spec.maxFood) tiles.floraRegrowTick[tile] = tick + regrowDelay(world, rt, tile, plant);
  }
}
