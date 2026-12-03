import {
  FLORA_IDS,
  LIFE,
  type SimEvent,
  SPECIES,
  SPECIES_IDS,
  type SpeciesDef,
  type SpeciesTuning,
  TIME,
  TUNING,
  type Tuning,
  type TuningOverrides,
} from "@ecofight/shared";
import { UNIT } from "./fixed";
import { type RngState, streamOf } from "./prng";
import type { Colony, Creature, Item, Tiles, World } from "./state";

// Everything here is derived from the world state and can be rebuilt from it at any time (simulation.md section 7,
// "No hidden state"): look-up tables worked out from the tuning numbers, the spatial grid, id indexes and scratch
// buffers. None of it is saved in a snapshot. It is kept per world in a WeakMap, so several worlds can run in one process.

// Terrain numbers, in the order of TERRAIN_IDS.
export const T_JUNGLE = 0;
export const T_GRASS = 1;
export const T_WATER = 2;
export const T_MUD = 3;
export const T_ROCK = 4;
export const T_SWAMP = 5;

// Flora numbers as stored in `tiles.flora`: the index in FLORA_IDS plus 1.
export const F_KAPOK = 1;
export const F_FIG = 2;
export const F_BAMBOO = 3;
export const F_BERRY = 4;
export const F_GLOWCAP = 5;
export const F_CRIMSON = 6;

/** The spatial grid's cells are 8 tiles wide: `position >> CELL_SHIFT` is the cell coordinate. */
export const CELL_SHIFT = 11;
/** Colonies sit in a coarser grid of 16-tile cells. */
export const COLONY_CELL_SHIFT = 12;

/** No creature goes closer than this to the rim of the map, in fixed-point units. Small enough that every plant can be reached. */
export const EDGE = 8;

export const NEEDS_EVERY = 10;
export const NEEDS_PER_HOUR = TIME.ticksPerHour / NEEDS_EVERY;
export const MATE_CHECK_EVERY = TIME.ticksPerHour;

/** One species' numbers in the units the tick path uses (fixed-point units, ticks, hundredths). */
export interface Spec {
  index: number;
  colony: boolean;
  flies: boolean;
  swims: boolean;
  climbs: boolean;
  grazes: boolean;
  scavenges: boolean;
  nocturnal: boolean;
  /** Eats from insect colonies as its main food. */
  insects: boolean;
  /** Will take insects when it finds no plant. */
  sideInsects: boolean;
  hunter: boolean;
  /** Hunts from the water's edge and takes whatever drinks or swims there (the crocodile). */
  bankHunter: boolean;
  herd: number;
  /** Stays within this many tiles of water, or -1. */
  maxWater: number;
  /** Bit `i` set: species `i` is prey. The `young` masks apply only to prey that is not yet adult. */
  preyMask: number;
  youngPreyMask: number;
  threatMask: number;
  youngThreatMask: number;
  /** Bit `f` set: flora number `f` is on its menu. */
  menuMask: number;
  walk: number;
  sprint: number;
  see: number;
  /** Energy a tick of sprinting costs. */
  sprintCost: number;
  hungerRate: number;
  thirstRate: number;
  hungerOnset: number;
  nightHungerOnset: number;
  thirstOnset: number;
  starveDamage: number;
  thirstDamage: number;
  mass: number;
  birthMass: number;
  /** Food energy a newborn costs its mother: its body plus what is in its belly. */
  birthCost: number;
  /** Hunger a newborn starts with. */
  newbornHunger: number;
  growPerHour: number;
  lifespanTicks: number;
  litterMin: number;
  litterMax: number;
  gestationHours: number;
  urgeStep: number;
  mateRange: number;
  crowdRadius: number;
  crowdLimit: number;
  capCount: number;
  strength: number;
  stealth: number;
  aggression: number;
  repelPermille: number;
  ambush: boolean;
  fights: boolean;
}

export interface FloraSpec {
  maxFood: number;
  foodEnergy: number;
  regrowTicks: number;
  cycle: boolean;
}

