import { dayAtTick, type ErrorCode, type ItemId, REGION_IDS, type RegionId, WORLD } from "@ecofight/shared";
import { dropPointAccepted, type World } from "@ecofight/sim";

// The part of the drop rules that needs the world (canon section 5; documentation/product/economy.md section 3).
// The rest (the spectator's 20-second cooldown, the region cooldown, the daily caps and the price) is checked by the
// database inside the transaction that charges for the drop, so simultaneous buyers cannot all slip past a limit.
// The only things believed from the browser are which item, where, and the most the spectator agreed to pay.

export type DropTarget = { ok: true; regionId: RegionId } | { ok: false; code: ErrorCode; message: string };

/** The region that holds a point, or null when the point is off the map. */
export function dropRegion(world: World, x: number, y: number): RegionId | null {
  const size = world.meta.size;
  const tx = Math.floor(x / WORLD.unitsPerTile);
  const ty = Math.floor(y / WORLD.unitsPerTile);
  if (tx < 0 || ty < 0 || tx >= size || ty >= size) return null;
  const index = world.tiles.region[ty * size + tx];
  return index === undefined ? null : (REGION_IDS[index] ?? null);
}

/** The first tick of the in-game day that holds `tick` (days turn over at midnight; a season starts at 08:00). */
export function dayStartTick(tick: number): number {
  let lo = tick;
  const day = dayAtTick(tick);
  // days are 14,400 ticks; step back to the boundary without assuming where the first midnight falls
  while (lo > 0 && dayAtTick(lo - 1) === day) lo -= Math.min(lo, 600);
  while (dayAtTick(lo) !== day) lo++;
  return lo;
}

/** Whether the jungle can take a drop at this point now, and the region it falls in. */
export function checkDropTarget(world: World, request: { itemId: ItemId; x: number; y: number }): DropTarget {
  if (world.env.seasonEnded) return { ok: false, code: "SEASON_NOT_RUNNING", message: "the season is over" };
  const regionId = dropRegion(world, request.x, request.y);
  if (!regionId || !dropPointAccepted(world, request.x, request.y))
    return { ok: false, code: "INVALID_TARGET", message: "that point is off the map or too close to its edge" };
  return { ok: true, regionId };
}
