import { z } from "zod";
import {
  DEATH_CAUSES,
  DIRECTOR_EVENT_IDS,
  ITEM_IDS,
  LEDGER_REASONS,
  MARKET_KINDS,
  MARKET_STATUSES,
  WEATHER_IDS,
} from "./catalog";

// Socket.IO messages between the browser and the game server (documentation/architecture/realtime-protocol.md).
// Message names are fixed by canon section 9.
//
// The map is far too big to send whole, so a spectator is sent the chunks their screen covers. A chunk update is the
// complete list of what is in that chunk, built once and sent to everyone watching it, so a lost message heals itself.

export const MESSAGES = {
  subscribe: "world:subscribe",
  view: "world:view",
  inspect: "creature:inspect",
  dropPlace: "drop:place",
  predictionPlace: "prediction:place",
  voteCast: "vote:cast",
  sponsorSet: "sponsor:set",
  snapshot: "world:snapshot",
  chunk: "world:chunk",
  overview: "world:overview",
  delta: "world:delta",
  feed: "feed:event",
  narration: "narration:line",
  market: "market:update",
  wallet: "wallet:update",
  vote: "vote:open",
  season: "season:state",
} as const;

/** Raised whenever a message changes shape. A browser running older code is told to reload (`PROTOCOL_MISMATCH`). */
export const PROTOCOL_VERSION = 3;

// ---------- the handshake ----------
/** What the browser passes in the Socket.IO handshake `auth` field. */
export const handshakeAuth = z.object({ token: z.string().min(1).max(4096), protocolVersion: z.number().int() });
export type HandshakeAuth = z.infer<typeof handshakeAuth>;

/** The audience every game token is issued for. */
export const GAME_TOKEN_AUDIENCE = "ecofight-game";
/** The claims of a game token, issued by the web app and verified by the game server. `name` is untrusted text. */
export const gameTokenClaims = z.object({
  sub: z.string().min(1).max(128),
  anon: z.boolean(),
  name: z.string().max(64).optional(),
});
export type GameTokenClaims = z.infer<typeof gameTokenClaims>;
export const HANDSHAKE_ERRORS = ["UNAUTHENTICATED", "ORIGIN_NOT_ALLOWED", "PROTOCOL_MISMATCH", "RATE_LIMITED"] as const;
export type HandshakeError = (typeof HANDSHAKE_ERRORS)[number];

// ---------- acknowledgements ----------
export const ERROR_CODES = [
  "INVALID_PAYLOAD",
  "GUEST_NOT_ALLOWED",
  "RATE_LIMITED",
  "UNAVAILABLE",
  "SEASON_NOT_RUNNING",
  "INSUFFICIENT_SEEDS",
  "DUPLICATE_REQUEST",
  "PRICE_CHANGED",
  "INVALID_TARGET",
  "REGION_COOLDOWN",
  "ITEM_LIMIT_REACHED",
  "DROP_TOO_LATE",
  "MARKET_NOT_OPEN",
  "STAKE_OUT_OF_RANGE",
  "OPTION_CONFLICT",
  "VOTE_CLOSED",
  "NOT_FOUND",
  "INTERNAL",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];
/** Every failed request is answered with this. `message` is for logs; the interface writes its own text from `code`. */
export const ackError = z.object({
  ok: z.literal(false),
  code: z.enum(ERROR_CODES),
  message: z.string(),
  retryAfterMs: z.number().int().optional(),
});
export type AckError = z.infer<typeof ackError>;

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

/** Made by the browser once per action and reused on every retry of it, so a retry can never charge twice. */
const idempotencyKey = z.uuid();
const seeds = z.number().int().positive().max(1_000_000);
/** A point on the map in fixed-point units (256 per tile). The server checks it against the size of the world. */
const mapPoint = z
  .number()
  .int()
  .nonnegative()
  .max(2048 * 256);

/** `x`, `y`: where to drop it. A rain totem works on the region that holds the point. `maxPrice` is the price the spectator saw. */
export const dropPlaceRequest = z.object({
  idempotencyKey,
  itemId: z.enum(ITEM_IDS),
  x: mapPoint,
  y: mapPoint,
  maxPrice: seeds,
});
export type DropPlaceRequest = z.infer<typeof dropPlaceRequest>;
export const dropPlaceResult = z.object({
  ok: z.literal(true),
  dropId: z.string(),
  price: z.number().int(),
  balance: z.number().int(),
});
export type DropPlaceResult = z.infer<typeof dropPlaceResult>;

export const predictionPlaceRequest = z.object({
  idempotencyKey,
  marketId: z.uuid(),
  optionId: z.uuid(),
  amount: seeds,
});
export type PredictionPlaceRequest = z.infer<typeof predictionPlaceRequest>;
export const predictionPlaceResult = z.object({
  ok: z.literal(true),
  stakeId: z.string(),
  balance: z.number().int(),
  optionPoolSeeds: z.number().int(),
  marketPoolSeeds: z.number().int(),
});
export type PredictionPlaceResult = z.infer<typeof predictionPlaceResult>;

export const voteCastRequest = z.object({
  idempotencyKey,
  voteId: z.uuid(),
  eventId: z.enum(DIRECTOR_EVENT_IDS),
  boostSeeds: z.number().int().nonnegative().max(1_000_000).optional(),
});
export type VoteCastRequest = z.infer<typeof voteCastRequest>;