export interface Runtime {
  size: number;
  tileCount: number;
  /** The largest coordinate a creature may have. */
  maxCoord: number;
  tiles: Tiles;
  tuning: Tuning;
  spec: Spec[];
  /** Indexed by flora number; entry 0 is a placeholder for "no plant". */
  floraSpec: FloraSpec[];
  rngDecisions: RngState;
  rngInteractions: RngState;
  rngLife: RngState;
  rngFlora: RngState;
  rngWeather: RngState;
  rngDrops: RngState;
  rngDirector: RngState;
  // The spatial grid: creature slots sorted by cell.
  gridWidth: number;
  cellStart: Int32Array;
  cellItems: Int32Array;
  cellOf: Int32Array;
  /** Slot in `world.creatures` of each creature id, or -1. */
  slotOfId: Int32Array;
  itemById: Map<number, Item>;
  colonyById: Map<number, Colony>;
  colonyGridWidth: number;
  colonyCellStart: Int32Array;
  colonyCellItems: Int32Array;
  coloniesDirty: boolean;
  // Contacts found while moving, settled in the interaction stage.
  contactSlot: Int32Array;
  contactKind: Uint8Array;
  contactCount: number;
  /** Mothers due to give birth this tick. */
  births: Creature[];
  events: SimEvent[];
  anyDead: boolean;
  itemsDirty: boolean;
  /** Drops on the ground with something left to claim. */
  landedDrops: number;
  // The clock and the weather, refreshed in the environment stage.
  hour: number;
  night: boolean;
  /** True in the hours a nocturnal animal sleeps. */
  dayRest: boolean;
  heat: boolean;
  regionSee: Int32Array;
  regionThirst: Int32Array;
  regionGrow: Int32Array;
  regionStorm: Uint8Array;
  // What the last neighbor scan found.
  seenThreat: Creature | null;
  seenAlarm: Creature | null;
  seenHerdMate: Creature | null;
  seenHerdDist: number;
  seenPrey: Creature | null;
  seenRival: Creature | null;
  seenCount: number;
  seenPartner: Creature | null;
}

const runtimes = new WeakMap<World, Runtime>();

/** The derived data for a world, built on first use (and again after a snapshot is restored, since that is a new object). */
export function getRuntime(world: World): Runtime {
  let rt = runtimes.get(world);
  if (rt === undefined) {
    rt = buildRuntime(world);
    runtimes.set(world, rt);
  }
  return rt;
}

/** Drops the derived data for a world, so the next use rebuilds it from the state as it now is. */
export function forgetRuntime(world: World): void {
  runtimes.delete(world);
}

