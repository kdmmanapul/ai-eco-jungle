import {
  ACTIVITY_IDS,
  type ChunkUpdate,
  type ContenderState,
  CREATURE_BITS,
  type CreatureDetail,
  type CreatureWire,
  type EnvState,
  ITEM_IDS,
  LIFE,
  type OverviewUpdate,
  type SimEvent,
  SPECIES_IDS,
  TIME,
  WORLD,
  type WorldDelta,
} from "@ecofight/shared";
import type { Creature, World } from "@ecofight/sim";

// Turns the world into the messages spectators receive. Pure functions: no sockets here.
// A chunk update is the complete state of one chunk, built once and sent to everyone watching that chunk.

const UNITS = WORLD.unitsPerTile;
const CHUNK = WORLD.chunkSize;
const HURT_BELOW = 4500; // health is in hundredths

const speciesIndex = new Map<string, number>(SPECIES_IDS.map((id, i) => [id, i]));
const activityIndex = new Map<string, number>(ACTIVITY_IDS.map((id, i) => [id, i]));
const itemIndex = new Map<string, number>(ITEM_IDS.map((id, i) => [id, i]));

export function chunksPerSide(size: number): number {
  return Math.ceil(size / CHUNK);
}

export function chunkCount(size: number): number {
  const n = chunksPerSide(size);
  return n * n;
}

/** The chunk that holds a fixed-point position. */
export function chunkAt(x: number, y: number, size: number): number {
  const n = chunksPerSide(size);
  const cx = Math.min(n - 1, Math.max(0, Math.floor(x / UNITS / CHUNK)));
  const cy = Math.min(n - 1, Math.max(0, Math.floor(y / UNITS / CHUNK)));
  return cy * n + cx;
}

/** Ids of creatures that something is hunting right now. */
export function huntedIds(world: World): Set<number> {
  const hunted = new Set<number>();
  for (const c of world.creatures) if (c.action === "hunt" && c.targetId >= 0) hunted.add(c.targetId);
  return hunted;
}

function bitsOf(c: Creature, tick: number, hunted: ReadonlySet<number>): number {
  let bits = 0;
  if (c.facing === 1) bits |= CREATURE_BITS.mirrored;
  if (c.ageTicks < LIFE.adultAgeTicks) bits |= CREATURE_BITS.young;
  if (c.poisonedUntilTick > tick) bits |= CREATURE_BITS.poisoned;
  if (c.camoUntilTick > tick) bits |= CREATURE_BITS.camouflaged;
  if (c.health < HURT_BELOW) bits |= CREATURE_BITS.hurt;
  if (hunted.has(c.id)) bits |= CREATURE_BITS.hunted;
  return bits;
}

export function creatureWire(c: Creature, tick: number, hunted: ReadonlySet<number>): CreatureWire {
  return [
    c.id,
    speciesIndex.get(c.speciesId) ?? 0,
    c.x,
    c.y,
    activityIndex.get(c.activity) ?? 0,
    bitsOf(c, tick, hunted),
    c.contender,
  ];
}

/** Food left on each plant in a chunk, row by row. Tiles past the edge of the map are left out. */
export function floraSlice(world: World, chunk: number): number[] {
  const size = world.meta.size;
  const n = chunksPerSide(size);
  const x0 = (chunk % n) * CHUNK;
  const y0 = Math.floor(chunk / n) * CHUNK;
  const out: number[] = [];
  for (let y = y0; y < Math.min(size, y0 + CHUNK); y++) {
    for (let x = x0; x < Math.min(size, x0 + CHUNK); x++) out.push(world.tiles.floraFood[y * size + x] ?? 0);
  }
  return out;
}

