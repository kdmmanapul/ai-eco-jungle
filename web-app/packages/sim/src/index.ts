// The public surface of @ecofight/sim (documentation/architecture/simulation.md, section 2).
import type { Command, SimEvent } from "@ecofight/shared";
import type { World, WorldConfig } from "./state";

export type {
  Colony,
  Contender,
  Creature,
  Item,
  Landmark,
  Tiles,
  World,
  WorldConfig,
  WorldEnv,
  WorldMeta,
  Zone,
} from "./state";
export { SCHEMA_VERSION } from "./state";

/** A snapshot is plain data: numbers, strings, arrays, plain objects and typed arrays. */
export type WorldSnapshot = World;

/** Generates the ground, the plants, the starting animals and the 12 Contenders from the seed. */
export function createWorld(_config: WorldConfig): World {
  throw new Error("createWorld is not implemented yet");
}

/** Advances exactly one tick, changing `world` in place, and returns what happened in that tick. */
export function step(_world: World, _commands: readonly Command[]): SimEvent[] {
  throw new Error("step is not implemented yet");
}

export function serialize(_world: World): WorldSnapshot {
  throw new Error("serialize is not implemented yet");
}

export function deserialize(_data: WorldSnapshot): World {
  throw new Error("deserialize is not implemented yet");
}

/** A checksum of the whole state: two worlds with the same hash are the same world. */
export function hashWorld(_world: World): number {
  throw new Error("hashWorld is not implemented yet");
}
