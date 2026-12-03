import type { Command, DeathCause, TuningOverrides } from "@ecofight/shared";

// The shapes passed between the command line, the worker threads and the report writers.

/** One seed to run, as handed to a worker thread. Plain data only: it crosses a thread boundary. */
export interface SeedJob {
  seed: number;
  /** "main" collects everything; "verify" only re-runs the seed and reports its hashes, for the determinism check. */
  mode: "main" | "verify";
  ticks: number;
  /** Tiles per side; null for the canon size. */
  size: number | null;
  /** Season length in ticks; null for the canon length. */
  seasonTicks: number | null;
  commands: Command[];
  tuning: TuningOverrides | null;
  /** Where the per-seed CSV and event files go; null to write none. */
  outDir: string | null;
  /** Skip the snapshot round trip (and, in the caller, the verify run). */
  quick: boolean;
}

export interface TickTimes {
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  /** Average milliseconds per tick spent in each stage. */
  stagesMs: Record<string, number>;
}

export interface ContenderResult {
  index: number;
  name: string;
  speciesId: string;
  alive: boolean;
  legacyPoints: number;
  /** In-game day it fell, or null. */
  fellOnDay: number | null;
  cause: DeathCause | null;
}

export interface SeedResult {
  seed: number;
  mode: "main" | "verify";
  ticks: number;
  days: number;
  wallMs: number;
  /** The state hash at the end of each in-game day, then at the end of the run. */
  hashes: number[];
  finalHash: number;
  /** Final hash of the copy that was saved mid-run, restored and continued; null when skipped. */
  snapshotHash: number | null;
  tickTimes: TickTimes | null;
  /** Per species, in the order of SPECIES_IDS. */
  start: number[];
  final: number[];
  min: number[];
  max: number[];
  /** Total animals (colonies not counted) as a share of the starting total: lowest and highest seen before The Flood. */
  totalMinShare: number;
  totalMaxShare: number;
  /** Predators divided by prey after day 5: lowest and highest seen; null on runs of five days or less. */
  ratioMin: number | null;
  ratioMax: number | null;
  extinctions: { speciesId: string; day: number }[];
  /** Arrivals through the safety net: a species that needed them is treated as having gone extinct. */
  rescues: { speciesId: string; day: number; count: number }[];
  /** Plants bearing food per species, in the order of FLORA_IDS (standing trees for the kapok, which bears none). */
  floraStart: number[];
  floraMin: number[];
  floraFinal: number[];
  /** Species that stayed under 30% of their starting count for more than five in-game days. */
  floraFailed: string[];
  births: number[];
  /** deaths[cause][species]. */
  deaths: Record<DeathCause, number[]>;
  /** Deaths before adulthood, per species (a subset of `deaths`). */
  deathsYoung: number[];
  /** Kills made, per hunter species. */
  kills: number[];
  hunts: { started: number; success: number; wounded: number; missed: number; repelled: number };
  eventCounts: Record<string, number>;
  contenders: ContenderResult[];
  /** Contenders alive when The Flood began; null when the run did not reach it. */
  aliveAtFlood: number | null;
  /** The in-game day The Flood began; null when the run did not reach it. The balance checks stop there: the finale is meant to empty the jungle. */
  floodStartDay: number | null;
  seasonEnded: boolean;
  winner: number | null;
  /** Daily energy audits made, and the largest gap found between the ledger and the energy actually stored. */
  energyAudits: number;
  energyMaxGap: number;
}

export const CHECK_NAMES = [
  "determinism",
  "snapshot-roundtrip",
  "no-early-extinction",
  "population-bounds",
  "predator-prey-ratio",
  "flora-recovers",
  "finale-has-contenders",
  "tick-time",
  "energy-conservation",
] as const;
export type CheckName = (typeof CHECK_NAMES)[number];
export type CheckOutcome = "pass" | "fail" | "skipped";

export interface SeedChecks {
  seed: number;
  outcomes: Record<CheckName, CheckOutcome>;
  notes: string[];
}

export interface Summary {
  generatedAt: string;
  simVersion: string;
  schemaVersion: number;
  options: {
    seeds: number[];
    days: number;
    season: boolean;
    seasonHours: number | null;
    size: number | null;
    quick: boolean;
    commandsFile: string | null;
    configFile: string | null;
  };
  tuningOverrides: TuningOverrides | null;
  /** The run as a whole: every per-seed check on every seed, and the share-of-seeds checks across the set. */
  checks: Record<CheckName, CheckOutcome>;
  passed: boolean;
  notes: string[];
  wallMs: number;
  seeds: (SeedResult & { checks: SeedChecks })[];
}
