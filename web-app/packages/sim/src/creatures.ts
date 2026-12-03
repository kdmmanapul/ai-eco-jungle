import {
  asCreatureId,
  asEntityId,
  type DeathCause,
  LEGACY,
  LIFE,
  SPECIES_IDS,
  type SpeciesId,
  TIME,
} from "@ecofight/shared";
import { clamp } from "./fixed";
import { GOAL_NONE } from "./goals";
import { type RngState, randInt, randRange } from "./prng";
import { ensureCapacity, type Runtime, type Spec } from "./runtime";
import type { Contender, Creature, Item, World } from "./state";

// Creating, hurting, feeding and killing creatures. Every change to a creature's food energy goes through here or
// through the needs stage, and each one is entered in the ledger, so the harness can check that no rule makes food from nothing.

/**
 * A creature with every field set, always in the same order: the JavaScript engine then gives all creatures one
 * internal layout, which keeps the tick path fast. Snapshots rebuild creatures through this too.
 */
export function blankCreature(id: number, speciesId: SpeciesId, sp: number, x: number, y: number): Creature {
  return {
    id: asCreatureId(id),
    speciesId,
    x,
    y,
    vx: 0,
    vy: 0,
    heading: 0,
    facing: 0,
    action: "wander",
    activity: "idle",
    busyUntilTick: 0,
    targetId: -1,
    targetX: x,
    targetY: y,
    hunger: 0,
    thirst: 0,
    energy: 10000,
    health: 10000,
    fear: 0,
    mateUrge: 0,
    speed: 50,
    strength: 50,
    perception: 50,
    stealth: 50,
    aggression: 50,
    ageTicks: 0,
    lifespanTicks: 0,
    sex: 0,
    parentId: -1,
    poisonedUntilTick: 0,
    camoUntilTick: 0,
    wetTicks: 0,
    kills: 0,
    offspring: 0,
    contender: -1,
    name: null,
    sponsored: false,
    sp,
    goal: GOAL_NONE,
    fleeUntilTick: 0,
    pauseUntilTick: 0,
    walkUntilTick: 0,
    mass: 0,
    brood: 0,
    broodEnergy: 0,
    sireId: -1,
    motherId: -1,
    fatherId: -1,
    mateTargetId: -1,
    meals: 0,
  };
}

function register(world: World, rt: Runtime, c: Creature): void {
  ensureCapacity(rt, c.id, world.creatures.length + 1);
  rt.slotOfId[c.id] = world.creatures.length;
  world.creatures.push(c);
  world.census.fauna[c.sp] = (world.census.fauna[c.sp] ?? 0) + 1;
}

function rollLifespan(world: World, spec: Spec, rng: RngState): number {
  const spread = world.tuning.life.lifespanSpreadPercent;
  return Math.floor((spec.lifespanTicks * (100 + randRange(rng, -spread, spread))) / 100);
}

function trait(base: number, spread: number, rng: RngState): number {
  return clamp(base + randRange(rng, -spread, spread), 0, 100);
}

/** A grown animal with traits near its species' baseline: the starting population and any newcomers. */
export function spawnAdult(world: World, rt: Runtime, spec: Spec, x: number, y: number, rng: RngState): Creature {
  const life = world.tuning.life;
  const speciesId = SPECIES_IDS[spec.index] ?? "jaguar";
  const c = blankCreature(world.meta.nextEntityId++, speciesId, spec.index, x, y);
  c.heading = randInt(rng, 1024);
  c.facing = randInt(rng, 2) === 0 ? 0 : 1;
  c.hunger = randInt(rng, 4500);
  c.thirst = randInt(rng, 4500);
  c.mateUrge = randInt(rng, 8000);
  c.speed = trait(50, life.traitSpread, rng);
  c.strength = trait(spec.strength, life.traitSpread, rng);
  c.perception = trait(50, life.traitSpread, rng);
  c.stealth = trait(spec.stealth, life.traitSpread, rng);
  c.aggression = trait(spec.aggression, life.traitSpread, rng);
  c.lifespanTicks = rollLifespan(world, spec, rng);
  // Ages are spread out so the first generation does not all die of old age in the same week.
  const oldest = Math.max(LIFE.adultAgeTicks + 1, Math.floor((c.lifespanTicks * 3) / 4));
  c.ageTicks = randRange(rng, LIFE.adultAgeTicks, oldest);
  c.sex = randInt(rng, 2) === 0 ? 0 : 1;
  c.mass = spec.mass;
  c.pauseUntilTick = world.meta.tick + randInt(rng, 40);
  c.walkUntilTick = c.pauseUntilTick + randInt(rng, 60);
  register(world, rt, c);
  return c;
}

/** A newborn beside its mother, with traits blended from both parents and nudged a little (game design, "Inheritance"). */
export function spawnNewborn(
  world: World,
  rt: Runtime,
  spec: Spec,
  mother: Creature,
  father: Creature | null,
  x: number,
  y: number,
): Creature {
  const life = world.tuning.life;
  const rng = rt.rngLife;
  const other = father ?? mother;
  const c = blankCreature(world.meta.nextEntityId++, mother.speciesId, spec.index, x, y);
  c.heading = mother.heading;
  c.hunger = spec.newbornHunger;
  c.thirst = 2000;
  c.speed = trait((mother.speed + other.speed + 1) >> 1, life.mutation, rng);
  c.strength = trait((mother.strength + other.strength + 1) >> 1, life.mutation, rng);
  c.perception = trait((mother.perception + other.perception + 1) >> 1, life.mutation, rng);
  c.stealth = trait((mother.stealth + other.stealth + 1) >> 1, life.mutation, rng);
  c.aggression = trait((mother.aggression + other.aggression + 1) >> 1, life.mutation, rng);
  c.lifespanTicks = rollLifespan(world, spec, rng);
  c.sex = randInt(rng, 2) === 0 ? 0 : 1;
  c.parentId = mother.id;
  c.motherId = mother.id;
  c.fatherId = father === null ? -1 : father.id;
  c.mass = spec.birthMass;
  register(world, rt, c);
  return c;
}