function isPlain(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mergeInto(target: Record<string, unknown>, source: Record<string, unknown>, path: string): void {
  for (const key of Object.keys(source)) {
    const where = path === "" ? key : `${path}.${key}`;
    if (!(key in target)) throw new Error(`Unknown tuning number "${where}"`);
    const next = source[key];
    const current = target[key];
    if (isPlain(current)) {
      if (!isPlain(next)) throw new Error(`Tuning "${where}" must be an object`);
      mergeInto(current, next, where);
    } else {
      if (typeof next !== typeof current) throw new Error(`Tuning "${where}" must be a ${typeof current}`);
      target[key] = next;
    }
  }
}

/** The default tuning with the given changes applied. Unknown names are an error, so a typo in a config file is caught. */
export function resolveTuning(overrides: TuningOverrides | undefined): Tuning {
  // safe: TUNING is plain JSON data, so a JSON round trip is a deep copy of the same shape
  const tuning = JSON.parse(JSON.stringify(TUNING)) as Tuning;
  if (overrides !== undefined) {
    // safe: Tuning is an object of objects; mergeInto checks every key and type against the defaults
    mergeInto(tuning as unknown as Record<string, unknown>, overrides as Record<string, unknown>, "");
  }
  return tuning;
}

function maskOf(names: readonly string[] | undefined): number {
  let mask = 0;
  // safe: SPECIES_IDS is a list of strings, so looking a plain string up in it is sound
  for (const name of names ?? []) mask |= 1 << (SPECIES_IDS as readonly string[]).indexOf(name);
  return mask;
}

function perTick(hundredthsPerSecond: number): number {
  return Math.round((hundredthsPerSecond * UNIT) / (100 * TIME.ticksPerSecond));
}

function buildSpecs(world: World): Spec[] {
  const tuning = world.tuning;
  const defs: readonly SpeciesDef[] = SPECIES_IDS.map((id) => SPECIES[id]);
  const preyMasks = defs.map((d) => maskOf(d.prey));
  const youngPreyMasks = defs.map((d) => maskOf(d.youngPrey));
  // safe: FLORA_IDS is a list of strings, so looking a plain string up in it is sound
  const floraNames = FLORA_IDS as readonly string[];
  return SPECIES_IDS.map((id, index) => {
    const def: SpeciesDef = SPECIES[id];
    // safe: the colony species have no entry and are handled by the `colony` flag below
    const t: SpeciesTuning | undefined = (tuning.species as Record<string, SpeciesTuning | undefined>)[id];
    const colony = def.group === "colony";
    let threatMask = 0;
    let youngThreatMask = 0;
    for (let other = 0; other < defs.length; other++) {
      if (((preyMasks[other] ?? 0) >> index) & 1) threatMask |= 1 << other;
      if (((youngPreyMasks[other] ?? 0) >> index) & 1) youngThreatMask |= 1 << other;
    }
    let menuMask = 0;
    for (const plant of def.plants) menuMask |= 1 << (floraNames.indexOf(plant) + 1);
    const start = world.meta.startFauna[index] ?? 0;
    const mass = t?.mass ?? 0;
    const birthMass = Math.floor((mass * tuning.life.birthMassPercent) / 100);
    const stamina = Math.max(1, (t?.staminaSeconds ?? 1) * TIME.ticksPerSecond);
    const hungerRate = t?.hungerPerHour ?? 0;
    // A newborn's belly: some hours of its own (slower, young) metabolism, up to what the tuning allows.
    const youngRate = Math.floor((hungerRate * tuning.needs.youngRatePercent) / 100);
    const belly = Math.min(10000 - tuning.life.newbornHunger, Math.round(youngRate * tuning.life.newbornBellyHours));
    const thirstRate = t?.thirstPerHour ?? 0;
    return {
      index,
      colony,
      flies: def.flies === true,
      swims: def.swims === true,
      climbs: def.climbs === true,
      grazes: def.grazes === true,
      scavenges: def.scavenges === true,
      nocturnal: def.nocturnal === true,
      insects: def.group === "insectivore",
      sideInsects: def.group === "omnivore",
      hunter: (preyMasks[index] ?? 0) !== 0,
      bankHunter: (preyMasks[index] ?? 0) !== 0 && def.staysNearWater !== undefined,
      herd: def.herd,
      maxWater: def.staysNearWater ?? -1,
      preyMask: preyMasks[index] ?? 0,
      youngPreyMask: youngPreyMasks[index] ?? 0,
      threatMask,
      youngThreatMask,
      menuMask,
      walk: perTick(t?.walk ?? 0),
      sprint: perTick(t?.sprint ?? 0),
      see: Math.round(((t?.see ?? 0) * UNIT) / 10),
      sprintCost: Math.ceil((10000 - tuning.needs.spentEnergy) / stamina),
      hungerRate,
      thirstRate,
      hungerOnset: (t?.hungerOnset ?? 0) * 100,
      nightHungerOnset: (t?.nightHungerOnset ?? 0) * 100,
      thirstOnset: (t?.thirstOnset ?? 0) * 100,
      starveDamage: Math.round((hungerRate * tuning.needs.starveDamagePercent) / 100),
      thirstDamage: Math.round((thirstRate * tuning.needs.starveDamagePercent) / 100),
      mass,
      birthMass,
      birthCost: birthMass + belly,
      newbornHunger: 10000 - belly,
      growPerHour: Math.ceil(((mass - birthMass) * TIME.ticksPerHour) / LIFE.adultAgeTicks),
      lifespanTicks: Math.round((t?.lifespanDays ?? 1) * TIME.ticksPerDay),
      litterMin: t?.litterMin ?? 0,
      litterMax: t?.litterMax ?? 0,
      gestationHours: Math.max(1, t?.gestationHours ?? 1),
      urgeStep: Math.ceil(10000 / Math.max(1, t?.urgeHours ?? 1)),
      mateRange: (t?.mateRange ?? 0) * UNIT,
      crowdRadius: (t?.crowdRadius ?? 0) * UNIT,
      crowdLimit: t?.crowdLimit ?? 0,
      capCount: Math.max(start + 2, Math.floor((start * (t?.capPercent ?? 100)) / 100)),
      strength: t?.strength ?? 0,
      stealth: t?.stealth ?? 0,
      aggression: t?.aggression ?? 0,
      repelPermille: t?.repelPermille ?? 0,
      ambush: t?.ambush === true,
      fights: t?.fights === true,
    };
  });
}

function buildFloraSpecs(tuning: Tuning): FloraSpec[] {
  const out: FloraSpec[] = [{ maxFood: 0, foodEnergy: 0, regrowTicks: 0, cycle: false }];
  for (const id of FLORA_IDS) {
    const f = tuning.flora[id];
    out.push({
      maxFood: f.maxFood,
      foodEnergy: f.foodEnergy,
      regrowTicks: Math.round(f.regrowHours * TIME.ticksPerHour),
      cycle: f.cycle,
    });
  }
  return out;
}

function buildRuntime(world: World): Runtime {
  const size = world.meta.size;
  const gridWidth = Math.ceil(size / 8);
  const colonyGridWidth = Math.ceil(size / 16);
  const capacity = Math.max(256, world.creatures.length * 2);
  const rt: Runtime = {
    size,
    tileCount: size * size,
    maxCoord: size * UNIT - EDGE - 1,
    tiles: world.tiles,
    tuning: world.tuning,
    spec: buildSpecs(world),
    floraSpec: buildFloraSpecs(world.tuning),
    rngDecisions: streamOf(world.rng, "decisions"),
    rngInteractions: streamOf(world.rng, "interactions"),
    rngLife: streamOf(world.rng, "life"),
    rngFlora: streamOf(world.rng, "flora"),
    rngWeather: streamOf(world.rng, "weather"),
    rngDrops: streamOf(world.rng, "drops"),
    rngDirector: streamOf(world.rng, "director"),
    gridWidth,
    cellStart: new Int32Array(gridWidth * gridWidth + 1),
    cellItems: new Int32Array(capacity),
    cellOf: new Int32Array(capacity),
    slotOfId: new Int32Array(Math.max(1024, world.meta.nextEntityId * 2)).fill(-1),
    itemById: new Map(),
    colonyById: new Map(),
    colonyGridWidth,
    colonyCellStart: new Int32Array(colonyGridWidth * colonyGridWidth + 1),
    colonyCellItems: new Int32Array(Math.max(64, world.colonies.length * 2)),
    coloniesDirty: true,
    contactSlot: new Int32Array(capacity),
    contactKind: new Uint8Array(capacity),
    contactCount: 0,
    births: [],
    events: [],
    anyDead: false,
    itemsDirty: false,
    landedDrops: 0,
    hour: 0,
    night: false,
    dayRest: false,
    heat: false,
    regionSee: new Int32Array(8).fill(100),
    regionThirst: new Int32Array(8).fill(100),
    regionGrow: new Int32Array(8).fill(100),
    regionStorm: new Uint8Array(8),
    seenThreat: null,
    seenAlarm: null,
    seenHerdMate: null,
    seenHerdDist: 0,
    seenPrey: null,
    seenRival: null,
    seenCount: 0,
    seenPartner: null,
  };
  for (let slot = 0; slot < world.creatures.length; slot++) {
    const c = world.creatures[slot];
    if (c !== undefined) rt.slotOfId[c.id] = slot;
  }
  for (const item of world.items) rt.itemById.set(item.id, item);
  for (const colony of world.colonies) rt.colonyById.set(colony.id, colony);
  return rt;
}

/** Makes room for one more creature id and slot. */
export function ensureCapacity(rt: Runtime, id: number, slots: number): void {
  if (id >= rt.slotOfId.length) {
    const bigger = new Int32Array(Math.max(id + 1, rt.slotOfId.length * 2)).fill(-1);
    bigger.set(rt.slotOfId);
    rt.slotOfId = bigger;
  }
  if (slots > rt.cellItems.length) {
    const capacity = slots * 2;
    rt.cellItems = new Int32Array(capacity);
    rt.cellOf = new Int32Array(capacity);
    const contactSlot = new Int32Array(capacity);
    contactSlot.set(rt.contactSlot);
    rt.contactSlot = contactSlot;
    const contactKind = new Uint8Array(capacity);
    contactKind.set(rt.contactKind);
    rt.contactKind = contactKind;
  }
}

/** The living creature with this id, or null. */
export function creatureById(world: World, rt: Runtime, id: number): Creature | null {
  if (id < 0 || id >= rt.slotOfId.length) return null;
  const slot = rt.slotOfId[id] ?? -1;
  if (slot < 0) return null;
  const c = world.creatures[slot];
  return c !== undefined && c.health > 0 ? c : null;
}
