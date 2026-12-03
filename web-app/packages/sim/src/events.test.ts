import { type Command, DIRECTOR_EVENT_IDS, type DirectorEventId, REGION_IDS, TIME, TUNING } from "@ecofight/shared";
import { describe, expect, it } from "vitest";
import { step } from "./index";
import type { Contender, Creature, World } from "./state";
import { finishGround, flatWorld, ofType, plant, put, run, runUntil, setTerrain } from "./testing";

// Weather per region, the ten director events, The Flood and the end of the season (game design sections 1, 6 and 8).
const CALM = { weather: { changePermille: 0 } };
const HOUR = TIME.ticksPerHour;

function directorEvent(eventId: DirectorEventId, tick = 1): Command[] {
  return [{ seq: 1, applyAtTick: tick, type: "director-event", eventId }];
}

/** Splits a flat world into six bands of columns, one per region, so that an event aimed at any region lands somewhere. */
function sixRegions(world: World): void {
  const size = world.meta.size;
  for (let i = 0; i < size * size; i++) world.tiles.region[i] = Math.floor(((i % size) * REGION_IDS.length) / size);
}

function crown(world: World, c: Creature, name: string): Contender {
  const k: Contender = {
    creatureId: c.id,
    speciesId: c.speciesId,
    name,
    alive: true,
    legacyPoints: 0,
    meals: 0,
    offspringGrown: 0,
    sinceTick: 0,
    fellAtTick: -1,
    cause: null,
  };
  c.contender = world.contenders.length;
  world.contenders.push(k);
  return k;
}

describe("weather", () => {
  it("changes on its own, one region at a time, and clears again", () => {
    const world = flatWorld({ tuning: { weather: { changePermille: 300 } } });
    const events = ofType(run(world, 40 * HOUR), "weather-changed");
    const kinds = new Set(events.map((e) => e.weather));
    expect(kinds.has("clear")).toBe(true);
    expect(kinds.has("rain") || kinds.has("fog")).toBe(true);
    expect(new Set(events.map((e) => e.regionId)).size).toBeGreaterThan(1);
    // Storms and droughts are the director's to call.
    expect(kinds.has("storm")).toBe(false);
    expect(kinds.has("drought")).toBe(false);
  });

  it("is local: rain takes thirst away where it falls and nowhere else", () => {
    const world = flatWorld({ tuning: CALM });
    sixRegions(world);
    const inRain = put(world, "tapir", 2, 10, { thirst: 5000 });
    const dry = put(world, "tapir", 29, 10, { thirst: 5000 });
    world.env.weather[0] = "rain";
    world.env.weatherEndTick[0] = 2 * HOUR;
    run(world, HOUR);
    expect(inRain.thirst).toBeLessThan(5000);
    expect(dry.thirst).toBe(5000 + TUNING.species.tapir.thirstPerHour);
    const cleared = ofType(run(world, HOUR + 5), "weather-changed");
    expect(cleared).toEqual([{ type: "weather-changed", tick: 2 * HOUR, regionId: REGION_IDS[0], weather: "clear" }]);
  });

  it("cuts how far creatures see in fog", () => {
    const seesHunter = (weather: "clear" | "fog"): boolean => {
      const world = flatWorld({ size: 48, tuning: CALM });
      world.env.weather[1] = weather;
      world.env.weatherEndTick[1] = 100_000;
      const jaguar = put(world, "jaguar", 10, 24, { hunger: 8000 });
      const prey = put(world, "capybara", 15, 24);
      // The hunter is already coming; the question is only whether the capybara notices from five tiles.
      jaguar.action = "hunt";
      jaguar.targetId = prey.id;
      jaguar.energy = 0;
      step(world, []);
      for (let i = 0; i < 4; i++) {
        jaguar.action = "hunt";
        jaguar.targetId = prey.id;
        jaguar.busyUntilTick = 0;
        jaguar.x = 10 * 256 + 128;
        step(world, []);
      }
      return prey.action === "flee";
    };
    expect(seesHunter("clear")).toBe(true);
    expect(seesHunter("fog")).toBe(false);
  });
});

