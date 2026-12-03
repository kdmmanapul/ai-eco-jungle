import { type ItemId, LIFE, TIME } from "@ecofight/shared";
import { startFlee } from "./creatures";
import { cosT, headingOf, sinT, TRIG_SHIFT, UNIT } from "./fixed";
import {
  GOAL_COLONY,
  GOAL_FIGHT_LOSE,
  GOAL_FIGHT_WIN,
  GOAL_GRAZE,
  GOAL_HIDE,
  GOAL_ITEM,
  GOAL_NONE,
  GOAL_PLANT,
  GOAL_POINT,
  GOAL_REFUGE,
  GOAL_SEARCH,
  GOAL_SLEEP,
  GOAL_WATER,
} from "./goals";
import { nearestColony, scanAround } from "./grid";
import {
  aimAtGrass,
  aimAtPlant,
  aimAtRefuge,
  aimAtWater,
  canStand,
  clearPath,
  findPlant,
  headAwayFrom,
  isFlooded,
  tileAt,
  uphillHeading,
} from "./ground";
import { chance, randInt, randRange } from "./prng";
import { creatureById, F_CRIMSON, F_GLOWCAP, type Runtime, type Spec, T_GRASS } from "./runtime";
import type { Colony, Creature, Item, World } from "./state";

// Stages 3 and 4 of the tick: perception and decision (simulation.md sections 4 and 6).
// A creature due a decision looks around through the spatial grid, scores what it could do and takes the best.
// The two stages run back to back for each creature, in id order, so a creature sees what its elders just decided:
// that is how alarm runs through a herd within a tick or two.

// What a creature may settle on. Each maps to one of canon's eight actions and a goal.
const PLAN_WANDER = 0;
const PLAN_FLOCK = 1;
const PLAN_FOLLOW = 2;
const PLAN_SLEEP = 3;
const PLAN_REST = 4;
const PLAN_MATE = 5;
const PLAN_DRINK = 6;
const PLAN_ITEM = 7;
const PLAN_PLANT = 8;
const PLAN_GRAZE = 9;
const PLAN_GRASS = 10;
const PLAN_COLONY = 11;
const PLAN_HUNT = 12;
const PLAN_FLEE = 13;
const PLAN_SEARCH = 14;

/** How far a hungry creature walks in one line before looking again, in fixed-point units. */
const SEARCH_STRIDE = 12 * UNIT;

/** Runs perception and decision for every creature whose turn it is: each decides twice a second, spread across ticks by id. */
export function decideAll(world: World, rt: Runtime): void {
  const tick = world.meta.tick;
  const creatures = world.creatures;
  const n = creatures.length;
  for (let slot = 0; slot < n; slot++) {
    const c = creatures[slot];
    if (c === undefined || (tick + c.id) % TIME.decisionEveryTicks !== 0) continue;
    if (c.health <= 0 || tick < c.busyUntilTick) continue;
    decide(world, rt, c);
  }
}

/** How pressing a need is: `needBaseScore` at its onset, rising with the square of the excess to `needMaxScore` at 100. */
export function needScore(world: World, value: number, onset: number): number {
  if (value <= onset) return 0;
  const ai = world.tuning.ai;
  const excess = Math.floor(((value - onset) * 1000) / (10000 - onset));
  return ai.needBaseScore + Math.floor(((ai.needMaxScore - ai.needBaseScore) * excess * excess) / 1_000_000);
}

export function wantsDrop(world: World, c: Creature, sp: Spec, itemId: ItemId | null): boolean {
  const drops = world.tuning.drops;
  switch (itemId) {
    case "first-aid-kit":
      return c.health < drops.firstAidBelow || c.poisonedUntilTick > world.meta.tick;
    case "water-canteen":
      return c.thirst > drops.canteenAbove;
    case "meat-cache":
      return sp.hunter && c.hunger > drops.foodAbove;
    case "fruit-crate":
      return !sp.hunter && !sp.insects && c.hunger > drops.foodAbove;
    case "camo-paint":
      return c.camoUntilTick <= world.meta.tick;
    default:
      return false;
  }
}

