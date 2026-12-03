import { TIME, TUNING } from "@ecofight/shared";
import { describe, expect, it } from "vitest";
import { die } from "./creatures";
import { step } from "./index";
import { getRuntime } from "./runtime";
import { centre, finishGround, flatWorld, ofType, plant, put, putColony, run, runUntil, setTerrain } from "./testing";

// Eating, grazing, drinking, scavenging, insects, fungi, and what plants and soil do in return (game design sections 3 to 5).
const CALM = { weather: { changePermille: 0 } };
const HOUR = TIME.ticksPerHour;

describe("eating plants", () => {
  it("walks to the nearest plant on its menu, eats a portion, and the plant starts growing it back", () => {
    const world = flatWorld({ tuning: CALM });
    const c = put(world, "tapir", 10, 10, { hunger: 6000 });
    const bush = plant(world, "berry-bush", 13, 10);
    const full = TUNING.flora["berry-bush"].maxFood;
    const { reached } = runUntil(world, 200, () => (world.tiles.floraFood[bush] ?? 0) < full);
    expect(reached).toBe(true);
    expect(c.action).toBe("forage");
    expect(c.activity).toBe("eat");
    expect(c.hunger).toBeLessThan(500);
    expect(c.meals).toBe(1);
    expect(Math.abs(c.x - centre(13))).toBeLessThan(256);
    expect(world.tiles.floraRegrowTick[bush] ?? 0).toBeGreaterThan(world.meta.tick);
    // The portion held more than the tapir had room for; the rest is entered as waste, not lost track of.
    expect(world.ledger.waste).toBeGreaterThan(0);
  });

  it("ignores plants that are not on its menu, and plants with nothing left", () => {
    const world = flatWorld({ tuning: CALM });
    const c = put(world, "capybara", 10, 10, { hunger: 6000 });
    const bamboo = plant(world, "bamboo", 12, 10);
    const bare = plant(world, "berry-bush", 10, 12, 0);
    world.tiles.floraRegrowTick[bare] = 1_000_000;
    run(world, 150);
    expect(world.tiles.floraFood[bamboo]).toBe(TUNING.flora.bamboo.maxFood);
    expect(c.meals).toBe(0);
    expect(c.hunger).toBeGreaterThan(6000);
  });

  it("will not walk into water for a plant on the far bank", () => {
    const world = flatWorld({ tuning: CALM });
    setTerrain(world, "water", 12, 0, 13, 31);
    finishGround(world);
    const tapir = put(world, "tapir", 9, 10, { hunger: 6000 });
    const far = plant(world, "berry-bush", 15, 10);
    run(world, 300);
    expect(world.tiles.floraFood[far]).toBe(TUNING.flora["berry-bush"].maxFood);
    expect(tapir.x).toBeLessThan(12 * 256);
    // A toucan flies over.
    const toucan = put(world, "toucan", 11, 10, { hunger: 6000 });
    const { reached } = runUntil(world, 200, () => toucan.meals > 0);
    expect(reached).toBe(true);
  });

  it("grows eaten food back, sooner on richer soil, and draws on the soil to do it", () => {
    const world = flatWorld({ tuning: CALM });
    const poor = plant(world, "bamboo", 5, 5, 0);
    const rich = plant(world, "bamboo", 25, 25, 0);
    world.tiles.fertility[poor] = 20;
    world.tiles.fertility[rich] = 255;
    // Eat one portion from each so the engine sets the regrow time itself.
    world.tiles.floraFood[poor] = 1;
    world.tiles.floraFood[rich] = 1;
    put(world, "tapir", 5, 5, { hunger: 9000 });
    put(world, "tapir", 25, 25, { hunger: 9000 });
    runUntil(world, 100, () => world.tiles.floraFood[poor] === 0 && world.tiles.floraFood[rich] === 0);
    const waitPoor = (world.tiles.floraRegrowTick[poor] ?? 0) - world.meta.tick;
    const waitRich = (world.tiles.floraRegrowTick[rich] ?? 0) - world.meta.tick;
    expect(waitRich).toBeGreaterThan(0);
    expect(waitPoor).toBeGreaterThan(waitRich * 3);

    const growthBefore = world.ledger.growth;
    world.creatures.length = 0;
    world.census.fauna.fill(0);
    run(world, waitRich + HOUR + 10);
    expect(world.tiles.floraFood[rich]).toBeGreaterThanOrEqual(1);
    expect(world.ledger.growth - growthBefore).toBeGreaterThanOrEqual(TUNING.flora.bamboo.foodEnergy);
    expect(world.tiles.fertility[rich] ?? 255).toBeLessThan(255);
  });

  it("brings a fig tree's whole crop back at once, a while after the last fruit goes", () => {
    const world = flatWorld({ tuning: CALM });
    const fig = plant(world, "fig-tree", 10, 10, 1);
    const tile = fig;
    put(world, "monkey", 10, 11, { hunger: 9000 });
    runUntil(world, 100, () => world.tiles.floraFood[tile] === 0);
    world.creatures.length = 0;
    world.census.fauna.fill(0);
    const wait = (world.tiles.floraRegrowTick[tile] ?? 0) - world.meta.tick;
    expect(wait).toBeGreaterThan(HOUR);
    run(world, wait - 10);
    expect(world.tiles.floraFood[tile]).toBe(0);
    run(world, HOUR + 20);
    expect(world.tiles.floraFood[tile]).toBe(TUNING.flora["fig-tree"].maxFood);
  });
});

