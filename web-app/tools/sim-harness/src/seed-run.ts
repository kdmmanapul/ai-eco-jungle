import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEATH_CAUSES,
  type DeathCause,
  FLORA_IDS,
  LIFE,
  type SimEvent,
  SPECIES,
  SPECIES_IDS,
  TIME,
} from "@ecofight/shared";
import { createWorld, deserialize, hashWorld, serialize, step, type World, type WorldSnapshot } from "@ecofight/sim";
import { ledgerBalance, storedEnergy } from "./energy";
import type { ContenderResult, SeedJob, SeedResult, TickTimes } from "./types";

// Runs one seed from start to finish and measures it. This is the body of a worker thread, but it is an ordinary
// function so tests and `replay` can call it directly.

const SPECIES_COUNT = SPECIES_IDS.length;
const HOUR = TIME.ticksPerHour;
const DAY = TIME.ticksPerDay;
/** Tick durations are kept as a histogram of 0.02 ms bins up to 100 ms, so a season does not need millions of numbers. */
const BIN_MS = 0.02;
const BINS = 5000;

const isAnimal = SPECIES_IDS.map((id) => SPECIES[id].group !== "colony");
const isPredator = SPECIES_IDS.map((id) => SPECIES[id].group === "predator");

function zeros(n: number): number[] {
  return new Array<number>(n).fill(0);
}

function bump(list: number[], index: number, by = 1): void {
  list[index] = (list[index] ?? 0) + by;
}

/** Plants bearing food per species (standing trees for a species that never bears any), and the average soil fertility. */
function floraCensus(world: World): { bearing: number[]; fertility: number } {
  const tiles = world.tiles;
  const bearing = zeros(FLORA_IDS.length);
  const bears = FLORA_IDS.map((id) => world.tuning.flora[id].maxFood > 0);
  let soil = 0;
  let land = 0;
  for (let i = 0; i < tiles.flora.length; i++) {
    if ((tiles.terrain[i] ?? 0) !== 2) {
      soil += tiles.fertility[i] ?? 0;
      land++;
    }
    const plant = tiles.flora[i] ?? 0;
    if (plant === 0) continue;
    if ((tiles.floraFood[i] ?? 0) > 0 || bears[plant - 1] === false) bump(bearing, plant - 1);
  }
  return { bearing, fertility: land > 0 ? soil / land : 0 };
}

function percentile(histogram: Uint32Array, total: number, fraction: number): number {
  const target = Math.ceil(total * fraction);
  let seen = 0;
  for (let bin = 0; bin < histogram.length; bin++) {
    seen += histogram[bin] ?? 0;
    if (seen >= target) return (bin + 1) * BIN_MS;
  }
  return histogram.length * BIN_MS;
}

/** Events worth keeping in the per-seed log: anything about the season, the weather, drops or a Contender. */
function isNotable(event: SimEvent, contenderIds: ReadonlySet<number>): boolean {
  switch (event.type) {
    case "contender-fell":
    case "season-ended":
    case "flood-started":
    case "flood-ended":
    case "director-event":
    case "weather-changed":
    case "command-rejected":
    case "drop-incoming":
    case "drop-landed":
    case "drop-claimed":
    case "drop-expired":
    case "migration":
    case "newcomers-arrived":
    case "species-extinct":
    case "colony-collapsed":
    case "colony-founded":
      return true;
    case "flood-level":
      return event.level % 10 === 0;
    case "birth":
      return contenderIds.has(event.parentId);
    case "came-of-age":
      return event.parentId !== null && contenderIds.has(event.parentId);
    case "creature-died":
      return event.killerId !== null && contenderIds.has(event.killerId);
    case "hunt-success":
    case "hunt-wounded":
    case "hunt-missed":
    case "hunt-repelled":
      return contenderIds.has(event.hunterId) || contenderIds.has(event.preyId);
    case "fight-ended":
      return contenderIds.has(event.winnerId) || contenderIds.has(event.loserId);
    case "creature-poisoned":
    case "creature-healed":
      return contenderIds.has(event.creatureId);
    default:
      return false;
  }
}

