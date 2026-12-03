import { floraOffset } from "@ecofight/shared";
import { cosT, headingOf, sinT, TRIG_SHIFT, UNIT, UNIT_SHIFT } from "./fixed";
import { type RngState, randInt } from "./prng";
import { EDGE, type Runtime, type Spec, T_GRASS, T_WATER } from "./runtime";
import type { Creature } from "./state";

// Questions about the ground under a fixed-point position. Tiles only describe the ground; nothing here moves anything.

/** The tile that holds a fixed-point position. The position must be inside the map. */
export function tileAt(rt: Runtime, x: number, y: number): number {
  return (y >> UNIT_SHIFT) * rt.size + (x >> UNIT_SHIFT);
}

/** True when the flood has reached this land tile. Open water is never "flooded". */
export function isFlooded(rt: Runtime, floodLevel: number, tile: number): boolean {
  return (
    floodLevel > 0 && (rt.tiles.floodKey[tile] ?? 0) <= floodLevel && (rt.tiles.terrain[tile] ?? T_WATER) !== T_WATER
  );
}

/** Whether a creature of this species may be at this position. */
export function canStand(rt: Runtime, sp: Spec, x: number, y: number, floodLevel: number): boolean {
  if (x < EDGE || y < EDGE || x > rt.maxCoord || y > rt.maxCoord) return false;
  if (sp.flies) return true;
  const tile = tileAt(rt, x, y);
  if (sp.maxWater >= 0 && (rt.tiles.waterDist[tile] ?? 0) > sp.maxWater) {
    // Water-bound animals follow the flood inland, but no further from its edge than they stay from a river.
    if (floodLevel === 0 || (rt.tiles.floodKey[tile] ?? 0) > floodLevel + sp.maxWater) return false;
  }
  return sp.swims || (rt.tiles.terrain[tile] ?? T_WATER) !== T_WATER;
}

/**
 * Whether a creature of this species could walk the straight line between two points: every half tile along it must
 * be ground it may stand on. Creatures steer straight at what they want, so a target behind water is out of reach.
 */
export function clearPath(
  rt: Runtime,
  sp: Spec,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  floodLevel: number,
): boolean {
  if (sp.flies) return true;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const steps = Math.ceil(Math.sqrt(dx * dx + dy * dy) / (UNIT / 2));
  for (let i = 1; i < steps; i++) {
    if (!canStand(rt, sp, x0 + Math.trunc((dx * i) / steps), y0 + Math.trunc((dy * i) / steps), floodLevel))
      return false;
  }
  return true;
}

/** True where a creature can drink: on the bank of open water or within `floodReach` flood levels of the flood's edge. */
export function canDrinkAt(rt: Runtime, floodLevel: number, tile: number, floodReach: number): boolean {
  if ((rt.tiles.waterDist[tile] ?? 255) <= 1) return true;
  return floodLevel > 0 && (rt.tiles.floodKey[tile] ?? 255) <= floodLevel + floodReach;
}

/** Walks a few tiles down a distance field from the creature's tile and aims the creature at where it ends up. */
function stepDownField(rt: Runtime, c: Creature, field: Uint8Array | Uint16Array, stopAt: number): void {
  const size = rt.size;
  let tx = c.x >> UNIT_SHIFT;
  let ty = c.y >> UNIT_SHIFT;
  for (let step = 0; step < 4; step++) {
    let bestX = tx;
    let bestY = ty;
    let best = field[ty * size + tx] ?? 0;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = ty + dy;
      if (ny < 0 || ny >= size) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = tx + dx;
        if (nx < 0 || nx >= size) continue;
        const d = field[ny * size + nx] ?? 0;
        if (d < best) {
          best = d;
          bestX = nx;
          bestY = ny;
        }
      }
    }
    tx = bestX;
    ty = bestY;
    if (best <= stopAt) break;
  }
  c.targetX = (tx << UNIT_SHIFT) + UNIT / 2;
  c.targetY = (ty << UNIT_SHIFT) + UNIT / 2;
}

/** Aims the creature a few tiles closer to water. */
export function aimAtWater(rt: Runtime, c: Creature): void {
  stepDownField(rt, c, rt.tiles.waterDist, 1);
}

/** Aims the creature a few tiles closer to the ground that stays dry in The Flood. False when there is no way there on foot. */
export function aimAtRefuge(rt: Runtime, c: Creature): boolean {
  if ((rt.tiles.refugeDist[tileAt(rt, c.x, c.y)] ?? 65535) === 65535) return false;
  stepDownField(rt, c, rt.tiles.refugeDist, 0);
  return true;
}

