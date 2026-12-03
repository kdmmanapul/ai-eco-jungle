import { UNIT, UNIT_SHIFT } from "./fixed";
import { isFlooded, tileAt } from "./ground";
import { foundColonyAt, SP_ANT_COLONY, SP_BEE_SWARM } from "./populate";
import { chance, randInt } from "./prng";
import { type Runtime, T_ROCK, T_WATER } from "./runtime";
import type { Colony, World } from "./state";

// Insect colonies (game design, section 4). An ant colony or a bee swarm is one entity with a population number.
// Each is updated every ten seconds: upkeep, gathering, and what it does for the jungle around it.

/** Ants carry off part of the nearest carcass in reach; half of what they take becomes ants. */
function scavenge(world: World, rt: Runtime, colony: Colony, room: number): number {
  const colonies = world.tuning.colonies;
  const reach = colonies.carcassRadius * UNIT;
  let best = reach * reach + 1;
  let found = null;
  for (const item of world.items) {
    if (item.kind !== "carcass" || item.energy <= 0) continue;
    const dx = item.x - colony.x;
    const dy = item.y - colony.y;
    const d2 = dx * dx + dy * dy;
    if (d2 < best) {
      best = d2;
      found = item;
    }
  }
  if (found === null) return 0;
  const take = Math.min(found.energy, colonies.carcassBite);
  let born = Math.floor(take / (2 * colonies.insectEnergy));
  if (born > room) born = room;
  found.energy -= take;
  found.portions = Math.ceil(found.energy / world.tuning.hunt.meatBite);
  if (found.energy === 0) rt.itemsDirty = true;
  world.ledger.waste += take - born * colonies.insectEnergy;
  return born;
}

/** Ants enrich the soil around the nest, up to what soil holds naturally. */
function enrichAround(world: World, rt: Runtime, colony: Colony): void {
  const flora = world.tuning.soil;
  const tx = colony.x >> UNIT_SHIFT;
  const ty = colony.y >> UNIT_SHIFT;
  for (let dy = -flora.antRadius; dy <= flora.antRadius; dy++) {
    for (let dx = -flora.antRadius; dx <= flora.antRadius; dx++) {
      const nx = tx + dx;
      const ny = ty + dy;
      if (nx < 0 || ny < 0 || nx >= rt.size || ny >= rt.size) continue;
      const tile = ny * rt.size + nx;
      const fertility = rt.tiles.fertility[tile] ?? 0;
      if (fertility < flora.fertilityCap && (rt.tiles.terrain[tile] ?? T_WATER) !== T_WATER) {
        rt.tiles.fertility[tile] = fertility + flora.antFertility;
      }
    }
  }
}

/** Bees gather nectar from plants in fruit around them and pollinate the bare ones, which then bear sooner. Returns the plants in fruit. */
function pollinate(world: World, rt: Runtime, colony: Colony): number {
  const colonies = world.tuning.colonies;
  const tick = world.meta.tick;
  const tiles = rt.tiles;
  const tx = colony.x >> UNIT_SHIFT;
  const ty = colony.y >> UNIT_SHIFT;
  let flowering = 0;
  for (let dy = -colonies.pollinateRadius; dy <= colonies.pollinateRadius; dy++) {
    for (let dx = -colonies.pollinateRadius; dx <= colonies.pollinateRadius; dx++) {
      const nx = tx + dx;
      const ny = ty + dy;
      if (nx < 0 || ny < 0 || nx >= rt.size || ny >= rt.size) continue;
      const tile = ny * rt.size + nx;
      const plant = tiles.flora[tile] ?? 0;
      if (plant === 0) continue;
      if ((tiles.floraFood[tile] ?? 0) > 0 || (rt.floraSpec[plant]?.maxFood ?? 0) === 0) flowering++;
      else {
        const due = tiles.floraRegrowTick[tile] ?? 0;
        if (due > tick) tiles.floraRegrowTick[tile] = Math.max(due - colonies.pollinateTicks, tick);
      }
    }
  }
  return flowering;
}