function contenderResults(world: World): ContenderResult[] {
  return world.contenders.map((k, index) => ({
    index,
    name: k.name,
    speciesId: k.speciesId,
    alive: k.alive,
    legacyPoints: k.legacyPoints,
    fellOnDay: k.fellAtTick >= 0 ? 1 + Math.floor(k.fellAtTick / DAY) : null,
    cause: k.cause,
  }));
}

function newWorld(job: SeedJob): World {
  return createWorld({
    seed: job.seed,
    ...(job.size !== null ? { size: job.size } : {}),
    ...(job.seasonTicks !== null ? { seasonTicks: job.seasonTicks } : {}),
    ...(job.tuning !== null ? { tuning: job.tuning } : {}),
  });
}

/** The cheap second run of a seed: nothing is measured, only the hash at the end of each day and at the end of the run. */
function runForHashes(job: SeedJob): SeedResult {
  const started = performance.now();
  const world = newWorld(job);
  const hashes: number[] = [];
  for (let tick = 1; tick <= job.ticks; tick++) {
    step(world, tick === 1 ? job.commands : []);
    if (tick % DAY === 0) hashes.push(hashWorld(world));
  }
  const finalHash = hashWorld(world);
  hashes.push(finalHash);
  return { ...emptyResult(job), wallMs: performance.now() - started, hashes, finalHash };
}

function emptyResult(job: SeedJob): SeedResult {
  const deaths = {} as Record<DeathCause, number[]>;
  for (const cause of DEATH_CAUSES) deaths[cause] = zeros(SPECIES_COUNT);
  return {
    seed: job.seed,
    mode: job.mode,
    ticks: job.ticks,
    days: job.ticks / DAY,
    wallMs: 0,
    hashes: [],
    finalHash: 0,
    snapshotHash: null,
    tickTimes: null,
    start: zeros(SPECIES_COUNT),
    final: zeros(SPECIES_COUNT),
    min: zeros(SPECIES_COUNT),
    max: zeros(SPECIES_COUNT),
    totalMinShare: 1,
    totalMaxShare: 1,
    ratioMin: null,
    ratioMax: null,
    extinctions: [],
    rescues: [],
    floraStart: [],
    floraMin: [],
    floraFinal: [],
    floraFailed: [],
    births: zeros(SPECIES_COUNT),
    deaths,
    deathsYoung: zeros(SPECIES_COUNT),
    kills: zeros(SPECIES_COUNT),
    hunts: { started: 0, success: 0, wounded: 0, missed: 0, repelled: 0 },
    eventCounts: {},
    contenders: [],
    aliveAtFlood: null,
    floodStartDay: null,
    seasonEnded: false,
    winner: null,
    energyAudits: 0,
    energyMaxGap: 0,
  };
}