describe("director events", () => {
  it("accepts every event in canon and reports each one", () => {
    for (const eventId of DIRECTOR_EVENT_IDS) {
      const world = flatWorld({ terrain: "grass", tuning: CALM });
      setTerrain(world, "water", 0, 0, 1, 31);
      finishGround(world);
      const events = run(world, 1, directorEvent(eventId));
      expect(ofType(events, "command-rejected")).toEqual([]);
      expect(ofType(events, "director-event").map((e) => e.eventId)).toEqual([eventId]);
      if (eventId !== "migration") expect(world.env.activeEvents.map((e) => e.eventId)).toEqual([eventId]);
    }
  });

  it("rain-burst and fog-bank set the weather over one region for a few hours", () => {
    for (const [eventId, weather, hours] of [
      ["rain-burst", "rain", TUNING.events.rainBurstHours],
      ["fog-bank", "fog", TUNING.events.fogBankHours],
    ] as const) {
      const world = flatWorld({ tuning: CALM });
      const events = run(world, 1, directorEvent(eventId));
      const changed = ofType(events, "weather-changed");
      expect(changed.length).toBe(1);
      expect(changed[0]?.weather).toBe(weather);
      expect(world.env.weather.filter((w) => w === weather).length).toBe(1);
      expect(ofType(events, "director-event")[0]?.regionId).toBe(changed[0]?.regionId);
      run(world, hours * HOUR);
      expect(world.env.weather.every((w) => w === "clear")).toBe(true);
      expect(world.env.activeEvents).toEqual([]);
    }
  });

  it("fruit-bloom ripens every fig and berry in one region and hurries the unborn there", () => {
    const world = flatWorld({ tuning: CALM });
    sixRegions(world);
    const bushes: number[] = [];
    for (let x = 0; x < 32; x++) bushes.push(plant(world, x % 2 === 0 ? "berry-bush" : "fig-tree", x, 5, 0));
    const fungus = plant(world, "glowcap", 3, 9, 0);
    for (const tile of [...bushes, fungus]) world.tiles.floraRegrowTick[tile] = 1_000_000;
    const events = run(world, 1, directorEvent("fruit-bloom"));
    const regionId = ofType(events, "director-event")[0]?.regionId ?? null;
    const region = regionId === null ? -1 : REGION_IDS.indexOf(regionId);
    expect(region).toBeGreaterThanOrEqual(0);
    for (const tile of bushes) {
      const ripe = (world.tiles.floraFood[tile] ?? 0) > 0;
      expect(ripe).toBe(world.tiles.region[tile] === region);
    }
    expect(world.tiles.floraFood[fungus]).toBe(0);
    expect(world.env.bloomUntilTick[region]).toBe(1 + TUNING.events.fruitBloomHours * HOUR);
    // The fruit that appeared is entered as growth.
    expect(world.ledger.growth).toBeGreaterThan(0);
  });

  it("spore-bloom brings up the fungi of one region", () => {
    const world = flatWorld({ tuning: CALM });
    sixRegions(world);
    const caps: number[] = [];
    for (let x = 0; x < 32; x++) caps.push(plant(world, x % 2 === 0 ? "glowcap" : "crimson-cap", x, 5, 0));
    for (const tile of caps) world.tiles.floraRegrowTick[tile] = 1_000_000;
    const events = run(world, 1, directorEvent("spore-bloom"));
    const regionId = ofType(events, "director-event")[0]?.regionId ?? null;
    const region = regionId === null ? -1 : REGION_IDS.indexOf(regionId);
    for (const tile of caps) expect((world.tiles.floraFood[tile] ?? 0) > 0).toBe(world.tiles.region[tile] === region);
    expect(world.env.sporeUntilTick[region]).toBeGreaterThan(1);
  });

  it("migration walks a herd of the scarcest prey in from the edge of the map", () => {
    const world = flatWorld({ size: 64, terrain: "grass", tuning: CALM });
    const events = run(world, 1, directorEvent("migration"));
    const migration = ofType(events, "migration")[0];
    expect(migration?.speciesId).toBe("capybara");
    expect(migration?.count).toBeGreaterThan(0);
    expect(world.creatures.length).toBe(migration?.count);
    expect(world.census.fauna[4]).toBe(migration?.count);
    for (const c of world.creatures) {
      const fromEdge = Math.min(c.x, c.y, 64 * 256 - c.x, 64 * 256 - c.y);
      expect(fromEdge).toBeLessThan(24 * 256);
    }
    // Their bodies are food energy arriving from outside, and the ledger says so.
    expect(world.ledger.arrivals).toBeGreaterThan(0);
  });

  it("heatwave makes everyone thirstier for a while", () => {
    const world = flatWorld({ tuning: CALM });
    const c = put(world, "tapir", 10, 10);
    run(world, 1, directorEvent("heatwave"));
    expect(world.env.heatUntilTick).toBe(1 + TUNING.events.heatwaveHours * HOUR);
    const before = c.thirst;
    run(world, HOUR);
    const hot = Math.floor((TUNING.species.tapir.thirstPerHour * TUNING.weather.heatThirstPercent) / 100);
    expect(c.thirst - before).toBe(hot);
  });

  it("drought dries every region and slows the plants", () => {
    const world = flatWorld({ tuning: CALM });
    const c = put(world, "tapir", 10, 10);
    const bush = plant(world, "berry-bush", 20, 20, 0);
    world.tiles.floraRegrowTick[bush] = 3 * HOUR;
    run(world, 1, directorEvent("drought"));
    expect(world.env.weather.every((w) => w === "drought")).toBe(true);
    const before = c.thirst;
    run(world, HOUR);
    expect(c.thirst - before).toBe(
      Math.floor((TUNING.species.tapir.thirstPerHour * TUNING.weather.droughtThirstPercent) / 100),
    );
    // In clear weather the bush would be back by hour 4; in drought time runs at half speed for it.
    run(world, 3 * HOUR);
    expect(world.tiles.floraFood[bush]).toBe(0);
    run(world, TUNING.events.droughtHours * HOUR);
    expect(world.env.weather.every((w) => w === "clear")).toBe(true);
  });

  it("storm throws lightning that scatters whatever is near and hurts what is under it", () => {
    const world = flatWorld({ tuning: { ...CALM, weather: { changePermille: 0, boltMinTicks: 1, boltMaxTicks: 2 } } });
    const herd: Creature[] = [];
    for (let y = 2; y < 30; y += 3) for (let x = 2; x < 30; x += 3) herd.push(put(world, "tapir", x, y));
    const events = run(world, 150, directorEvent("storm"));
    expect(world.env.weather.every((w) => w === "storm")).toBe(true);
    const bolts = ofType(events, "lightning");
    expect(bolts.length).toBeGreaterThan(20);
    expect(herd.some((c) => c.health < 10000)).toBe(true);
    expect(herd.some((c) => c.fleeUntilTick > 0)).toBe(true);
  });

  it("river-surge floods the lowest banks for a few minutes, then the water goes back", () => {
    const world = flatWorld({ tuning: CALM });
    setTerrain(world, "water", 0, 0, 1, 31);
    finishGround(world);
    const events = run(world, 1, directorEvent("river-surge"));
    expect(ofType(events, "flood-started")).toEqual([{ type: "flood-started", tick: 1, finale: false }]);
    expect(world.env.floodPhase).toBe("rising");
    const e = TUNING.events;
    const rise = run(world, e.surgeRiseTicks * e.surgeLevel);
    expect(world.env.floodLevel).toBe(e.surgeLevel);
    expect(world.env.floodPhase).toBe("holding");
    expect(ofType(rise, "flood-level").map((l) => l.level)).toEqual([1, 2, 3]);
    // A second surge cannot start while this one is running.
    const second = run(world, 1, [
      { seq: 2, applyAtTick: world.meta.tick + 1, type: "director-event", eventId: "river-surge" },
    ]);
    expect(ofType(second, "command-rejected")[0]?.reason).toBe("flood-active");
    const rest = run(world, e.surgeHoldTicks + e.surgeRecedeTicks * e.surgeLevel + 5);
    expect(ofType(rest, "flood-ended").length).toBe(1);
    expect(world.env.floodLevel).toBe(0);
    expect(world.env.floodPhase).toBe("none");
    expect(world.env.seasonEnded).toBe(false);
  });
});

