import { ACTION_IDS, ACTIVITY_IDS, DEATH_CAUSES, type Tuning, WEATHER_IDS } from "@ecofight/shared";
import { blankCreature } from "./creatures";
import { SCHEMA_VERSION, type Tiles, type World } from "./state";

// Snapshots (simulation.md section 9) and the state checksum. A snapshot is a deep copy of the world: plain numbers,
// strings, arrays, objects and typed arrays, with nothing shared with the running world. Derived data (the spatial
// grid, look-up tables) is not in it; it is rebuilt on first use after a restore.

/** A snapshot is plain data: numbers, strings, arrays, plain objects and typed arrays. */
export type WorldSnapshot = World;

/**
 * Upgrade steps, one per schema version: step `n` turns a version `n` snapshot into version `n + 1`.
 * Every change to the shape of `World` bumps SCHEMA_VERSION and adds its step here, or a deploy in the middle of a
 * season could not load the running world. Version 1 is the first layout, so there are no steps yet.
 */
const UPGRADES: Record<number, (snapshot: WorldSnapshot) => WorldSnapshot> = {};

function copyTiles(tiles: Tiles): Tiles {
  return {
    terrain: new Uint8Array(tiles.terrain),
    elevation: new Uint8Array(tiles.elevation),
    region: new Uint8Array(tiles.region),
    waterDist: new Uint8Array(tiles.waterDist),
    floodKey: new Uint8Array(tiles.floodKey),
    fertility: new Uint8Array(tiles.fertility),
    flora: new Uint8Array(tiles.flora),
    floraFood: new Uint8Array(tiles.floraFood),
    floraRegrowTick: new Uint32Array(tiles.floraRegrowTick),
    blocked: new Uint8Array(tiles.blocked),
    grass: new Uint8Array(tiles.grass),
    refugeDist: new Uint16Array(tiles.refugeDist),
  };
}

function copyWorld(world: World): World {
  const rng: Record<string, number[]> = {};
  for (const name of Object.keys(world.rng).sort()) rng[name] = [...(world.rng[name] ?? [])];
  return {
    meta: { ...world.meta, startFauna: [...world.meta.startFauna], startFlora: [...world.meta.startFlora] },
    rng,
    env: {
      ...world.env,
      weather: [...world.env.weather],
      weatherEndTick: [...world.env.weatherEndTick],
      activeEvents: world.env.activeEvents.map((e) => ({ ...e })),
      bloomUntilTick: [...world.env.bloomUntilTick],
      sporeUntilTick: [...world.env.sporeUntilTick],
    },
    tiles: copyTiles(world.tiles),
    // Rebuilt through `blankCreature` so every creature keeps the one field layout the tick path is fast on.
    creatures: world.creatures.map((c) => Object.assign(blankCreature(c.id, c.speciesId, c.sp, c.x, c.y), c)),
    colonies: world.colonies.map((c) => ({ ...c })),
    items: world.items.map((i) => ({ ...i })),
    zones: world.zones.map((z) => ({ ...z })),
    contenders: world.contenders.map((k) => ({ ...k })),
    landmarks: world.landmarks.map((m) => ({ ...m })),
    pendingCommands: world.pendingCommands.map((c) => ({ ...c })),
    census: { fauna: [...world.census.fauna], unborn: [...world.census.unborn] },
    ledger: { ...world.ledger },
    // safe: the tuning is plain JSON data, so a JSON round trip is a deep copy of the same shape
    tuning: JSON.parse(JSON.stringify(world.tuning)) as Tuning,
  };
}

/** A snapshot of the world as it stands. The world can go on ticking; the snapshot does not change. */
export function serialize(world: World): WorldSnapshot {
  return copyWorld(world);
}

/** A running world from a snapshot. Checks the schema version and applies any upgrade steps first. */
export function deserialize(data: WorldSnapshot): World {
  let snapshot = data;
  let version = snapshot.meta.schemaVersion;
  if (!Number.isInteger(version) || version < 1) throw new Error(`Snapshot has no usable schema version (${version})`);
  if (version > SCHEMA_VERSION) {
    throw new Error(`Snapshot is schema version ${version}; this engine reads up to ${SCHEMA_VERSION}`);
  }
  while (version < SCHEMA_VERSION) {
    const upgrade = UPGRADES[version];
    if (upgrade === undefined) throw new Error(`No upgrade step from snapshot schema version ${version}`);
    snapshot = upgrade(snapshot);
    version++;
    snapshot.meta.schemaVersion = version;
  }
  return copyWorld(snapshot);
}

// ---------- checksum ----------

let acc = 0;

function mix(value: number): void {
  acc = Math.imul(acc ^ (value | 0), 0x9e3779b1);
  acc ^= acc >>> 15;
}

/** Mixes in a whole number of any size (totals in the ledger pass 32 bits over a season). */
function mixNumber(value: number): void {
  mix(value);
  if (value > 2147483647 || value < -2147483648) mix(Math.floor(value / 4294967296));
}

function mixText(text: string | null): void {
  if (text === null) {
    mix(-1);
    return;
  }
  mix(text.length);
  for (let i = 0; i < text.length; i++) mix(text.charCodeAt(i));
}

function mixArray(values: ArrayLike<number>): void {
  mix(values.length);
  for (let i = 0; i < values.length; i++) mixNumber(values[i] ?? 0);
}

function mixIndex(list: readonly string[], value: string | null): void {
  mix(value === null ? -1 : list.indexOf(value));
}

/**
 * A checksum of the whole state: two worlds with the same hash are, for every practical purpose, the same world.
 * It covers everything that feeds the next tick (so not the tuning numbers, which never change after creation).
 */
