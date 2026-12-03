// The catalogs mirror documentation/canon.md. Change both together.
// Id types are derived from these objects; do not retype the lists anywhere else.
// The order of each list is part of the wire format (tiles and messages carry the index), so only ever append.

function keys<T extends Record<string, unknown>>(obj: T): [keyof T & string, ...(keyof T & string)[]] {
  // safe: every catalog below is a non-empty object literal, so the list has at least one key and they are all strings
  return Object.keys(obj) as [keyof T & string, ...(keyof T & string)[]];
}

// ---------- ground (canon section 2) ----------
export const TERRAIN_IDS = ["jungle-floor", "grass", "water", "mud", "rock", "swamp"] as const;
export type TerrainId = (typeof TERRAIN_IDS)[number];

export const REGIONS = {
  "fang-river": { name: "Fang River" },
  "moss-hollow": { name: "Moss Hollow" },
  "canopy-ridge": { name: "Canopy Ridge" },
  "mud-basin": { name: "Mud Basin" },
  "glowcap-grove": { name: "Glowcap Grove" },
  "stone-teeth": { name: "Stone Teeth" },
} as const;
export type RegionId = keyof typeof REGIONS;
export const REGION_IDS = keys(REGIONS);

export const LANDMARKS = {
  "old-kapok": { name: "Old Kapok" },
  "skull-rock": { name: "Skull Rock" },
  "sunken-ruins": { name: "Sunken Ruins" },
  "stone-idol": { name: "Stone Idol" },
  "hollow-log": { name: "Hollow Log" },
  "elder-bones": { name: "Elder Bones" },
  "vine-arch": { name: "Vine Arch" },
  "glow-pool": { name: "Glow Pool" },
} as const;
export type LandmarkId = keyof typeof LANDMARKS;
export const LANDMARK_IDS = keys(LANDMARKS);

export const WEATHER_IDS = ["clear", "rain", "fog", "storm", "drought"] as const;
export type WeatherId = (typeof WEATHER_IDS)[number];

export const DAY_PHASES = ["dawn", "day", "dusk", "night"] as const;
export type DayPhase = (typeof DAY_PHASES)[number];

// ---------- life (canon section 4) ----------
export interface SpeciesDef {
  readonly group: "predator" | "herbivore" | "omnivore" | "insectivore" | "colony";
  /** Starting count on the 500 x 500 world. */
  readonly startingCount: number;
  /** Species it hunts. */
  readonly prey: readonly string[];
  /** Species it takes only while they are young (canon: the python). */
  readonly youngPrey?: readonly string[];
  /** Plants and fungi it eats on purpose. */
  readonly plants: readonly string[];
  readonly art: "large" | "small";
  readonly flies?: true;
  readonly swims?: true;
  readonly nocturnal?: true;
  readonly climbs?: true;
  readonly grazes?: true;
  readonly scavenges?: true;
  /** Stays within this many tiles of water. */
  readonly staysNearWater?: number;
  /** Typical group size; 1 means solitary. */
  readonly herd: number;
}

export const SPECIES = {
  jaguar: {
    group: "predator",
    startingCount: 70,
    prey: ["capybara", "tapir", "monkey"],
    plants: [],
    art: "large",
    nocturnal: true,
    scavenges: true,
    herd: 1,
  },
  python: {
    group: "predator",
    startingCount: 105,
    prey: ["frog", "toucan"],
    youngPrey: ["monkey", "capybara"],
    plants: [],
    art: "large",
    nocturnal: true,
    herd: 1,
  },
  crocodile: {
    group: "predator",
    startingCount: 90,
    prey: ["capybara", "tapir", "monkey"],
    plants: [],
    art: "large",
    swims: true,
    nocturnal: true,
    scavenges: true,
    staysNearWater: 2,
    herd: 2,
  },
  "harpy-eagle": {
    group: "predator",
    startingCount: 70,
    prey: ["monkey", "toucan", "frog"],
    plants: [],
    art: "large",
    flies: true,
    herd: 1,
  },
  capybara: {
    group: "herbivore",
    startingCount: 700,
    prey: [],
    plants: ["berry-bush"],
    art: "large",
    swims: true,
    grazes: true,
    herd: 9,
  },
  tapir: {
    group: "herbivore",
    startingCount: 280,
    prey: [],
    plants: ["berry-bush", "bamboo", "fig-tree"],
    art: "large",
    herd: 2,
  },
  monkey: {
    group: "omnivore",
    startingCount: 530,
    prey: [],
    plants: ["fig-tree", "berry-bush"],
    art: "large",
    climbs: true,
    herd: 7,
  },
  toucan: {
    group: "omnivore",
    startingCount: 420,
    prey: [],
    plants: ["fig-tree", "berry-bush"],
    art: "small",
    flies: true,
    herd: 4,
  },
  frog: {
    group: "insectivore",
    startingCount: 1050,
    prey: [],
    plants: [],
    art: "small",
    swims: true,
    nocturnal: true,
    staysNearWater: 5,
    herd: 6,
  },
  "ant-colony": { group: "colony", startingCount: 210, prey: [], plants: [], art: "small", herd: 1 },
  "bee-swarm": { group: "colony", startingCount: 140, prey: [], plants: [], art: "small", flies: true, herd: 1 },
} as const satisfies Record<string, SpeciesDef>;
export type SpeciesId = keyof typeof SPECIES;
export const SPECIES_IDS = keys(SPECIES);