describe("The Flood", () => {
  /** Water down the west side, a rise in the east: low ground x 2 to 19, a plateau from x 20. */
  function floodWorld(seasonTicks: number): World {
    const world = flatWorld({ seasonTicks, tuning: CALM });
    setTerrain(world, "water", 0, 0, 1, 31);
    for (let y = 0; y < 32; y++) for (let x = 20; x < 32; x++) world.tiles.elevation[y * 32 + x] = 1;
    finishGround(world);
    return world;
  }

  it("starts on schedule, rises, holds, recedes, and ends the season", () => {
    const world = floodWorld(6000);
    expect(world.meta.floodStartTick).toBe(3000);
    const before = run(world, 2999);
    expect(ofType(before, "flood-started")).toEqual([]);
    const events = run(world, 3001);
    expect(ofType(events, "flood-started")).toEqual([{ type: "flood-started", tick: 3000, finale: true }]);
    const levels = ofType(events, "flood-level").map((l) => l.level);
    const top = Math.max(...levels);
    expect(top).toBe(world.meta.floodMaxLevel);
    const peak = levels.indexOf(top);
    // Up one level at a time, then down again.
    for (let i = 1; i <= peak; i++) expect(levels[i]).toBe((levels[i - 1] ?? 0) + 1);
    for (let i = peak + 1; i < levels.length; i++) expect(levels[i] ?? 0).toBeLessThan(levels[i - 1] ?? 0);
    expect(levels[levels.length - 1]).toBe(0);
    expect(ofType(events, "flood-ended")).toEqual([{ type: "flood-ended", tick: 6000 }]);
    expect(ofType(events, "season-ended").length).toBe(1);
    expect(world.env.seasonEnded).toBe(true);
    expect(world.env.floodPhase).toBe("none");
  });

  it("passes through rising, holding and receding", () => {
    const world = floodWorld(6000);
    const seen: string[] = [];
    for (let tick = 0; tick < 6000; tick++) {
      step(world, []);
      if (seen[seen.length - 1] !== world.env.floodPhase) seen.push(world.env.floodPhase);
    }
    expect(seen).toEqual(["none", "rising", "holding", "receding", "none"]);
  });

  it("drowns what cannot swim or fly or reach high ground, and spares what can", () => {
    const world = floodWorld(4000);
    // An island of low ground cut off by water: the tapir on it has nowhere to go.
    setTerrain(world, "water", 2, 12, 9, 12);
    setTerrain(world, "water", 2, 20, 9, 20);
    setTerrain(world, "water", 9, 12, 9, 20);
    finishGround(world);
    const stranded = put(world, "tapir", 5, 16);
    const walker = put(world, "tapir", 15, 4);
    const swimmer = put(world, "capybara", 12, 26);
    const flier = put(world, "toucan", 14, 28);
    const strandedId = stranded.id;
    const events = run(world, 1, [{ seq: 1, applyAtTick: 1, type: "start-flood" }]);
    expect(world.env.floodFinale).toBe(true);
    expect(ofType(events, "director-event")[0]?.eventId).toBe("the-flood");
    // The low ground is all under within a few hundred ticks; the plateau is still dry.
    const rest = run(world, 1200);
    const deaths = ofType(rest, "creature-died");
    expect(deaths.find((d) => d.creatureId === strandedId)?.cause).toBe("drowned");
    // The other tapir walked up onto the plateau, which stays dry.
    expect(walker.health).toBeGreaterThan(0);
    expect(world.tiles.elevation[(walker.y >> 8) * 32 + (walker.x >> 8)]).toBe(1);
    expect(swimmer.health).toBeGreaterThan(0);
    expect(flier.health).toBeGreaterThan(0);
  });

  it("lets land animals live and drink at the edge of water that has stopped rising", () => {
    const world = floodWorld(100_000);
    const env = world.env;
    env.floodPhase = "holding";
    env.floodTarget = 10;
    env.floodLevel = 10;
    env.floodHoldEndTick = 90_000;
    env.floodEndTick = 95_000;
    // Two tiles above the waterline: close enough to drink, and no longer a reason to run.
    const tapir = put(world, "tapir", 13, 10, { thirst: 8000 });
    const { reached } = runUntil(world, 100, () => tapir.thirst === 0);
    expect(reached).toBe(true);
    expect(tapir.wetTicks).toBe(0);
    expect(tapir.health).toBe(10000);
    expect(tapir.fleeUntilTick).toBe(0);
  });

  it("shows a swimmer in flood water as swimming, and stops plants under it from being eaten", () => {
    const world = floodWorld(100_000);
    const bush = plant(world, "berry-bush", 6, 10);
    const capybara = put(world, "capybara", 5, 10, { hunger: 7000 });
    const env = world.env;
    env.floodPhase = "holding";
    env.floodTarget = 30;
    env.floodLevel = 30;
    env.floodHoldEndTick = 90_000;
    env.floodEndTick = 95_000;
    run(world, 100);
    expect(capybara.activity).toBe("swim");
    expect(capybara.wetTicks).toBe(0);
    expect(world.tiles.floraFood[bush]).toBe(TUNING.flora["berry-bush"].maxFood);
  });
});

