import {
  DIRECTOR_EVENTS,
  type DirectorEventId,
  REGION_IDS,
  SEASON,
  SPECIES_IDS,
  TIME,
  type WeatherId,
} from "@ecofight/shared";
import { legacyOf } from "./creatures";
import { UNIT, UNIT_SHIFT } from "./fixed";
import { bloomRegion } from "./flora";
import { lightningStrike } from "./hazards";
import { bringNewcomers, foundColonyAnywhere, SP_CAPYBARA, SP_FROG } from "./populate";
import { chance, randInt, randRange } from "./prng";
import { F_BERRY, F_CRIMSON, F_FIG, F_GLOWCAP, type Runtime } from "./runtime";
import type { World } from "./state";

// Stage 1 of the tick: the environment. The clock, the weather over each region, director events, the flood,
// and the end of the season. Everything here is driven by the tick counter and the seeded streams.

const REGIONS = REGION_IDS.length;

/** Works out the hour and the weather's effect on each region. Called every tick and after anything changes the weather. */
export function refreshConditions(world: World, rt: Runtime): void {
  const tick = world.meta.tick;
  const weather = world.tuning.weather;
  const hour = (Math.floor(tick / TIME.ticksPerHour) + TIME.startHour) % 24;
  rt.hour = hour;
  rt.night = hour >= TIME.nightHour || hour < TIME.dawnHour;
  // Night animals sleep through the middle of the day.
  rt.dayRest = hour > TIME.dayHour && hour < TIME.duskHour - 1;
  rt.heat = world.env.heatUntilTick > tick;
  for (let r = 0; r < REGIONS; r++) {
    const w = world.env.weather[r] ?? "clear";
    const wet = w === "rain" || w === "storm";
    let thirst = rt.heat ? weather.heatThirstPercent : 100;
    if (wet) thirst = weather.rainThirstPercent;
    else if (w === "drought" && weather.droughtThirstPercent > thirst) thirst = weather.droughtThirstPercent;
    rt.regionThirst[r] = thirst;
    rt.regionSee[r] =
      w === "fog"
        ? weather.fogSeePercent
        : w === "storm"
          ? weather.stormSeePercent
          : w === "rain"
            ? weather.rainSeePercent
            : 100;
    rt.regionGrow[r] = wet
      ? world.tuning.soil.rainGrowPercent
      : w === "drought"
        ? world.tuning.soil.droughtGrowPercent
        : 100;
    rt.regionStorm[r] = w === "storm" ? 1 : 0;
  }
}

/** Sets the weather over one region until `endTick`, and tells the feed if it changed. */
export function setWeather(world: World, rt: Runtime, region: number, weather: WeatherId, endTick: number): void {
  const regionId = REGION_IDS[region];
  if (regionId === undefined) return;
  const changed = world.env.weather[region] !== weather;
  world.env.weather[region] = weather;
  world.env.weatherEndTick[region] = endTick;
  if (changed) rt.events.push({ type: "weather-changed", tick: world.meta.tick, regionId, weather });
}

/**
 * Starts a flood. The finale climbs to the level that leaves only the last dry land and lasts until the season ends;
 * a river surge covers the lowest banks for a few minutes. A finale can take over from a surge; nothing else can interrupt a flood.
 */
export function startFlood(world: World, rt: Runtime, finale: boolean): boolean {
  const env = world.env;
  if (env.floodPhase !== "none" && (env.floodFinale || !finale)) return false;
  const tick = world.meta.tick;
  const flood = world.tuning.flood;
  const events = world.tuning.events;
  env.floodBeganTick = tick;
  env.floodFloor = env.floodLevel;
  if (finale) {
    const left = world.meta.seasonTicks - tick;
    const total = left > 2 && left < SEASON.floodTicks ? left : SEASON.floodTicks;
    env.floodTarget = world.meta.floodMaxLevel;
    env.floodRiseEndTick = tick + Math.floor((total * flood.risePercent) / 100);
    env.floodHoldEndTick = env.floodRiseEndTick + Math.floor((total * flood.holdPercent) / 100);
    env.floodEndTick = tick + total;
  } else {
    env.floodTarget = events.surgeLevel;
    env.floodRiseEndTick = tick + events.surgeRiseTicks * events.surgeLevel;
    env.floodHoldEndTick = env.floodRiseEndTick + events.surgeHoldTicks;
    env.floodEndTick = env.floodHoldEndTick + events.surgeRecedeTicks * events.surgeLevel;
  }
  env.floodPhase = "rising";
  env.floodFinale = finale;
  rt.events.push({ type: "flood-started", tick, finale });
  return true;
}