/** The nearest thing lying on the ground that this creature has a use for: a drop it wants, or (for `meat`) a carcass. */
function nearestItem(world: World, rt: Runtime, c: Creature, sp: Spec, radius: number, meat: boolean): Item | null {
  const tick = world.meta.tick;
  let best: Item | null = null;
  let bestD = radius * radius + 1;
  for (const item of world.items) {
    if (item.kind === "carcass") {
      if (!meat || item.energy <= 0) continue;
    } else if (meat || item.landsAtTick > tick || item.portions <= 0 || !wantsDrop(world, c, sp, item.itemId)) {
      continue;
    }
    const dx = item.x - c.x;
    const dy = item.y - c.y;
    const d2 = dx * dx + dy * dy;
    if (d2 >= bestD || !clearPath(rt, sp, c.x, c.y, item.x, item.y, world.env.floodLevel)) continue;
    bestD = d2;
    best = item;
  }
  return best;
}

function startFight(world: World, rt: Runtime, c: Creature, rival: Creature): void {
  const tick = world.meta.tick;
  const until = tick + world.tuning.hunt.fightTicks;
  // The healthier and stronger animal is likelier to win; decided now, shown when the fight's time is up.
  const mine = c.health * (50 + c.strength);
  const theirs = rival.health * (50 + rival.strength);
  const iLose = randInt(rt.rngInteractions, Math.floor((mine + theirs) / 100)) < Math.floor(theirs / 100);
  for (const [a, b, loses] of [
    [c, rival, iLose],
    [rival, c, !iLose],
  ] as const) {
    a.action = "wander";
    a.goal = loses ? GOAL_FIGHT_LOSE : GOAL_FIGHT_WIN;
    a.targetId = b.id;
    a.activity = "fight";
    a.busyUntilTick = until;
    a.vx = 0;
    a.vy = 0;
  }
  c.facing = rival.x - c.x - (rival.y - c.y) > 0 ? 0 : 1;
  rival.facing = c.facing === 0 ? 1 : 0;
  rt.events.push({ type: "fight-started", tick, x: c.x, y: c.y, aId: c.id, bId: rival.id });
}

