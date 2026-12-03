import { FLORA_IDS } from "@ecofight/shared";
import type { World } from "@ecofight/sim";

// The energy audit behind the `energy-conservation` check. It adds up the food energy stored in the world by reading
// the state itself, independently of the engine's ledger, so a rule that makes or loses food without entering it shows up.

/** All food energy stored in the world, in hundredths of a hunger point: plants, grass, bodies, carcasses, landed drops, colonies. */
export function storedEnergy(world: World): number {
  const tuning = world.tuning;
  const tiles = world.tiles;
  const perPortion = [0, ...FLORA_IDS.map((id) => tuning.flora[id].foodEnergy)];
  let total = 0;
  for (let i = 0; i < tiles.flora.length; i++) {
    const food = tiles.floraFood[i] ?? 0;
    if (food > 0) total += food * (perPortion[tiles.flora[i] ?? 0] ?? 0);
    total += (tiles.grass[i] ?? 0) * tuning.soil.grassEnergy;
  }
  for (const c of world.creatures) total += c.mass + (10000 - c.hunger) + c.broodEnergy;
  // A drop still in the air has not arrived yet: its food is entered in the ledger when it lands.
  for (const item of world.items) if (item.landsAtTick <= world.meta.tick) total += item.energy;
  for (const colony of world.colonies) total += colony.population * tuning.colonies.insectEnergy;
  return total;
}

/** What the engine's ledger says has come in minus what has gone out. */
export function ledgerBalance(world: World): number {
  const l = world.ledger;
  return l.growth + l.gathered + l.drops + l.arrivals - l.metabolism - l.waste - l.decay;
}
