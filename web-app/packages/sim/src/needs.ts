import { asCreatureId, LIFE } from "@ecofight/shared";
import { die, hurt, spawnNewborn } from "./creatures";
import { FEMALE, GOAL_SLEEP } from "./goals";
import { scanForMate } from "./grid";
import { canStand, tileAt } from "./ground";
import { randInt } from "./prng";
import { creatureById, MATE_CHECK_EVERY, NEEDS_EVERY, NEEDS_PER_HOUR, type Runtime, type Spec } from "./runtime";
import type { Creature, World } from "./state";

// Stage 2 of the tick: needs. Once a second for each creature (spread across ticks by id): hunger and thirst rise,
// energy comes back, wounds heal, poison bites, the young grow, the unborn are fed, and age is counted.
// Stage 7's births are here too, since a birth is the end of a pregnancy this stage has been feeding.

/** Spreads an hourly rate over the 60 updates of an hour in whole numbers, so that the hour's total is exact. */
function share(ratePerHour: number, update: number): number {
  return (
    Math.floor(((update + 1) * ratePerHour) / NEEDS_PER_HOUR) - Math.floor((update * ratePerHour) / NEEDS_PER_HOUR)
  );
}

/** Runs the needs update for every creature whose turn it is this tick. */
export function updateNeeds(world: World, rt: Runtime): void {
  const tick = world.meta.tick;
  const creatures = world.creatures;
  const n = creatures.length;
  for (let slot = 0; slot < n; slot++) {
    const c = creatures[slot];
    if (c === undefined || c.health <= 0 || (tick + c.id) % NEEDS_EVERY !== 0) continue;
    const sp = rt.spec[c.sp];
    if (sp === undefined) continue;
    updateOne(world, rt, c, sp);
    if (c.health > 0 && (tick + c.id) % MATE_CHECK_EVERY === 0) thinkOfMating(world, rt, c, sp);
  }
}

function updateOne(world: World, rt: Runtime, c: Creature, sp: Spec): void {
  const tick = world.meta.tick;
  const tuning = world.tuning;
  const needs = tuning.needs;
  const ledger = world.ledger;
  const update = Math.floor((tick + c.id) / NEEDS_EVERY);
  const asleep = c.goal === GOAL_SLEEP;
  const wasYoung = c.ageTicks < LIFE.adultAgeTicks;
  const region = rt.tiles.region[tileAt(rt, c.x, c.y)] ?? 0;

  c.ageTicks += NEEDS_EVERY;
  if (c.ageTicks >= c.lifespanTicks) {
    die(world, rt, c, "old-age", -1);
    return;
  }
  if (wasYoung && c.ageTicks >= LIFE.adultAgeTicks) comeOfAge(world, rt, c);

  let rate = 100;
  if (asleep) rate = needs.sleepRatePercent;
  if (wasYoung) rate = Math.floor((rate * needs.youngRatePercent) / 100);

  // Hunger is the body burning what it ate. Once there is nothing left to burn, health goes instead.
  if (c.hunger < 10000) {
    let burn = share(Math.floor((sp.hungerRate * rate) / 100), update);
    if (burn > 10000 - c.hunger) burn = 10000 - c.hunger;
    c.hunger += burn;
    ledger.metabolism += burn;
  } else {
    hurt(world, rt, c, share(sp.starveDamage, update), "starved", -1);
    if (c.health <= 0) return;
  }

  // Thirst follows the weather where the creature stands: faster in drought and heat, falling in the rain.
  const weather = rt.regionThirst[region] ?? 100;
  if (weather < 0) {
    const drop = share(Math.floor((sp.thirstRate * -weather) / 100), update);
    c.thirst = c.thirst > drop ? c.thirst - drop : 0;
  } else if (c.thirst < 10000) {
    const rise = share(Math.floor((sp.thirstRate * rate * weather) / 10000), update);
    c.thirst = Math.min(c.thirst + rise, 10000);
  } else {
    hurt(world, rt, c, share(sp.thirstDamage, update), "dehydrated", -1);
    if (c.health <= 0) return;
  }

  if (c.poisonedUntilTick > tick) {
    const perHour = Math.floor(needs.poisonDamage / needs.poisonHours);
    hurt(world, rt, c, share(perHour, update), "poisoned", -1);
    if (c.health <= 0) return;
  } else if (c.health < 10000 && c.hunger < needs.regenMaxHunger && c.thirst < needs.regenMaxThirst) {
    const healed = c.health + share(asleep ? needs.regenPerHour * 2 : needs.regenPerHour, update);
    c.health = Math.min(healed, 10000);
  }

  // Energy comes back when not sprinting: slowly on the move, faster standing, fastest asleep.
  if (c.energy < 10000 && c.activity !== "run") {
    const back = asleep
      ? needs.energySleep
      : c.activity === "walk" || c.activity === "swim"
        ? needs.energyWalk
        : needs.energyIdle;
    const energy = c.energy + back * NEEDS_EVERY;
    c.energy = Math.min(energy, 10000);
  }

  // Growing and carrying young both turn food in the belly into body, so they only happen on a fed stomach.
  const spare = tuning.life.growMaxHunger - c.hunger;
  if (spare > 0 && c.mass < sp.mass) {
    let grow = share(sp.growPerHour, update);
    if (grow > sp.mass - c.mass) grow = sp.mass - c.mass;
    if (grow > spare) grow = spare;
    c.mass += grow;
    c.hunger += grow;
  }
  if (c.brood > 0) {
    const cost = c.brood * sp.birthCost;
    const fedSpare = tuning.life.growMaxHunger - c.hunger;
    if (fedSpare > 0 && c.broodEnergy < cost) {
      let perHour = Math.ceil(cost / sp.gestationHours);
      // Fruit bloom: plenty to eat, and the young come sooner.
      if ((world.env.bloomUntilTick[region] ?? 0) > tick) {
        perHour += Math.floor((perHour * tuning.events.bloomGestationPercent) / 100);
      }
      let give = share(perHour, update);
      if (give > cost - c.broodEnergy) give = cost - c.broodEnergy;
      if (give > fedSpare) give = fedSpare;
      c.broodEnergy += give;
      c.hunger += give;
    }
    if (c.broodEnergy >= cost) rt.births.push(c);
  }
}

