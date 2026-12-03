import {
  ACTIVITY_IDS,
  type ContenderState,
  CREATURE_BITS,
  type CreatureDetail,
  type DirectorEventId,
  dayAtTick,
  type EnvState,
  feedEvent,
  hourAtTick,
  type ItemId,
  type MarketUpdate,
  marketUpdate,
  type NarrationLine,
  narrationLine,
  overviewUpdate,
  REGION_IDS,
  type RegionId,
  type SeasonState,
  SPECIES_IDS,
  seasonState,
  TIME,
  type VoteOpen,
  voteOpen,
  type WalletUpdate,
  type WeatherId,
  WORLD,
  type WorldSnapshot,
  walletUpdate,
  worldDelta,
  worldSnapshot,
} from "@ecofight/shared";
import { type FeedLine, feedLine, type Names, plainName } from "./feed-text";
import { chunksPerSide, type Ground, type LandmarkPlace } from "./ground";
import { parseEvent, type WireEvent } from "./sim-events";
import { Slices } from "./slices";

// The world as this browser knows it, kept outside React (documentation/claude/rules/frontend.md). The connection writes
// into it; the scene reads it every frame; the interface subscribes to the small values in `ui`.
//
// Everything is drawn a little in the past (realtime-protocol.md, section 4): each creature keeps its last few positions,
// and the scene asks where it was at the render tick. Nothing is ever guessed forward.

const UNITS = WORLD.unitsPerTile;
/** The species list as plain text, for looking up an id that came off the wire. */
const SPECIES_NAMES: readonly string[] = SPECIES_IDS;
/** How far behind the newest news the picture runs: one update interval plus a margin for a late message. */
export const DELAY_TICKS = 3;
/** Positions kept per creature. More than interpolation needs, so a slow-motion moment can fall further behind. */
const RING = 12;
/** A creature that no update has listed for this many ticks has left what this browser is watching. */
const LOST_AFTER_TICKS = 5;
/** Two positions further apart in time than this are not joined by a glide (a reconnect, a chunk that came back). */
const MAX_GLIDE_TICKS = 10;
const FEED_LINES = 60;
/** How big the young are drawn, next to an adult. */
export const YOUNG_SIZE = 0.62;

export const ACT = {
  idle: ACTIVITY_IDS.indexOf("idle"),
  walk: ACTIVITY_IDS.indexOf("walk"),
  run: ACTIVITY_IDS.indexOf("run"),
  eat: ACTIVITY_IDS.indexOf("eat"),
  drink: ACTIVITY_IDS.indexOf("drink"),
  sleep: ACTIVITY_IDS.indexOf("sleep"),
  hide: ACTIVITY_IDS.indexOf("hide"),
  fight: ACTIVITY_IDS.indexOf("fight"),
  strike: ACTIVITY_IDS.indexOf("strike"),
  swim: ACTIVITY_IDS.indexOf("swim"),
} as const;

/** One creature this browser is being told about. */
export interface Track {
  readonly id: number;
  readonly species: number;
  contender: number;
  /** The last positions, oldest overwritten first: tick, x, y (tiles) for each. */
  readonly samples: Float64Array;
  /** Activity index and flag bits for each of those. */
  readonly states: Uint8Array;
  head: number;
  count: number;
  lastTick: number;
  /** It was already there when its chunk came into view, so it is drawn before the picture reaches its first tick. */
  held: boolean;
  // where it is shown this frame (filled by `pose`)
  x: number;
  y: number;
  /** Tiles per second. */
  vx: number;
  vy: number;
  act: number;
  bits: number;
  visible: boolean;
  // set when the server says it died
  dieTick: number;
  /** Seconds since the death was shown, or -1 while alive. */
  deadFor: number;
  // the scene's own memory of how it is drawn: decoration, never read by anything that matters
  yaw: number;
  phase: number;
  strikeFor: number;
  /** Speed as drawn, eased so a late update does not freeze the walk for a frame. */
  speed: number;
  /** 0 on the ground, 1 in the air: a bird takes off and lands over a moment. */
  air: number;
  /** The height it was last drawn at, for labels. */
  top: number;
  /** How it fell, once its death has been shown. */
  fallen: Fallen | null;
}

/** An animal that has just been shown dying: its carcass, when one appears there, lies the way it fell. */
export interface Fallen {
  readonly x: number;
  readonly y: number;
  readonly species: number;
  readonly yaw: number;
  readonly size: number;
  /** The browser's clock when the death was shown. */
  readonly at: number;
  /** A carcass has taken its place. */
  adopted: boolean;
}

export interface Colony {
  readonly id: number;
  readonly species: number;
  x: number;
  y: number;
  population: number;
  firstTick: number;
  lastTick: number;
  held: boolean;
}

export interface Item {
  readonly id: number;
  /** 0 a drop, 1 a carcass. */
  readonly kind: number;
  /** Item index for a drop, species index for a carcass. */
  readonly what: number;
  x: number;
  y: number;
  landsAtTick: number;
  portions: number;
  firstTick: number;
  lastTick: number;
  held: boolean;
  /** How a carcass lies. Taken from the animal that fell there when this browser saw it fall. */
  yaw: number;
  size: number;
  /** The fall it came from: undefined until looked for, null when there was none to find. */
  fallen: Fallen | null | undefined;
}

