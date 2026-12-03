import { asCreatureId, TIME } from "@ecofight/shared";
import { countMeal, die, effectiveStrength, feed, hurt, isYoung, startFlee, startRest } from "./creatures";
import { wantsDrop } from "./decide";
import { clamp } from "./fixed";
import { regrowDelay, reseedNear } from "./flora";
import {
  CONTACT_COLONY,
  CONTACT_DRINK,
  CONTACT_FIGHT_END,
  CONTACT_GRAZE,
  CONTACT_ITEM,
  CONTACT_MATE,
  CONTACT_PLANT,
  CONTACT_STRIKE,
  FEMALE,
  GOAL_FIGHT_LOSE,
  GOAL_ITEM,
  GOAL_NONE,
  GOAL_SLEEP,
} from "./goals";
import { colonyCore } from "./grid";
import { headAwayFrom, isFlooded, tileAt } from "./ground";
import { randInt, randRange } from "./prng";
import { creatureById, F_CRIMSON, F_GLOWCAP, type Runtime, type Spec, T_GRASS } from "./runtime";
import type { Creature, Item, World } from "./state";

// Stage 6 of the tick: interactions. The movement stage noted every creature that reached what it was after;
// here each contact is settled, in id order: a strike, a meal, a drink, a claim, a mating, the end of a fight.

/** Stops what a creature was doing and leaves it free to decide afresh. */
function release(c: Creature): void {
  c.action = "wander";
  c.goal = GOAL_NONE;
  c.targetId = -1;
}

function hold(c: Creature, tick: number, ticks: number, activity: Creature["activity"]): void {
  c.activity = activity;
  c.busyUntilTick = tick + ticks;
  c.vx = 0;
  c.vy = 0;
}

/** Startles a creature into running from a point, whatever it was doing (asleep, eating, drinking). */
function bolt(rt: Runtime, c: Creature, fromX: number, fromY: number, tick: number, ticks: number, byId: number): void {
  headAwayFrom(c, fromX, fromY, 57, rt.rngInteractions);
  startFlee(c, tick, ticks, byId);
  c.busyUntilTick = tick;
}

/** The hunter has reached its prey: a kill, a wound, a miss, or prey that kicks back (game design, section 3). */
export function strike(world: World, rt: Runtime, c: Creature): void {
  const tick = world.meta.tick;
  const hunt = world.tuning.hunt;
  const prey = creatureById(world, rt, c.targetId);
  const preySpec = prey === null ? undefined : rt.spec[prey.sp];
  if (prey === null || preySpec === undefined) {
    startRest(c, tick, 20);
    return;
  }
  const unaware = prey.goal === GOAL_SLEEP || tick < prey.busyUntilTick;
  const mine = effectiveStrength(world, c);
  const theirs = effectiveStrength(world, prey);
  const rng = rt.rngInteractions;
  c.facing = prey.x - c.x - (prey.y - c.y) > 0 ? 0 : 1;
  const at = { tick, x: prey.x, y: prey.y, hunterId: c.id, preyId: prey.id };

  // Strong, bold prey that sees it coming may throw the hunter off and hurt it.
  if (preySpec.repelPermille > 0 && !unaware && !isYoung(prey)) {
    const repel = clamp(preySpec.repelPermille + (theirs - mine) * 2 + (prey.aggression - 50) * 2, 0, 600);
    if (randInt(rng, 1000) < repel) {
      rt.events.push({ type: "hunt-repelled", ...at });
      hurt(world, rt, c, hunt.repelDamage, "killed", prey.id);
      if (c.health > 0) startRest(c, tick, hunt.restAfterRepelTicks);
      bolt(rt, prey, c.x, c.y, tick, hunt.fleeAfterMissTicks, c.id);
      return;
    }
  }
  const kill = clamp(
    hunt.killPermille +
      (mine - theirs) * hunt.strengthPermille +
      (unaware ? hunt.surprisePermille : 0) -
      (isYoung(c) ? hunt.youngHunterPermille : 0),
    100,
    950,
  );
  const roll = randInt(rng, 1000);
  let carcass: Item | null = null;
  if (roll < kill) {
    rt.events.push({ type: "hunt-success", ...at });
    carcass = die(world, rt, prey, "killed", c.id);
  } else if (roll < kill + hunt.woundPermille) {
    rt.events.push({ type: "hunt-wounded", ...at });
    const before = world.items.length;
    hurt(world, rt, prey, hunt.woundDamage, "killed", c.id);
    // A wound that kills leaves the carcass as the newest item.
    if (prey.health <= 0) carcass = world.items[before] ?? null;
    else bolt(rt, prey, c.x, c.y, tick, hunt.fleeAfterWoundTicks, c.id);
  } else {
    rt.events.push({ type: "hunt-missed", ...at });
    bolt(rt, prey, c.x, c.y, tick, hunt.fleeAfterMissTicks, c.id);
  }
  if (carcass === null) {
    startRest(c, tick, hunt.restAfterMissTicks);
    return;
  }
  c.kills++;
  c.action = "forage";
  c.goal = GOAL_ITEM;
  c.targetId = carcass.id;
  c.targetX = carcass.x;
  c.targetY = carcass.y;
  hold(c, tick, hunt.strikeTicks, "strike");
}

