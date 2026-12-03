import {
  type Command,
  FLORA_IDS,
  type FloraId,
  LIFE,
  type SimEvent,
  SPECIES_IDS,
  type SpeciesId,
  TERRAIN_IDS,
  type TerrainId,
  TIME,
  type TuningOverrides,
} from "@ecofight/shared";
import { spawnAdult } from "./creatures";
import { UNIT } from "./fixed";
import { createWorld, step } from "./index";
import { streamOf } from "./prng";
import { forgetRuntime, getRuntime } from "./runtime";
import type { Colony, Creature, World } from "./state";
import { FLOOD_KEYS_PER_LEVEL } from "./worldgen";

// Helpers for the rule tests: a small, flat, empty world that a test fills with exactly what it needs.
// Not part of the engine's public surface.

export interface FlatWorldOptions {
  seed?: number;
  size?: number;
  terrain?: TerrainId;
  seasonTicks?: number;
  tuning?: TuningOverrides;
}

/** The fixed-point centre of a tile. */
export function centre(tile: number): number {
  return tile * UNIT + UNIT / 2;
}

/** Works out water distance, flood order and the way to dry ground again after a test has changed the terrain or the elevation. */
export function finishGround(world: World): void {
  const size = world.meta.size;
  const tiles = world.tiles;
  const n = size * size;
  const water = TERRAIN_IDS.indexOf("water");
  const relax = (dist: Uint16Array, open: (i: number) => boolean): void => {
    for (let changed = true; changed; ) {
      changed = false;
      for (let i = 0; i < n; i++) {
        if (!open(i)) continue;
        const x = i % size;
        let best = dist[i] ?? 65535;
        if (x > 0) best = Math.min(best, (dist[i - 1] ?? 65535) + 1);
        if (x < size - 1) best = Math.min(best, (dist[i + 1] ?? 65535) + 1);
        if (i >= size) best = Math.min(best, (dist[i - size] ?? 65535) + 1);
        if (i < n - size) best = Math.min(best, (dist[i + size] ?? 65535) + 1);
        if (best < (dist[i] ?? 65535) && best < 65535) {
          dist[i] = best;
          changed = true;
        }
      }
    }
  };
  const toWater = new Uint16Array(n).fill(65535);
  for (let i = 0; i < n; i++) if (tiles.terrain[i] === water) toWater[i] = 0;
  relax(toWater, () => true);
  let highest = 0;
  for (let i = 0; i < n; i++) {
    const d = Math.min(255, toWater[i] ?? 255);
    tiles.waterDist[i] = d;
    const wet = tiles.terrain[i] === water;
    tiles.floodKey[i] = wet
      ? 0
      : (tiles.elevation[i] ?? 0) * FLOOD_KEYS_PER_LEVEL + Math.min(d, FLOOD_KEYS_PER_LEVEL - 1);
    if (!wet) highest = Math.max(highest, tiles.floodKey[i] ?? 0);
  }
  // The flood stops one level short of the highest ground, which is where land animals head.
  world.meta.floodMaxLevel = Math.max(0, highest - 1);
  tiles.refugeDist.fill(65535);
  for (let i = 0; i < n; i++)
    if (tiles.terrain[i] !== water && (tiles.floodKey[i] ?? 0) >= highest) tiles.refugeDist[i] = 0;
  relax(tiles.refugeDist, (i) => tiles.terrain[i] !== water);
  forgetRuntime(world);
}

/** A flat world of one kind of ground with no plants, animals or colonies in it. The clock starts at 08:00. */
export function flatWorld(options: FlatWorldOptions = {}): World {
  const world = createWorld({
    seed: options.seed ?? 1,
    size: options.size ?? 32,
    populationScale: 0,
    ...(options.seasonTicks !== undefined ? { seasonTicks: options.seasonTicks } : {}),
    ...(options.tuning !== undefined ? { tuning: options.tuning } : {}),
  });
  const tiles = world.tiles;
  tiles.terrain.fill(TERRAIN_IDS.indexOf(options.terrain ?? "jungle-floor"));
  tiles.elevation.fill(0);
  tiles.region.fill(1);
  tiles.fertility.fill(150);
  tiles.flora.fill(0);
  tiles.floraFood.fill(0);
  tiles.floraRegrowTick.fill(0);
  tiles.blocked.fill(0);
  tiles.grass.fill(options.terrain === "grass" ? world.tuning.soil.grassMax : 0);
  world.landmarks.length = 0;
  // No safety net, unless the test asks for one: an empty test world would otherwise be sent newcomers every day.
  if (options.tuning?.newcomers === undefined) world.tuning.newcomers.floorPercent = 0;
  // Room to breed: the carrying capacity is worked out from the starting counts.
  world.meta.startFauna = SPECIES_IDS.map(() => 100);
  finishGround(world);
  return world;
}

