import { z } from "zod";
import { DEATH_CAUSES, WEATHER_IDS } from "./catalog";

// Socket.IO messages between the browser and the game server (documentation/architecture/realtime-protocol.md).
// Message names are fixed by canon section 9. This file covers what Phase 2 uses; spending messages arrive with Phase 3.
//
// The map is far too big to send whole, so a spectator is sent the chunks their screen covers. A chunk update is the
// complete list of what is in that chunk, built once and sent to everyone watching it, so a lost message heals itself.

export const MESSAGES = {
  subscribe: "world:subscribe",
  view: "world:view",
  inspect: "creature:inspect",
  snapshot: "world:snapshot",
  chunk: "world:chunk",
  overview: "world:overview",
  delta: "world:delta",
  feed: "feed:event",
  season: "season:state",
} as const;

/** Most chunks one spectator may watch at once. Zoomed out further than this, the browser asks for the overview instead. */
export const MAX_VIEW_CHUNKS = 64;

// ---------- browser -> server (checked on arrival: the browser is not trusted) ----------
export const subscribeRequest = z.object({}).strict();
export const viewRequest = z.object({
  chunks: z.array(z.number().int().nonnegative()).max(MAX_VIEW_CHUNKS),
  overview: z.boolean(),
});
export const inspectRequest = z.object({ id: z.number().int().nonnegative() });
export type ViewRequest = z.infer<typeof viewRequest>;
export type InspectRequest = z.infer<typeof inspectRequest>;

// ---------- server -> browser ----------
const fx = z.number().int(); // a fixed-point coordinate, 256 units per tile

export const envState = z.object({
  /** Weather per region, in the order of REGION_IDS. */
  weather: z.array(z.enum(WEATHER_IDS)),
  /** 0 when there is no flood. A tile is under water when its flood key is at or below this. */
  floodLevel: z.number().int(),
  activeEvents: z.array(z.string()),
});
export type EnvState = z.infer<typeof envState>;

export const contenderState = z.object({
  index: z.number().int(),
  creatureId: z.number().int(),
  speciesId: z.string(),
  name: z.string(),
  alive: z.boolean(),
  legacyPoints: z.number().int(),
  cause: z.enum(DEATH_CAUSES).nullable(),
});
export type ContenderState = z.infer<typeof contenderState>;

export const landmarkState = z.object({ type: z.string(), name: z.string(), x: fx, y: fx });

/** Sent once after `world:subscribe`. The ground itself is fetched over HTTP from `gridUrl`, because it never changes during a season. */
export const worldSnapshot = z.object({
  tick: z.number().int(),
  seasonId: z.string(),
  seed: z.number().int(),
  size: z.number().int(),
  chunkSize: z.number().int(),
  gridUrl: z.string(),
  env: envState,
  landmarks: z.array(landmarkState),
  contenders: z.array(contenderState),
});
export type WorldSnapshot = z.infer<typeof worldSnapshot>;

/**
 * One creature as sent in a chunk: [id, species index, x, y, activity index, bits, contender index or -1].
 * Bits: 1 = mirrored, 2 = young, 4 = poisoned, 8 = camouflaged, 16 = hurt, 32 = being hunted.
 */
export const creatureWire = z.tuple([
  z.number().int(),
  z.number().int(),
  fx,
  fx,
  z.number().int(),
  z.number().int(),
  z.number().int(),
]);
export type CreatureWire = z.infer<typeof creatureWire>;
export const CREATURE_BITS = { mirrored: 1, young: 2, poisoned: 4, camouflaged: 8, hurt: 16, hunted: 32 } as const;

/** One colony: [id, species index, x, y, population]. */
export const colonyWire = z.tuple([z.number().int(), z.number().int(), fx, fx, z.number().int()]);
/** One item or carcass: [id, kind (0 drop, 1 carcass), item or species index, x, y, lands at tick, portions]. */
export const itemWire = z.tuple([
  z.number().int(),
  z.number().int(),
  z.number().int(),
  fx,
  fx,
  z.number().int(),
  z.number().int(),
]);
/** One hazard: [id, kind (0 smoke, 1 hornets), x, y, radius in tiles, ends at tick]. */
export const zoneWire = z.tuple([z.number().int(), z.number().int(), fx, fx, z.number().int(), z.number().int()]);

/** Everything in one chunk, five times a second. */
export const chunkUpdate = z.object({
  tick: z.number().int(),
  chunk: z.number().int(),
  creatures: z.array(creatureWire),
  colonies: z.array(colonyWire),
  items: z.array(itemWire),
  zones: z.array(zoneWire),
  /** Food left on each plant in the chunk, row by row; present on the first update and whenever it changed. */
  flora: z.array(z.number().int()).optional(),
  /** What happened in this chunk since the last update, for effects, sound and the feed. */
  events: z.array(z.record(z.string(), z.unknown())),
});
export type ChunkUpdate = z.infer<typeof chunkUpdate>;

/** For a spectator zoomed out past MAX_VIEW_CHUNKS: every animal as [tile x, tile y, species index], flattened, once a second. */
export const overviewUpdate = z.object({ tick: z.number().int(), animals: z.array(z.number().int()) });
export type OverviewUpdate = z.infer<typeof overviewUpdate>;

/** The part of the world everyone gets, five times a second: the hour, the weather, the flood and where the 12 Contenders are. */
export const worldDelta = z.object({
  tick: z.number().int(),
  env: envState,
  /** [contender index, x, y, activity index, bits] for each living Contender. */
  contenders: z.array(z.tuple([z.number().int(), fx, fx, z.number().int(), z.number().int()])),
});
export type WorldDelta = z.infer<typeof worldDelta>;

export const seasonState = z.object({
  seasonId: z.string(),
  number: z.number().int(),
  phase: z.enum(["running", "flood", "ended"]),
  simStatus: z.enum(["live", "standby", "paused"]),
  tick: z.number().int(),
  floodStartsAtTick: z.number().int(),
  endsAtTick: z.number().int(),
  contenders: z.array(contenderState),
  /** How many spectators are connected. */
  watching: z.number().int(),
});
export type SeasonState = z.infer<typeof seasonState>;

/** A notable event for the feed, sent to everyone. The payload is the simulation's event, unchanged. */
export const feedEvent = z.object({
  id: z.number().int(),
  tick: z.number().int(),
  event: z.record(z.string(), z.unknown()),
});
export type FeedEvent = z.infer<typeof feedEvent>;

/** A creature's full record, returned by `creature:inspect`. Needs are 0 to 100. */
export const creatureDetail = z.object({
  id: z.number().int(),
  speciesId: z.string(),
  name: z.string().nullable(),
  action: z.string(),
  activity: z.string(),
  health: z.number(),
  hunger: z.number(),
  thirst: z.number(),
  energy: z.number(),
  ageDays: z.number(),
  kills: z.number().int(),
  offspring: z.number().int(),
  contenderIndex: z.number().int(),
  x: fx,
  y: fx,
});
export type CreatureDetail = z.infer<typeof creatureDetail>;
