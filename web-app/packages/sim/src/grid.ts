import { LIFE } from "@ecofight/shared";
import { effectiveStrength } from "./creatures";
import { GOAL_HIDE, GOAL_SLEEP, MALE } from "./goals";
import { canStand, clearPath } from "./ground";
import { CELL_SHIFT, COLONY_CELL_SHIFT, type Runtime, type Spec } from "./runtime";
import type { Colony, Creature, World } from "./state";

// The spatial grid (simulation.md section 5): creatures are sorted into 8-tile cells once per tick, and every
// "who is near me?" question visits only the cells its radius touches. Cells hold creature slots in ascending
// order, which is ascending id, so ties resolve the same way on every run.

/** Sorts every creature into its cell. Runs once per tick, before decisions. */
export function rebuildGrid(world: World, rt: Runtime): void {
  const creatures = world.creatures;
  const n = creatures.length;
  const width = rt.gridWidth;
  const cells = width * width;
  const start = rt.cellStart;
  const cellOf = rt.cellOf;
  const items = rt.cellItems;
  start.fill(0);
  for (let slot = 0; slot < n; slot++) {
    const c = creatures[slot];
    if (c === undefined) continue;
    const cell = (c.y >> CELL_SHIFT) * width + (c.x >> CELL_SHIFT);
    cellOf[slot] = cell;
    start[cell] = (start[cell] ?? 0) + 1;
  }
  // Turn the counts into the end of each cell's run, then fill backwards so each run ends up in ascending slot order.
  let sum = 0;
  for (let cell = 0; cell < cells; cell++) {
    sum += start[cell] ?? 0;
    start[cell] = sum;
  }
  start[cells] = n;
  for (let slot = n - 1; slot >= 0; slot--) {
    const cell = cellOf[slot] ?? 0;
    const at = (start[cell] ?? 0) - 1;
    start[cell] = at;
    items[at] = slot;
  }
}

/** Stealth after camo paint, 0 to 100. */
export function stealthOf(world: World, c: Creature): number {
  if (c.camoUntilTick <= world.meta.tick) return c.stealth;
  const boosted = Math.floor((c.stealth * world.tuning.drops.camoStealthPercent) / 100);
  return Math.min(boosted, 100);
}

/**
 * One pass over the creatures near `c`, answering everything a decision needs: the nearest threat, a herd mate that
 * is bolting, the nearest of its own kind, the nearest prey worth going for, and a rival to square up to.
 * A range of 0 skips that question. Results are left in the runtime's `seen` fields.
 */