/** Changes the ground of a rectangle of tiles. Call `finishGround` after the last change. */
export function setTerrain(world: World, terrain: TerrainId, x0: number, y0: number, x1 = x0, y1 = y0): void {
  const size = world.meta.size;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      world.tiles.terrain[y * size + x] = TERRAIN_IDS.indexOf(terrain);
      if (terrain === "grass") world.tiles.grass[y * size + x] = world.tuning.soil.grassMax;
    }
  }
}

/** Puts a plant on a tile, full of food unless told otherwise. Returns the tile index. */
export function plant(world: World, flora: FloraId, x: number, y: number, food?: number): number {
  const tile = y * world.meta.size + x;
  world.tiles.flora[tile] = FLORA_IDS.indexOf(flora) + 1;
  world.tiles.floraFood[tile] = food ?? world.tuning.flora[flora].maxFood;
  return tile;
}

/**
 * Puts a grown, healthy, fed and rested animal at the centre of a tile. Its traits are the species' plain baseline
 * and it is a male unless `patch` says otherwise, so a test changes only what it is about.
 */
export function put(world: World, speciesId: SpeciesId, x: number, y: number, patch: Partial<Creature> = {}): Creature {
  const rt = getRuntime(world);
  const spec = rt.spec[SPECIES_IDS.indexOf(speciesId)];
  if (spec === undefined) throw new Error(`No such species: ${speciesId}`);
  const c = spawnAdult(world, rt, spec, centre(x), centre(y), streamOf(world.rng, "worldgen"));
  c.hunger = 0;
  c.thirst = 0;
  c.mateUrge = 0;
  c.sex = 0;
  c.speed = 50;
  c.perception = 50;
  c.strength = spec.strength;
  c.stealth = spec.stealth;
  c.aggression = spec.aggression;
  c.ageTicks = LIFE.adultAgeTicks + TIME.ticksPerDay;
  c.lifespanTicks = 400 * TIME.ticksPerDay;
  // Standing still, so that only what the test sets up makes it move.
  c.pauseUntilTick = 1_000_000_000;
  c.walkUntilTick = 1_000_000_000;
  Object.assign(c, patch);
  return c;
}

/** Adds an insect colony at the centre of a tile. */
export function putColony(
  world: World,
  speciesId: "ant-colony" | "bee-swarm",
  x: number,
  y: number,
  population = 2000,
): Colony {
  const rt = getRuntime(world);
  // safe: an EntityId is a plain number with a compile-time label
  const colony = { id: world.meta.nextEntityId++, speciesId, x: centre(x), y: centre(y), population } as Colony;
  world.colonies.push(colony);
  rt.colonyById.set(colony.id, colony);
  rt.coloniesDirty = true;
  const sp = SPECIES_IDS.indexOf(speciesId);
  world.census.fauna[sp] = (world.census.fauna[sp] ?? 0) + 1;
  return colony;
}

/** Steps the world `ticks` times and returns everything that happened. Commands are handed over on the first step. */
export function run(world: World, ticks: number, commands: readonly Command[] = []): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) events.push(...step(world, i === 0 ? commands : []));
  return events;
}

/** Steps the world until `done` is true or `maxTicks` have passed. Returns the events and whether it got there. */
export function runUntil(
  world: World,
  maxTicks: number,
  done: () => boolean,
): { events: SimEvent[]; reached: boolean } {
  const events: SimEvent[] = [];
  for (let i = 0; i < maxTicks; i++) {
    events.push(...step(world, []));
    if (done()) return { events, reached: true };
  }
  return { events, reached: false };
}

/** Moves the clock to an in-game hour of the first day (the world starts at 08:00). */
export function setHour(world: World, hour: number): void {
  world.meta.tick = ((hour - TIME.startHour + 24) % 24) * TIME.ticksPerHour;
}

/** The events of one type, narrowed. */
export function ofType<T extends SimEvent["type"]>(
  events: readonly SimEvent[],
  type: T,
): Extract<SimEvent, { type: T }>[] {
  return events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);
}
