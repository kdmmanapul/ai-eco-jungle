import type {
  ActionId,
  ActivityId,
  Command,
  CreatureId,
  DeathCause,
  DirectorEventId,
  EntityId,
  ItemId,
  LandmarkId,
  SpeciesId,
  WeatherId,
} from "@ecofight/shared";

// The whole jungle is this one plain object (documentation/architecture/simulation.md, section 3).
// Nothing lives in module-level variables, so several worlds can exist in one process.
// The game server reads these fields to build network messages. Fields may be added; renaming or removing one is a protocol change.

/** Bump when the shape below changes, and add an upgrade step in the snapshot code. */
export const SCHEMA_VERSION = 1;

export interface WorldMeta {
  schemaVersion: number;
  simVersion: string;
  seed: number;
  tick: number;
  nextEntityId: number;
  /** Tiles per side. */
  size: number;
  seasonTicks: number;
  /** The tick The Flood begins. */
  floodStartTick: number;
}

export interface WorldEnv {
  /** Weather per region, in the order of REGION_IDS. */
  weather: WeatherId[];
  weatherEndTick: number[];
  /** 0 when there is no flood. A tile is under water when `tiles.floodKey` there is at or below this. */
  floodLevel: number;
  floodPhase: "none" | "rising" | "holding" | "receding";
  /** True when the flood running now is the season finale. */
  floodFinale: boolean;
  activeEvents: { eventId: DirectorEventId; endTick: number }[];
  seasonEnded: boolean;
  /** Index into `contenders` of the winner, once the season has ended. */
  winner: number | null;
}

/** One entry per tile, indexed `y * size + x`. */
export interface Tiles {
  /** Index into TERRAIN_IDS. */
  terrain: Uint8Array;
  /** 0 to 3. Water sits lower than the land around it. */
  elevation: Uint8Array;
  /** Index into REGION_IDS. */
  region: Uint8Array;
  /** Steps to the nearest water tile, capped at 255. */
  waterDist: Uint8Array;
  /** The flood reaches low ground near water first: lower is sooner. */
  floodKey: Uint8Array;
  fertility: Uint8Array;
  /** 0 for none, otherwise the index in FLORA_IDS plus 1. At most one plant or fungus per tile. */
  flora: Uint8Array;
  /** Portions of food left on the plant; 0 means eaten and regrowing. */
  floraFood: Uint8Array;
  /** The tick an eaten plant is back. */
  floraRegrowTick: Uint32Array;
  /** 1 where nothing may grow (a landmark stands there). */
  blocked: Uint8Array;
}

export interface Creature {
  id: CreatureId;
  speciesId: SpeciesId;
  /** Position, fixed-point: 256 units per tile. */
  x: number;
  y: number;
  /** Velocity in fixed-point units per tick. */
  vx: number;
  vy: number;
  /** Direction of travel, 0 to 1,023. */
  heading: number;
  /** 0 = facing the way the art is drawn (lower right), 1 = mirrored. */
  facing: 0 | 1;
  /** What it has decided to do. */
  action: ActionId;
  /** What its body is doing, which is what gets drawn. */
  activity: ActivityId;
  /** The current activity holds until this tick (eating, a fight, hiding in a tree). */
  busyUntilTick: number;
  /** The creature it is hunting, fleeing or fighting, or -1. */
  targetId: number;
  /** Where it is heading, fixed-point; meaningful when the action has a place as its goal. */
  targetX: number;
  targetY: number;
  // Needs in hundredths, 0 to 10,000. hunger, thirst, fear and mateUrge are pressures (high is urgent); energy and health are reserves (0 is worst).
  hunger: number;
  thirst: number;
  energy: number;
  health: number;
  fear: number;
  mateUrge: number;
  // Traits, 0 to 100, fixed at birth and inherited with a small change.
  speed: number;
  strength: number;
  perception: number;
  stealth: number;
  aggression: number;
  ageTicks: number;
  lifespanTicks: number;
  sex: 0 | 1;
  /** -1 when it has none (the first generation, or the parent is gone). */
  parentId: number;
  poisonedUntilTick: number;
  camoUntilTick: number;
  /** Ticks spent in flood water without a break. */
  wetTicks: number;
  kills: number;
  offspring: number;
  /** Index into `World.contenders`, or -1. */
  contender: number;
  name: string | null;
  sponsored: boolean;
}

export interface Colony {
  id: EntityId;
  speciesId: SpeciesId;
  x: number;
  y: number;
  population: number;
}

export interface Item {
  id: EntityId;
  kind: "drop" | "carcass";
  /** Set for a drop. */
  itemId: ItemId | null;
  /** Set for a carcass. */
  speciesId: SpeciesId | null;
  x: number;
  y: number;
  /** A drop is in the air until this tick; 0 for a carcass. */
  landsAtTick: number;
  portions: number;
  expiresAtTick: number;
}

export interface Zone {
  id: EntityId;
  kind: "smoke" | "hornets";
  x: number;
  y: number;
  /** In tiles. */
  radius: number;
  endTick: number;
}

export interface Contender {
  creatureId: CreatureId;
  speciesId: SpeciesId;
  name: string;
  alive: boolean;
  legacyPoints: number;
  meals: number;
  offspringGrown: number;
  sinceTick: number;
  /** -1 while alive. */
  fellAtTick: number;
  cause: DeathCause | null;
}

export interface Landmark {
  type: LandmarkId;
  name: string;
  /** The centre of its tile, fixed-point. */
  x: number;
  y: number;
}

export interface World {
  meta: WorldMeta;
  /** One generator state per named stream; see prng. */
  rng: Record<string, number[]>;
  env: WorldEnv;
  tiles: Tiles;
  /** Ascending id. New creatures are appended; the dead are removed at the end of the tick. */
  creatures: Creature[];
  colonies: Colony[];
  items: Item[];
  zones: Zone[];
  contenders: Contender[];
  landmarks: Landmark[];
  /** Accepted but not yet due, sorted by (applyAtTick, seq). */
  pendingCommands: Command[];
}

/** What `createWorld` needs. Everything but the seed has a default from canon; tests use a small `size`. */
export interface WorldConfig {
  seed: number;
  /** Tiles per side. Default 500. */
  size?: number;
  /** Multiplies every starting count, so a small test world is not crowded. Default: scaled by area from the 500 x 500 counts. */
  populationScale?: number;
  seasonTicks?: number;
}
