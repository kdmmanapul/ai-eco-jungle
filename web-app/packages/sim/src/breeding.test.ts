import { LEGACY, LIFE, TIME, TUNING } from "@ecofight/shared";
import { describe, expect, it } from "vitest";
import { die } from "./creatures";
import { FEMALE, MALE } from "./goals";
import { forgetRuntime, getRuntime } from "./runtime";
import type { Contender, Creature, World } from "./state";
import { flatWorld, ofType, put, run, runUntil } from "./testing";

// Birth, inheritance, the limits on breeding, and what a Contender is credited for (game design section 3; canon section 4).
const CALM = { weather: { changePermille: 0 } };
const HOUR = TIME.ticksPerHour;
const SP_CAPYBARA = 4;

function crown(world: World, c: Creature): Contender {
  const k: Contender = {
    creatureId: c.id,
    speciesId: c.speciesId,
    name: "Test",
    alive: true,
    legacyPoints: 0,
    meals: 0,
    offspringGrown: 0,
    sinceTick: world.meta.tick,
    fellAtTick: -1,
    cause: null,
  };
  c.contender = world.contenders.length;
  c.name = k.name;
  world.contenders.push(k);
  return k;
}

describe("breeding", () => {
  it("has a ready female walk to a male, conceive, carry and give birth to young that take after both", () => {
    // A short pregnancy so the test is quick; she still has to eat for every one of her young.
    const world = flatWorld({ terrain: "grass", tuning: { ...CALM, species: { capybara: { gestationHours: 2 } } } });
    const male = put(world, "capybara", 14, 8, { sex: MALE, mateUrge: 5000, speed: 20, strength: 20 });
    const female = put(world, "capybara", 8, 8, { sex: FEMALE, mateUrge: 10000, speed: 80, strength: 60 });
    female.mateTargetId = male.id;

    const conceived = runUntil(world, 300, () => female.brood > 0);
    expect(conceived.reached).toBe(true);
    const brood = female.brood;
    expect(brood).toBeGreaterThanOrEqual(TUNING.species.capybara.litterMin);
    expect(brood).toBeLessThanOrEqual(TUNING.species.capybara.litterMax);
    expect(female.sireId).toBe(male.id);
    expect(female.mateUrge).toBe(0);
    expect(male.mateUrge).toBe(0);
    expect(world.census.unborn[SP_CAPYBARA]).toBe(brood);

    const born = runUntil(world, 30_000, () => female.brood === 0);
    expect(born.reached).toBe(true);
    const births = ofType(born.events, "birth");
    expect(births.length).toBe(brood);
    expect(world.census.unborn[SP_CAPYBARA]).toBe(0);
    expect(female.offspring).toBe(brood);
    expect(male.offspring).toBe(brood);
    // She ate for them: the pregnancy took real meals.
    expect(female.meals).toBeGreaterThan(brood);

    const spec = getRuntime(world).spec[SP_CAPYBARA];
    const young = world.creatures.filter((c) => c.motherId === female.id);
    expect(young.length).toBe(brood);
    for (const y of young) {
      expect(births.some((b) => b.creatureId === y.id && b.parentId === female.id)).toBe(true);
      expect(y.parentId).toBe(female.id);
      expect(y.fatherId).toBe(male.id);
      expect(y.ageTicks).toBeLessThan(LIFE.adultAgeTicks);
      expect(y.mass).toBe(spec?.birthMass);
      expect(y.hunger).toBe(TUNING.life.newbornHunger);
      // Traits are the parents' average, nudged a little.
      expect(Math.abs(y.speed - 50)).toBeLessThanOrEqual(TUNING.life.mutation);
      expect(Math.abs(y.strength - 40)).toBeLessThanOrEqual(TUNING.life.mutation);
      // Born beside their mother.
      expect(Math.hypot(y.x - female.x, y.y - female.y)).toBeLessThan(2 * 256);
    }
  });

  it("builds the urge by the hour in healthy, fed adults, and sends a ready female to the nearest ready male", () => {
    const world = flatWorld({ terrain: "grass", tuning: CALM });
    const male = put(world, "capybara", 20, 8, { sex: MALE, mateUrge: 0 });
    const female = put(world, "capybara", 8, 8, { sex: FEMALE, mateUrge: 0 });
    const hurt = put(world, "capybara", 8, 20, { sex: FEMALE, mateUrge: 0, health: 3000, hunger: 9000 });
    world.tiles.grass.fill(0);
    run(world, HOUR);
    const step = Math.ceil(10000 / TUNING.species.capybara.urgeHours);
    expect(male.mateUrge).toBe(step);
    expect(female.mateUrge).toBe(step);
    // The hurt and hungry have other things on their mind.
    expect(hurt.mateUrge).toBe(0);

    female.mateUrge = 10000;
    male.mateUrge = 10000;
    world.tiles.grass.fill(TUNING.soil.grassMax);
    const { reached } = runUntil(world, HOUR + 400, () => female.brood > 0);
    expect(reached).toBe(true);
  });

  it("holds a ready female back while her kind is crowded around her", () => {
    const world = flatWorld({ tuning: CALM });
    put(world, "capybara", 20, 16, { sex: MALE, mateUrge: 10000 });
    const female = put(world, "capybara", 16, 16, { sex: FEMALE, mateUrge: 10000 });
    for (let i = 0; i < TUNING.species.capybara.crowdLimit; i++) {
      put(world, "capybara", 12 + (i % 6), 13 + Math.floor(i / 6), { sex: FEMALE });
    }
    run(world, HOUR + 20);
    expect(female.mateTargetId).toBe(-1);
    expect(female.brood).toBe(0);
    // She keeps the urge: when there is room again she will not have to start over.
    expect(female.mateUrge).toBe(10000);
  });

  it("stops breeding when the jungle carries all it can of a species, counting young on the way", () => {
    const world = flatWorld({ terrain: "grass", tuning: CALM });
    // Room for exactly three more capybaras.
    world.meta.startFauna[SP_CAPYBARA] = 4;
    forgetRuntime(world);
    const cap = getRuntime(world).spec[SP_CAPYBARA]?.capCount ?? 0;
    expect(cap).toBe(6);
    const male = put(world, "capybara", 12, 8, { sex: MALE, mateUrge: 10000 });
    const first = put(world, "capybara", 8, 8, { sex: FEMALE, mateUrge: 10000 });
    const second = put(world, "capybara", 10, 12, { sex: FEMALE, mateUrge: 10000 });
    first.mateTargetId = male.id;
    runUntil(world, 300, () => first.brood > 0);
    expect(first.brood).toBeGreaterThan(0);
    // 3 alive + her brood: the second female may only fill what is left, which may be nothing.
    male.mateUrge = 10000;
    second.mateTargetId = male.id;
    run(world, 300);
    expect(3 + first.brood + second.brood).toBeLessThanOrEqual(cap);
    expect(world.census.unborn[SP_CAPYBARA]).toBe(first.brood + second.brood);
  });

  it("loses the unborn with their mother, and stops counting them", () => {
    const world = flatWorld({ terrain: "grass", tuning: CALM });
    const male = put(world, "capybara", 12, 8, { sex: MALE, mateUrge: 10000 });
    const female = put(world, "capybara", 8, 8, { sex: FEMALE, mateUrge: 10000 });
    female.mateTargetId = male.id;
    runUntil(world, 300, () => female.brood > 0);
    expect(world.census.unborn[SP_CAPYBARA]).toBeGreaterThan(0);
    die(world, getRuntime(world), female, "killed", -1);
    expect(world.census.unborn[SP_CAPYBARA]).toBe(0);
  });
});