function sameNumbers(a: readonly number[], b: readonly number[] | undefined): boolean {
  if (!b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function eventPoint(e: SimEvent): { x: number; y: number } | null {
  return "x" in e && "y" in e ? { x: e.x, y: e.y } : null;
}

/**
 * One update per watched chunk, including empty ones (an empty list is how a browser learns that everything left).
 * `floraSent` remembers what was last sent for each chunk; pass `checkFlora` about once a second.
 */
export function buildChunkUpdates(
  world: World,
  watched: ReadonlySet<number>,
  events: readonly SimEvent[],
  floraSent: Map<number, number[]>,
  checkFlora: boolean,
): ChunkUpdate[] {
  const size = world.meta.size;
  const tick = world.meta.tick;
  const byChunk = new Map<number, ChunkUpdate>();
  for (const chunk of watched)
    byChunk.set(chunk, { tick, chunk, creatures: [], colonies: [], items: [], zones: [], events: [] });
  if (byChunk.size === 0) return [];

  const hunted = huntedIds(world);
  for (const c of world.creatures) byChunk.get(chunkAt(c.x, c.y, size))?.creatures.push(creatureWire(c, tick, hunted));
  for (const k of world.colonies) {
    byChunk
      .get(chunkAt(k.x, k.y, size))
      ?.colonies.push([k.id, speciesIndex.get(k.speciesId) ?? 0, k.x, k.y, k.population]);
  }
  for (const it of world.items) {
    const carcass = it.kind === "carcass";
    const what = carcass ? (speciesIndex.get(it.speciesId ?? "") ?? 0) : (itemIndex.get(it.itemId ?? "") ?? 0);
    byChunk
      .get(chunkAt(it.x, it.y, size))
      ?.items.push([it.id, carcass ? 1 : 0, what, it.x, it.y, it.landsAtTick, it.portions]);
  }
  for (const z of world.zones) {
    byChunk.get(chunkAt(z.x, z.y, size))?.zones.push([z.id, z.kind === "smoke" ? 0 : 1, z.x, z.y, z.radius, z.endTick]);
  }
  for (const e of events) {
    const at = eventPoint(e);
    if (at) byChunk.get(chunkAt(at.x, at.y, size))?.events.push({ ...e });
  }
  if (checkFlora) {
    for (const [chunk, update] of byChunk) {
      const now = floraSlice(world, chunk);
      if (!sameNumbers(now, floraSent.get(chunk))) {
        floraSent.set(chunk, now);
        update.flora = now;
      }
    }
  }
  return [...byChunk.values()];
}

/** The full state of one chunk for a spectator who has just started watching it; always carries the plants. */
export function buildChunkNow(world: World, chunk: number, floraSent: Map<number, number[]>): ChunkUpdate {
  const fresh = new Map<number, number[]>();
  const update = buildChunkUpdates(world, new Set([chunk]), [], fresh, true)[0];
  const flora = fresh.get(chunk) ?? [];
  if (!floraSent.has(chunk)) floraSent.set(chunk, flora);
  // buildChunkUpdates returns one update per watched chunk, so the fallback only guards the type
  return (
    update ?? { tick: world.meta.tick, chunk, creatures: [], colonies: [], items: [], zones: [], events: [], flora }
  );
}

export function envState(world: World): EnvState {
  return {
    weather: [...world.env.weather],
    floodLevel: world.env.floodLevel,
    activeEvents: world.env.activeEvents.map((e) => e.eventId),
  };
}

export function contenderStates(world: World): ContenderState[] {
  return world.contenders.map((c, index) => ({
    index,
    creatureId: c.creatureId,
    speciesId: c.speciesId,
    name: c.name,
    alive: c.alive,
    legacyPoints: c.legacyPoints,
    cause: c.cause,
  }));
}

/** The small message everyone gets: the weather, the flood and where the living Contenders are. */
export function buildDelta(world: World): WorldDelta {
  const tick = world.meta.tick;
  const hunted = huntedIds(world);
  const contenders: WorldDelta["contenders"] = [];
  for (const c of world.creatures) {
    if (c.contender >= 0)
      contenders.push([c.contender, c.x, c.y, activityIndex.get(c.activity) ?? 0, bitsOf(c, tick, hunted)]);
  }
  return { tick, env: envState(world), contenders };
}

/** Every animal as [tile x, tile y, species index], flattened: the dots a zoomed-out spectator sees. */
export function buildOverview(world: World): OverviewUpdate {
  const animals: number[] = [];
  for (const c of world.creatures)
    animals.push(Math.floor(c.x / UNITS), Math.floor(c.y / UNITS), speciesIndex.get(c.speciesId) ?? 0);
  return { tick: world.meta.tick, animals };
}

export function creatureDetail(c: Creature): CreatureDetail {
  const pct = (hundredths: number) => Math.round(hundredths / 100);
  return {
    id: c.id,
    speciesId: c.speciesId,
    name: c.name,
    action: c.action,
    activity: c.activity,
    health: pct(c.health),
    hunger: pct(c.hunger),
    thirst: pct(c.thirst),
    energy: pct(c.energy),
    ageDays: Math.round((c.ageTicks / TIME.ticksPerDay) * 10) / 10,
    kills: c.kills,
    offspring: c.offspring,
    contenderIndex: c.contender,
    x: c.x,
    y: c.y,
  };
}

/** How many one-byte-per-tile arrays `gridBytes` writes. */
export const GRID_LAYERS = 5;

/**
 * The ground, which never changes in a season: terrain, elevation, region, plant type and flood key, one byte per tile
 * each, back to back. The flood key is what lets a browser draw The Flood from the single flood level in `world:delta`:
 * a tile is under water when its key is at or below that level.
 */
export function gridBytes(world: World): Uint8Array {
  const n = world.meta.size * world.meta.size;
  const out = new Uint8Array(n * GRID_LAYERS);
  out.set(world.tiles.terrain, 0);
  out.set(world.tiles.elevation, n);
  out.set(world.tiles.region, n * 2);
  out.set(world.tiles.flora, n * 3);
  out.set(world.tiles.floodKey, n * 4);
  return out;
}