function updateColony(world: World, rt: Runtime, colony: Colony): void {
  const colonies = world.tuning.colonies;
  const bee = colony.speciesId === "bee-swarm";
  const tuning = bee ? world.tuning.colony["bee-swarm"] : world.tuning.colony["ant-colony"];
  const sp = bee ? SP_BEE_SWARM : SP_ANT_COLONY;
  const ledger = world.ledger;
  const rng = rt.rngLife;

  const upkeep = Math.floor((colony.population * colonies.upkeepPermille) / 1000);
  colony.population -= upkeep;
  ledger.metabolism += upkeep * colonies.insectEnergy;

  let gain = tuning.growth;
  if (bee) {
    // A swarm drifts, and does well where plants are in fruit or flower.
    const x = colony.x + randInt(rng, 205) - 102;
    const y = colony.y + randInt(rng, 205) - 102;
    if (x > UNIT && y > UNIT && x < rt.maxCoord - UNIT && y < rt.maxCoord - UNIT) {
      colony.x = x;
      colony.y = y;
      rt.coloniesDirty = true;
    }
    const flowering = pollinate(world, rt, colony);
    gain = Math.floor((gain * (2 + Math.min(flowering, 6))) / 8);
  } else {
    if (isFlooded(rt, world.env.floodLevel, tileAt(rt, colony.x, colony.y))) {
      // A nest under water drowns a fifth at a time.
      const lost = Math.ceil(colony.population / 5);
      colony.population -= lost;
      ledger.decay += lost * colonies.insectEnergy;
      gain = 0;
    } else {
      enrichAround(world, rt, colony);
      colony.population += scavenge(world, rt, colony, tuning.capPopulation - colony.population);
    }
  }
  // Growth slows as the colony fills: leaf litter and nectar only feed so many.
  const room = tuning.capPopulation - colony.population;
  if (room > 0 && gain > 0) {
    const grown = Math.floor((gain * room) / tuning.capPopulation);
    colony.population += grown;
    ledger.gathered += grown * colonies.insectEnergy;
  }

  // A full colony now and then sends out a new one nearby, taking a fifth of its insects along.
  const start = world.meta.startFauna[sp] ?? 0;
  if (
    colony.population * 10 >= tuning.capPopulation * 9 &&
    (world.census.fauna[sp] ?? 0) * 100 < start * colonies.capPercent &&
    chance(rng, tuning.foundPermille)
  ) {
    const x = colony.x + (randInt(rng, 2) === 0 ? 1 : -1) * (6 + randInt(rng, 9)) * UNIT;
    const y = colony.y + (randInt(rng, 2) === 0 ? 1 : -1) * (6 + randInt(rng, 9)) * UNIT;
    if (x > 2 * UNIT && y > 2 * UNIT && x < rt.maxCoord - 2 * UNIT && y < rt.maxCoord - 2 * UNIT) {
      const terrain = rt.tiles.terrain[tileAt(rt, x, y)] ?? T_WATER;
      if (terrain !== T_WATER && (bee || terrain !== T_ROCK)) {
        const founders = Math.floor(colony.population / 5);
        colony.population -= founders;
        const daughter = foundColonyAt(world, rt, colony, x, y, founders);
        rt.events.push({
          type: "colony-founded",
          tick: world.meta.tick,
          x,
          y,
          colonyId: daughter.id,
          speciesId: daughter.speciesId,
        });
      }
    }
  }
}

/** Updates the colonies whose turn it is this tick and removes any that have died out. */
export function updateColonies(world: World, rt: Runtime): void {
  const tick = world.meta.tick;
  const every = world.tuning.colonies.updateTicks;
  const n = world.colonies.length;
  let collapsed = false;
  for (let i = 0; i < n; i++) {
    const colony = world.colonies[i];
    if (colony === undefined || (tick + colony.id) % every !== 0) continue;
    updateColony(world, rt, colony);
    if (colony.population < 20) collapsed = true;
  }
  if (!collapsed) return;
  let kept = 0;
  for (const colony of world.colonies) {
    if (colony.population >= 20) {
      world.colonies[kept++] = colony;
      continue;
    }
    const sp = colony.speciesId === "bee-swarm" ? SP_BEE_SWARM : SP_ANT_COLONY;
    world.ledger.decay += colony.population * world.tuning.colonies.insectEnergy;
    world.census.fauna[sp] = (world.census.fauna[sp] ?? 1) - 1;
    rt.colonyById.delete(colony.id);
    rt.events.push({
      type: "colony-collapsed",
      tick,
      x: colony.x,
      y: colony.y,
      colonyId: colony.id,
      speciesId: colony.speciesId,
    });
    if ((world.census.fauna[sp] ?? 0) === 0)
      rt.events.push({ type: "species-extinct", tick, speciesId: colony.speciesId });
  }
  world.colonies.length = kept;
  rt.coloniesDirty = true;
}
