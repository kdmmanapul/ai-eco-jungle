import { hurt, startFlee, startRest } from "./creatures";
import { UNIT } from "./fixed";
import { GOAL_FIGHT_LOSE, GOAL_FIGHT_WIN, GOAL_HIDE } from "./goals";
import { forEachNear } from "./grid";
import { headAwayFrom } from "./ground";
import { randRange } from "./prng";
import type { Runtime } from "./runtime";
import type { World } from "./state";

// Things that send a whole neighborhood running: smoke, lightning. Rare, so these may use closures.

/** Every creature within `radiusTiles` of a point bolts away from it for about `ticks` ticks. */
export function scare(world: World, rt: Runtime, x: number, y: number, radiusTiles: number, ticks: number): void {
  const tick = world.meta.tick;
  const rng = rt.rngInteractions;
  forEachNear(world, rt, x, y, radiusTiles * UNIT, (c) => {
    if (c.goal === GOAL_HIDE || c.goal === GOAL_FIGHT_WIN || c.goal === GOAL_FIGHT_LOSE) return;
    headAwayFrom(c, x, y, 50, rng);
    startFlee(c, tick, Math.floor((ticks * randRange(rng, 70, 120)) / 100), -1);
    c.busyUntilTick = tick;
  });
}

/** Hunters within `radiusTiles` of a point lose the scent and stand down. */
export function cancelHunts(world: World, rt: Runtime, x: number, y: number, radiusTiles: number): void {
  const tick = world.meta.tick;
  forEachNear(world, rt, x, y, radiusTiles * UNIT, (c) => {
    if (c.action === "hunt") startRest(c, tick, 60);
  });
}

/** A lightning strike: whatever stands right under it is hurt, and everything around it scatters. */
export function lightningStrike(world: World, rt: Runtime, x: number, y: number): void {
  const weather = world.tuning.weather;
  forEachNear(world, rt, x, y, UNIT + UNIT / 2, (c) => {
    hurt(world, rt, c, weather.boltDamage, "killed", -1);
  });
  scare(world, rt, x, y, weather.boltScareRadius, weather.boltScareTicks);
  rt.events.push({ type: "lightning", tick: world.meta.tick, x, y });
}
