// Numbers from documentation/canon.md. Change both together.

/** The map and how positions are written (canon section 2). */
export const WORLD = {
  size: 500,
  elevationLevels: 4,
  /** The network cuts the map into square chunks of this many tiles. */
  chunkSize: 25,
  /** Positions are whole numbers with this many units per tile. */
  unitsPerTile: 256,
  /** Directions are whole numbers; this many make a full turn. */
  headingSteps: 1024,
} as const;

/** Time (canon section 3). One in-game hour is one real minute. */
export const TIME = {
  ticksPerSecond: 10,
  /** Each creature decides twice a second. */
  decisionEveryTicks: 5,
  /** Spectators are sent an update five times a second. */
  networkEveryTicks: 2,
  ticksPerHour: 600,
  ticksPerDay: 14_400,
  /** The season opens at this in-game hour. */
  startHour: 8,
  dawnHour: 5,
  dayHour: 7,
  duskHour: 18,
  nightHour: 20,
} as const;

export const SEASON = {
  days: 300,
  ticks: 300 * TIME.ticksPerDay,
  /** The Flood is the final six real hours. */
  floodTicks: 6 * 60 * 60 * TIME.ticksPerSecond,
  contenders: 12,
  snapshotEverySeconds: 30,
} as const;

/** Life stages. A creature younger than this is drawn small and stays with its parent (15 in-game hours; a starting value). */
export const LIFE = { adultAgeTicks: 15 * TIME.ticksPerHour } as const;

/** Legacy points (canon section 4). */
export const LEGACY = { perHourSurvived: 1, perOffspringGrown: 25, perMeal: 2 } as const;

/** Drop rules (canon section 5). */
export const DROPS = {
  delayMinTicks: 10 * TIME.ticksPerSecond,
  delayMaxTicks: 30 * TIME.ticksPerSecond,
  /** Price rises by this percent per purchase of the same item in the last ten real minutes... */
  priceStepPercent: 15,
  /** ...up to this multiple of the base price. */
  priceCapMultiple: 3,
  demandWindowTicks: 10 * 60 * TIME.ticksPerSecond,
  perSpectatorCooldownTicks: 20 * TIME.ticksPerSecond,
  perRegionSameItemTicks: 30 * TIME.ticksPerSecond,
} as const;

/** Seeds (canon section 6). Whole numbers only. */
export const ECONOMY = {
  signupBonus: 500,
  dailyClaim: 100,
  dailyStreakStep: 10,
  dailyStreakBonusCap: 100,
  watchDrip: 5,
  watchDripEverySeconds: 300,
  watchDripDailyCap: 100,
  stakeMin: 10,
  stakeMax: 1000,
  predictionCutPercent: 5,
} as const;

/** The in-game hour (0 to 24, with a fraction) at a tick. */
export function hourAtTick(tick: number): number {
  return (((tick / TIME.ticksPerHour + TIME.startHour) % 24) + 24) % 24;
}

/** The in-game day, counting from 1, at a tick. */
export function dayAtTick(tick: number): number {
  return 1 + Math.floor((tick / TIME.ticksPerHour + TIME.startHour) / 24);
}

/** Index of the chunk that holds a tile. */
export function chunkOfTile(tileX: number, tileY: number, size: number = WORLD.size): number {
  const perSide = Math.ceil(size / WORLD.chunkSize);
  return Math.floor(tileY / WORLD.chunkSize) * perSide + Math.floor(tileX / WORLD.chunkSize);
}

/**
 * Where a plant stands inside its tile, as a fraction of the tile from 0.15 to 0.85.
 * It is worked out from the seed and the tile, so the server and every browser agree without sending it.
 */
export function floraOffset(seed: number, tileIndex: number): { ox: number; oy: number } {
  let h = (Math.imul(tileIndex, 374761393) + Math.imul(seed, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  const a = h & 0xffff;
  const b = (h >>> 16) & 0xffff;
  return { ox: 0.15 + (0.7 * a) / 65535, oy: 0.15 + (0.7 * b) / 65535 };
}