/** Perception and decision for one creature. */
export function decide(world: World, rt: Runtime, c: Creature): void {
  const sp = rt.spec[c.sp];
  if (sp === undefined) return;
  const tick = world.meta.tick;
  const tuning = world.tuning;
  const ai = tuning.ai;
  const tiles = rt.tiles;
  const flood = world.env.floodLevel;
  const tile = tileAt(rt, c.x, c.y);
  const region = tiles.region[tile] ?? 0;
  const rng = rt.rngDecisions;

  // Up a tree or in a fight: the movement stage ends those when their time is up.
  if (c.goal >= GOAL_HIDE && c.goal <= GOAL_FIGHT_LOSE) return;

  c.fear = c.fear > tuning.needs.fearDecay ? c.fear - tuning.needs.fearDecay : 0;

  // Rising water comes before everything: land animals move off while it is still a few levels away.
  // Once the water has stopped rising they only leave ground that is actually under it, and can live at its edge.
  const floodMargin = world.env.floodPhase === "rising" ? tuning.flood.fleeMargin : 0;
  if (flood > 0 && !sp.swims && !sp.flies && (tiles.floodKey[tile] ?? 0) <= flood + floodMargin) {
    c.fleeUntilTick = 0;
    startFlee(c, tick, 25, -1);
    if (world.env.floodFinale && aimAtRefuge(rt, c)) c.goal = GOAL_REFUGE;
    else c.heading = uphillHeading(rt, c, rng);
    return;
  }

  if (c.action === "flee") {
    if (tick < c.fleeUntilTick) return;
    c.action = "wander";
    c.goal = GOAL_NONE;
    c.targetId = -1;
  }
  // A chase runs until the movement stage ends it; nothing that hunts is itself hunted.
  if (c.action === "hunt") return;

  let asleep = c.goal === GOAL_SLEEP;
  const young = c.ageTicks < LIFE.adultAgeTicks;
  const onset = rt.night ? sp.nightHungerOnset : sp.hungerOnset;
  const hungry = c.hunger > onset;
  // Day animals sleep at night. Night animals doze through the day only while well fed: hungry ones keep watch for prey.
  const sleepTime = sp.nocturnal ? rt.dayRest : rt.night;
  const sleepBelow = (sp.nocturnal ? ai.daySleepMaxHunger : ai.sleepMaxHunger) * 100;
  const wakeAbove = sp.nocturnal ? sleepBelow + 500 : ai.wakeHunger * 100;

  // ---------- perception ----------
  let sight = Math.floor((sp.see * (150 + c.perception) * (rt.regionSee[region] ?? 100)) / 20000);
  if (rt.night && !sp.nocturnal) sight = Math.floor((sight * ai.nightSeePercent) / 100);
  const hunted = (sp.threatMask | (young ? sp.youngThreatMask : 0)) !== 0;
  const threatRange = hunted ? (asleep ? Math.floor((sight * ai.asleepSeePercent) / 100) : sight) : 0;
  // The desperate stop minding a hunter that is merely near: they will drink beside a crocodile, and it may take them.
  const desperate = c.thirst > 9000 || c.hunger > 9500;
  const closeRange = desperate ? 0 : Math.floor(((asleep ? ai.asleepCloseThreat : ai.closeThreat) * UNIT) / 10);
  let preyRange = 0;
  let herdRange = 0;
  let alarmRange = 0;
  let rivalRange = 0;
  let reachPercent = 100;
  if (!asleep) {
    if (sp.herd > 2) alarmRange = Math.floor((ai.alarmRadius * UNIT) / 10);
    if (sp.herd > 1) herdRange = Math.floor((ai.flockRadius * UNIT) / 10);
    if (sp.hunter && hungry && c.energy >= tuning.needs.huntEnergy) {
      // The hungrier the hunter, the further it will go for a meal: from its plain reach at the first pang to `starvingReachPercent` when starving.
      reachPercent = 100 + Math.floor(((c.hunger - onset) * (ai.starvingReachPercent - 100)) / (10000 - onset));
      preyRange = Math.floor((sight * ai.huntReachPercent * reachPercent) / 10000);
    }
    if (sp.fights && !young && chance(rng, ai.rivalFightPermille))
      rivalRange = Math.floor((ai.rivalRadius * UNIT) / 10);
  }
  scanAround(
    world,
    rt,
    c,
    sp,
    asleep,
    threatRange,
    closeRange,
    alarmRange,
    herdRange,
    preyRange,
    rivalRange,
    reachPercent,
  );

  // ---------- danger ----------
  let best = 0;
  let plan = PLAN_WANDER;
  const threat = rt.seenThreat;
  const alarm = rt.seenAlarm;
  if (threat !== null || alarm !== null) {
    // Aggression makes a creature slower to run: at 50 the score is `fleeScore`, at 100 half of it.
    const score = Math.floor((ai.fleeScore * (150 - c.aggression)) / 100);
    if (score > ai.needMaxScore + ai.commitBonus) {
      takeFlight(world, rt, c, threat, alarm);
      return;
    }
    best = score;
    plan = PLAN_FLEE;
  }

  if (asleep) {
    if (sleepTime && c.hunger <= wakeAbove && c.thirst <= ai.wakeThirst * 100 && plan !== PLAN_FLEE) return;
    asleep = false;
    c.goal = GOAL_NONE;
    c.action = "wander";
    c.activity = "idle";
  }

  // ---------- scores, in canon's action order so that ties fall the same way every time ----------
  const commit = ai.commitBonus;
  let planItem: Item | null = null;
  let planTile = -1;
  let planColony: Colony | null = null;
  let planOther: Creature | null = null;

  // forage: a drop it has a use for
  if (rt.landedDrops > 0) {
    const drop = nearestItem(world, rt, c, sp, tuning.drops.noticeRadius * UNIT, false);
    if (drop !== null) {
      const score = ai.dropScore + (c.action === "forage" ? commit : 0);
      if (score > best) {
        best = score;
        plan = PLAN_ITEM;
        planItem = drop;
      }
    }
  }
  // forage: a glowcap, when hurt or poisoned
  if ((c.health < ai.healBelow * 100 || c.poisonedUntilTick > tick) && !sp.flies && ai.healScore > best) {
    const bloom = (world.env.sporeUntilTick[region] ?? 0) > tick;
    const found = findPlant(rt, c, sp, 1 << F_GLOWCAP, bloom ? ai.glowcapReachBloom : ai.glowcapReach, flood);
    if (found >= 0) {
      best = ai.healScore;
      plan = PLAN_PLANT;
      planTile = found;
    }
  }
  // forage: food that does not run away
  const eating = c.action === "forage" && c.goal === GOAL_ITEM && c.hunger > 500;
  if (hungry || eating) {
    const score =
      (hungry ? needScore(world, c.hunger, onset) : ai.needBaseScore) + (c.action === "forage" ? commit : 0);
    if (score > best) {
      // Nothing to eat in reach means setting off to look for it, unless it is this species' time to sleep and hunger can wait.
      const before = plan;
      if (sp.hunter) {
        let carcass: Item | null = null;
        if (eating) carcass = rt.itemById.get(c.targetId) ?? null;
        // Jaguars and crocodiles scavenge as a habit, the young of every hunter eat from their mother's kills, and any hunter will when it is starving.
        if ((carcass === null || carcass.energy <= 0) && (sp.scavenges || young || c.hunger > 8000)) {
          carcass = nearestItem(world, rt, c, sp, sight, true);
        }
        if (carcass !== null && carcass.energy > 0) {
          best = score;
          plan = PLAN_ITEM;
          planItem = carcass;
        }
      } else if (sp.grazes && (tiles.terrain[tile] ?? 0) === T_GRASS && (tiles.grass[tile] ?? 0) > 0) {
        if (!isFlooded(rt, flood, tile)) {
          best = score;
          plan = PLAN_GRAZE;
        }
      } else if (sp.insects) {
        const colony = nearestColony(world, rt, c.x, c.y, tuning.colonies.senseRadius * UNIT);
        if (colony !== null) {
          best = score;
          plan = PLAN_COLONY;
          planColony = colony;
        }
      } else {
        let found = -1;
        // A plant it is already walking to is kept while it still has food.
        if (c.action === "forage" && c.goal === GOAL_PLANT) {
          const going = tileAt(rt, c.targetX, c.targetY);
          if ((tiles.floraFood[going] ?? 0) > 0 && ((sp.menuMask >> (tiles.flora[going] ?? 0)) & 1) === 1)
            found = going;
        }
        if (found < 0 && !sp.flies) {
          // Crimson caps are toxic but look tempting, more so to the unobservant and during a spore bloom.
          const bloom = (world.env.sporeUntilTick[region] ?? 0) > tick;
          const tempt = bloom ? ai.crimsonTemptBloomPermille : ai.crimsonTemptPermille;
          if (chance(rng, Math.floor((tempt * (100 - c.perception)) / 50))) {
            found = findPlant(rt, c, sp, 1 << F_CRIMSON, 3, flood);
          }
        }
        if (found < 0) {
          const reach = c.hunger > ai.hungryPoints * 100 ? ai.plantReachHungry : ai.plantReach;
          found = findPlant(rt, c, sp, sp.menuMask, reach, flood);
        }
        if (found >= 0) {
          best = score;
          plan = PLAN_PLANT;
          planTile = found;
        } else if (sp.grazes && aimAtGrass(rt, c, flood)) {
          best = score;
          plan = PLAN_GRASS;
        } else if (sp.sideInsects && c.hunger > ai.hungryPoints * 100) {
          // Honey and ants are a last resort, and only from a nest it can walk up to.
          const colony = nearestColony(world, rt, c.x, c.y, 10 * UNIT);
          if (colony !== null && clearPath(rt, sp, c.x, c.y, colony.x, colony.y, flood)) {
            best = score;
            plan = PLAN_COLONY;
            planColony = colony;
          }
        }
      }
      // An ambusher lies in wait where it is, and only goes looking when it is close to starving.
      const waits = sp.ambush && c.hunger < ai.ambusherSearchPoints * 100;
      // Food already in sight (a meat cache, a fruit crate) is not walked away from.
      const inSight = plan === PLAN_ITEM && planItem !== null && planItem.energy > 0;
      if (plan === before && !inSight && hungry && !waits && !(sleepTime && c.hunger < sleepBelow)) {
        best = score;
        plan = PLAN_SEARCH;
      }
    }
  }
  // hunt: aggression tilts the score up. Meat already lying there is taken first.
  if (rt.seenPrey !== null && hungry && (plan !== PLAN_ITEM || planItem === null || planItem.kind !== "carcass")) {
    const score = needScore(world, c.hunger, onset) + c.aggression;
    if (score > best) {
      best = score;
      plan = PLAN_HUNT;
      planOther = rt.seenPrey;
    }
  }
  // drink
  if (c.thirst > sp.thirstOnset) {
    const urgency = Math.floor((needScore(world, c.thirst, sp.thirstOnset) * ai.thirstWeightPercent) / 100);
    const score = urgency + (c.action === "drink" ? commit : 0);
    if (score > best) {
      best = score;
      plan = PLAN_DRINK;
    }
  }
  // rest: spent after a sprint, or the hours this species sleeps
  const resting = c.action === "rest" && c.goal === GOAL_NONE;
  if (c.energy < tuning.needs.spentEnergy || (resting && c.energy < tuning.needs.restedEnergy)) {
    const score = ai.restScore + (resting ? commit : 0);
    if (score > best) {
      best = score;
      plan = PLAN_REST;
    }
  }
  if (
    sleepTime &&
    c.hunger < sleepBelow &&
    c.thirst < ai.sleepMaxThirst * 100 &&
    world.env.floodPhase === "none" &&
    ai.sleepOnsetScore > best
  ) {
    best = ai.sleepOnsetScore;
    plan = PLAN_SLEEP;
  }
  // mate
  if (c.mateTargetId >= 0) {
    const partner = creatureById(world, rt, c.mateTargetId);
    if (partner === null) c.mateTargetId = -1;
    else {
      const score = ai.mateScore + (c.action === "mate" ? commit : 0);
      if (score > best) {
        best = score;
        plan = PLAN_MATE;
        planOther = partner;
      }
    }
  }
  // flock: the young stay with their mother, the rest drift toward the herd
  if (young && c.parentId >= 0) {
    const parent = creatureById(world, rt, c.parentId);
    if (parent === null) c.parentId = -1;
    else {
      const dx = parent.x - c.x;
      const dy = parent.y - c.y;
      const far = (ai.followFar * UNIT) / 10;
      if (dx * dx + dy * dy > far * far && ai.followScore > best) {
        best = ai.followScore;
        plan = PLAN_FOLLOW;
        planOther = parent;
      }
    }
  }
  const herdMate = rt.seenHerdMate;
  if (herdMate !== null && ai.flockScore > best && randInt(rng, 2) === 0) {
    const far = (ai.flockFar * UNIT) / 10;
    const near = (ai.flockNear * UNIT) / 10;
    if (rt.seenHerdDist > far * far || rt.seenHerdDist < near * near) {
      best = ai.flockScore;
      plan = PLAN_FLOCK;
      planOther = herdMate;
    }
  }
  if (ai.wanderScore > best) {
    best = ai.wanderScore;
    plan = PLAN_WANDER;
  }

  // Rivals square up now and then, when neither has anything more pressing to do.
  if (rt.seenRival !== null && plan <= PLAN_REST) {
    startFight(world, rt, c, rt.seenRival);
    return;
  }

  // ---------- act on it ----------
  switch (plan) {
    case PLAN_FLEE:
      takeFlight(world, rt, c, threat, alarm);
      return;
    case PLAN_HUNT:
      if (planOther !== null) {
        c.action = "hunt";
        c.goal = GOAL_NONE;
        c.targetId = planOther.id;
        rt.events.push({ type: "hunt-started", tick, x: c.x, y: c.y, hunterId: c.id, preyId: planOther.id });
      }
      return;
    case PLAN_ITEM:
      if (planItem !== null) {
        c.action = "forage";
        c.goal = GOAL_ITEM;
        c.targetId = planItem.id;
        c.targetX = planItem.x;
        c.targetY = planItem.y;
      }
      return;
    case PLAN_PLANT:
      c.action = "forage";
      c.goal = GOAL_PLANT;
      c.targetId = -1;
      aimAtPlant(rt, c, world.meta.seed, planTile);
      return;
    case PLAN_GRAZE:
      c.action = "forage";
      c.goal = GOAL_GRAZE;
      c.targetId = -1;
      c.targetX = c.x;
      c.targetY = c.y;
      return;
    case PLAN_GRASS:
      c.action = "forage";
      c.goal = GOAL_POINT;
      c.targetId = -1;
      return;
    case PLAN_SEARCH:
      // Strike out in a straight line and keep to it until something turns up.
      if (c.action !== "forage" || c.goal !== GOAL_SEARCH) startSearch(world, rt, c, sp);
      return;
    case PLAN_COLONY:
      if (planColony !== null) {
        c.action = "forage";
        c.goal = GOAL_COLONY;
        c.targetId = planColony.id;
        c.targetX = planColony.x;
        c.targetY = planColony.y;
      }
      return;
    case PLAN_DRINK:
      c.action = "drink";
      c.goal = GOAL_WATER;
      c.targetId = -1;
      aimAtWater(rt, c);
      return;
    case PLAN_REST:
      c.action = "rest";
      c.goal = GOAL_NONE;
      c.targetId = -1;
      c.activity = "idle";
      return;
    case PLAN_SLEEP:
      c.action = "rest";
      c.goal = GOAL_SLEEP;
      c.targetId = -1;
      c.activity = "sleep";
      c.vx = 0;
      c.vy = 0;
      return;
    case PLAN_MATE:
      if (planOther !== null) {
        c.action = "mate";
        c.goal = GOAL_NONE;
        c.targetId = planOther.id;
      }
      return;
    case PLAN_FOLLOW:
      if (planOther !== null) {
        c.action = "flock";
        c.goal = GOAL_NONE;
        c.targetId = planOther.id;
        c.heading = (headingOf(planOther.x - c.x, planOther.y - c.y) + randInt(rng, 53) - 26) & 1023;
        // No dawdling: it walks until it has caught up.
        c.pauseUntilTick = 0;
        if (c.walkUntilTick < tick + 10) c.walkUntilTick = tick + 10;
      }
      return;
    case PLAN_FLOCK:
      if (planOther !== null) {
        c.action = "flock";
        c.goal = GOAL_NONE;
        c.targetId = planOther.id;
        const far = (ai.flockFar * UNIT) / 10;
        if (rt.seenHerdDist > far * far) {
          c.heading = (headingOf(planOther.x - c.x, planOther.y - c.y) + randInt(rng, 105) - 52) & 1023;
        } else c.heading = headingOf(c.x - planOther.x, c.y - planOther.y);
        pace(world, rt, c);
      }
      return;
    default:
      c.action = "wander";
      c.goal = GOAL_NONE;
      c.targetId = -1;
      c.heading = (c.heading + randInt(rng, ai.wanderTurn * 2 + 1) - ai.wanderTurn) & 1023;
      pace(world, rt, c);
  }
}

