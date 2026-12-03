import { asEntityId, LIFE, SEASON, SPECIES, SPECIES_IDS, type SpeciesId, TIME } from "@ecofight/shared";
import { spawnAdult, storedEnergy } from "./creatures";
import { UNIT } from "./fixed";
import { canStand, tileAt } from "./ground";
import { type RngState, randInt, randRange } from "./prng";
import { type Runtime, type Spec, T_GRASS, T_JUNGLE, T_MUD, T_ROCK, T_SWAMP, T_WATER } from "./runtime";
import type { Colony, Creature, World } from "./state";

// The starting animals, in herds, the insect colonies, and the season's twelve Contenders (canon section 4).
// The same herd-placing code brings in a migration and the newcomers of the safety net.

// Species numbers, in the order of SPECIES_IDS.
export const SP_JAGUAR = 0;
export const SP_PYTHON = 1;
export const SP_CROCODILE = 2;
export const SP_HARPY_EAGLE = 3;
export const SP_CAPYBARA = 4;
export const SP_TAPIR = 5;
export const SP_MONKEY = 6;
export const SP_TOUCAN = 7;
export const SP_FROG = 8;
export const SP_ANT_COLONY = 9;
export const SP_BEE_SWARM = 10;

const R_CANOPY_RIDGE = 2;

/** The season's cast, in order (canon section 4). */
export const CONTENDER_LINEUP: readonly SpeciesId[] = [
  "jaguar",
  "python",
  "crocodile",
  "harpy-eagle",
  "capybara",
  "capybara",
  "tapir",
  "tapir",
  "monkey",
  "monkey",
  "toucan",
  "frog",
];

/** Contender names per species; the seed picks where in each list a season starts. */
export const CONTENDER_NAMES: Partial<Record<SpeciesId, readonly string[]>> = {
  jaguar: ["Kira", "Onyx", "Sable"],
  python: ["Sombra", "Coil", "Vine"],
  crocodile: ["Old Snap", "Gravel", "Mudjaw"],
  "harpy-eagle": ["Zephyr", "Talon", "Gale"],
  capybara: ["Biscuit", "Mossy", "Pebble", "Dumpling"],
  tapir: ["Tank", "Dozer", "Bramble", "Juniper"],
  monkey: ["Pip", "Mango", "Fidget", "Coco"],
  toucan: ["Beaky", "Kiwi", "Papaya"],
  frog: ["Hopper", "Blip", "Puddle"],
};

/** Whether a herd of this species may start at this spot: each keeps to the ground canon gives it. */
export function suitsHerd(rt: Runtime, spec: Spec, x: number, y: number): boolean {
  const tile = tileAt(rt, x, y);
  const terrain = rt.tiles.terrain[tile] ?? T_WATER;
  const waterDist = rt.tiles.waterDist[tile] ?? 255;
  switch (spec.index) {
    case SP_CROCODILE:
      return waterDist <= 1;
    case SP_FROG:
      return terrain !== T_WATER && waterDist <= 4;
    case SP_CAPYBARA:
      return terrain === T_GRASS || terrain === T_MUD;
    case SP_PYTHON:
      return terrain === T_ROCK || terrain === T_JUNGLE;
    case SP_TAPIR:
    case SP_TOUCAN:
    case SP_BEE_SWARM:
      return terrain !== T_WATER;
    case SP_HARPY_EAGLE:
      return terrain !== T_WATER;
    case SP_ANT_COLONY:
      return terrain === T_JUNGLE || terrain === T_GRASS;
    default:
      return terrain === T_JUNGLE || terrain === T_SWAMP;
  }
}