describe("the end of the season", () => {
  it("names the survivor with the most legacy points", () => {
    const world = flatWorld({ seasonTicks: 400, tuning: CALM });
    const a = crown(world, put(world, "toucan", 5, 5), "First");
    const b = crown(world, put(world, "toucan", 25, 25), "Second");
    b.meals = 10;
    const events = run(world, 400);
    expect(ofType(events, "season-ended")).toEqual([{ type: "season-ended", tick: 400, winnerContenderIndex: 1 }]);
    expect(world.env.winner).toBe(1);
    expect(b.legacyPoints).toBeGreaterThan(a.legacyPoints);
    // The season ends once.
    expect(ofType(run(world, 50), "season-ended")).toEqual([]);
  });

  it("names the last to fall when none survives", () => {
    const world = flatWorld({ seasonTicks: 400, tuning: CALM });
    const early = crown(world, put(world, "toucan", 5, 5), "Early");
    const late = crown(world, put(world, "toucan", 25, 25), "Late");
    const one = world.creatures[0];
    const two = world.creatures[1];
    if (one === undefined || two === undefined) throw new Error("no contenders");
    one.lifespanTicks = one.ageTicks + 50;
    two.lifespanTicks = two.ageTicks + 200;
    const events = run(world, 400);
    expect(ofType(events, "contender-fell").map((e) => e.contenderIndex)).toEqual([0, 1]);
    expect(early.fellAtTick).toBeLessThan(late.fellAtTick);
    expect(world.env.winner).toBe(1);
  });

  it("has no winner when there are no Contenders at all", () => {
    const world = flatWorld({ seasonTicks: 300, tuning: CALM });
    const { reached } = runUntil(world, 400, () => world.env.seasonEnded);
    expect(reached).toBe(true);
    expect(world.env.winner).toBeNull();
  });
});