function eatPlant(world: World, rt: Runtime, c: Creature, sp: Spec): void {
  const tick = world.meta.tick;
  const tiles = rt.tiles;
  const tile = tileAt(rt, c.targetX, c.targetY);
  const plant = tiles.flora[tile] ?? 0;
  const food = tiles.floraFood[tile] ?? 0;
  const spec = rt.floraSpec[plant];
  if (plant === 0 || food === 0 || spec === undefined || isFlooded(rt, world.env.floodLevel, tile)) {
    release(c);
    return;
  }
  tiles.floraFood[tile] = food - 1;
  // A fig tree's crop comes back all at once, a while after the last fruit is gone; other plants start regrowing at the first bite.
  if (spec.cycle ? food === 1 : (tiles.floraRegrowTick[tile] ?? 0) <= tick) {
    tiles.floraRegrowTick[tile] = tick + regrowDelay(world, rt, tile, plant);
  }
  if (food === 1) {
    const fertility = (tiles.fertility[tile] ?? 0) - world.tuning.soil.fertilityBareCost;
    tiles.fertility[tile] = Math.max(fertility, 0);
  }
  feed(world, c, spec.foodEnergy);
  if (plant === F_GLOWCAP) {
    const healed = c.health + world.tuning.needs.glowcapHeal;
    c.health = Math.min(healed, 10000);
    c.poisonedUntilTick = 0;
    rt.events.push({ type: "creature-healed", tick, x: c.x, y: c.y, creatureId: c.id });
  } else if (plant === F_CRIMSON) {
    c.poisonedUntilTick = tick + Math.round(world.tuning.needs.poisonHours * TIME.ticksPerHour);
    rt.events.push({ type: "creature-poisoned", tick, x: c.x, y: c.y, creatureId: c.id });
  } else {
    countMeal(world, c);
    if (sp.flies) reseedNear(world, rt, tile);
  }
  hold(c, tick, world.tuning.hunt.eatTicks, "eat");
}

function graze(world: World, rt: Runtime, c: Creature): void {
  const tiles = rt.tiles;
  const tile = tileAt(rt, c.x, c.y);
  const cover = tiles.grass[tile] ?? 0;
  if ((tiles.terrain[tile] ?? 0) !== T_GRASS || cover === 0 || isFlooded(rt, world.env.floodLevel, tile)) {
    release(c);
    return;
  }
  tiles.grass[tile] = cover - 1;
  feed(world, c, world.tuning.soil.grassEnergy);
  countMeal(world, c);
  hold(c, world.meta.tick, world.tuning.hunt.eatTicks, "eat");
}

function claimDrop(world: World, rt: Runtime, c: Creature, sp: Spec, item: Item): void {
  const tick = world.meta.tick;
  const drops = world.tuning.drops;
  if (item.portions <= 0 || item.itemId === null || !wantsDrop(world, c, sp, item.itemId)) {
    release(c);
    return;
  }
  let activity: Creature["activity"] = "idle";
  switch (item.itemId) {
    case "first-aid-kit": {
      const healed = c.health + drops.firstAidHeal;
      c.health = Math.min(healed, 10000);
      c.poisonedUntilTick = 0;
      rt.events.push({ type: "creature-healed", tick, x: c.x, y: c.y, creatureId: c.id });
      break;
    }
    case "water-canteen":
      c.thirst = 0;
      activity = "drink";
      break;
    case "meat-cache":
    case "fruit-crate": {
      const portion = Math.floor(item.energy / item.portions);
      item.energy -= portion;
      feed(world, c, portion);
      countMeal(world, c);
      activity = "eat";
      break;
    }
    case "camo-paint":
      c.camoUntilTick = tick + Math.round(drops.camoHours * TIME.ticksPerHour);
      break;
    default:
      release(c);
      return;
  }
  item.portions--;
  if (item.portions === 0) rt.itemsDirty = true;
  rt.events.push({
    type: "drop-claimed",
    tick,
    x: item.x,
    y: item.y,
    itemEntityId: item.id,
    itemId: item.itemId,
    creatureId: c.id,
  });
  release(c);
  hold(c, tick, world.tuning.hunt.drinkTicks, activity);
}

function reachItem(world: World, rt: Runtime, c: Creature, sp: Spec): void {
  const tick = world.meta.tick;
  const item = rt.itemById.get(c.targetId);
  if (item === undefined || item.landsAtTick > tick) {
    release(c);
    return;
  }
  if (item.kind !== "carcass") {
    claimDrop(world, rt, c, sp, item);
    return;
  }
  // A hunter eats what its belly has room for, a bite at a time, and leaves the rest for whoever comes next.
  const hunt = world.tuning.hunt;
  let bite = hunt.meatBite;
  if (bite > c.hunger) bite = c.hunger;
  if (bite > item.energy) bite = item.energy;
  if (bite < 100) {
    release(c);
    return;
  }
  item.energy -= bite;
  item.portions = Math.ceil(item.energy / hunt.meatBite);
  c.hunger -= bite;
  countMeal(world, c);
  if (item.energy === 0) rt.itemsDirty = true;
  hold(c, tick, hunt.biteTicks, "eat");
}