export interface Zone {
  readonly id: number;
  /** 0 smoke, 1 hornets. */
  readonly kind: number;
  x: number;
  y: number;
  radius: number;
  endsAtTick: number;
  lastTick: number;
}

export type ConnectionPhase = "connecting" | "live" | "reconnecting" | "refused";
export interface ConnectionStatus {
  readonly phase: ConnectionPhase;
  /** Why, when it is not live: a handshake error code or a short reason. */
  readonly reason: string | null;
}

/** Everything the scene needs before it can build the land. Replaced only when the ground itself is a different one. */
export interface WorldInfo {
  readonly key: string;
  readonly seasonId: string;
  readonly seed: number;
  readonly size: number;
  readonly ground: Ground;
  readonly landmarks: readonly LandmarkPlace[];
}

export interface ClockView {
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly night: boolean;
}

export interface WeatherView {
  readonly weather: WeatherId;
  readonly regionId: RegionId | null;
  readonly flood: "none" | "surge" | "finale";
  readonly events: readonly string[];
}

export interface HotSpot {
  readonly key: string;
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly creatureId: number | null;
  readonly score: number;
}

export interface Watched {
  readonly id: number;
  readonly speciesId: string | null;
  readonly contenderIndex: number;
  readonly detail: CreatureDetail | null;
  /** The server no longer knows it (it died, or the season turned over). */
  readonly gone: boolean;
}

export interface PerfView {
  readonly fps: number;
  /** 0 low, 1 medium, 2 high. */
  readonly detail: number;
}

/** What the interface asks of the scene. The scene replaces these when it starts. */
export interface ViewCommands {
  /** Follows a creature with the camera and opens its panel. */
  follow(creatureId: number): void;
  lookAt(x: number, y: number): void;
  goToAction(index: number): void;
  setDirectorCam(on: boolean): void;
  zoom(factor: number): void;
  wholeMap(): void;
  /** Closes the watched creature's panel and stops following it. */
  stopWatching(): void;
  /** A click on the map panel, as fractions of its width and height. */
  minimapJump(u: number, v: number): void;
}

const NO_VIEW: ViewCommands = {
  follow: () => {},
  lookAt: () => {},
  goToAction: () => {},
  setDirectorCam: () => {},
  zoom: () => {},
  wholeMap: () => {},
  stopWatching: () => {},
  minimapJump: () => {},
};

/** What a spend is for. */
export type SpendKind = "drop" | "stake" | "vote" | "sponsor" | "claim";

/** A request that spends (or claims) Seeds and has not been answered yet. Shown as pending; never counted as done. */
export interface PendingSpend {
  /** The idempotency key it is sent with (or a local id for the claim). */
  readonly key: string;
  readonly kind: SpendKind;
  /** Seeds it would take; 0 for one that costs nothing. */
  readonly amount: number;
  readonly marketId?: string;
  readonly optionId?: string;
  readonly voteId?: string;
  readonly eventId?: DirectorEventId;
  readonly creatureId?: number | null;
  readonly itemId?: ItemId;
  /** Where a drop was aimed, in tiles. */
  readonly x?: number;
  readonly y?: number;
}

/** The outcome of a spend, in plain words, for the panel it came from. */
export interface Notice {
  readonly id: number;
  readonly kind: SpendKind;
  readonly text: string;
  readonly tone: "good" | "bad";
}

export interface UiState {
  connection: ConnectionStatus;
  world: WorldInfo | null;
  /** What is being prepared before the first frame; null once the jungle is on screen. */
  loading: string | null;
  season: SeasonState | null;
  contenders: readonly ContenderState[];
  clock: ClockView | null;
  weather: WeatherView | null;
  feed: readonly FeedLine[];
  hot: readonly HotSpot[];
  watched: Watched | null;
  directorCam: boolean;
  directorNote: string;
  sound: "off" | "on" | "unavailable";
  panelsHidden: boolean;
  perf: PerfView;
  /** A caption while a big moment plays in slow motion. */
  moment: string | null;
  wallet: WalletUpdate | null;
  markets: readonly MarketUpdate[];
  vote: VoteOpen | null;
  narration: readonly NarrationLine[];
  /** The newest headline from Old Kapok, shown for a while at the top of the screen. */
  headline: { readonly text: string; readonly serial: number } | null;
  /** The item being placed and the price shown when it was picked: the next click on the jungle says where it lands. */
  placing: { readonly itemId: ItemId; readonly price: number } | null;
  pending: readonly PendingSpend[];
  notices: readonly Notice[];
}