describe("legacy points", () => {
  it("credits a Contender for hours survived, meals, and young that grow up", () => {
    const world = flatWorld({ terrain: "grass", tuning: CALM });
    const c = put(world, "capybara", 10, 10, { sex: FEMALE, hunger: 6000 });
    const k = crown(world, c);
    const father = put(world, "capybara", 14, 10, { sex: MALE });
    const k2 = crown(world, father);
    put(world, "capybara", 11, 10, {
      ageTicks: LIFE.adultAgeTicks - 15,
      parentId: c.id,
      motherId: c.id,
      fatherId: father.id,
    });
    run(world, 2 * HOUR);
    expect(k.meals).toBeGreaterThan(0);
    expect(k.meals).toBe(c.meals);
    expect(k.offspringGrown).toBe(1);
    expect(k.legacyPoints).toBe(
      2 * LEGACY.perHourSurvived + k.meals * LEGACY.perMeal + k.offspringGrown * LEGACY.perOffspringGrown,
    );
    // The father is credited for the same young.
    expect(k2.offspringGrown).toBe(1);
    expect(k2.legacyPoints).toBeGreaterThanOrEqual(LEGACY.perOffspringGrown + 2);
  });

  it("reports a Contender's fall with its cause and its points, and stops the count there", () => {
    const world = flatWorld({ tuning: CALM });
    const c = put(world, "tapir", 10, 10);
    const k = crown(world, c);
    run(world, 3 * HOUR);
    const rt = getRuntime(world);
    rt.events = [];
    die(world, rt, c, "drowned", -1);
    const fell = ofType(rt.events, "contender-fell")[0];
    expect(fell?.contenderIndex).toBe(0);
    expect(fell?.creatureId).toBe(c.id);
    expect(fell?.cause).toBe("drowned");
    expect(fell?.legacyPoints).toBe(3);
    expect(k.alive).toBe(false);
    expect(k.cause).toBe("drowned");
    expect(k.fellAtTick).toBe(world.meta.tick);
    run(world, 2 * HOUR);
    expect(k.legacyPoints).toBe(3);
  });
});
