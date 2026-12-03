import { SPECIES, SPECIES_IDS, type SpeciesDef, type SpeciesId, TUNING } from "@ecofight/shared";
import { C } from "./model-shapes";

// How each species is drawn, in the order of SPECIES_IDS (the order the wire uses). What a species *is* comes from the
// catalog in @ecofight/shared; only the drawing numbers live here.

interface Look {
  /** Its colour as a dot on the far view and the map. */
  readonly dot: number;
  /** How far the body sinks when it lies down to sleep. */
  readonly sink: number;
  readonly hops?: true;
}

const LOOK: Record<SpeciesId, Look> = {
  jaguar: { dot: C.amber400, sink: 0.25 },
  python: { dot: C.moss500, sink: 0 },
  crocodile: { dot: C.canopy700, sink: 0.08 },
  "harpy-eagle": { dot: C.bone100, sink: 0.1 },
  capybara: { dot: C.soil400, sink: 0.16 },
  tapir: { dot: C.soil800, sink: 0.27 },
  monkey: { dot: C.sand300, sink: 0.12 },
  toucan: { dot: C.ember500, sink: 0.05 },
  frog: { dot: C.leaf300, sink: 0.03, hops: true },
  "ant-colony": { dot: C.soil600, sink: 0 },
  "bee-swarm": { dot: C.amber400, sink: 0 },
};

export interface SpeciesLook {
  readonly id: SpeciesId;
  readonly dot: number;
  readonly sink: number;
  readonly hops: boolean;
  readonly flies: boolean;
  readonly colony: boolean;
  readonly swims: boolean;
  /** Walking speed in tiles per second; the walk cycle is paced against it. */
  readonly walk: number;
  /** How high above its feet a label sits. */
  readonly tall: number;
}

function walkSpeed(id: SpeciesId): number {
  // the two colonies do not walk; everything else has a tuned speed in hundredths of a tile per second
  if (id === "ant-colony" || id === "bee-swarm") return 1;
  return TUNING.species[id].walk / 100;
}

export const SPECIES_LOOK: readonly SpeciesLook[] = SPECIES_IDS.map((id) => {
  const def: SpeciesDef = SPECIES[id];
  const look = LOOK[id];
  return {
    id,
    dot: look.dot,
    sink: look.sink,
    hops: look.hops === true,
    flies: def.flies === true,
    colony: def.group === "colony",
    swims: def.swims === true,
    walk: walkSpeed(id),
    tall: def.art === "large" ? 0.75 : 0.45,
  };
});