interface Note extends HotSpot {
  readonly until: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type N5 = [number, number, number, number, number];
type N6 = [...N5, number];
type N7 = [...N6, number];

/** A tuple of at least `n` finite numbers: the shape check for the lists in `world:chunk`, which are too many to parse one by one. */
function isNumbers<T extends number[]>(value: unknown, n: T["length"]): value is T {
  if (!Array.isArray(value) || value.length < n) return false;
  for (let i = 0; i < n; i++) if (!Number.isFinite(value[i])) return false;
  return true;
}

const NO_EVENTS: readonly WireEvent[] = [];

function newTrack(id: number, species: number, contender: number): Track {
  return {
    id,
    species,
    contender,
    samples: new Float64Array(RING * 3),
    states: new Uint8Array(RING * 2),
    head: 0,
    count: 0,
    lastTick: -1,
    held: false,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    act: 0,
    bits: 0,
    visible: false,
    dieTick: -1,
    deadFor: -1,
    // a standing start faces a direction that depends only on which animal it is
    yaw: ((Math.imul(id, 2654435761) >>> 0) / 4294967296) * Math.PI * 2,
    phase: ((Math.imul(id, 40503) >>> 0) % 628) / 100,
    strikeFor: 0,
    speed: 0,
    air: 0,
    top: 0.5,
    fallen: null,
  };
}

function addSample(t: Track, tick: number, x: number, y: number, act: number, bits: number): void {
  let slot = t.head;
  if (t.count > 0) {
    const newest = (t.head + RING - 1) % RING;
    const newestTick = t.samples[newest * 3] ?? 0;
    if (newestTick > tick) return; // older than what is already known
    if (newestTick === tick) slot = newest; // the full state on joining a chunk, then the regular update for the same tick
  }
  t.samples[slot * 3] = tick;
  t.samples[slot * 3 + 1] = x;
  t.samples[slot * 3 + 2] = y;
  t.states[slot * 2] = act;
  t.states[slot * 2 + 1] = bits;
  if (slot === t.head) {
    t.head = (t.head + 1) % RING;
    if (t.count < RING) t.count++;
  }
  t.lastTick = tick;
}

/**
 * Where a creature was at render tick `r`: between the two known positions around that moment, or held at the last one
 * when the next has not arrived. Returns false when it is not to be drawn yet.
 */
export function pose(t: Track, r: number): boolean {
  t.visible = false;
  if (t.count === 0) return false;
  const s = t.samples;
  let at = -1;
  let next = -1;
  for (let k = 1; k <= t.count; k++) {
    const i = (t.head + RING - k) % RING;
    if ((s[i * 3] ?? 0) <= r) {
      at = i;
      break;
    }
    next = i;
  }
  if (at < 0) {
    if (!t.held || next < 0) return false;
    at = next; // the oldest known position
    next = -1;
  }
  const ax = s[at * 3 + 1] ?? 0;
  const ay = s[at * 3 + 2] ?? 0;
  t.act = t.states[at * 2] ?? 0;
  t.bits = t.states[at * 2 + 1] ?? 0;
  t.x = ax;
  t.y = ay;
  t.vx = 0;
  t.vy = 0;
  if (next >= 0) {
    const t0 = s[at * 3] ?? 0;
    const span = (s[next * 3] ?? 0) - t0;
    if (span > 0 && span <= MAX_GLIDE_TICKS && r >= t0) {
      const bx = s[next * 3 + 1] ?? 0;
      const by = s[next * 3 + 2] ?? 0;
      const u = (r - t0) / span;
      t.x = ax + (bx - ax) * u;
      t.y = ay + (by - ay) * u;
      t.vx = ((bx - ax) / span) * TIME.ticksPerSecond;
      t.vy = ((by - ay) / span) * TIME.ticksPerSecond;
    }
  }
  t.visible = true;
  return true;
}

export class WorldStore implements Names {
  readonly ui = new Slices<UiState>({
    connection: { phase: "connecting", reason: null },
    world: null,
    loading: "Growing the jungle…",
    season: null,
    contenders: [],
    clock: null,
    weather: null,
    feed: [],
    hot: [],
    watched: null,
    directorCam: true,
    directorNote: "",
    sound: "off",
    panelsHidden: false,
    perf: { fps: 0, detail: 2 },
    moment: null,
    wallet: null,
    markets: [],
    vote: null,
    narration: [],
    headline: null,
    placing: null,
    pending: [],
    notices: [],
  });

  /** Set by the scene; until then the interface's requests go nowhere. */
  view: ViewCommands = NO_VIEW;
  /** The map panel's canvas, while it is open: the scene paints the map on it. */
  minimapCanvas: HTMLCanvasElement | null = null;
  /** Called with the point (in tiles) the spectator clicked while placing an item. */
  placeListener: ((x: number, y: number) => void) | null = null;
  /** Events from `feed:event` that the scene has not looked at yet (for the sounds everyone hears, wherever they look). */
  readonly heardFeed: WireEvent[] = [];

  snapshot: WorldSnapshot | null = null;
  env: EnvState = { weather: [], floodLevel: 0, activeEvents: [] };
  readonly tracks = new Map<number, Track>();
  readonly colonies = new Map<number, Colony>();
  readonly items = new Map<number, Item>();
  readonly zones = new Map<number, Zone>();
  /** Where each living Contender is, by Contender index: everyone is sent these, wherever they are looking. */
  readonly contenderTracks = new Map<number, Track>();
  /** Hunts under way that this browser was told about: hunter id -> prey id. */
  readonly hunts = new Map<number, { preyId: number; tick: number }>();
  /** Every animal as [tile x, tile y, species index], for the far view. */
  overview: readonly number[] = [];
  overviewTick = -1;
  /** True while this browser has asked for that far view. */
  overviewWanted = false;
  /** The chunks being watched, as text: changes exactly when the set does. */
  watchedKey = "";
  /** Food left on each plant, by tile; 255 where nothing has been said yet. */
  plantFood: Uint8Array | null = null;
  /** Chunks whose plant food changed since the scene last looked. */
  readonly plantDirty = new Set<number>();
  /** Counts up whenever the flood level or the ground changes, so the scene knows to redraw the water. */
  floodVersion = 0;
  /** The newest narration camera cue, for Director cam: counts up with each one. */
  cue: { kind: "creature" | "region"; id: number; serial: number } | null = null;