export function hashWorld(world: World): number {
  acc = 0x811c9dc5 | 0;
  const meta = world.meta;
  mix(meta.schemaVersion);
  mixText(meta.simVersion);
  mixNumber(meta.seed);
  mix(meta.tick);
  mix(meta.nextEntityId);
  mix(meta.size);
  mix(meta.seasonTicks);
  mix(meta.floodStartTick);
  mix(meta.floodMaxLevel);
  mixArray(meta.startFauna);
  mixArray(meta.startFlora);
  for (const name of Object.keys(world.rng).sort()) {
    mixText(name);
    mixArray(world.rng[name] ?? []);
  }
  const env = world.env;
  for (const w of env.weather) mixIndex(WEATHER_IDS, w);
  mixArray(env.weatherEndTick);
  mix(env.floodLevel);
  mixText(env.floodPhase);
  mix(env.floodFinale ? 1 : 0);
  for (const e of env.activeEvents) {
    mixText(e.eventId);
    mix(e.endTick);
    mix(e.region);
  }
  mix(env.seasonEnded ? 1 : 0);
  mix(env.winner ?? -1);
  mix(env.floodBeganTick);
  mix(env.floodRiseEndTick);
  mix(env.floodHoldEndTick);
  mix(env.floodEndTick);
  mix(env.floodTarget);
  mix(env.floodFloor);
  mix(env.heatUntilTick);
  mixArray(env.bloomUntilTick);
  mixArray(env.sporeUntilTick);
  mix(env.nextBoltTick);

  const tiles = world.tiles;
  mixArray(tiles.terrain);
  mixArray(tiles.elevation);
  mixArray(tiles.region);
  mixArray(tiles.waterDist);
  mixArray(tiles.floodKey);
  mixArray(tiles.fertility);
  mixArray(tiles.flora);
  mixArray(tiles.floraFood);
  mixArray(tiles.floraRegrowTick);
  mixArray(tiles.blocked);
  mixArray(tiles.grass);
  mixArray(tiles.refugeDist);

  mix(world.creatures.length);
  for (const c of world.creatures) {
    mix(c.id);
    mix(c.sp);
    mix(c.x);
    mix(c.y);
    mix(c.vx);
    mix(c.vy);
    mix(c.heading);
    mix(c.facing);
    mixIndex(ACTION_IDS, c.action);
    mixIndex(ACTIVITY_IDS, c.activity);
    mix(c.busyUntilTick);
    mix(c.targetId);
    mix(c.targetX);
    mix(c.targetY);
    mix(c.hunger);
    mix(c.thirst);
    mix(c.energy);
    mix(c.health);
    mix(c.fear);
    mix(c.mateUrge);
    mix(c.speed);
    mix(c.strength);
    mix(c.perception);
    mix(c.stealth);
    mix(c.aggression);
    mix(c.ageTicks);
    mix(c.lifespanTicks);
    mix(c.sex);
    mix(c.parentId);
    mix(c.poisonedUntilTick);
    mix(c.camoUntilTick);
    mix(c.wetTicks);
    mix(c.kills);
    mix(c.offspring);
    mix(c.contender);
    mixText(c.name);
    mix(c.sponsored ? 1 : 0);
    mix(c.goal);
    mix(c.fleeUntilTick);
    mix(c.pauseUntilTick);
    mix(c.walkUntilTick);
    mix(c.mass);
    mix(c.brood);
    mix(c.broodEnergy);
    mix(c.sireId);
    mix(c.motherId);
    mix(c.fatherId);
    mix(c.mateTargetId);
    mix(c.meals);
  }
  mix(world.colonies.length);
  for (const c of world.colonies) {
    mix(c.id);
    mixText(c.speciesId);
    mix(c.x);
    mix(c.y);
    mix(c.population);
  }
  mix(world.items.length);
  for (const i of world.items) {
    mix(i.id);
    mixText(i.kind);
    mixText(i.itemId);
    mixText(i.speciesId);
    mix(i.x);
    mix(i.y);
    mix(i.landsAtTick);
    mix(i.portions);
    mix(i.expiresAtTick);
    mix(i.energy);
  }
  mix(world.zones.length);
  for (const z of world.zones) {
    mix(z.id);
    mixText(z.kind);
    mix(z.x);
    mix(z.y);
    mix(z.radius);
    mix(z.endTick);
  }
  for (const k of world.contenders) {
    mix(k.creatureId);
    mixText(k.speciesId);
    mixText(k.name);
    mix(k.alive ? 1 : 0);
    mix(k.legacyPoints);
    mix(k.meals);
    mix(k.offspringGrown);
    mix(k.sinceTick);
    mix(k.fellAtTick);
    mixIndex(DEATH_CAUSES, k.cause);
  }
  for (const m of world.landmarks) {
    mixText(m.type);
    mixText(m.name);
    mix(m.x);
    mix(m.y);
  }
  mix(world.pendingCommands.length);
  // Keys are sorted so the hash does not depend on the order a caller happened to write them in.
  for (const command of world.pendingCommands) mixText(JSON.stringify(command, Object.keys(command).sort()));
  mixArray(world.census.fauna);
  mixArray(world.census.unborn);
  const ledger = world.ledger;
  mixNumber(ledger.growth);
  mixNumber(ledger.gathered);
  mixNumber(ledger.drops);
  mixNumber(ledger.arrivals);
  mixNumber(ledger.metabolism);
  mixNumber(ledger.waste);
  mixNumber(ledger.decay);
  return acc >>> 0;
}