export function scanAround(
  world: World,
  rt: Runtime,
  c: Creature,
  sp: Spec,
  asleep: boolean,
  threatRange: number,
  closeRange: number,
  alarmRange: number,
  herdRange: number,
  preyRange: number,
  rivalRange: number,
  reachPercent: number,
): void {
  rt.seenThreat = null;
  rt.seenAlarm = null;
  rt.seenHerdMate = null;
  rt.seenPrey = null;
  rt.seenRival = null;
  let radius = threatRange;
  if (alarmRange > radius) radius = alarmRange;
  if (herdRange > radius) radius = herdRange;
  if (preyRange > radius) radius = preyRange;
  if (rivalRange > radius) radius = rivalRange;
  if (radius <= 0) return;

  const tick = world.meta.tick;
  const ai = world.tuning.ai;
  const creatures = world.creatures;
  const width = rt.gridWidth;
  const start = rt.cellStart;
  const items = rt.cellItems;
  const young = c.ageTicks < LIFE.adultAgeTicks;
  const x = c.x;
  const y = c.y;
  let cx0 = (x - radius) >> CELL_SHIFT;
  let cx1 = (x + radius) >> CELL_SHIFT;
  let cy0 = (y - radius) >> CELL_SHIFT;
  let cy1 = (y + radius) >> CELL_SHIFT;
  if (cx0 < 0) cx0 = 0;
  if (cy0 < 0) cy0 = 0;
  if (cx1 >= width) cx1 = width - 1;
  if (cy1 >= width) cy1 = width - 1;

  const radius2 = radius * radius;
  const threat2 = threatRange * threatRange;
  const close2 = closeRange * closeRange;
  let bestThreat = threat2 + 1;
  let bestAlarm = alarmRange * alarmRange + 1;
  let bestHerd = herdRange * herdRange + 1;
  let bestPrey = preyRange * preyRange + 1;
  let bestRival = rivalRange * rivalRange + 1;
  const pounce = (ai.pounceRange * 256) / 10;
  const pounce2 = pounce * pounce;
  const ambush = (ai.ambushRange * 256 * reachPercent) / 1000;
  const ambush2 = ambush * ambush;

  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      const cell = cy * width + cx;
      const end = start[cell + 1] ?? 0;
      for (let k = start[cell] ?? 0; k < end; k++) {
        const o = creatures[items[k] ?? 0];
        if (o === undefined || o === c || o.health <= 0) continue;
        const dx = o.x - x;
        const dy = o.y - y;
        const d2 = dx * dx + dy * dy;
        if (d2 > radius2) continue;
        if (o.sp === c.sp) {
          if (d2 < bestHerd) {
            bestHerd = d2;
            rt.seenHerdMate = o;
          }
          if (d2 < bestAlarm && o.action === "flee" && o.fleeUntilTick - tick > 14) {
            bestAlarm = d2;
            rt.seenAlarm = o;
          }
          if (
            d2 < bestRival &&
            o.sex === c.sex &&
            o.ageTicks >= LIFE.adultAgeTicks &&
            (o.action === "wander" || o.action === "rest") &&
            tick >= o.busyUntilTick &&
            o.goal !== GOAL_SLEEP
          ) {
            bestRival = d2;
            rt.seenRival = o;
          }
          continue;
        }
        // Stealth shrinks the distance at which the other is noticed: 50 is neutral, 100 cuts it by a third.
        const hidden = 200 - stealthOf(world, o);
        const seen2 = d2 * 22500;
        if (threatRange > 0 && d2 < bestThreat) {
          const hunts = ((sp.threatMask >> o.sp) & 1) === 1 || (young && ((sp.youngThreatMask >> o.sp) & 1) === 1);
          if (hunts && seen2 <= threat2 * hidden * hidden) {
            // An ambusher lying still is all but invisible: prey walks to within a pounce of it.
            const still = o.vx === 0 && o.vy === 0 && rt.spec[o.sp]?.ambush === true;
            const near2 = still
              ? Math.floor((close2 * ai.stillAmbusherPercent * ai.stillAmbusherPercent) / 10000)
              : close2;
            if ((o.action === "hunt" && !asleep) || seen2 <= near2 * hidden * hidden) {
              bestThreat = d2;
              rt.seenThreat = o;
            }
          }
        }
        if (preyRange > 0 && d2 < bestPrey) {
          // A crocodile takes anything small or weak enough that drinks, swims or stands on the bank within its reach.
          // Prey that knows to fear it is only worth a lunge when caught unaware or swimming.
          const atWater =
            sp.bankHunter &&
            (o.activity === "drink" ||
              o.activity === "swim" ||
              (rt.tiles.waterDist[(o.y >> 8) * rt.size + (o.x >> 8)] ?? 255) <= 1);
          const isPrey =
            ((sp.preyMask >> o.sp) & 1) === 1 ||
            (((sp.youngPreyMask >> o.sp) & 1) === 1 && o.ageTicks < LIFE.adultAgeTicks) ||
            (atWater && effectiveStrength(world, o) <= ai.bankPreyStrength);
          if (!isPrey || (o.goal === GOAL_HIDE && !sp.flies)) continue;
          if (seen2 > preyRange * preyRange * hidden * hidden) continue;
          // Is it worth launching? Prey that is asleep or busy will not see it coming; awake prey must be slower or very close.
          const unaware = o.goal === GOAL_SLEEP || tick < o.busyUntilTick;
          let worth = d2 <= pounce2;
          if (!worth && sp.ambush) {
            worth =
              (unaware && (o.goal === GOAL_SLEEP || d2 <= ambush2)) ||
              (atWater &&
                d2 <= ambush2 &&
                (o.activity === "swim" || (((rt.spec[o.sp]?.threatMask ?? 0) >> c.sp) & 1) === 0));
          } else if (!worth) worth = unaware || sp.sprint * 100 >= (rt.spec[o.sp]?.sprint ?? 0) * ai.chaseEdgePercent;
          // No use launching at prey it cannot get to: across water for a walker, or off the bank for a crocodile.
          if (worth && !sp.flies && !clearPath(rt, sp, x, y, o.x, o.y, world.env.floodLevel)) worth = false;
          if (worth && !sp.flies && !canStand(rt, sp, o.x, o.y, world.env.floodLevel)) worth = false;
          if (worth) {
            bestPrey = d2;
            rt.seenPrey = o;
          }
        }
      }
    }
  }
  rt.seenHerdDist = bestHerd;
}

/**
 * For a female thinking of breeding: how many of her kind (herself included) are within her crowd radius, and the
 * nearest grown male within reach who is ready. Results in `seenCount` and `seenPartner`.
 */
export function scanForMate(world: World, rt: Runtime, c: Creature, sp: Spec): void {
  const life = world.tuning.life;
  const creatures = world.creatures;
  const width = rt.gridWidth;
  const start = rt.cellStart;
  const items = rt.cellItems;
  const radius = Math.max(sp.mateRange, sp.crowdRadius);
  const crowd2 = sp.crowdRadius * sp.crowdRadius;
  let best = sp.mateRange * sp.mateRange + 1;
  let count = 1;
  rt.seenPartner = null;
  let cx0 = (c.x - radius) >> CELL_SHIFT;
  let cx1 = (c.x + radius) >> CELL_SHIFT;
  let cy0 = (c.y - radius) >> CELL_SHIFT;
  let cy1 = (c.y + radius) >> CELL_SHIFT;
  if (cx0 < 0) cx0 = 0;
  if (cy0 < 0) cy0 = 0;
  if (cx1 >= width) cx1 = width - 1;
  if (cy1 >= width) cy1 = width - 1;
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      const cell = cy * width + cx;
      const end = start[cell + 1] ?? 0;
      for (let k = start[cell] ?? 0; k < end; k++) {
        const o = creatures[items[k] ?? 0];
        if (o === undefined || o === c || o.sp !== c.sp || o.health <= 0) continue;
        const dx = o.x - c.x;
        const dy = o.y - c.y;
        const d2 = dx * dx + dy * dy;
        if (d2 <= crowd2) count++;
        if (
          d2 < best &&
          o.sex === MALE &&
          o.ageTicks >= LIFE.adultAgeTicks &&
          o.mateUrge >= life.maleUrgeMin &&
          o.health >= life.mateHealthMin
        ) {
          best = d2;
          rt.seenPartner = o;
        }
      }
    }
  }
  rt.seenCount = count;
}