/** Names the winner: the last Contender alive, by legacy points if several are (canon section 4). */
function endSeason(world: World, rt: Runtime): void {
  const env = world.env;
  if (env.seasonEnded) return;
  const tick = world.meta.tick;
  let winner = -1;
  let anyAlive = false;
  for (let i = 0; i < world.contenders.length; i++) {
    const k = world.contenders[i];
    if (k === undefined) continue;
    if (k.alive) k.legacyPoints = legacyOf(k, tick);
    const best = world.contenders[winner];
    if (k.alive) {
      // Among the living the most legacy points wins; ties go to the earlier in the lineup.
      if (!anyAlive || best === undefined || k.legacyPoints > best.legacyPoints) winner = i;
      anyAlive = true;
    } else if (!anyAlive) {
      // If none is left, the one that fell last outlived the rest.
      if (
        best === undefined ||
        k.fellAtTick > best.fellAtTick ||
        (k.fellAtTick === best.fellAtTick && k.legacyPoints > best.legacyPoints)
      ) {
        winner = i;
      }
    }
  }
  env.seasonEnded = true;
  env.winner = winner >= 0 ? winner : null;
  rt.events.push({ type: "season-ended", tick, winnerContenderIndex: env.winner });
}

function updateFlood(world: World, rt: Runtime): void {
  const env = world.env;
  const tick = world.meta.tick;
  if (env.floodPhase === "none") return;
  let level = 0;
  if (tick < env.floodRiseEndTick) {
    const span = env.floodRiseEndTick - env.floodBeganTick;
    level = env.floodFloor + Math.floor(((env.floodTarget - env.floodFloor) * (tick - env.floodBeganTick)) / span);
  } else if (tick < env.floodHoldEndTick) {
    env.floodPhase = "holding";
    level = env.floodTarget;
  } else if (tick < env.floodEndTick) {
    env.floodPhase = "receding";
    const span = env.floodEndTick - env.floodHoldEndTick;
    level = Math.ceil((env.floodTarget * (env.floodEndTick - tick)) / span);
  }
  if (level !== env.floodLevel) {
    env.floodLevel = level;
    rt.events.push({ type: "flood-level", tick, level });
  }
  if (tick >= env.floodEndTick) {
    const finale = env.floodFinale;
    env.floodPhase = "none";
    env.floodFinale = false;
    env.floodBeganTick = 0;
    env.floodRiseEndTick = 0;
    env.floodHoldEndTick = 0;
    env.floodEndTick = 0;
    env.floodTarget = 0;
    env.floodFloor = 0;
    rt.events.push({ type: "flood-ended", tick });
    if (finale) endSeason(world, rt);
  }
}

/** Picks a tile in a stormy region and puts a lightning bolt there: where the storm puts it, not where anyone is looking. */
function strikeSomewhere(world: World, rt: Runtime): void {
  const rng = rt.rngWeather;
  for (let tries = 0; tries < 12; tries++) {
    const tx = 2 + randInt(rng, rt.size - 4);
    const ty = 2 + randInt(rng, rt.size - 4);
    if ((rt.regionStorm[rt.tiles.region[ty * rt.size + tx] ?? 0] ?? 0) === 0) continue;
    lightningStrike(world, rt, (tx << UNIT_SHIFT) + UNIT / 2, (ty << UNIT_SHIFT) + UNIT / 2);
    return;
  }
}