  private latestTick = -1;
  private clockOffset = 0;
  private hasClock = false;
  /** Extra ticks the picture has fallen behind, during and after a slow-motion moment. */
  private lag = 0;
  private slowUntil = 0;
  private lastAdvance = 0;
  renderTick = 0;
  private pending: WireEvent[] = [];
  private readonly watchedChunks = new Set<number>();
  private readonly freshChunks = new Set<number>();
  private readonly contenderByCreature = new Map<number, ContenderState>();
  private readonly speciesSeen = new Map<number, number>();
  private readonly recentDeaths: Fallen[] = [];
  private notes: Note[] = [];
  private feedSerial = 0;
  private viewRegion = -1;
  private clockKey = -1;
  private hotKey = "";

  // ---------- names (for the feed's sentences) ----------
  contenderName(creatureId: number): string | null {
    return this.contenderByCreature.get(creatureId)?.name ?? null;
  }

  contenderNameByIndex(index: number): string | null {
    return this.ui.get("contenders").find((c) => c.index === index)?.name ?? null;
  }

  speciesOf(creatureId: number): string | null {
    const contender = this.contenderByCreature.get(creatureId);
    if (contender) return contender.speciesId;
    const index = this.tracks.get(creatureId)?.species ?? this.speciesSeen.get(creatureId);
    return index === undefined ? null : (SPECIES_IDS[index] ?? null);
  }

  contenderOf(creatureId: number): ContenderState | null {
    return this.contenderByCreature.get(creatureId) ?? null;
  }

  // ---------- the clock ----------
  private heard(tick: number): void {
    const candidate = tick * (1000 / TIME.ticksPerSecond) - performance.now();
    // a jump (first message, a restarted server, a tab that slept) resets the estimate; otherwise it is eased, so one late message does not jerk the picture
    if (!this.hasClock || Math.abs(candidate - this.clockOffset) > 1500) this.clockOffset = candidate;
    else this.clockOffset += (candidate - this.clockOffset) * 0.08;
    this.hasClock = true;
    if (tick > this.latestTick) this.latestTick = tick;
  }

  /** Lets the picture fall behind for a moment (slow motion); it catches up by itself afterwards. Local to this browser. */
  slowMotion(ms: number): void {
    this.slowUntil = performance.now() + ms;
  }

  /**
   * Moves the picture's clock on to `now` and forgets what is no longer being reported. Call once a frame.
   * Returns the tick to draw.
   */
  advance(now: number): number {
    const real = Math.min(0.25, Math.max(0, (now - this.lastAdvance) / 1000));
    this.lastAdvance = now;
    if (now < this.slowUntil) this.lag = Math.min(RING * 2 - 8, this.lag + real * TIME.ticksPerSecond * 0.78);
    else if (this.lag > 0) this.lag = Math.max(0, this.lag - real * TIME.ticksPerSecond * 0.5);
    const live = (now + this.clockOffset) / (1000 / TIME.ticksPerSecond) - DELAY_TICKS - this.lag;
    const r = this.hasClock ? Math.min(this.latestTick, live) : 0;
    // never run backwards by a hair when the estimate is corrected; a real jump back (a new season) is allowed
    this.renderTick = r < this.renderTick && this.renderTick - r < 20 ? this.renderTick : r;
    this.sweep(this.renderTick, real);
    this.refreshClock();
    return this.renderTick;
  }

  private sweep(r: number, real: number): void {
    for (const [id, t] of this.tracks) {
      if (t.deadFor >= 0) {
        t.deadFor += real;
        if (t.deadFor > 2.6) this.tracks.delete(id);
      } else if (t.dieTick >= 0 && r >= t.dieTick) {
        t.deadFor = 0;
        pose(t, r);
        t.fallen = {
          x: t.x,
          y: t.y,
          species: t.species,
          yaw: t.yaw,
          size: t.bits & CREATURE_BITS.young ? YOUNG_SIZE : 1,
          at: performance.now(),
          adopted: false,
        };
        this.recentDeaths.push(t.fallen);
        if (this.recentDeaths.length > 40) this.recentDeaths.shift();
      } else if (r - t.lastTick > LOST_AFTER_TICKS) this.tracks.delete(id);
    }
    for (const [id, k] of this.colonies) if (r - k.lastTick > LOST_AFTER_TICKS) this.colonies.delete(id);
    for (const [id, it] of this.items) if (r - it.lastTick > LOST_AFTER_TICKS) this.items.delete(id);
    for (const [id, z] of this.zones) if (r - z.lastTick > LOST_AFTER_TICKS || r > z.endsAtTick) this.zones.delete(id);
    for (const [id, h] of this.hunts) if (r - h.tick > 30 * TIME.ticksPerSecond) this.hunts.delete(id);
  }