/** The heading, of eight, that leads to the highest flood key three tiles away: away from rising water. */
export function uphillHeading(rt: Runtime, c: Creature, rng: RngState): number {
  const first = randInt(rng, 8);
  let best = -1;
  let bestHeading = c.heading;
  for (let k = 0; k < 8; k++) {
    const heading = ((first + k) & 7) * 128;
    const px = c.x + ((cosT(heading) * 3 * UNIT) >> TRIG_SHIFT);
    const py = c.y + ((sinT(heading) * 3 * UNIT) >> TRIG_SHIFT);
    if (px < UNIT || py < UNIT || px > rt.maxCoord - UNIT || py > rt.maxCoord - UNIT) continue;
    const tile = tileAt(rt, px, py);
    if ((rt.tiles.terrain[tile] ?? T_WATER) === T_WATER) continue;
    const key = rt.tiles.floodKey[tile] ?? 0;
    if (key > best) {
      best = key;
      bestHeading = heading;
    }
  }
  return bestHeading;
}

/** The nearest tile within `reach` whose plant is on the menu, has food, is not under the flood and can be walked to; -1 when there is none. */
export function findPlant(
  rt: Runtime,
  c: Creature,
  sp: Spec,
  menuMask: number,
  reach: number,
  floodLevel: number,
): number {
  const size = rt.size;
  const flora = rt.tiles.flora;
  const food = rt.tiles.floraFood;
  const cx = c.x >> UNIT_SHIFT;
  const cy = c.y >> UNIT_SHIFT;
  const y0 = Math.max(cy - reach, 0);
  const y1 = cy + reach >= size ? size - 1 : cy + reach;
  const x0 = Math.max(cx - reach, 0);
  const x1 = cx + reach >= size ? size - 1 : cx + reach;
  let best = -1;
  let bestD = 1 << 30;
  for (let y = y0; y <= y1; y++) {
    const row = y * size;
    const dy = y - cy;
    for (let x = x0; x <= x1; x++) {
      const f = flora[row + x] ?? 0;
      if (f === 0 || ((menuMask >> f) & 1) === 0 || (food[row + x] ?? 0) === 0) continue;
      const dx = x - cx;
      const d = dx * dx + dy * dy;
      if (d >= bestD || isFlooded(rt, floodLevel, row + x)) continue;
      // A plant across water is no use to an animal that cannot swim or fly.
      const px = (x << UNIT_SHIFT) + UNIT / 2;
      const py = (y << UNIT_SHIFT) + UNIT / 2;
      if (!sp.flies && !sp.swims && !clearPath(rt, sp, c.x, c.y, px, py, floodLevel)) continue;
      bestD = d;
      best = row + x;
    }
  }
  return best;
}

/** Aims the creature at the spot beside the plant on this tile. The plant's place inside the tile comes from the seed. */
export function aimAtPlant(rt: Runtime, c: Creature, seed: number, tile: number): void {
  const at = floraOffset(seed, tile);
  const tx = tile % rt.size;
  const ty = (tile - tx) / rt.size;
  c.targetX = (tx << UNIT_SHIFT) + Math.floor(at.ox * UNIT);
  // A little in front of the plant, so the animal is drawn before it; still inside the tile.
  c.targetY = (ty << UNIT_SHIFT) + Math.min(UNIT - 1, Math.floor(at.oy * UNIT) + 30);
}

/** Looks in eight directions, a few tiles out, for grass with grazing left, and aims the creature at the first it finds. */
export function aimAtGrass(rt: Runtime, c: Creature, floodLevel: number): boolean {
  for (let reach = 3; reach <= 15; reach += 4) {
    for (let k = 0; k < 8; k++) {
      // Each ring is turned a little from the last, so the eight rays do not all miss the same patch.
      const heading = (k * 128 + reach * 37) & 1023;
      const px = c.x + ((cosT(heading) * reach * UNIT) >> TRIG_SHIFT);
      const py = c.y + ((sinT(heading) * reach * UNIT) >> TRIG_SHIFT);
      if (px < UNIT || py < UNIT || px > rt.maxCoord - UNIT || py > rt.maxCoord - UNIT) continue;
      const tile = tileAt(rt, px, py);
      if ((rt.tiles.terrain[tile] ?? 0) !== T_GRASS || (rt.tiles.grass[tile] ?? 0) === 0) continue;
      if (isFlooded(rt, floodLevel, tile)) continue;
      c.targetX = px;
      c.targetY = py;
      return true;
    }
  }
  return false;
}

/** Points the creature's heading from (fromX, fromY) through itself, turned by up to `jitter` heading steps either way. */
export function headAwayFrom(c: Creature, fromX: number, fromY: number, jitter: number, rng: RngState): void {
  const turn = jitter > 0 ? randInt(rng, jitter * 2 + 1) - jitter : 0;
  c.heading = (headingOf(c.x - fromX, c.y - fromY) + turn) & 1023;
}