/**
 * Picks a line to walk while looking for food: roughly the way it already faces, or failing that the first of a few
 * other headings whose far end it can stand on and reach. Animals tied to the water take shorter strides along it.
 */
function startSearch(world: World, rt: Runtime, c: Creature, sp: Spec): void {
  const rng = rt.rngDecisions;
  const flood = world.env.floodLevel;
  // On flooded ground there is nothing to find: swimmers and fliers make for the land that is still dry.
  if (flood > 0 && isFlooded(rt, flood, tileAt(rt, c.x, c.y)) && aimAtRefuge(rt, c)) {
    c.action = "forage";
    c.goal = GOAL_SEARCH;
    c.targetId = -1;
    return;
  }
  const stride = sp.maxWater >= 0 ? SEARCH_STRIDE >> 1 : SEARCH_STRIDE;
  const first = (c.heading + randInt(rng, 121) - 60) & 1023;
  for (let k = 0; k < 6; k++) {
    // 0, then alternately further to either side, ending straight behind.
    const turn = k === 0 ? 0 : (k & 1) === 1 ? ((k + 1) >> 1) * 170 : -(k >> 1) * 170;
    const heading = (first + turn) & 1023;
    const x = c.x + ((cosT(heading) * stride) >> TRIG_SHIFT);
    const y = c.y + ((sinT(heading) * stride) >> TRIG_SHIFT);
    if (x < 2 * UNIT || y < 2 * UNIT || x > rt.maxCoord - 2 * UNIT || y > rt.maxCoord - 2 * UNIT) continue;
    if (!canStand(rt, sp, x, y, flood) || !clearPath(rt, sp, c.x, c.y, x, y, flood)) continue;
    c.action = "forage";
    c.goal = GOAL_SEARCH;
    c.targetId = -1;
    c.heading = heading;
    c.targetX = x;
    c.targetY = y;
    return;
  }
  // Hemmed in on every side it tried: amble about instead, and try again at the next decision.
  c.action = "wander";
  c.goal = GOAL_NONE;
  c.targetId = -1;
  c.heading = (c.heading + randInt(rng, 1024)) & 1023;
  pace(world, rt, c);
}