  /** The events whose moment the picture has now reached, oldest first. */
  takeEvents(r: number): readonly WireEvent[] {
    if (this.pending.length === 0) return NO_EVENTS;
    const due: WireEvent[] = [];
    const later: WireEvent[] = [];
    for (const e of this.pending) (e.tick <= r ? due : later).push(e);
    this.pending = later;
    for (const e of due) {
      switch (e.type) {
        case "hunt-started":
          this.hunts.set(e.hunterId, { preyId: e.preyId, tick: e.tick });
          break;
        case "hunt-success":
        case "hunt-wounded":
        case "hunt-missed":
        case "hunt-repelled":
          this.hunts.delete(e.hunterId);
          break;
        default:
          break;
      }
    }
    return due;
  }

  /** The animal of this species that was just shown falling near this spot, if any, so its carcass lies as it fell. */
  fallenNear(x: number, y: number, species: number): Fallen | null {
    for (let i = this.recentDeaths.length - 1; i >= 0; i--) {
      const d = this.recentDeaths[i];
      if (d && d.species === species && Math.abs(d.x - x) < 0.6 && Math.abs(d.y - y) < 0.6) return d;
    }
    return null;
  }

  // ---------- what the camera is looking at ----------
  /** Called by the connection when the set of chunks asked for changes. */
  watching(chunks: readonly number[], overview: boolean): void {
    this.overviewWanted = overview;
    this.watchedKey = chunks.join(",");
    const next = new Set(chunks);
    for (const c of this.watchedChunks) if (!next.has(c)) this.watchedChunks.delete(c);
    for (const c of next) {
      if (this.watchedChunks.has(c)) continue;
      this.watchedChunks.add(c);
      this.freshChunks.add(c);
    }
  }

  isWatching(chunk: number): boolean {
    return this.watchedChunks.has(chunk);
  }

  /** The region under the camera's subject decides which weather is shown. */
  setViewRegion(region: number): void {
    if (region === this.viewRegion) return;
    this.viewRegion = region;
    this.refreshWeather();
  }

  /** The weather where the camera is looking. */
  weatherHere(): WeatherId {
    return this.env.weather[this.viewRegion] ?? this.env.weather[0] ?? "clear";
  }

  /** Where a creature is being shown, wherever this browser learnt it from. */
  locate(creatureId: number): { x: number; y: number; species: number; track: Track } | null {
    const t = this.tracks.get(creatureId);
    if (t?.visible) return { x: t.x, y: t.y, species: t.species, track: t };
    const contender = this.contenderByCreature.get(creatureId);
    if (!contender?.alive) return null;
    const ct = this.contenderTracks.get(contender.index);
    if (!ct || !pose(ct, this.renderTick)) return null;
    return { x: ct.x, y: ct.y, species: ct.species, track: ct };
  }

  // ---------- messages ----------
  connectionChanged(phase: ConnectionPhase, reason: string | null = null): void {
    const now = this.ui.get("connection");
    if (now.phase !== phase || now.reason !== reason) this.ui.set("connection", { phase, reason });
  }

  /** Returns the snapshot when it is a new ground that has to be fetched, or null when the ground in hand still serves. */
  applySnapshot(raw: unknown): WorldSnapshot | null {
    const parsed = worldSnapshot.safeParse(raw);
    if (!parsed.success) return null;
    const snap = parsed.data;
    const old = this.snapshot;
    const sameGround =
      old !== null &&
      old.seasonId === snap.seasonId &&
      old.seed === snap.seed &&
      old.size === snap.size &&
      old.gridUrl === snap.gridUrl;
    // a tick that went backwards means the jungle itself was restarted: nothing remembered is true any more
    if (!sameGround || snap.tick < this.latestTick - 50) this.forget();
    this.snapshot = snap;
    this.heard(snap.tick);
    this.setEnv(snap.env);
    this.setContenders(snap.contenders);
    return sameGround && this.ui.get("world") ? null : snap;
  }

  private forget(): void {
    this.tracks.clear();
    this.colonies.clear();
    this.items.clear();
    this.zones.clear();
    this.contenderTracks.clear();
    this.hunts.clear();
    this.speciesSeen.clear();
    this.pending = [];
    this.notes = [];
    this.heardFeed.length = 0;
    this.recentDeaths.length = 0;
    this.overview = [];
    this.freshChunks.clear();
    for (const c of this.watchedChunks) this.freshChunks.add(c);
    this.hasClock = false;
    this.latestTick = -1;
    this.renderTick = 0;
    this.lag = 0;
    this.plantFood?.fill(255);
  }

  /** The ground has arrived: from here the scene can be built. */
  setGround(ground: Ground, snap: WorldSnapshot): void {
    this.plantFood = new Uint8Array(ground.size * ground.size).fill(255);
    this.floodVersion++;
    this.ui.set("world", {
      key: `${snap.seasonId}:${snap.seed}:${snap.size}:${snap.gridUrl}`,
      seasonId: snap.seasonId,
      seed: snap.seed,
      size: snap.size,
      ground,
      landmarks: snap.landmarks.map((m) => ({ type: m.type, name: m.name, x: m.x / UNITS, y: m.y / UNITS })),
    });
  }

  applySeason(raw: unknown): void {
    const parsed = seasonState.safeParse(raw);
    if (!parsed.success) return;
    this.ui.set("season", parsed.data);
    this.setContenders(parsed.data.contenders);
    this.refreshWeather();
  }

