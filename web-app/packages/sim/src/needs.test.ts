import { LIFE, TIME, TUNING } from "@ecofight/shared";
import { describe, expect, it } from "vitest";
import { startFlee } from "./creatures";
import { GOAL_SLEEP } from "./goals";
import { getRuntime } from "./runtime";
import { centre, flatWorld, ofType, put, run, runUntil, setHour } from "./testing";

// Game design section 3, "Needs" and "Birth, growth, aging and death".
// The weather is held clear so that an hour of thirst is an hour of thirst.
const CALM = { weather: { changePermille: 0 } };
const HOUR = TIME.ticksPerHour;

describe("needs", () => {
  it("raises hunger and thirst at the species' hourly rate", () => {
    const world = flatWorld({ tuning: CALM });
    const c = put(world, "capybara", 10, 10);
    run(world, HOUR);
    expect(c.hunger).toBe(TUNING.species.capybara.hungerPerHour);
    expect(c.thirst).toBe(TUNING.species.capybara.thirstPerHour);
    // Hunger is the body burning food, and the ledger says so.
    expect(world.ledger.metabolism).toBe(TUNING.species.capybara.hungerPerHour);
  });

  it("slows both while asleep, and day animals sleep at night", () => {
    const world = flatWorld({ tuning: CALM });
    setHour(world, 21);
    const capybara = put(world, "capybara", 10, 10);
    // A fed jaguar: awake, as night animals are at night, but with no reason to hunt.
    const jaguar = put(world, "jaguar", 20, 20);
    run(world, 10);
    expect(capybara.activity).toBe("sleep");
    expect(capybara.goal).toBe(GOAL_SLEEP);
    expect(jaguar.activity).not.toBe("sleep");
    const before = capybara.hunger;
    run(world, HOUR);
    const asleepRate = Math.floor((TUNING.species.capybara.hungerPerHour * TUNING.needs.sleepRatePercent) / 100);
    expect(capybara.hunger - before).toBe(asleepRate);
  });

  it("lets a well-fed night animal doze through the day while day animals are up", () => {
    const world = flatWorld({ tuning: CALM });
    setHour(world, 11);
    const capybara = put(world, "capybara", 10, 10);
    const fed = put(world, "jaguar", 20, 20, { hunger: 500 });
    const peckish = put(world, "jaguar", 5, 25, { hunger: 4000 });
    run(world, 10);
    expect(capybara.activity).not.toBe("sleep");
    expect(fed.activity).toBe("sleep");
    expect(peckish.activity).not.toBe("sleep");
  });

  it("starves a creature that cannot eat, and records the cause", () => {
    const world = flatWorld({ tuning: CALM });
    const c = put(world, "capybara", 10, 10, { hunger: 10000 });
    const id = c.id;
    const { events, reached } = runUntil(world, 4000, () => c.health <= 0);
    expect(reached).toBe(true);
    const death = ofType(events, "creature-died").find((e) => e.creatureId === id);
    expect(death?.cause).toBe("starved");
    expect(death?.killerId).toBeNull();
    expect(world.creatures.find((o) => o.id === id)).toBeUndefined();
    // It took hours, not seconds: health drains at a rate tied to the hunger rate.
    expect(world.meta.tick).toBeGreaterThan(3 * HOUR);
    // The body is left as a carcass holding its food energy.
    const carcass = world.items.find((i) => i.kind === "carcass");
    expect(carcass?.speciesId).toBe("capybara");
    expect(carcass?.energy).toBe(TUNING.species.capybara.mass);
  });

  it("kills by thirst when there is no water", () => {
    const world = flatWorld({ tuning: CALM });
    const c = put(world, "tapir", 10, 10, { thirst: 10000 });
    const { events, reached } = runUntil(world, 5000, () => c.health <= 0);
    expect(reached).toBe(true);
    expect(ofType(events, "creature-died")[0]?.cause).toBe("dehydrated");
  });

  it("heals a fed and watered creature, faster asleep", () => {
    const world = flatWorld({ tuning: CALM });
    const awake = put(world, "tapir", 10, 10, { health: 5000 });
    run(world, HOUR);
    expect(awake.health).toBe(5000 + TUNING.needs.regenPerHour);

    const night = flatWorld({ tuning: CALM });
    setHour(night, 22);
    const sleeper = put(night, "tapir", 10, 10, { health: 5000 });
    run(night, 10);
    const before = sleeper.health;
    run(night, HOUR);
    expect(sleeper.health - before).toBe(TUNING.needs.regenPerHour * 2);
  });

  it("does not heal the starving", () => {
    const world = flatWorld({ tuning: CALM });
    const c = put(world, "tapir", 10, 10, { health: 5000, hunger: 8000 });
    run(world, 100);
    expect(c.health).toBe(5000);
  });

  it("drains health while poisoned, then lets it recover", () => {
    const world = flatWorld({ tuning: CALM });
    const ticks = Math.round(TUNING.needs.poisonHours * HOUR);
    const c = put(world, "tapir", 10, 10, { poisonedUntilTick: ticks });
    run(world, ticks);
    expect(c.health).toBeGreaterThan(10000 - TUNING.needs.poisonDamage - 100);
    expect(c.health).toBeLessThan(10000 - TUNING.needs.poisonDamage + 100);
    run(world, HOUR);
    expect(c.health).toBeGreaterThan(10000 - TUNING.needs.poisonDamage + 1000);
  });

  it("records poison as the cause when a poisoned creature dies of it", () => {
    const world = flatWorld({ tuning: CALM });
    const c = put(world, "tapir", 10, 10, { health: 1500, poisonedUntilTick: 5000 });
    const { events, reached } = runUntil(world, 2000, () => c.health <= 0);
    expect(reached).toBe(true);
    expect(ofType(events, "creature-died")[0]?.cause).toBe("poisoned");
  });

  it("ends a life at its lifespan, of old age", () => {
    const world = flatWorld({ tuning: CALM });
    const c = put(world, "toucan", 10, 10);
    c.lifespanTicks = c.ageTicks + 15;
    const events = run(world, 30);
    expect(ofType(events, "creature-died")[0]?.cause).toBe("old-age");
    expect(world.census.fauna.reduce((a, b) => a + b, 0)).toBe(0);
  });

  it("counts age, and announces the day a young animal is grown", () => {
    const world = flatWorld({ tuning: CALM });
    const mother = put(world, "capybara", 10, 10);
    const young = put(world, "capybara", 11, 10, {
      ageTicks: LIFE.adultAgeTicks - 15,
      parentId: mother.id,
      motherId: mother.id,
    });
    const events = run(world, 30);
    expect(young.ageTicks).toBeGreaterThanOrEqual(LIFE.adultAgeTicks);
    const grown = ofType(events, "came-of-age");
    expect(grown.length).toBe(1);
    expect(grown[0]?.creatureId).toBe(young.id);
    expect(grown[0]?.parentId).toBe(mother.id);
    expect(young.parentId).toBe(-1);
    expect(young.motherId).toBe(mother.id);
  });

  it("grows a young body out of the food in its belly", () => {
    const world = flatWorld({ tuning: CALM });
    const spec = getRuntime(world).spec[4];
    const young = put(world, "capybara", 10, 10, { ageTicks: 100, mass: spec?.birthMass ?? 0 });
    const start = young.mass;
    run(world, HOUR);
    expect(young.mass).toBeGreaterThan(start);
    expect(young.mass).toBeLessThanOrEqual(TUNING.species.capybara.mass);
    // Growth is paid for in hunger, on top of what the body burns.
    const burned = Math.floor((TUNING.species.capybara.hungerPerHour * TUNING.needs.youngRatePercent) / 100);
    expect(young.hunger).toBe(burned + (young.mass - start));
  });

  it("spends energy sprinting and gets it back standing still", () => {
    const world = flatWorld({ tuning: CALM });
    const runner = put(world, "capybara", 5, 16, { heading: 0 });
    startFlee(runner, world.meta.tick, 60, -1);
    const x0 = runner.x;
    run(world, 30);
    expect(runner.activity).toBe("run");
    expect(runner.energy).toBeLessThan(10000);
    expect(runner.x - x0).toBeGreaterThan(5 * 256);
    expect(runner.fear).toBeGreaterThan(0);

    const tired = put(world, "jaguar", 20, 5, { energy: 1000 });
    run(world, 300);
    expect(tired.energy).toBeGreaterThanOrEqual(TUNING.needs.restedEnergy);
    expect(centre(20)).toBe(tired.x);
  });
});