export const FLORA = {
  "kapok-tree": { kind: "tree", startingCount: 7300 },
  "fig-tree": { kind: "tree", startingCount: 5500 },
  bamboo: { kind: "plant", startingCount: 12200 },
  "berry-bush": { kind: "plant", startingCount: 15900 },
  glowcap: { kind: "fungus", startingCount: 3700 },
  "crimson-cap": { kind: "fungus", startingCount: 3700 },
} as const;
export type FloraId = keyof typeof FLORA;
/** A tile's flora byte is 0 for none, otherwise the index in this list plus 1. */
export const FLORA_IDS = keys(FLORA);

export const ACTION_IDS = ["forage", "hunt", "flee", "drink", "rest", "mate", "flock", "wander"] as const;
export type ActionId = (typeof ACTION_IDS)[number];

/** What the body is doing, which is what the renderer draws. */
export const ACTIVITY_IDS = [
  "idle",
  "walk",
  "run",
  "eat",
  "drink",
  "sleep",
  "hide",
  "fight",
  "strike",
  "swim",
] as const;
export type ActivityId = (typeof ACTIVITY_IDS)[number];

export const DEATH_CAUSES = ["starved", "dehydrated", "killed", "poisoned", "drowned", "old-age"] as const;
export type DeathCause = (typeof DEATH_CAUSES)[number];

// ---------- drops (canon section 5) ----------
export interface ItemDef {
  /** Base price in Seeds. */
  readonly price: number;
  /** How many creatures can use it; absent for items that act the moment they land. */
  readonly portions?: number;
}

export const ITEMS = {
  "first-aid-kit": { price: 150, portions: 1 },
  "water-canteen": { price: 60, portions: 5 },
  "meat-cache": { price: 120, portions: 4 },
  "fruit-crate": { price: 80, portions: 6 },
  "camo-paint": { price: 200, portions: 1 },
  fertilizer: { price: 100 },
  "rain-totem": { price: 400 },
  "smoke-bomb": { price: 180 },
  "hornet-nest": { price: 500 },
} as const satisfies Record<string, ItemDef>;
export type ItemId = keyof typeof ITEMS;
export const ITEM_IDS = keys(ITEMS);

// ---------- prediction markets (canon section 6) ----------
export const MARKET_KINDS = ["season-winner", "survive-the-night", "next-to-fall", "population-over-under"] as const;
export type MarketKind = (typeof MARKET_KINDS)[number];
export const MARKET_STATUSES = ["open", "locked", "settled", "void"] as const;
export type MarketStatus = (typeof MARKET_STATUSES)[number];

/** Why a ledger row exists (documentation/architecture/data-model.md, `ledger_entries.reason`). */
export const LEDGER_REASONS = [
  "signup-bonus",
  "daily-claim",
  "watch-drip",
  "drop",
  "drop-refund",
  "stake",
  "stake-award",
  "stake-refund",
  "vote-boost",
  "sponsorship",
  "admin-adjust",
] as const;
export type LedgerReason = (typeof LEDGER_REASONS)[number];

// ---------- the director (canon section 7) ----------
export const DIRECTOR_EVENTS = {
  "rain-burst": { tier: "minor" },
  "fog-bank": { tier: "minor" },
  "fruit-bloom": { tier: "minor" },
  "spore-bloom": { tier: "minor" },
  migration: { tier: "minor" },
  heatwave: { tier: "minor" },
  drought: { tier: "disaster" },
  storm: { tier: "disaster" },
  "river-surge": { tier: "disaster" },
  "the-flood": { tier: "scheduled" },
} as const;
export type DirectorEventId = keyof typeof DIRECTOR_EVENTS;
export const DIRECTOR_EVENT_IDS = keys(DIRECTOR_EVENTS);
