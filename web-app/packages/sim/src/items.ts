import { asEntityId, DROPS, ITEMS, type ItemDef, type ItemId, TIME } from "@ecofight/shared";
import { setWeather } from "./env";
import { enrichSoil, fertilize } from "./flora";
import { tileAt } from "./ground";
import { cancelHunts, scare } from "./hazards";
import { randRange } from "./prng";
import type { Runtime } from "./runtime";
import type { Item, World, Zone } from "./state";

// Drops, carcasses and hazard zones (canon section 5). A drop is in the air for 10 to 30 real seconds, drawn here
// from the `drops` stream; when it lands it either lies there to be claimed or takes effect at once.

/** Queues a drop for delivery at a fixed-point position. */
export function placeDrop(world: World, rt: Runtime, itemId: ItemId, x: number, y: number): Item {
  const tick = world.meta.tick;
  const drops = world.tuning.drops;
  const def: ItemDef = ITEMS[itemId];
  const portions = def.portions ?? 0;
  const landsAtTick = tick + randRange(rt.rngDrops, DROPS.delayMinTicks, DROPS.delayMaxTicks);
  const hours = itemId === "water-canteen" ? drops.canteenHours : drops.lifetimeHours;
  const perPortion = itemId === "meat-cache" ? drops.meatEnergy : itemId === "fruit-crate" ? drops.fruitEnergy : 0;
  const item: Item = {
    id: asEntityId(world.meta.nextEntityId++),
    kind: "drop",
    itemId,
    speciesId: null,
    x,
    y,
    landsAtTick,
    portions,
    expiresAtTick: landsAtTick + Math.round(hours * TIME.ticksPerHour),
    energy: portions * perPortion,
  };
  world.items.push(item);
  rt.itemById.set(item.id, item);
  rt.events.push({ type: "drop-incoming", tick, x, y, itemEntityId: item.id, itemId, landsAtTick });
  return item;
}

function addZone(world: World, kind: Zone["kind"], x: number, y: number, radius: number, endTick: number): void {
  world.zones.push({ id: asEntityId(world.meta.nextEntityId++), kind, x, y, radius, endTick });
}

/** A drop touches down. Food and supplies wait to be claimed; the rest act now. */
function land(world: World, rt: Runtime, item: Item): void {
  const tick = world.meta.tick;
  const drops = world.tuning.drops;
  if (item.itemId === null) return;
  rt.events.push({ type: "drop-landed", tick, x: item.x, y: item.y, itemEntityId: item.id, itemId: item.itemId });
  // Food in a drop comes from outside the jungle.
  world.ledger.drops += item.energy;
  switch (item.itemId) {
    case "fertilizer":
      fertilize(world, rt, item.x, item.y);
      break;
    case "rain-totem": {
      const region = rt.tiles.region[tileAt(rt, item.x, item.y)] ?? 0;
      setWeather(world, rt, region, "rain", tick + Math.round(drops.rainTotemHours * TIME.ticksPerHour));
      break;
    }
    case "smoke-bomb":
      addZone(world, "smoke", item.x, item.y, drops.smokeRadius, tick + drops.smokeTicks);
      scare(world, rt, item.x, item.y, drops.smokeRadius, drops.smokeTicks);
      cancelHunts(world, rt, item.x, item.y, drops.smokeCancelRadius);
      break;
    case "hornet-nest":
      addZone(
        world,
        "hornets",
        item.x,
        item.y,
        drops.hornetRadius,
        tick + Math.round(drops.hornetHours * TIME.ticksPerHour),
      );
      break;
    default:
      break;
  }
}

/** Lands drops that are due, removes what is used up or has run out of time, and ends hazard zones. */
export function updateItems(world: World, rt: Runtime): void {
  const tick = world.meta.tick;
  let landed = 0;
  let remove = rt.itemsDirty;
  for (const item of world.items) {
    if (item.kind === "drop") {
      if (item.landsAtTick === tick) land(world, rt, item);
      if (item.landsAtTick <= tick) {
        if (item.portions > 0) landed++;
        else remove = true;
      }
    }
    if (tick >= item.expiresAtTick) remove = true;
  }
  rt.landedDrops = landed;
  if (remove) {
    let kept = 0;
    for (const item of world.items) {
      const inAir = item.kind === "drop" && item.landsAtTick > tick;
      const usedUp = item.kind === "drop" ? item.portions <= 0 : item.energy <= 0;
      const expired = tick >= item.expiresAtTick;
      if (inAir || (!usedUp && !expired)) {
        world.items[kept++] = item;
        continue;
      }
      rt.itemById.delete(item.id);
      // What nobody ate rots: the energy leaves the food web, and a carcass feeds the soil it lies on.
      world.ledger.decay += item.energy;
      if (item.kind === "carcass") {
        if (item.energy > 0) enrichSoil(rt, tileAt(rt, item.x, item.y), world.tuning.soil.carcassFertility);
      } else if (!usedUp && item.itemId !== null) {
        rt.events.push({
          type: "drop-expired",
          tick,
          x: item.x,
          y: item.y,
          itemEntityId: item.id,
          itemId: item.itemId,
        });
      }
    }
    world.items.length = kept;
    rt.itemsDirty = false;
  }
  if (world.zones.length > 0) {
    let kept = 0;
    for (const zone of world.zones) {
      if (tick < zone.endTick) world.zones[kept++] = zone;
    }
    world.zones.length = kept;
  }
}