function comeOfAge(world: World, rt: Runtime, c: Creature): void {
  const tick = world.meta.tick;
  rt.events.push({
    type: "came-of-age",
    tick,
    x: c.x,
    y: c.y,
    creatureId: c.id,
    speciesId: c.speciesId,
    parentId: c.motherId >= 0 ? asCreatureId(c.motherId) : null,
  });
  c.parentId = -1;
  // Legacy points: a Contender is credited for each of its young that grows up, mother and father alike.
  for (const parentId of [c.motherId, c.fatherId]) {
    const parent = parentId >= 0 ? creatureById(world, rt, parentId) : null;
    if (parent === null || parent.contender < 0) continue;
    const k = world.contenders[parent.contender];
    if (k?.alive) k.offspringGrown++;
  }
}

/**
 * Once an in-game hour for each adult: `mateUrge` rises in the healthy and fed. A female whose urge is full looks
 * around: unless her kind is crowded here, or the jungle already carries as many as it can, she picks the nearest
 * ready male and sets out for him. Otherwise she waits, ready, for room.
 */
function thinkOfMating(world: World, rt: Runtime, c: Creature, sp: Spec): void {
  const life = world.tuning.life;
  if (c.ageTicks < LIFE.adultAgeTicks || c.brood > 0) return;
  if (c.health < life.mateHealthMin || c.hunger > life.mateHungerMax) return;
  c.mateUrge = Math.min(c.mateUrge + sp.urgeStep, 10000);
  if (c.sex !== FEMALE) return;
  c.mateTargetId = -1;
  if (c.mateUrge < 10000) return;
  // She is ready. She sets out only if there is room for young: around her, and in what the jungle can carry of her
  // kind, counting the young already on the way (or a whole generation conceived at once would overshoot it).
  const expected = (world.census.fauna[c.sp] ?? 0) + (world.census.unborn[c.sp] ?? 0);
  if (expected >= sp.capCount) return;
  scanForMate(world, rt, c, sp);
  if (rt.seenCount <= sp.crowdLimit && rt.seenPartner !== null) c.mateTargetId = rt.seenPartner.id;
}

/** Stage 7: mothers whose young are fully paid for give birth beside themselves. */
export function deliverBirths(world: World, rt: Runtime): void {
  if (rt.births.length === 0) return;
  const tick = world.meta.tick;
  const flood = world.env.floodLevel;
  for (const mother of rt.births) {
    if (mother.health <= 0 || mother.brood === 0) continue;
    const sp = rt.spec[mother.sp];
    if (sp === undefined) continue;
    const father = mother.sireId >= 0 ? creatureById(world, rt, mother.sireId) : null;
    for (let i = 0; i < mother.brood; i++) {
      let x = mother.x + randInt(rt.rngLife, 155) - 77;
      let y = mother.y + randInt(rt.rngLife, 155) - 77;
      if (!canStand(rt, sp, x, y, flood)) {
        x = mother.x;
        y = mother.y;
      }
      const young = spawnNewborn(world, rt, sp, mother, father, x, y);
      mother.offspring++;
      if (father !== null) father.offspring++;
      rt.events.push({
        type: "birth",
        tick,
        x: young.x,
        y: young.y,
        creatureId: young.id,
        parentId: mother.id,
        speciesId: young.speciesId,
      });
    }
    // The energy set aside is now the newborns' bodies and bellies; anything over is lost.
    world.census.unborn[mother.sp] = (world.census.unborn[mother.sp] ?? 0) - mother.brood;
    world.ledger.waste += mother.broodEnergy - mother.brood * sp.birthCost;
    mother.brood = 0;
    mother.broodEnergy = 0;
    mother.sireId = -1;
  }
  rt.births.length = 0;
}