  private setContenders(list: readonly ContenderState[]): void {
    const old = this.ui.get("contenders");
    const same =
      old.length === list.length &&
      list.every((c, i) => {
        const o = old[i];
        return (
          o !== undefined &&
          o.creatureId === c.creatureId &&
          o.alive === c.alive &&
          o.legacyPoints === c.legacyPoints &&
          o.name === c.name &&
          o.cause === c.cause
        );
      });
    if (same) return;
    this.contenderByCreature.clear();
    for (const c of list) this.contenderByCreature.set(c.creatureId, c);
    this.ui.set("contenders", list);
  }

  private setEnv(env: EnvState): void {
    const old = this.env;
    this.env = env;
    if (old.floodLevel !== env.floodLevel) this.floodVersion++;
    if (
      old.floodLevel !== env.floodLevel ||
      old.weather.length !== env.weather.length ||
      old.weather.some((w, i) => w !== env.weather[i]) ||
      old.activeEvents.join() !== env.activeEvents.join()
    )
      this.refreshWeather();
  }

  private refreshWeather(): void {
    const season = this.ui.get("season");
    const flood = this.env.floodLevel <= 0 ? "none" : season?.phase === "flood" ? "finale" : "surge";
    const weather = this.weatherHere();
    const regionId = REGION_IDS[this.viewRegion] ?? null;
    const old = this.ui.get("weather");
    const events = this.env.activeEvents;
    if (
      old &&
      old.weather === weather &&
      old.regionId === regionId &&
      old.flood === flood &&
      old.events.join() === events.join()
    )
      return;
    this.ui.set("weather", { weather, regionId, flood, events });
  }

  private refreshClock(): void {
    if (!this.hasClock) return;
    const hours = hourAtTick(this.renderTick);
    const hour = Math.floor(hours);
    const minute = Math.floor((hours - hour) * 60);
    const day = dayAtTick(this.renderTick);
    const key = (day * 24 + hour) * 60 + minute;
    if (key === this.clockKey) return;
    this.clockKey = key;
    this.ui.set("clock", { day, hour, minute, night: hours >= TIME.nightHour || hours < TIME.dawnHour });
  }

  applyChunk(raw: unknown): void {
    if (!isRecord(raw)) return;
    const { tick, chunk, creatures, colonies, items, zones, flora, events } = raw;
    if (typeof tick !== "number" || typeof chunk !== "number" || !Number.isInteger(tick) || !Number.isInteger(chunk))
      return;
    if (!Array.isArray(creatures) || !Array.isArray(colonies) || !Array.isArray(items) || !Array.isArray(zones)) return;
    if (!this.watchedChunks.has(chunk)) return; // the camera has moved on since this was sent
    this.heard(tick);
    const fresh = this.freshChunks.delete(chunk);

    for (const c of creatures) {
      if (!isNumbers<N7>(c, 7)) continue;
      const [id, species, x, y, act, bits, contender] = c;
      if (species < 0 || species >= SPECIES_IDS.length) continue;
      let t = this.tracks.get(id);
      if (!t) {
        t = newTrack(id, species, contender);
        t.held = fresh;
        this.tracks.set(id, t);
        this.speciesSeen.set(id, species);
      }
      t.contender = contender;
      addSample(t, tick, x / UNITS, y / UNITS, act & 255, bits & 255);
    }
    for (const k of colonies) {
      if (!isNumbers<N5>(k, 5)) continue;
      const [id, species, x, y, population] = k;
      const old = this.colonies.get(id);
      if (old) {
        old.x = x / UNITS;
        old.y = y / UNITS;
        old.population = population;
        old.lastTick = tick;
      } else {
        this.colonies.set(id, {
          id,
          species,
          x: x / UNITS,
          y: y / UNITS,
          population,
          firstTick: tick,
          lastTick: tick,
          held: fresh,
        });
      }
    }
    for (const it of items) {
      if (!isNumbers<N7>(it, 7)) continue;
      const [id, kind, what, x, y, landsAtTick, portions] = it;
      const old = this.items.get(id);
      if (old) {
        old.x = x / UNITS;
        old.y = y / UNITS;
        old.landsAtTick = landsAtTick;
        old.portions = portions;
        old.lastTick = tick;
      } else {
        this.items.set(id, {
          id,
          kind,
          what,
          x: x / UNITS,
          y: y / UNITS,
          landsAtTick,
          portions,
          firstTick: tick,
          lastTick: tick,
          held: fresh,
          yaw: ((Math.imul(id, 2654435761) >>> 0) / 4294967296) * Math.PI * 2,
          size: 1,
          fallen: undefined,
        });
      }
    }
    for (const z of zones) {
      if (!isNumbers<N6>(z, 6)) continue;
      const [id, kind, x, y, radius, endsAtTick] = z;
      const old = this.zones.get(id);
      if (old) {
        old.radius = radius;
        old.endsAtTick = endsAtTick;
        old.lastTick = tick;
      } else this.zones.set(id, { id, kind, x: x / UNITS, y: y / UNITS, radius, endsAtTick, lastTick: tick });
    }
    if (Array.isArray(flora)) this.applyPlantFood(chunk, flora);
    if (Array.isArray(events)) {
      for (const rawEvent of events) {
        const e = parseEvent(rawEvent);
        if (!e) continue;
        if (e.type === "creature-died") {
          const t = this.tracks.get(e.creatureId);
          if (t && t.dieTick < 0) t.dieTick = e.tick;
        }
        this.pending.push(e);
      }
    }
  }