function eatInsects(world: World, rt: Runtime, c: Creature, sp: Spec): void {
  const colonies = world.tuning.colonies;
  const colony = rt.colonyById.get(c.targetId);
  if (colony === undefined) {
    release(c);
    return;
  }
  let take = colony.population - colonyCore(world, colony);
  if (take > colonies.biteInsects) take = colonies.biteInsects;
  const room = Math.ceil(c.hunger / colonies.insectEnergy);
  if (take > room) take = room;
  if (take <= 0) {
    release(c);
    return;
  }
  colony.population -= take;
  feed(world, c, take * colonies.insectEnergy);
  countMeal(world, c);
  release(c);
  hold(c, world.meta.tick, world.tuning.hunt.insectTicks, "eat");
  // A honey thief disturbs the swarm, and the swarm stings.
  if (colony.speciesId === "bee-swarm" && !sp.insects) hurt(world, rt, c, colonies.stingDamage, "killed", -1);
}

function mate(world: World, rt: Runtime, c: Creature, sp: Spec): void {
  const tick = world.meta.tick;
  const partner = creatureById(world, rt, c.targetId);
  release(c);
  c.mateTargetId = -1;
  if (partner === null || partner.sp !== c.sp || partner.sex === c.sex) return;
  const female = c.sex === FEMALE ? c : partner;
  const male = c.sex === FEMALE ? partner : c;
  if (female.brood > 0 || isYoung(female) || isYoung(male)) return;
  // The litter is cut to the room the jungle has left for the species, counting young already on the way.
  const room = sp.capCount - (world.census.fauna[c.sp] ?? 0) - (world.census.unborn[c.sp] ?? 0);
  female.mateUrge = 0;
  if (room <= 0) return;
  const litter = randRange(rt.rngLife, sp.litterMin, sp.litterMax);
  female.brood = Math.min(litter, room);
  world.census.unborn[c.sp] = (world.census.unborn[c.sp] ?? 0) + female.brood;
  female.broodEnergy = 0;
  female.sireId = male.id;
  female.mateUrge = 0;
  male.mateUrge = 0;
  const ticks = world.tuning.life.mateTicks;
  if (tick >= female.busyUntilTick) hold(female, tick, ticks, "idle");
  if (tick >= male.busyUntilTick && male.action !== "flee" && male.action !== "hunt") hold(male, tick, ticks, "idle");
}

function endFight(world: World, rt: Runtime, c: Creature): void {
  const tick = world.meta.tick;
  const rivalId = c.targetId;
  const lost = c.goal === GOAL_FIGHT_LOSE;
  release(c);
  c.activity = "idle";
  if (!lost) {
    startRest(c, tick, 30);
    return;
  }
  rt.events.push({
    type: "fight-ended",
    tick,
    x: c.x,
    y: c.y,
    winnerId: asCreatureId(rivalId),
    loserId: c.id,
  });
  hurt(world, rt, c, world.tuning.hunt.fightDamage, "killed", rivalId);
  const rival = creatureById(world, rt, rivalId);
  if (c.health > 0 && rival !== null)
    bolt(rt, c, rival.x, rival.y, tick, world.tuning.hunt.fleeAfterWoundTicks, rivalId);
}

/** Settles every contact the movement stage found, in the order it found them (ascending id). */
export function resolveContacts(world: World, rt: Runtime): void {
  const tick = world.meta.tick;
  for (let i = 0; i < rt.contactCount; i++) {
    const c = world.creatures[rt.contactSlot[i] ?? -1];
    if (c === undefined || c.health <= 0) continue;
    const sp = rt.spec[c.sp];
    if (sp === undefined) continue;
    // Something earlier in this stage (a strike, a sting) may have sent it running or frozen it.
    const kind = rt.contactKind[i] ?? 0;
    if (kind !== CONTACT_FIGHT_END && (c.action === "flee" || tick < c.busyUntilTick)) continue;
    switch (kind) {
      case CONTACT_STRIKE:
        strike(world, rt, c);
        break;
      case CONTACT_PLANT:
        eatPlant(world, rt, c, sp);
        break;
      case CONTACT_GRAZE:
        graze(world, rt, c);
        break;
      case CONTACT_ITEM:
        reachItem(world, rt, c, sp);
        break;
      case CONTACT_DRINK:
        c.thirst = 0;
        release(c);
        hold(c, tick, world.tuning.hunt.drinkTicks, "drink");
        break;
      case CONTACT_COLONY:
        eatInsects(world, rt, c, sp);
        break;
      case CONTACT_MATE:
        mate(world, rt, c, sp);
        break;
      case CONTACT_FIGHT_END:
        endFight(world, rt, c);
        break;
      default:
        break;
    }
  }
}