/**
 * The safety net (canon section 4): once a day, a species that has fallen below a small share of its starting count
 * gets a few newcomers at the edge of the map. It is small and rare by design, and each arrival is reported.
 */
function safetyNet(world: World, rt: Runtime): void {
  const net = world.tuning.newcomers;
  const tick = world.meta.tick;
  for (let sp = 0; sp < SPECIES_IDS.length; sp++) {
    const spec = rt.spec[sp];
    const speciesId = SPECIES_IDS[sp];
    const start = world.meta.startFauna[sp] ?? 0;
    if (spec === undefined || speciesId === undefined || start === 0) continue;
    if ((world.census.fauna[sp] ?? 0) * 100 >= start * net.floorPercent) continue;
    if (spec.colony) {
      const colony = foundColonyAnywhere(world, rt, sp, rt.rngDirector);
      if (colony === null) continue;
      const insects = colony.population * world.tuning.colonies.insectEnergy;
      world.ledger.arrivals += insects;
      rt.events.push({ type: "newcomers-arrived", tick, x: colony.x, y: colony.y, speciesId, count: 1 });
      continue;
    }
    const size = Math.min(net.groupMax, Math.max(2, spec.herd));
    const arrived = bringNewcomers(world, rt, sp, size, rt.rngDirector);
    const first = arrived[0];
    if (first === undefined) continue;
    rt.events.push({ type: "newcomers-arrived", tick, x: first.x, y: first.y, speciesId, count: arrived.length });
  }
}

/** Starts a director event (canon section 7). Returns why it could not, or null when it started. */
export function runDirectorEvent(world: World, rt: Runtime, eventId: DirectorEventId): string | null {
  const tick = world.meta.tick;
  const events = world.tuning.events;
  const env = world.env;
  const rng = rt.rngDirector;
  const hours = (h: number): number => tick + Math.round(h * TIME.ticksPerHour);
  let region = -1;
  let endTick = tick;
  switch (eventId) {
    case "rain-burst":
      region = randInt(rng, REGIONS);
      endTick = hours(events.rainBurstHours);
      setWeather(world, rt, region, "rain", endTick);
      break;
    case "fog-bank":
      region = randInt(rng, REGIONS);
      endTick = hours(events.fogBankHours);
      setWeather(world, rt, region, "fog", endTick);
      break;
    case "fruit-bloom":
      region = randInt(rng, REGIONS);
      endTick = hours(events.fruitBloomHours);
      bloomRegion(world, rt, region, (1 << F_FIG) | (1 << F_BERRY));
      env.bloomUntilTick[region] = endTick;
      break;
    case "spore-bloom":
      region = randInt(rng, REGIONS);
      endTick = hours(events.sporeBloomHours);
      bloomRegion(world, rt, region, (1 << F_GLOWCAP) | (1 << F_CRIMSON));
      env.sporeUntilTick[region] = endTick;
      break;
    case "migration": {
      // The prey species furthest below its starting count walks in from the edge of the map.
      let pick = SP_CAPYBARA;
      let lowest = 1 << 30;
      for (let sp = SP_CAPYBARA; sp <= SP_FROG; sp++) {
        const start = world.meta.startFauna[sp] ?? 0;
        if (start === 0) continue;
        const share = Math.floor(((world.census.fauna[sp] ?? 0) * 1000) / start);
        if (share < lowest) {
          lowest = share;
          pick = sp;
        }
      }
      const spec = rt.spec[pick];
      const speciesId = SPECIES_IDS[pick];
      if (spec === undefined || speciesId === undefined) return "no-species";
      let count = 0;
      let x = 0;
      let y = 0;
      for (let herd = 0; herd < events.migrationHerds; herd++) {
        const arrived = bringNewcomers(world, rt, pick, Math.max(2, spec.herd), rng);
        const first = arrived[0];
        if (first === undefined) continue;
        count += arrived.length;
        x = first.x;
        y = first.y;
      }
      if (count === 0) return "no-room";
      rt.events.push({ type: "migration", tick, x, y, speciesId, count });
      break;
    }
    case "heatwave":
      endTick = hours(events.heatwaveHours);
      env.heatUntilTick = endTick;
      break;
    case "drought":
      endTick = hours(events.droughtHours);
      for (let r = 0; r < REGIONS; r++) setWeather(world, rt, r, "drought", endTick);
      break;
    case "storm":
      endTick = hours(events.stormHours);
      for (let r = 0; r < REGIONS; r++) setWeather(world, rt, r, "storm", endTick);
      env.nextBoltTick = tick + 10;
      break;
    case "river-surge":
      if (!startFlood(world, rt, false)) return "flood-active";
      endTick = env.floodEndTick;
      break;
    case "the-flood":
      if (!startFlood(world, rt, true)) return "flood-active";
      endTick = env.floodEndTick;
      break;
    default: {
      // Every event id is handled above; a new one fails the build here until it is.
      const unhandled: never = eventId;
      return `unknown-event:${String(unhandled)}`;
    }
  }
  if (DIRECTOR_EVENTS[eventId].tier !== "scheduled" || endTick > tick) {
    env.activeEvents.push({ eventId, endTick, region });
  }
  rt.events.push({
    type: "director-event",
    tick,
    eventId,
    regionId: region >= 0 ? (REGION_IDS[region] ?? null) : null,
  });
  refreshConditions(world, rt);
  return null;
}