describe("grazing", () => {
  it("lets a grazer eat the grass under its feet, which then takes time to return", () => {
    const world = flatWorld({ terrain: "grass", tuning: CALM });
    const c = put(world, "capybara", 10, 10, { hunger: 6000 });
    const tile = 10 * 32 + 10;
    const { reached } = runUntil(world, 30, () => c.meals === 1);
    expect(reached).toBe(true);
    expect(world.tiles.grass[tile]).toBe(TUNING.soil.grassMax - 1);
    expect(c.hunger).toBeLessThan(6000 - TUNING.soil.grassEnergy + 100);
    expect(c.activity).toBe("eat");
  });

  it("grows grazed grass back over the hours", () => {
    const world = flatWorld({ terrain: "grass", tuning: CALM });
    world.tiles.grass.fill(0);
    run(world, 10 * HOUR);
    let cover = 0;
    for (const g of world.tiles.grass) cover += g;
    expect(cover).toBeGreaterThan(100);
    expect(world.ledger.growth).toBe(cover * TUNING.soil.grassEnergy);
  });

  it("sends a hungry grazer off the grass toward the nearest patch", () => {
    const world = flatWorld({ tuning: CALM });
    setTerrain(world, "grass", 14, 8, 18, 12);
    finishGround(world);
    const c = put(world, "capybara", 9, 10, { hunger: 6000 });
    const { reached } = runUntil(world, 300, () => c.meals > 0);
    expect(reached).toBe(true);
    expect(c.x).toBeGreaterThan(13 * 256);
  });
});

describe("drinking", () => {
  it("walks to the nearest water, drinks at the bank, and thirst is gone", () => {
    const world = flatWorld({ tuning: CALM });
    setTerrain(world, "water", 20, 0, 22, 31);
    finishGround(world);
    const c = put(world, "tapir", 8, 10, { thirst: 8000 });
    const { reached } = runUntil(world, 400, () => c.thirst === 0);
    expect(reached).toBe(true);
    expect(c.activity).toBe("drink");
    expect(c.x).toBeGreaterThan(17 * 256);
    expect(c.x).toBeLessThan(20 * 256);
  });

  it("shows a swimmer in the water as swimming", () => {
    const world = flatWorld({ tuning: CALM });
    setTerrain(world, "water", 8, 8, 14, 14);
    finishGround(world);
    const croc = put(world, "crocodile", 11, 11);
    step(world, []);
    expect(croc.activity).toBe("swim");
  });
});

describe("insects", () => {
  it("feeds a frog from a colony, which loses the insects it ate", () => {
    const world = flatWorld({ tuning: CALM });
    setTerrain(world, "water", 5, 9, 6, 11);
    finishGround(world);
    const frog = put(world, "frog", 8, 10, { hunger: 6000 });
    const colony = putColony(world, "ant-colony", 14, 10, 3000);
    const { reached } = runUntil(world, 60, () => colony.population < 3000);
    expect(reached).toBe(true);
    const eaten = 3000 - colony.population;
    expect(eaten).toBeLessThanOrEqual(TUNING.colonies.biteInsects);
    expect(frog.hunger).toBeLessThan(6000 - eaten * TUNING.colonies.insectEnergy + 100);
    expect(frog.meals).toBe(1);
  });

  it("leaves the nest itself out of reach, so a colony cannot be eaten to nothing", () => {
    const world = flatWorld({ tuning: CALM });
    setTerrain(world, "water", 5, 9, 6, 11);
    finishGround(world);
    const core = Math.floor(
      (TUNING.colony["ant-colony"].capPopulation * TUNING.colony["ant-colony"].corePercent) / 100,
    );
    const frog = put(world, "frog", 8, 10, { hunger: 9000 });
    const colony = putColony(world, "ant-colony", 12, 10, core);
    run(world, 90);
    expect(colony.population).toBeGreaterThanOrEqual(core - 10);
    expect(frog.meals).toBe(0);
  });

  it("stings a monkey that takes honey", () => {
    const world = flatWorld({ tuning: CALM });
    const monkey = put(world, "monkey", 10, 10, { hunger: 9000 });
    const swarm = putColony(world, "bee-swarm", 13, 10, 3000);
    const { reached } = runUntil(world, 300, () => monkey.meals > 0);
    expect(reached).toBe(true);
    expect(swarm.population).toBeLessThan(3000);
    expect(monkey.health).toBeLessThanOrEqual(10000 - TUNING.colonies.stingDamage + 50);
  });

  it("grows a colony toward its cap, feeds ants on a carcass, and has ants enrich the soil", () => {
    const world = flatWorld({ tuning: CALM });
    world.tiles.fertility.fill(100);
    const ants = putColony(world, "ant-colony", 10, 10, 1000);
    const bees = putColony(world, "bee-swarm", 25, 25, 1000);
    const body = put(world, "capybara", 12, 10);
    const carcass = die(world, getRuntime(world), body, "killed", -1);
    const energy = carcass?.energy ?? 0;
    run(world, 5 * TUNING.colonies.updateTicks);
    expect(ants.population).toBeGreaterThan(1000);
    expect(bees.population).toBeGreaterThan(1000);
    expect(carcass?.energy ?? energy).toBeLessThan(energy);
    expect(world.tiles.fertility[10 * 32 + 10] ?? 0).toBeGreaterThan(100);
    expect(world.tiles.fertility[25 * 32 + 25]).toBe(100);
    expect(world.ledger.gathered).toBeGreaterThan(0);
  });

  it("collapses a colony that is drowned by a flood", () => {
    const world = flatWorld({ tuning: CALM });
    setTerrain(world, "water", 0, 0, 1, 31);
    finishGround(world);
    const ants = putColony(world, "ant-colony", 4, 10, 300);
    const env = world.env;
    env.floodPhase = "holding";
    env.floodTarget = 30;
    env.floodLevel = 30;
    env.floodHoldEndTick = 100_000;
    env.floodEndTick = 110_000;
    const events = run(world, 30 * TUNING.colonies.updateTicks);
    const collapsed = ofType(events, "colony-collapsed");
    expect(collapsed.length).toBe(1);
    expect(collapsed[0]?.colonyId).toBe(ants.id);
    expect(world.colonies.length).toBe(0);
    expect(ofType(events, "species-extinct").map((e) => e.speciesId)).toContain("ant-colony");
  });
});