  private applyPlantFood(chunk: number, flora: unknown[]): void {
    const world = this.ui.get("world");
    const food = this.plantFood;
    const size = world?.size ?? this.snapshot?.size;
    if (!food || !size || food.length !== size * size) return;
    const per = chunksPerSide(size);
    const x0 = (chunk % per) * WORLD.chunkSize;
    const y0 = Math.floor(chunk / per) * WORLD.chunkSize;
    let k = 0;
    for (let y = y0; y < Math.min(size, y0 + WORLD.chunkSize); y++) {
      for (let x = x0; x < Math.min(size, x0 + WORLD.chunkSize); x++) {
        const v = flora[k++];
        if (typeof v === "number") food[y * size + x] = Math.max(0, Math.min(254, v));
      }
    }
    this.plantDirty.add(chunk);
  }

  applyOverview(raw: unknown): void {
    const parsed = overviewUpdate.safeParse(raw);
    if (!parsed.success) return;
    this.heard(parsed.data.tick);
    this.overview = parsed.data.animals;
    this.overviewTick = parsed.data.tick;
  }

  applyDelta(raw: unknown): void {
    const parsed = worldDelta.safeParse(raw);
    if (!parsed.success) return;
    const { tick, env, contenders } = parsed.data;
    this.heard(tick);
    this.setEnv(env);
    const list = this.ui.get("contenders");
    for (const [index, x, y, act, bits] of contenders) {
      const contender = list[index];
      if (!contender) continue;
      let t = this.contenderTracks.get(index);
      if (!t || t.id !== contender.creatureId) {
        t = newTrack(contender.creatureId, Math.max(0, SPECIES_NAMES.indexOf(contender.speciesId)), index);
        t.held = true;
        this.contenderTracks.set(index, t);
      }
      addSample(t, tick, x / UNITS, y / UNITS, act & 255, bits & 255);
    }
  }

  applyFeed(raw: unknown): void {
    const parsed = feedEvent.safeParse(raw);
    if (!parsed.success) return;
    const e = parseEvent(parsed.data.event);
    if (!e) return;
    this.heardFeed.push(e);
    if (this.heardFeed.length > 40) this.heardFeed.shift();
    const line = feedLine(this.feedSerial++, e, this);
    if (!line) return;
    this.ui.set("feed", [...this.ui.get("feed"), line].slice(-FEED_LINES));
    this.noteFor(e, line);
  }

  /** The feed events the scene has not handled yet, oldest first. */
  takeHeardFeed(): WireEvent[] {
    return this.heardFeed.splice(0, this.heardFeed.length);
  }

  /** Things that just happened and are worth a visit for a while: they feed the "go to the action" shortcuts. */
  private noteFor(e: WireEvent, line: FeedLine): void {
    if (line.x === null || line.y === null) return;
    const add = (score: number, seconds: number, creatureId: number | null = line.creatureId) => {
      this.notes.push({
        key: `n${line.id}`,
        text: line.text,
        x: line.x ?? 0,
        y: line.y ?? 0,
        creatureId,
        score,
        until: performance.now() + seconds * 1000,
      });
      if (this.notes.length > 30) this.notes.shift();
    };
    switch (e.type) {
      case "hunt-started":
        add(11, 12);
        break;
      case "hunt-success":
        add(13, 9);
        break;
      case "hunt-wounded":
      case "hunt-missed":
      case "hunt-repelled":
        add(9, 6);
        break;
      case "contender-fell":
        add(15, 18, null);
        break;
      case "birth":
        add(6, 12);
        break;
      case "drop-landed":
        add(6, 14, null);
        break;
      case "drop-claimed":
        add(5, 8);
        break;
      case "migration":
      case "newcomers-arrived":
        add(7, 25, null);
        break;
      case "fight-ended":
        add(7, 6);
        break;
      default:
        break;
    }
  }

  /**
   * The liveliest things going on, best first. Built only from what every spectator is sent (the Contenders in
   * `world:delta` and the feed), so everyone is offered the same list wherever they are looking.
   */
  refreshHot(isFlooded: (x: number, y: number) => boolean): void {
    const now = performance.now();
    const list: HotSpot[] = [];
    for (const c of this.ui.get("contenders")) {
      if (!c.alive) continue;
      const t = this.contenderTracks.get(c.index);
      if (!t || !pose(t, this.renderTick)) continue;
      let text = "";
      let score = 0;
      if (t.act === ACT.fight) {
        text = `${c.name} is fighting a rival`;
        score = 14;
      } else if (t.bits & CREATURE_BITS.hunted) {
        text = t.act === ACT.run ? `${c.name} is running for it` : `${c.name} is being hunted`;
        score = 13;
      } else if (isFlooded(t.x, t.y)) {
        text = `${c.name} is caught in the flood`;
        score = 12;
      } else if (t.act === ACT.strike) {
        text = `${c.name} strikes`;
        score = 10;
      } else if (t.bits & CREATURE_BITS.poisoned) {
        text = `${c.name} is poisoned`;
        score = 7;
      } else if (t.bits & CREATURE_BITS.hurt) {
        text = `${c.name} is badly hurt`;
        score = 7;
      } else continue;
      list.push({ key: `c${c.index}`, text, x: t.x, y: t.y, creatureId: c.creatureId, score });
    }
    this.notes = this.notes.filter((n) => n.until > now);
    for (const n of this.notes) list.push(n);
    list.sort((a, b) => b.score - a.score);
    const hot: HotSpot[] = [];
    for (const h of list) {
      if (hot.length >= 5) break;
      if (h.creatureId === null || !hot.some((o) => o.creatureId === h.creatureId)) hot.push(h);
    }
    const key = hot.map((h) => `${h.key}|${h.text}`).join("\n");
    if (key === this.hotKey) return;
    this.hotKey = key;
    this.ui.set("hot", hot);
  }