/** Stage 1: advances everything that depends only on the clock. */
export function updateEnvironment(world: World, rt: Runtime): void {
  const tick = world.meta.tick;
  const env = world.env;
  const weather = world.tuning.weather;

  for (let r = 0; r < REGIONS; r++) {
    if ((env.weather[r] ?? "clear") !== "clear" && tick >= (env.weatherEndTick[r] ?? 0)) {
      setWeather(world, rt, r, "clear", 0);
    }
  }
  // Left alone, clear weather turns to rain or fog now and then, one region at a time.
  if (tick % TIME.ticksPerHour === 0) {
    for (let r = 0; r < REGIONS; r++) {
      if ((env.weather[r] ?? "clear") !== "clear" || !chance(rt.rngWeather, weather.changePermille)) continue;
      const kind: WeatherId = chance(rt.rngWeather, weather.fogPermille) ? "fog" : "rain";
      const hours = randRange(rt.rngWeather, weather.minHours, weather.maxHours);
      setWeather(world, rt, r, kind, tick + hours * TIME.ticksPerHour);
    }
  }
  if (env.activeEvents.length > 0) {
    let kept = 0;
    for (const event of env.activeEvents) {
      if (tick < event.endTick) env.activeEvents[kept++] = event;
    }
    env.activeEvents.length = kept;
  }
  refreshConditions(world, rt);

  if (tick >= env.nextBoltTick) {
    let stormy = false;
    for (let r = 0; r < REGIONS; r++) if ((rt.regionStorm[r] ?? 0) === 1) stormy = true;
    if (stormy) {
      strikeSomewhere(world, rt);
      env.nextBoltTick = tick + randRange(rt.rngWeather, weather.boltMinTicks, weather.boltMaxTicks);
    }
  }

  // The Flood begins on schedule; a `start-flood` command can bring it forward.
  if (tick >= world.meta.floodStartTick && !env.seasonEnded && !env.floodFinale && world.meta.floodStartTick > 0) {
    if (startFlood(world, rt, true)) {
      env.activeEvents.push({ eventId: "the-flood", endTick: env.floodEndTick, region: -1 });
      rt.events.push({ type: "director-event", tick, eventId: "the-flood", regionId: null });
    }
  }
  updateFlood(world, rt);
  if (!env.seasonEnded && tick >= world.meta.seasonTicks) endSeason(world, rt);

  const netEvery = Math.round(world.tuning.newcomers.everyHours * TIME.ticksPerHour);
  if (netEvery > 0 && tick % netEvery === 0 && env.floodPhase === "none") safetyNet(world, rt);
}