/** Places up to `n` adults of a species in a loose group around (x, y). Returns those it placed. */
export function spawnGroup(
  world: World,
  rt: Runtime,
  spec: Spec,
  n: number,
  x: number,
  y: number,
  rng: RngState,
): Creature[] {
  const made: Creature[] = [];
  const spread = Math.floor(UNIT * 1.5 + (UNIT * n) / 4);
  const first = randInt(rng, 2);
  for (let k = 0; k < n * 6 && made.length < n; k++) {
    const px = x + Math.floor(((randInt(rng, 513) + randInt(rng, 513) - 512) * spread) / 512);
    const py = y + Math.floor(((randInt(rng, 513) + randInt(rng, 513) - 512) * spread) / 512);
    if (px < UNIT || py < UNIT || px > rt.maxCoord - UNIT || py > rt.maxCoord - UNIT) continue;
    if (!canStand(rt, spec, px, py, 0)) continue;
    const member = spawnAdult(world, rt, spec, px, py, rng);
    // Sexes alternate within a group, so even a pair can breed.
    member.sex = (made.length + first) % 2 === 0 ? 0 : 1;
    made.push(member);
  }
  return made;
}

/** A random spot that suits a herd of this species, or null. `edge` keeps it within that many tiles of the map's rim. */
function findSpot(rt: Runtime, spec: Spec, rng: RngState, edge: number): { x: number; y: number } | null {
  const span = rt.maxCoord - 4 * UNIT;
  let fallback: { x: number; y: number } | null = null;
  for (let tries = 0; tries < 400; tries++) {
    let x = 2 * UNIT + randInt(rng, span);
    let y = 2 * UNIT + randInt(rng, span);
    if (edge > 0) {
      // Push the point out to one of the four rims.
      const depth = 2 * UNIT + randInt(rng, edge * UNIT);
      const side = randInt(rng, 4);
      if (side === 0) x = depth;
      else if (side === 1) x = rt.maxCoord - depth;
      else if (side === 2) y = depth;
      else y = rt.maxCoord - depth;
    }
    if (!suitsHerd(rt, spec, x, y)) continue;
    // Eagles nest on Canopy Ridge when the map has one; anywhere dry otherwise.
    if (spec.index === SP_HARPY_EAGLE && edge === 0 && tries < 200) {
      if ((rt.tiles.region[tileAt(rt, x, y)] ?? 0) !== R_CANOPY_RIDGE) {
        fallback ??= { x, y };
        continue;
      }
    }
    return { x, y };
  }
  return fallback;
}

function addColony(
  world: World,
  rt: Runtime,
  speciesId: SpeciesId,
  sp: number,
  x: number,
  y: number,
  population: number,
): Colony {
  const colony: Colony = { id: asEntityId(world.meta.nextEntityId++), speciesId, x, y, population };
  world.colonies.push(colony);
  rt.colonyById.set(colony.id, colony);
  rt.coloniesDirty = true;
  world.census.fauna[sp] = (world.census.fauna[sp] ?? 0) + 1;
  return colony;
}

/** Founds a colony at a random suitable spot (the starting colonies and the safety net). */
export function foundColonyAnywhere(world: World, rt: Runtime, sp: number, rng: RngState): Colony | null {
  const spec = rt.spec[sp];
  if (spec === undefined) return null;
  const spot = findSpot(rt, spec, rng, 0);
  if (spot === null) return null;
  const bee = sp === SP_BEE_SWARM;
  const tuning = bee ? world.tuning.colony["bee-swarm"] : world.tuning.colony["ant-colony"];
  return addColony(world, rt, bee ? "bee-swarm" : "ant-colony", sp, spot.x, spot.y, tuning.startPopulation);
}

/** Founds a daughter colony at a given place, with insects carried over from its parent. */
export function foundColonyAt(
  world: World,
  rt: Runtime,
  parent: Colony,
  x: number,
  y: number,
  population: number,
): Colony {
  const sp = parent.speciesId === "bee-swarm" ? SP_BEE_SWARM : SP_ANT_COLONY;
  return addColony(world, rt, parent.speciesId, sp, x, y, population);
}

/**
 * Brings a group of grown animals in at the rim of the map: a migration, or the newcomers of the safety net.
 * Their bodies are food energy arriving from outside, and are entered in the ledger as such.
 */