  // ---------- the show: narration, markets, the wallet, the vote ----------
  applyNarration(raw: unknown): void {
    const parsed = narrationLine.safeParse(raw);
    if (!parsed.success) return;
    const line = parsed.data;
    // a narration is re-sent after a reconnect: a line already shown is not shown twice
    if (this.ui.get("narration").some((n) => n.narrationId === line.narrationId && n.index === line.index)) return;
    this.ui.set("narration", [...this.ui.get("narration"), line].slice(-12));
    const focus = line.cameraFocus;
    const creatureId = focus?.kind === "creature" ? focus.id : null;
    // Old Kapok's lines go into the feed with everything else: the feed is the accessible version of the show
    const spoken: FeedLine = {
      id: this.feedSerial++,
      tick: Math.max(0, this.latestTick),
      text: line.headline && line.index === 0 ? `${line.headline}. ${line.text}` : line.text,
      tone: "kapok",
      x: null,
      y: null,
      creatureId,
    };
    this.ui.set("feed", [...this.ui.get("feed"), spoken].slice(-FEED_LINES));
    if (line.headline) this.ui.set("headline", { text: line.headline, serial: spoken.id });
    if (focus && focus.kind !== "none")
      this.cue = { kind: focus.kind, id: focus.id, serial: (this.cue?.serial ?? 0) + 1 };
  }

  applyMarket(raw: unknown): void {
    const parsed = marketUpdate.safeParse(raw);
    if (!parsed.success) return;
    const season = this.snapshot?.seasonId;
    // markets of a season that has ended are of no more use to this page
    const others = this.ui
      .get("markets")
      .filter((m) => m.marketId !== parsed.data.marketId && (!season || m.seasonId === season));
    this.ui.set("markets", [...others, parsed.data]);
  }

  applyWallet(raw: unknown): void {
    const parsed = walletUpdate.safeParse(raw);
    if (!parsed.success) return;
    const old = this.ui.get("wallet");
    // the fields a later update leaves out keep their last value
    this.ui.set("wallet", { ...old, ...parsed.data });
    for (const wake of this.walletWaiters.splice(0)) wake();
  }

  private readonly walletWaiters: (() => void)[] = [];
  /** Resolves at the next `wallet:update`, or after `ms` if none comes. */
  nextWallet(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      this.walletWaiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  // ---------- spends waiting for an answer, and what came of them ----------
  addPending(p: PendingSpend): void {
    this.ui.set("pending", [...this.ui.get("pending"), p]);
  }

  removePending(key: string): void {
    const list = this.ui.get("pending");
    if (list.some((p) => p.key === key))
      this.ui.set(
        "pending",
        list.filter((p) => p.key !== key),
      );
  }

  private noticeSerial = 0;
  notify(kind: SpendKind, text: string, tone: "good" | "bad"): void {
    const notice: Notice = { id: ++this.noticeSerial, kind, text, tone };
    this.ui.set("notices", [...this.ui.get("notices").filter((n) => n.kind !== kind), notice]);
    setTimeout(() => this.dismiss(notice.id), tone === "bad" ? 9000 : 5000);
  }

  dismiss(id: number): void {
    const list = this.ui.get("notices");
    if (list.some((n) => n.id === id))
      this.ui.set(
        "notices",
        list.filter((n) => n.id !== id),
      );
  }

  applyVote(raw: unknown): void {
    const parsed = voteOpen.safeParse(raw);
    if (parsed.success) this.ui.set("vote", parsed.data);
  }

  // ---------- the watched creature ----------
  setWatched(creatureId: number | null): void {
    const old = this.ui.get("watched");
    if (creatureId === null) {
      if (old) this.ui.set("watched", null);
      return;
    }
    if (old?.id === creatureId) return;
    const contender = this.contenderByCreature.get(creatureId);
    this.ui.set("watched", {
      id: creatureId,
      speciesId: this.speciesOf(creatureId),
      contenderIndex: contender?.index ?? -1,
      detail: null,
      gone: false,
    });
  }

  /** The answer to `creature:inspect` for the creature being watched; null means the server no longer has it. */
  setWatchedDetail(creatureId: number, detail: CreatureDetail | null): void {
    const old = this.ui.get("watched");
    if (!old || old.id !== creatureId) return;
    if (detail) this.ui.set("watched", { ...old, speciesId: detail.speciesId, detail, gone: false });
    else if (!old.gone) this.ui.set("watched", { ...old, gone: true });
  }
}

/** A species id as words, for labels: "harpy eagle". */
export function speciesLabel(index: number): string {
  return plainName(SPECIES_IDS[index] ?? "animal");
}
