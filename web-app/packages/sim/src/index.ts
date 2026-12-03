// The public surface of @ecofight/sim (documentation/architecture/simulation.md, section 2).
import { type Command, REGION_IDS, SEASON, type SimEvent, SPECIES_IDS, WORLD } from "@ecofight/shared";
import { updateColonies } from "./colonies";
import { applyDueCommands, queueCommands } from "./commands";
import { legacyOf } from "./creatures";
import { decideAll } from "./decide";
import { updateEnvironment } from "./env";
import { growFlora } from "./flora";
import { rebuildGrid } from "./grid";
import { resolveContacts } from "./interact";
import { updateItems } from "./items";
import { moveAll } from "./move";
import { deliverBirths, updateNeeds } from "./needs";
import { populate } from "./populate";
import { makeStreams, streamOf } from "./prng";
import { forgetRuntime, getRuntime, type Runtime, resolveTuning } from "./runtime";
import { SCHEMA_VERSION, SIM_VERSION, type World, type WorldConfig } from "./state";
import { generateGround, placeLandmarks, plantFlora } from "./worldgen";

export { dropPointAccepted } from "./commands";
export { deserialize, hashWorld, serialize, type WorldSnapshot } from "./snapshot";
export type {
  Census,
  Colony,
  Contender,
  Creature,
  Item,
  Landmark,
  Ledger,
  Tiles,
  World,
  WorldConfig,
  WorldEnv,
  WorldMeta,
  Zone,
} from "./state";
export { SCHEMA_VERSION, SIM_VERSION } from "./state";

/** The stages of a tick, in the order they run (simulation.md section 4). */
export type StageName =
  | "commands"
  | "environment"
  | "needs"
  | "decisions"
  | "movement"
  | "interactions"
  | "births-deaths"
  | "flora"
  | "end";

/**
 * Called as each stage of a tick begins, and once more with "end". The engine cannot read a clock, so a caller that
 * wants per-stage timings reads its own clock inside this callback.
 */
export type StageProbe = (stage: StageName) => void;

/** Generates the ground, the plants, the starting animals and the 12 Contenders from the seed. */
export function createWorld(config: WorldConfig): World {
  const size = config.size ?? WORLD.size;
  if (!Number.isInteger(size) || size < 24 || size > 2048)
    throw new Error(`World size must be 24 to 2048 tiles (${size})`);
  if (!Number.isInteger(config.seed)) throw new Error(`World seed must be a whole number (${config.seed})`);
  const seed = config.seed;
  const tuning = resolveTuning(config.tuning);
  const seasonTicks = config.seasonTicks ?? SEASON.ticks;
  const floodTicks = Math.min(SEASON.floodTicks, Math.floor(seasonTicks / 2));
  const scale = config.populationScale ?? (size * size) / (WORLD.size * WORLD.size);
  const rng = makeStreams(seed);
  const gen = streamOf(rng, "worldgen");

  const ground = generateGround(seed, size, tuning);
  const landmarks = placeLandmarks(ground.tiles, size, gen);
  const startFlora = plantFlora(ground.tiles, size, tuning, scale, gen);

  const world: World = {
    meta: {
      schemaVersion: SCHEMA_VERSION,
      simVersion: SIM_VERSION,
      seed,
      tick: 0,
      nextEntityId: 1,
      size,
      seasonTicks,
      floodStartTick: seasonTicks - floodTicks,
      floodMaxLevel: ground.floodMaxLevel,
      startFauna: SPECIES_IDS.map(() => 0),
      startFlora,
    },
    rng,
    env: {
      weather: REGION_IDS.map(() => "clear"),
      weatherEndTick: REGION_IDS.map(() => 0),
      floodLevel: 0,
      floodPhase: "none",
      floodFinale: false,
      activeEvents: [],
      seasonEnded: false,
      winner: null,
      floodBeganTick: 0,
      floodRiseEndTick: 0,
      floodHoldEndTick: 0,
      floodEndTick: 0,
      floodTarget: 0,
      floodFloor: 0,
      heatUntilTick: 0,
      bloomUntilTick: REGION_IDS.map(() => 0),
      sporeUntilTick: REGION_IDS.map(() => 0),
      nextBoltTick: 0,
    },
    tiles: ground.tiles,
    creatures: [],
    colonies: [],
    items: [],
    zones: [],
    contenders: [],
    landmarks,
    pendingCommands: [],
    census: { fauna: SPECIES_IDS.map(() => 0), unborn: SPECIES_IDS.map(() => 0) },
    ledger: { growth: 0, gathered: 0, drops: 0, arrivals: 0, metabolism: 0, waste: 0, decay: 0 },
    tuning,
  };
  populate(world, getRuntime(world), scale, gen);
  // The look-up tables depend on the starting counts, which are only known now.
  forgetRuntime(world);
  return world;
}

/** Removes the dead from the creature list, keeping the rest in id order. */
function buryDead(world: World, rt: Runtime): void {
  if (!rt.anyDead) return;
  const creatures = world.creatures;
  let kept = 0;
  for (let slot = 0; slot < creatures.length; slot++) {
    const c = creatures[slot];
    if (c === undefined) continue;
    if (c.health <= 0) {
      rt.slotOfId[c.id] = -1;
      continue;
    }
    if (kept !== slot) {
      creatures[kept] = c;
      rt.slotOfId[c.id] = kept;
    }
    kept++;
  }
  creatures.length = kept;
  rt.anyDead = false;
}

/**
 * Advances exactly one tick, changing `world` in place, and returns what happened in that tick.
 * Commands stamped for this tick (`world.meta.tick + 1` before the call) are applied first, in `seq` order.
 */
export function step(world: World, commands: readonly Command[], probe?: StageProbe): SimEvent[] {
  const rt = getRuntime(world);
  const events: SimEvent[] = [];
  rt.events = events;
  world.meta.tick++;
  const tick = world.meta.tick;

  probe?.("commands");
  // The spatial index is built once, here, from where everything stood at the end of the last tick.
  rebuildGrid(world, rt);
  if (commands.length > 0) queueCommands(world, commands);
  if (world.pendingCommands.length > 0) applyDueCommands(world, rt);

  probe?.("environment");
  updateEnvironment(world, rt);

  probe?.("needs");
  updateNeeds(world, rt);

  probe?.("decisions");
  decideAll(world, rt);

  probe?.("movement");
  moveAll(world, rt);

  probe?.("interactions");
  resolveContacts(world, rt);
  updateItems(world, rt);

  probe?.("births-deaths");
  deliverBirths(world, rt);
  for (const k of world.contenders) if (k.alive) k.legacyPoints = legacyOf(k, tick);
  buryDead(world, rt);

  probe?.("flora");
  growFlora(world, rt);
  updateColonies(world, rt);

  probe?.("end");
  return events;
}