export function bringNewcomers(world: World, rt: Runtime, sp: number, count: number, rng: RngState): Creature[] {
  const spec = rt.spec[sp];
  if (spec === undefined || spec.colony || count <= 0) return [];
  const spot = findSpot(rt, spec, rng, 12) ?? findSpot(rt, spec, rng, 0);
  if (spot === null) return [];
  const arrived = spawnGroup(world, rt, spec, count, spot.x, spot.y, rng);
  for (const c of arrived) world.ledger.arrivals += storedEnergy(c);
  return arrived;
}

/** The starting colonies and animals, then the Contenders. Fills in `meta.startFauna`. */
export function populate(world: World, rt: Runtime, scale: number, rng: RngState): void {
  const start = world.meta.startFauna;
  for (let sp = 0; sp < SPECIES_IDS.length; sp++) start[sp] = 0;
  if (scale <= 0) return;

  // Colonies first: frogs settle where there are insects to eat.
  for (const sp of [SP_ANT_COLONY, SP_BEE_SWARM]) {
    const id = SPECIES_IDS[sp] ?? "ant-colony";
    const want = Math.max(2, Math.round(SPECIES[id].startingCount * scale));
    for (let k = 0; k < want; k++) foundColonyAnywhere(world, rt, sp, rng);
    start[sp] = world.census.fauna[sp] ?? 0;
  }

  const feed = world.tuning.colonies.feedRadius * UNIT;
  for (let sp = 0; sp < SPECIES_IDS.length; sp++) {
    const spec = rt.spec[sp];
    const id = SPECIES_IDS[sp];
    if (spec === undefined || id === undefined || spec.colony) continue;
    const want = Math.max(2, Math.round(SPECIES[id].startingCount * scale));
    let have = 0;
    for (let guard = 0; have < want && guard < want * 4; guard++) {
      const size = Math.min(want - have, Math.max(1, Math.round((spec.herd * randRange(rng, 60, 140)) / 100)));
      let spot = findSpot(rt, spec, rng, 0);
      // Insect eaters start within reach of a colony when one can be found.
      for (let tries = 0; spec.insects && spot !== null && tries < 30; tries++) {
        let near = false;
        for (const colony of world.colonies) {
          const dx = colony.x - spot.x;
          const dy = colony.y - spot.y;
          if (dx * dx + dy * dy < (feed * feed * 9) / 16) {
            near = true;
            break;
          }
        }
        if (near) break;
        spot = findSpot(rt, spec, rng, 0) ?? spot;
      }
      if (spot === null) break;
      have += spawnGroup(world, rt, spec, size, spot.x, spot.y, rng).length;
    }
    start[sp] = have;
  }
  chooseContenders(world, rng);
}

/** Picks the season's Contenders from the grown animals and names them. A Contender does not die of old age in its season. */
export function chooseContenders(world: World, rng: RngState): void {
  const used: Partial<Record<SpeciesId, number>> = {};
  for (const speciesId of CONTENDER_LINEUP) {
    if (world.contenders.length >= SEASON.contenders) break;
    const pool: Creature[] = [];
    for (const c of world.creatures) {
      if (c.speciesId === speciesId && c.contender < 0 && c.ageTicks >= LIFE.adultAgeTicks) pool.push(c);
    }
    const c = pool[randInt(rng, Math.max(1, pool.length))];
    if (c === undefined) continue;
    const names = CONTENDER_NAMES[speciesId] ?? [speciesId];
    const nth = used[speciesId] ?? 0;
    used[speciesId] = nth + 1;
    const name = names[(Math.abs(world.meta.seed) + nth) % names.length] ?? speciesId;
    c.contender = world.contenders.length;
    c.name = name;
    c.health = 10000;
    // In the prime of life, and with years enough to see the season out.
    c.ageTicks = LIFE.adultAgeTicks + randInt(rng, TIME.ticksPerDay);
    c.lifespanTicks = Math.max(c.lifespanTicks, c.ageTicks + world.meta.seasonTicks + TIME.ticksPerDay);
    world.contenders.push({
      creatureId: c.id,
      speciesId,
      name,
      alive: true,
      legacyPoints: 0,
      meals: 0,
      offspringGrown: 0,
      sinceTick: world.meta.tick,
      fellAtTick: -1,
      cause: null,
    });
  }
}