/** Calls `visit` for every living creature within `radius` (fixed-point) of a point, in a fixed order. For rare events only. */
export function forEachNear(
  world: World,
  rt: Runtime,
  x: number,
  y: number,
  radius: number,
  visit: (c: Creature) => void,
): void {
  const creatures = world.creatures;
  const width = rt.gridWidth;
  let cx0 = (x - radius) >> CELL_SHIFT;
  let cx1 = (x + radius) >> CELL_SHIFT;
  let cy0 = (y - radius) >> CELL_SHIFT;
  let cy1 = (y + radius) >> CELL_SHIFT;
  if (cx0 < 0) cx0 = 0;
  if (cy0 < 0) cy0 = 0;
  if (cx1 >= width) cx1 = width - 1;
  if (cy1 >= width) cy1 = width - 1;
  const radius2 = radius * radius;
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      const cell = cy * width + cx;
      const end = rt.cellStart[cell + 1] ?? 0;
      for (let k = rt.cellStart[cell] ?? 0; k < end; k++) {
        const o = creatures[rt.cellItems[k] ?? 0];
        if (o === undefined || o.health <= 0) continue;
        const dx = o.x - x;
        const dy = o.y - y;
        if (dx * dx + dy * dy <= radius2) visit(o);
      }
    }
  }
}

/** Sorts the colonies into their coarse grid. Colonies rarely move, so this runs only when one was added, removed or drifted. */
export function rebuildColonyGrid(world: World, rt: Runtime): void {
  const colonies = world.colonies;
  const n = colonies.length;
  const width = rt.colonyGridWidth;
  const cells = width * width;
  if (rt.colonyCellItems.length < n) rt.colonyCellItems = new Int32Array(n * 2);
  const start = rt.colonyCellStart;
  start.fill(0);
  for (const colony of colonies) {
    const cell = (colony.y >> COLONY_CELL_SHIFT) * width + (colony.x >> COLONY_CELL_SHIFT);
    start[cell] = (start[cell] ?? 0) + 1;
  }
  let sum = 0;
  for (let cell = 0; cell < cells; cell++) {
    sum += start[cell] ?? 0;
    start[cell] = sum;
  }
  start[cells] = n;
  for (let i = n - 1; i >= 0; i--) {
    const colony = colonies[i];
    if (colony === undefined) continue;
    const cell = (colony.y >> COLONY_CELL_SHIFT) * width + (colony.x >> COLONY_CELL_SHIFT);
    const at = (start[cell] ?? 0) - 1;
    start[cell] = at;
    rt.colonyCellItems[at] = i;
  }
  rt.coloniesDirty = false;
}

/** Insects a colony keeps out of reach of anything that eats from it: the nest itself. */
export function colonyCore(world: World, colony: Colony): number {
  const t = colony.speciesId === "bee-swarm" ? world.tuning.colony["bee-swarm"] : world.tuning.colony["ant-colony"];
  return Math.floor((t.capPopulation * t.corePercent) / 100);
}

/** The nearest colony within `radius` with insects to spare, or null. */
export function nearestColony(world: World, rt: Runtime, x: number, y: number, radius: number): Colony | null {
  if (rt.coloniesDirty) rebuildColonyGrid(world, rt);
  const width = rt.colonyGridWidth;
  let cx0 = (x - radius) >> COLONY_CELL_SHIFT;
  let cx1 = (x + radius) >> COLONY_CELL_SHIFT;
  let cy0 = (y - radius) >> COLONY_CELL_SHIFT;
  let cy1 = (y + radius) >> COLONY_CELL_SHIFT;
  if (cx0 < 0) cx0 = 0;
  if (cy0 < 0) cy0 = 0;
  if (cx1 >= width) cx1 = width - 1;
  if (cy1 >= width) cy1 = width - 1;
  let best: Colony | null = null;
  let bestD = radius * radius + 1;
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      const cell = cy * width + cx;
      const end = rt.colonyCellStart[cell + 1] ?? 0;
      for (let k = rt.colonyCellStart[cell] ?? 0; k < end; k++) {
        const colony = world.colonies[rt.colonyCellItems[k] ?? 0];
        if (colony === undefined || colony.population <= colonyCore(world, colony)) continue;
        const dx = colony.x - x;
        const dy = colony.y - y;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD) {
          bestD = d2;
          best = colony;
        }
      }
    }
  }
  return best;
}