/** Food energy a living creature holds: its body, what is in its belly, and what it has set aside for unborn young. */
export function storedEnergy(c: Creature): number {
  return c.mass + (10000 - c.hunger) + c.broodEnergy;
}

/** Gives a creature food energy. What its belly cannot hold is wasted, and entered as such. */
export function feed(world: World, c: Creature, energy: number): void {
  const gain = Math.min(energy, c.hunger);
  c.hunger -= gain;
  world.ledger.waste += energy - gain;
}

export function legacyOf(k: Contender, tick: number): number {
  const hours = Math.floor((tick - k.sinceTick) / TIME.ticksPerHour);
  return hours * LEGACY.perHourSurvived + k.offspringGrown * LEGACY.perOffspringGrown + k.meals * LEGACY.perMeal;
}

/** Counts a meal for the creature and, if it is a Contender, toward its legacy points. */
export function countMeal(world: World, c: Creature): void {
  c.meals++;
  if (c.contender >= 0) {
    const k = world.contenders[c.contender];
    if (k !== undefined) k.meals++;
  }
}

/**
 * Kills a creature: records the cause, leaves a carcass holding the food energy of its body, and tells the feed.
 * The body stays in `world.creatures` with health 0 until the end of the tick, so nothing shifts under the loops.
 */
export function die(world: World, rt: Runtime, c: Creature, cause: DeathCause, killerId: number): Item | null {
  if (c.health <= 0 && c.mass === 0) return null;
  const tick = world.meta.tick;
  c.health = 0;
  c.vx = 0;
  c.vy = 0;
  rt.anyDead = true;
  world.census.fauna[c.sp] = (world.census.fauna[c.sp] ?? 1) - 1;
  world.census.unborn[c.sp] = (world.census.unborn[c.sp] ?? 0) - c.brood;
  // What was in its belly, and any unborn young, are lost with it.
  world.ledger.decay += 10000 - c.hunger + c.broodEnergy;
  const bite = world.tuning.hunt.meatBite;
  const carcass: Item = {
    id: asEntityId(world.meta.nextEntityId++),
    kind: "carcass",
    itemId: null,
    speciesId: c.speciesId,
    x: c.x,
    y: c.y,
    landsAtTick: 0,
    portions: Math.ceil(c.mass / bite),
    expiresAtTick: tick + Math.round(world.tuning.hunt.carcassHours * TIME.ticksPerHour),
    energy: c.mass,
  };
  world.items.push(carcass);
  rt.itemById.set(carcass.id, carcass);
  // Zero mass marks the body as already dealt with, so a second blow in the same tick does nothing.
  c.mass = 0;
  c.hunger = 10000;
  c.broodEnergy = 0;
  c.brood = 0;
  const killer = killerId >= 0 ? asCreatureId(killerId) : null;
  rt.events.push({
    type: "creature-died",
    tick,
    x: c.x,
    y: c.y,
    creatureId: c.id,
    speciesId: c.speciesId,
    cause,
    killerId: killer,
  });
  if (c.contender >= 0) {
    const k = world.contenders[c.contender];
    if (k?.alive) {
      k.legacyPoints = legacyOf(k, tick);
      k.alive = false;
      k.fellAtTick = tick;
      k.cause = cause;
      rt.events.push({
        type: "contender-fell",
        tick,
        x: c.x,
        y: c.y,
        contenderIndex: c.contender,
        creatureId: c.id,
        cause,
        killerId: killer,
        legacyPoints: k.legacyPoints,
      });
    }
  }
  if ((world.census.fauna[c.sp] ?? 0) === 0) rt.events.push({ type: "species-extinct", tick, speciesId: c.speciesId });
  return carcass;
}

/** Takes health from a creature and kills it at zero. A poisoned creature that dies of anything but an attack died of the poison. */
export function hurt(world: World, rt: Runtime, c: Creature, amount: number, cause: DeathCause, byId: number): void {
  if (c.health <= 0) return;
  c.health -= amount;
  if (c.health > 0) return;
  const poisoned = c.poisonedUntilTick > world.meta.tick && cause !== "killed";
  die(world, rt, c, poisoned ? "poisoned" : cause, byId);
}

export function isYoung(c: Creature): boolean {
  return c.ageTicks < LIFE.adultAgeTicks;
}

/** Strength after youth and old age are taken into account. */
export function effectiveStrength(world: World, c: Creature): number {
  const life = world.tuning.life;
  if (c.ageTicks < LIFE.adultAgeTicks) return Math.floor((c.strength * life.youngStrengthPercent) / 100);
  if (c.ageTicks * 100 > c.lifespanTicks * life.oldAgePercent)
    return Math.floor((c.strength * life.oldStrengthPercent) / 100);
  return c.strength;
}

/** Sends a creature running along its current heading. */
export function startFlee(c: Creature, tick: number, ticks: number, threatId: number): void {
  c.action = "flee";
  c.goal = GOAL_NONE;
  c.targetId = threatId;
  c.fear = 10000;
  if (tick + ticks > c.fleeUntilTick) c.fleeUntilTick = tick + ticks;
}

/** Stops whatever a creature was doing and has it stand still for a while. */
export function startRest(c: Creature, tick: number, ticks: number): void {
  c.action = "rest";
  c.goal = GOAL_NONE;
  c.targetId = -1;
  c.activity = "idle";
  c.vx = 0;
  c.vy = 0;
  c.busyUntilTick = tick + ticks;
}