describe("fungi", () => {
  it("sends the hurt to a glowcap, which heals and cures poison", () => {
    const world = flatWorld({ tuning: CALM });
    const c = put(world, "monkey", 10, 10, { health: 3000, poisonedUntilTick: 100_000 });
    plant(world, "glowcap", 12, 10);
    const { events, reached } = runUntil(world, 150, () => c.poisonedUntilTick === 0);
    expect(reached).toBe(true);
    expect(ofType(events, "creature-healed")[0]?.creatureId).toBe(c.id);
    expect(c.health).toBeGreaterThan(3000 + TUNING.needs.glowcapHeal - 600);
  });

  it("tempts the unobservant with a crimson cap, which poisons", () => {
    const world = flatWorld({ tuning: { ...CALM, ai: { crimsonTemptPermille: 1000 } } });
    const dull = put(world, "tapir", 10, 10, { hunger: 6000, perception: 50 });
    plant(world, "crimson-cap", 12, 10);
    const { events, reached } = runUntil(world, 150, () => dull.poisonedUntilTick > 0);
    expect(reached).toBe(true);
    expect(ofType(events, "creature-poisoned")[0]?.creatureId).toBe(dull.id);
    expect(dull.poisonedUntilTick - world.meta.tick).toBeGreaterThan(HOUR);
  });

  it("does not fool a creature with perfect perception", () => {
    const world = flatWorld({ tuning: { ...CALM, ai: { crimsonTemptPermille: 1000 } } });
    const sharp = put(world, "tapir", 10, 10, { hunger: 6000, perception: 100 });
    const cap = plant(world, "crimson-cap", 12, 10);
    run(world, 150);
    expect(sharp.poisonedUntilTick).toBe(0);
    expect(world.tiles.floraFood[cap]).toBe(1);
  });
});

describe("carcasses", () => {
  it("feeds a scavenger, bite by bite, with nothing gained or lost in the transfer", () => {
    const world = flatWorld({ tuning: CALM });
    const jaguar = put(world, "jaguar", 10, 10, { hunger: 7000 });
    const body = put(world, "capybara", 13, 10);
    const carcass = die(world, getRuntime(world), body, "killed", -1);
    const energy = carcass?.energy ?? 0;
    const { reached } = runUntil(world, 300, () => jaguar.hunger < 500);
    expect(reached).toBe(true);
    expect(jaguar.meals).toBeGreaterThanOrEqual(2);
    const eaten = energy - (carcass?.energy ?? 0);
    expect(eaten).toBeGreaterThan(6000);
    expect(carcass?.portions).toBe(Math.ceil((carcass?.energy ?? 0) / TUNING.hunt.meatBite));
    expect(world.ledger.waste).toBe(0);
  });

  it("rots away after some hours, feeding the soil under it", () => {
    const world = flatWorld({ tuning: CALM });
    const body = put(world, "tapir", 10, 10);
    const tile = 10 * 32 + 10;
    const before = world.tiles.fertility[tile] ?? 0;
    die(world, getRuntime(world), body, "old-age", -1);
    const decayBefore = world.ledger.decay;
    run(world, Math.round(TUNING.hunt.carcassHours * HOUR) + 5);
    expect(world.items.length).toBe(0);
    expect(world.tiles.fertility[tile] ?? 0).toBeGreaterThan(before);
    expect(world.ledger.decay - decayBefore).toBe(TUNING.species.tapir.mass);
  });
});
