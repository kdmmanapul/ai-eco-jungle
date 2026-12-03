import { LIFE } from "@ecofight/shared";
import { hurt, startFlee, startRest } from "./creatures";
import { cosT, headingOf, sinT, TRIG_SHIFT, UNIT, UNIT_SHIFT } from "./fixed";
import {
  CONTACT_COLONY,
  CONTACT_DRINK,
  CONTACT_FIGHT_END,
  CONTACT_GRAZE,
  CONTACT_ITEM,
  CONTACT_MATE,
  CONTACT_PLANT,
  CONTACT_STRIKE,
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
import { aimAtRefuge, aimAtWater, canDrinkAt, canStand, headAwayFrom } from "./ground";
import { randInt, randRange } from "./prng";
import { creatureById, F_FIG, F_KAPOK, type Runtime, type Spec, T_MUD, T_SWAMP, T_WATER } from "./runtime";
import type { Creature, World } from "./state";

// Stage 5 of the tick: movement. Creatures steer smoothly toward what they decided on; tiles only say what the ground
// allows. When a creature reaches the thing it was after, the contact is noted for the interaction stage to settle.

/** How quickly velocity turns toward what is wanted, out of 256 per tick: brisk when running, gentle otherwise. */
const STEER_FAST = 154;
const STEER_SLOW = 77;
/** Within this of a place counts as there, in fixed-point units. */
const ARRIVE = 64;
const ARRIVE_POINT = 96;
const MATE_RANGE = 205;

function contact(rt: Runtime, slot: number, kind: number): void {
  rt.contactSlot[rt.contactCount] = slot;
  rt.contactKind[rt.contactCount] = kind;
  rt.contactCount++;
}

/** Hazard zones from drops: hornets sting, and smoke and hornets both drive creatures out. */
function zoneEffects(world: World, rt: Runtime, c: Creature): void {
  const drops = world.tuning.drops;
  const tick = world.meta.tick;
  for (const zone of world.zones) {
    const dx = c.x - zone.x;
    const dy = c.y - zone.y;
    const r = zone.radius * UNIT;
    if (dx * dx + dy * dy >= r * r) continue;
    if (zone.kind === "hornets") {
      hurt(world, rt, c, drops.hornetDamage, "killed", -1);
      if (c.health <= 0) return;
    }
    if (c.action !== "flee" && c.goal !== GOAL_HIDE && c.goal !== GOAL_FIGHT_WIN && c.goal !== GOAL_FIGHT_LOSE) {
      headAwayFrom(c, zone.x, zone.y, 57, rt.rngInteractions);
      startFlee(c, tick, drops.zoneFleeTicks, -1);
      c.busyUntilTick = tick;
    }
  }
}

/** Sprint speed for this tick, paid for in energy. A spent creature can only walk. */
function sprint(world: World, rt: Runtime, c: Creature, sp: Spec): number {
  const needs = world.tuning.needs;
  if (c.energy <= needs.spentEnergy) return sp.walk;
  let cost = sp.sprintCost;
  if (rt.heat && !rt.night) cost += Math.floor((cost * world.tuning.weather.heatEnergyPercent) / 100);
  c.energy = c.energy > cost ? c.energy - cost : 0;
  return sp.sprint;
}

/** Moves every living creature one tick. */
export function moveAll(world: World, rt: Runtime): void {
  rt.contactCount = 0;
  const creatures = world.creatures;
  const n = creatures.length;
  for (let slot = 0; slot < n; slot++) {
    const c = creatures[slot];
    if (c === undefined || c.health <= 0) continue;
    moveOne(world, rt, c, slot);
  }
}

function moveOne(world: World, rt: Runtime, c: Creature, slot: number): void {
  const sp = rt.spec[c.sp];
  if (sp === undefined) return;
  const tick = world.meta.tick;
  const tuning = world.tuning;
  const tiles = rt.tiles;
  const flood = world.env.floodLevel;
  const tile = (c.y >> UNIT_SHIFT) * rt.size + (c.x >> UNIT_SHIFT);
  const terrain = tiles.terrain[tile] ?? 0;
  const flooded = flood > 0 && terrain !== T_WATER && (tiles.floodKey[tile] ?? 0) <= flood;
  const inWater = (terrain === T_WATER || flooded) && !sp.flies;

  if (world.zones.length > 0) {
    zoneEffects(world, rt, c);
    if (c.health <= 0) return;
  }
  let wading = false;
  if (flooded && !sp.swims && !sp.flies && c.goal !== GOAL_HIDE) {
    wading = true;
    c.wetTicks++;
    if (c.wetTicks > tuning.flood.drownGraceTicks) {
      hurt(world, rt, c, tuning.flood.drownDamage, "drowned", -1);
      if (c.health <= 0) return;
    }
  } else if (c.wetTicks > 0) c.wetTicks = c.wetTicks > 2 ? c.wetTicks - 2 : 0;

  // Eating, drinking, fighting, hiding: the body holds still until the activity is over.
  if (tick < c.busyUntilTick) {
    c.vx = 0;
    c.vy = 0;
    if (inWater) c.activity = "swim";
    return;
  }
  if (c.goal === GOAL_FIGHT_WIN || c.goal === GOAL_FIGHT_LOSE) {
    contact(rt, slot, CONTACT_FIGHT_END);
    return;
  }
  if (c.goal === GOAL_HIDE) {
    c.goal = GOAL_NONE;
    c.action = "wander";
    c.activity = "idle";
  }

  let speed = 0;
  let wantX = 0;
  let wantY = 0;
  let fast = false;
  // The place being walked to, when there is one. `aimed` is false for movement along a heading.
  let aimed = false;
  let toX = 0;
  let toY = 0;

  const action = c.action;
  if (action === "wander" || action === "flock") {
    if (tick >= c.pauseUntilTick && tick < c.walkUntilTick) {
      speed = Math.floor((sp.walk * tuning.ai.wanderSpeedPercent) / 100);
      wantX = cosT(c.heading);
      wantY = sinT(c.heading);
    }
  } else if (action === "flee") {
    if (tick >= c.fleeUntilTick) {
      c.action = "wander";
      c.goal = GOAL_NONE;
      c.targetId = -1;
    } else {
      // Up a tree, out of reach of anything on foot (but not of an eagle).
      if (sp.climbs && flood === 0) {
        const plant = tiles.flora[tile] ?? 0;
        if (plant === F_KAPOK || plant === F_FIG) {
          c.goal = GOAL_HIDE;
          c.activity = "hide";
          c.busyUntilTick = tick + randRange(rt.rngInteractions, tuning.hunt.hideTicksMin, tuning.hunt.hideTicksMax);
          c.fleeUntilTick = tick;
          c.vx = 0;
          c.vy = 0;
          return;
        }
      }
      fast = true;
      speed = sprint(world, rt, c, sp);
      if (c.goal === GOAL_REFUGE) {
        let dx = c.targetX - c.x;
        let dy = c.targetY - c.y;
        if (dx * dx + dy * dy <= ARRIVE_POINT * ARRIVE_POINT && aimAtRefuge(rt, c)) {
          dx = c.targetX - c.x;
          dy = c.targetY - c.y;
        }
        aimed = true;
        toX = dx;
        toY = dy;
      } else {
        wantX = cosT(c.heading);
        wantY = sinT(c.heading);
      }
    }
  } else if (action === "hunt") {
    const prey = creatureById(world, rt, c.targetId);
    if (prey === null || (prey.goal === GOAL_HIDE && !sp.flies) || c.energy <= tuning.needs.spentEnergy) {
      startRest(c, tick, randRange(rt.rngInteractions, 50, 100));
      return;
    }
    const dx = prey.x - c.x;
    const dy = prey.y - c.y;
    const d2 = dx * dx + dy * dy;
    const giveUp = Math.floor((sp.see * tuning.hunt.giveUpPercent) / 100);
    if (d2 > giveUp * giveUp) {
      startRest(c, tick, 40);
      return;
    }
    if (d2 < tuning.hunt.strikeRange * tuning.hunt.strikeRange) {
      contact(rt, slot, CONTACT_STRIKE);
      return;
    }
    fast = true;
    speed = sprint(world, rt, c, sp);
    aimed = true;
    toX = dx;
    toY = dy;
  } else if (action === "forage" || action === "drink") {
    let reach = ARRIVE;
    switch (c.goal) {
      case GOAL_GRAZE:
        contact(rt, slot, CONTACT_GRAZE);
        return;
      case GOAL_WATER:
        // In a flood the water comes to the drinker: it can drink a little before the ground it would have to flee.
        if (canDrinkAt(rt, flood, tile, tuning.flood.fleeMargin + 2)) {
          contact(rt, slot, CONTACT_DRINK);
          return;
        }
        break;
      case GOAL_PLANT:
        break;
      case GOAL_ITEM:
        reach = tuning.drops.claimRange;
        break;
      case GOAL_COLONY:
        // Insect eaters pick off foragers well away from the nest; a honey thief has to walk right up to it.
        reach = sp.insects ? tuning.colonies.feedRadius * UNIT : UNIT + UNIT / 2;
        break;
      case GOAL_POINT:
      case GOAL_SEARCH:
        reach = ARRIVE_POINT;
        break;
      default:
        c.action = "wander";
        return;
    }
    let dx = c.targetX - c.x;
    let dy = c.targetY - c.y;
    if (dx * dx + dy * dy <= reach * reach) {
      switch (c.goal) {
        case GOAL_WATER:
          // Reached this stretch of the way down to the water; aim at the next.
          aimAtWater(rt, c);
          dx = c.targetX - c.x;
          dy = c.targetY - c.y;
          break;
        case GOAL_PLANT:
          contact(rt, slot, CONTACT_PLANT);
          return;
        case GOAL_ITEM:
          contact(rt, slot, CONTACT_ITEM);
          return;
        case GOAL_COLONY:
          contact(rt, slot, CONTACT_COLONY);
          return;
        default:
          c.action = "wander";
          c.goal = GOAL_NONE;
          return;
      }
    }
    const urgent = c.thirst > 9000 || c.hunger > 9500;
    speed = urgent ? sp.walk + (sp.walk >> 1) : sp.walk;
    aimed = true;
    toX = dx;
    toY = dy;
  } else if (action === "mate") {
    const partner = creatureById(world, rt, c.targetId);
    if (partner === null) {
      c.action = "wander";
      c.mateTargetId = -1;
      return;
    }
    const dx = partner.x - c.x;
    const dy = partner.y - c.y;
    if (dx * dx + dy * dy <= MATE_RANGE * MATE_RANGE) {
      contact(rt, slot, CONTACT_MATE);
      return;
    }
    speed = sp.walk + (sp.walk >> 2);
    aimed = true;
    toX = dx;
    toY = dy;
  }

  if (speed === 0 && c.vx === 0 && c.vy === 0) {
    if (inWater) c.activity = "swim";
    else if (c.goal !== GOAL_SLEEP) c.activity = "idle";
    return;
  }

  if (speed > 0) {
    // Traits, age, wounds and the ground all change the pace. 100 is the species' plain speed.
    let pace = (150 + c.speed) >> 1;
    if (c.ageTicks < LIFE.adultAgeTicks) pace = Math.floor((pace * tuning.life.youngSpeedPercent) / 100);
    else if (c.ageTicks * 100 > c.lifespanTicks * tuning.life.oldAgePercent) {
      pace = Math.floor((pace * tuning.life.oldSpeedPercent) / 100);
    }
    if (c.health < 5000) pace = (pace * 3) >> 2;
    if (wading) pace = Math.floor((pace * tuning.flood.wadeSpeedPercent) / 100);
    if (sp.flies) {
      if ((rt.regionStorm[tiles.region[tile] ?? 0] ?? 0) === 1) {
        pace = Math.floor((pace * tuning.weather.stormFlyPercent) / 100);
      }
    } else if (terrain === T_MUD) pace = (pace * 3) >> 2;
    else if (terrain === T_SWAMP) pace = Math.floor((pace * 4) / 5);
    else if (terrain === T_WATER) pace = sp.maxWater >= 0 ? pace + (pace >> 3) : Math.floor((pace * 7) / 10);
    speed = Math.floor((speed * pace) / 100);
    if (speed < 1) speed = 1;
  }

  let targetVx = 0;
  let targetVy = 0;
  if (speed > 0) {
    if (aimed) {
      const d = Math.sqrt(toX * toX + toY * toY);
      if (d > 0) {
        targetVx = Math.trunc((toX * speed) / d);
        targetVy = Math.trunc((toY * speed) / d);
      }
    } else {
      targetVx = (wantX * speed) >> TRIG_SHIFT;
      targetVy = (wantY * speed) >> TRIG_SHIFT;
    }
  }
  const steer = fast ? STEER_FAST : STEER_SLOW;
  c.vx += ((targetVx - c.vx) * steer) >> 8;
  c.vy += ((targetVy - c.vy) * steer) >> 8;
  if (speed === 0) {
    // The shift above rounds down, which would leave a stopped creature creeping; snap small speeds to rest.
    if (c.vx > -4 && c.vx < 4) c.vx = 0;
    if (c.vy > -4 && c.vy < 4) c.vy = 0;
  }

  if (c.vx !== 0 || c.vy !== 0) {
    const nx = c.x + c.vx;
    const ny = c.y + c.vy;
    if (canStand(rt, sp, nx, ny, flood)) {
      // Climbing a ledge takes a few ticks: a walker steps up only one tick in four.
      const next = (ny >> UNIT_SHIFT) * rt.size + (nx >> UNIT_SHIFT);
      const climbing = next !== tile && !sp.flies && (tiles.elevation[next] ?? 0) > (tiles.elevation[tile] ?? 0);
      if (!climbing || ((tick + c.id) & 3) === 0) {
        c.x = nx;
        c.y = ny;
      }
    } else if (canStand(rt, sp, nx, c.y, flood)) {
      c.x = nx;
      c.vy = (c.vy * STEER_SLOW) >> 8;
      if (!aimed) c.heading = headingOf(c.vx, c.vy);
    } else if (canStand(rt, sp, c.x, ny, flood)) {
      c.y = ny;
      c.vx = (c.vx * STEER_SLOW) >> 8;
      if (!aimed) c.heading = headingOf(c.vx, c.vy);
    } else {
      // Blocked on every side it tried: turn well away, and give up on a place it cannot walk to.
      c.vx = 0;
      c.vy = 0;
      c.heading = (c.heading + 244 + randInt(rt.rngInteractions, 326)) & 1023;
      if (action === "forage" && c.goal !== GOAL_GRAZE) {
        c.action = "wander";
        c.goal = GOAL_NONE;
      } else if (action === "mate") {
        // The mate is somewhere she cannot walk to: give him up and look again in a few hours.
        c.action = "wander";
        c.mateTargetId = -1;
        c.mateUrge = 7000;
      }
    }
    if (aimed && (c.vx !== 0 || c.vy !== 0)) c.heading = headingOf(c.vx, c.vy);
    // The art faces the lower right of the screen; mirror it when heading the other way.
    const side = c.vx - c.vy;
    if (side > 2) c.facing = 0;
    else if (side < -2) c.facing = 1;
  }

  if (inWater) c.activity = "swim";
  else if (c.vx !== 0 || c.vy !== 0) c.activity = fast ? "run" : "walk";
  else if (c.goal !== GOAL_SLEEP) c.activity = "idle";
}