/** Walk a while, pause a while. */
function pace(world: World, rt: Runtime, c: Creature): void {
  const ai = world.tuning.ai;
  const tick = world.meta.tick;
  if (tick < c.walkUntilTick) return;
  c.pauseUntilTick = tick + ai.wanderPauseTicks;
  c.walkUntilTick = c.pauseUntilTick + randRange(rt.rngDecisions, ai.wanderWalkMinTicks, ai.wanderWalkMaxTicks);
}

function takeFlight(world: World, rt: Runtime, c: Creature, threat: Creature | null, alarm: Creature | null): void {
  const ai = world.tuning.ai;
  const tick = world.meta.tick;
  const rng = rt.rngDecisions;
  if (threat !== null) {
    headAwayFrom(c, threat.x, threat.y, 57, rng);
    startFlee(c, tick, randRange(rng, ai.fleeTicksMin, ai.fleeTicksMax), threat.id);
  } else if (alarm !== null) {
    // Alarm spreads through the herd: if a neighbor bolts, bolt the same way, for a little less long.
    c.heading = (alarm.heading + randInt(rng, 81) - 40) & 1023;
    const left = alarm.fleeUntilTick - tick - 5;
    startFlee(c, tick, Math.max(left, 5), alarm.targetId);
    c.fear = 8000;
  }
}