/** `creatureId: null` ends the spectator's sponsorship. */
export const sponsorSetRequest = z.object({ idempotencyKey, creatureId: z.number().int().nonnegative().nullable() });
export type SponsorSetRequest = z.infer<typeof sponsorSetRequest>;
/** The answer to `vote:cast` and `sponsor:set`. */
export const balanceResult = z.object({ ok: z.literal(true), balance: z.number().int() });
export type BalanceResult = z.infer<typeof balanceResult>;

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
  /** What each item costs right now, in the order of ITEM_IDS. A preview: the server charges what the price is when the drop arrives. */
  dropPrices: z.array(z.number().int()),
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
  /** The creature's mother and father, or null for the first generation. */
  motherId: z.number().int().nullable().optional(),
  fatherId: z.number().int().nullable().optional(),
  /** The display name of a spectator sponsoring it (untrusted text), if any. */
  sponsor: z.string().nullable().optional(),
});
export type CreatureDetail = z.infer<typeof creatureDetail>;

// ---------- the show: narration, markets, wallet, votes ----------
/** One line of Old Kapok's commentary. A narration of several lines arrives as several messages a few seconds apart. */
export const narrationLine = z.object({
  narrationId: z.string(),
  index: z.number().int(),
  total: z.number().int(),
  text: z.string().max(400),
  /** On the first line only. */
  headline: z.string().max(120).optional(),
  /** On the first line only: where Director cam should look. `id` is a creature id or a region index; unused for "none". */
  cameraFocus: z.object({ kind: z.enum(["creature", "region", "none"]), id: z.number().int() }).optional(),
  source: z.enum(["claude", "template"]),
});
export type NarrationLine = z.infer<typeof narrationLine>;

/** What a market is about. Which fields are present depends on its kind. */
export const marketSubject = z.object({
  /** `survive-the-night`: the Contender it asks about. */
  contenderIndex: z.number().int().optional(),
  /** `population-over-under`: the species and the count to beat. */
  speciesId: z.string().optional(),
  threshold: z.number().int().optional(),
  /** The in-game day the market belongs to. */
  day: z.number().int().optional(),
});
export type MarketSubject = z.infer<typeof marketSubject>;

/** The whole state of one market: sent when it opens, locks and settles, and at most once a second while stakes arrive. */
export const marketUpdate = z.object({
  marketId: z.string(),
  seasonId: z.string(),
  kind: z.enum(MARKET_KINDS),
  status: z.enum(MARKET_STATUSES),
  subject: marketSubject,
  opensAtTick: z.number().int(),
  locksAtTick: z.number().int(),
  /** `key` is "yes", "no", "over", "under", or a Contender index as text. */
  options: z.array(z.object({ optionId: z.string(), key: z.string(), label: z.string(), poolSeeds: z.number().int() })),
  poolSeeds: z.number().int(),
  winningOptionId: z.string().nullable(),
  cutSeeds: z.number().int().nullable(),
});
export type MarketUpdate = z.infer<typeof marketUpdate>;

/** One of the spectator's own stakes, sent with the wallet so the interface can show what they hold. */
export const ownStake = z.object({
  stakeId: z.string(),
  marketId: z.string(),
  optionId: z.string(),
  amount: z.number().int(),
  status: z.enum(["active", "won", "lost", "refunded"]),
  awardedAmount: z.number().int().nullable(),
});
export type OwnStake = z.infer<typeof ownStake>;

/** Sent only to the spectator it belongs to: on subscribe, and after every change to their balance. */
export const walletUpdate = z.object({
  balance: z.number().int(),
  /** The ledger row that caused this update; absent on the first send. */
  entry: z
    .object({ id: z.string(), amount: z.number().int(), reason: z.enum(LEDGER_REASONS), refId: z.string().nullable() })
    .optional(),
  /** The daily claim: whether it can be taken now, what it would pay, and the streak it would continue. */
  daily: z.object({ available: z.boolean(), amount: z.number().int(), streakDay: z.number().int() }).optional(),
  /** The spectator's stakes in markets that are open or locked. Present on the first send and when one changes. */
  stakes: z.array(ownStake).optional(),
  /** The creature this spectator sponsors, if any. */
  sponsoredCreatureId: z.number().int().nullable().optional(),
});
export type WalletUpdate = z.infer<typeof walletUpdate>;

/** The daily vote: sent when it opens, as tallies change, and a last time when it closes with the winner. */
export const voteOpen = z.object({
  voteId: z.string(),
  inGameDay: z.number().int(),
  status: z.enum(["open", "closed"]),
  options: z.array(z.object({ eventId: z.enum(DIRECTOR_EVENT_IDS), tally: z.number().int() })),
  closesAtTick: z.number().int(),
  winnerEventId: z.enum(DIRECTOR_EVENT_IDS).nullable(),
});
export type VoteOpen = z.infer<typeof voteOpen>;

// ---------- HTTP on the game server (authenticated with the game token as a bearer token) ----------
/** `POST /wallet/claim`: takes today's daily claim. */
export const claimResult = z.object({
  ok: z.literal(true),
  amount: z.number().int(),
  balance: z.number().int(),
  streakDay: z.number().int(),
});
export type ClaimResult = z.infer<typeof claimResult>;