/** Runs one seed and returns everything the checks and the report need. Writes the seed's CSV and event log if asked. */
export function runSeed(job: SeedJob): SeedResult {
  if (job.mode === "verify") return runForHashes(job);
  const started = performance.now();
  const world = newWorld(job);
  const result = emptyResult(job);

  const speciesIndex = new Map<string, number>(SPECIES_IDS.map((id, i) => [id, i]));
  /** Species and birth tick of every creature seen, so a death can be put down to the right species and age. */
  const known = new Map<number, { sp: number; born: number }>();
  for (const c of world.creatures) known.set(c.id, { sp: c.sp, born: -c.ageTicks });
  const contenderIds = new Set<number>(world.contenders.map((k) => k.creatureId));

  result.start = [...world.meta.startFauna];
  result.min = [...world.census.fauna];
  result.max = [...world.census.fauna];
  let startTotal = 0;
  for (let sp = 0; sp < SPECIES_COUNT; sp++) if (isAnimal[sp] === true) startTotal += result.start[sp] ?? 0;
  const flora0 = floraCensus(world);
  result.floraStart = flora0.bearing;
  result.floraMin = [...flora0.bearing];
  const floraLowSince = zeros(FLORA_IDS.length).map(() => -1);
  const floraFailed = new Set<string>();
  const extinct = new Set<number>();
  const energy0 = storedEnergy(world) - ledgerBalance(world);

  const histogram = new Uint32Array(BINS + 1);
  let slowest = 0;
  let spent = 0;
  const stageTotals: Record<string, number> = {};
  let stageName = "";
  let stageStart = 0;
  const probe = (stage: string): void => {
    const now = performance.now();
    if (stageName !== "") stageTotals[stageName] = (stageTotals[stageName] ?? 0) + (now - stageStart);
    stageName = stage === "end" ? "" : stage;
    stageStart = now;
  };

  const csv: string[] = [];
  const log: string[] = [];
  const writing = job.outDir !== null;
  if (writing) {
    csv.push(
      [
        "day",
        "hour",
        "tick",
        ...SPECIES_IDS,
        ...FLORA_IDS.map((id) => `${id}_bearing`),
        "fertility_avg",
        ...DEATH_CAUSES.map((cause) => `deaths_${cause}`),
        "births",
        "weather",
      ].join(","),
    );
  }
  let hourDeaths = zeros(DEATH_CAUSES.length);
  let hourBirths = 0;
  const causeIndex = new Map<string, number>(DEATH_CAUSES.map((cause, i) => [cause, i]));

  const midpoint = Math.floor(job.ticks / 2);
  let saved: WorldSnapshot | null = null;

  for (let tick = 1; tick <= job.ticks; tick++) {
    const before = performance.now();
    const events = step(world, tick === 1 ? job.commands : [], probe);
    const took = performance.now() - before;
    spent += took;
    if (took > slowest) slowest = took;
    const bin = Math.floor(took / BIN_MS);
    histogram[Math.min(bin, BINS)] = (histogram[Math.min(bin, BINS)] ?? 0) + 1;

    for (const event of events) {
      result.eventCounts[event.type] = (result.eventCounts[event.type] ?? 0) + 1;
      switch (event.type) {
        case "birth": {
          const sp = speciesIndex.get(event.speciesId) ?? 0;
          known.set(event.creatureId, { sp, born: tick });
          bump(result.births, sp);
          hourBirths++;
          break;
        }
        case "creature-died": {
          const sp = speciesIndex.get(event.speciesId) ?? 0;
          bump(result.deaths[event.cause], sp);
          bump(hourDeaths, causeIndex.get(event.cause) ?? 0);
          const who = known.get(event.creatureId);
          if (who !== undefined && tick - who.born < LIFE.adultAgeTicks) bump(result.deathsYoung, sp);
          known.delete(event.creatureId);
          break;
        }
        case "hunt-started":
          result.hunts.started++;
          break;
        case "hunt-success": {
          result.hunts.success++;
          let hunter = known.get(event.hunterId);
          if (hunter === undefined) {
            // Arrived from outside the map (a migration or the safety net), so no birth was seen.
            const c = world.creatures.find((o) => o.id === event.hunterId);
            if (c !== undefined) {
              hunter = { sp: c.sp, born: tick - c.ageTicks };
              known.set(c.id, hunter);
            }
          }
          if (hunter !== undefined) bump(result.kills, hunter.sp);
          break;
        }
        case "hunt-wounded":
          result.hunts.wounded++;
          break;
        case "hunt-missed":
          result.hunts.missed++;
          break;
        case "hunt-repelled":
          result.hunts.repelled++;
          break;
        case "newcomers-arrived":
          result.rescues.push({ speciesId: event.speciesId, day: 1 + Math.floor(tick / DAY), count: event.count });
          break;
        case "species-extinct": {
          const sp = speciesIndex.get(event.speciesId) ?? 0;
          if (!extinct.has(sp)) {
            extinct.add(sp);
            result.extinctions.push({ speciesId: event.speciesId, day: 1 + Math.floor(tick / DAY) });
          }
          break;
        }
        default:
          break;
      }
      if (writing && isNotable(event, contenderIds)) log.push(JSON.stringify(event));
    }

    if (tick === world.meta.floodStartTick) {
      result.aliveAtFlood = world.contenders.filter((k) => k.alive).length;
      result.floodStartDay = 1 + Math.floor(tick / DAY);
    }

    // The balance figures are kept up to the start of The Flood, which is meant to empty the jungle.
    const balanced = tick < world.meta.floodStartTick;
    if (tick % HOUR === 0) {
      const counts = world.census.fauna;
      let total = 0;
      let predators = 0;
      let prey = 0;
      for (let sp = 0; sp < SPECIES_COUNT; sp++) {
        const count = counts[sp] ?? 0;
        if (balanced && count < (result.min[sp] ?? 0)) result.min[sp] = count;
        if (balanced && count > (result.max[sp] ?? 0)) result.max[sp] = count;
        if (isAnimal[sp] !== true) continue;
        total += count;
        if (isPredator[sp] === true) predators += count;
        else prey += count;
      }
      const share = startTotal > 0 ? total / startTotal : 1;
      if (balanced && share < result.totalMinShare) result.totalMinShare = share;
      if (balanced && share > result.totalMaxShare) result.totalMaxShare = share;
      if (balanced && tick > 5 * DAY) {
        const ratio = prey > 0 ? predators / prey : Number.POSITIVE_INFINITY;
        if (result.ratioMin === null || ratio < result.ratioMin) result.ratioMin = ratio;
        if (result.ratioMax === null || ratio > result.ratioMax) result.ratioMax = ratio;
      }
      const flora = floraCensus(world);
      for (let f = 0; f < FLORA_IDS.length; f++) {
        const now = flora.bearing[f] ?? 0;
        const start = result.floraStart[f] ?? 0;
        if (now < (result.floraMin[f] ?? 0)) result.floraMin[f] = now;
        // Below 30% of the starting count is allowed for five in-game days; longer is a failure.
        if (!balanced) continue;
        if (now * 10 < start * 3) {
          if ((floraLowSince[f] ?? -1) < 0) floraLowSince[f] = tick;
          else if (tick - (floraLowSince[f] ?? tick) > 5 * DAY) floraFailed.add(FLORA_IDS[f] ?? "");
        } else floraLowSince[f] = -1;
      }
      result.floraFinal = flora.bearing;
      if (writing) {
        const weather = world.env.weather.map((w) => w.charAt(0)).join("");
        csv.push(
          [
            1 + Math.floor(tick / DAY),
            (Math.floor(tick / HOUR) + TIME.startHour) % 24,
            tick,
            ...SPECIES_IDS.map((_, sp) => counts[sp] ?? 0),
            ...flora.bearing,
            flora.fertility.toFixed(1),
            ...hourDeaths,
            hourBirths,
            weather,
          ].join(","),
        );
      }
      hourDeaths = zeros(DEATH_CAUSES.length);
      hourBirths = 0;
    }

    if (tick % DAY === 0) {
      result.hashes.push(hashWorld(world));
      const gap = Math.abs(storedEnergy(world) - ledgerBalance(world) - energy0);
      result.energyAudits++;
      if (gap > result.energyMaxGap) result.energyMaxGap = gap;
    }
    if (tick === midpoint && !job.quick) saved = serialize(world);
  }

  result.finalHash = hashWorld(world);
  result.hashes.push(result.finalHash);
  const gap = Math.abs(storedEnergy(world) - ledgerBalance(world) - energy0);
  result.energyAudits++;
  if (gap > result.energyMaxGap) result.energyMaxGap = gap;
  result.final = [...world.census.fauna];
  result.floraFailed = [...floraFailed];
  result.contenders = contenderResults(world);
  result.seasonEnded = world.env.seasonEnded;
  result.winner = world.env.winner;
  const tickTimes: TickTimes = {
    avgMs: spent / job.ticks,
    p50Ms: percentile(histogram, job.ticks, 0.5),
    p95Ms: percentile(histogram, job.ticks, 0.95),
    p99Ms: percentile(histogram, job.ticks, 0.99),
    maxMs: slowest,
    stagesMs: Object.fromEntries(Object.entries(stageTotals).map(([name, ms]) => [name, ms / job.ticks])),
  };
  result.tickTimes = tickTimes;

  if (job.outDir !== null) {
    mkdirSync(job.outDir, { recursive: true });
    writeFileSync(join(job.outDir, `seed-${job.seed}.csv`), `${csv.join("\n")}\n`);
    writeFileSync(join(job.outDir, `seed-${job.seed}.events.jsonl`), log.length > 0 ? `${log.join("\n")}\n` : "");
  }

  // The snapshot check: restore the copy saved at the midpoint, run it to the end, and it must match the run that never stopped.
  if (saved !== null) {
    const restored = deserialize(saved);
    for (let tick = midpoint + 1; tick <= job.ticks; tick++) step(restored, []);
    result.snapshotHash = hashWorld(restored);
  }
  result.wallMs = performance.now() - started;
  return result;
}
