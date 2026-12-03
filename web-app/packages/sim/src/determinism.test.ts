import { type Command, FLORA_IDS, SPECIES_IDS } from "@ecofight/shared";
import { describe, expect, it } from "vitest";
import { createWorld, deserialize, hashWorld, SCHEMA_VERSION, serialize, step, type World } from "./index";

// The promises everything else rests on (simulation rules): the same seed and the same commands give the same world,
// a restored snapshot carries on exactly as the lost process would have, and no rule makes food from nothing.

const SIZE = 96;

function commandsFor(world: World): Command[] {
  const middle = (world.meta.size * 256) / 2;
  const contender = world.contenders[0]?.creatureId ?? 0;
  return [
    { seq: 1, applyAtTick: 20, type: "place-drop", itemId: "fruit-crate", x: middle, y: middle },
    { seq: 2, applyAtTick: 20, type: "place-drop", itemId: "smoke-bomb", x: middle + 2000, y: middle },
    { seq: 3, applyAtTick: 60, type: "director-event", eventId: "storm" },
    { seq: 4, applyAtTick: 300, type: "rename-creature", creatureId: contender, name: "Renamed" },
    { seq: 5, applyAtTick: 500, type: "director-event", eventId: "river-surge" },
    { seq: 6, applyAtTick: 700, type: "place-drop", itemId: "hornet-nest", x: middle - 3000, y: middle + 1000 },
    { seq: 7, applyAtTick: 900, type: "director-event", eventId: "migration" },
  ];
}

/** Food energy stored in the world, read straight from the state (the harness does the same for its energy check). */
function storedEnergy(world: World): number {
  const perPortion = [0, ...FLORA_IDS.map((id) => world.tuning.flora[id].foodEnergy)];
  let total = 0;
  for (let i = 0; i < world.tiles.flora.length; i++) {
    total += (world.tiles.floraFood[i] ?? 0) * (perPortion[world.tiles.flora[i] ?? 0] ?? 0);
    total += (world.tiles.grass[i] ?? 0) * world.tuning.soil.grassEnergy;
  }
  for (const c of world.creatures) total += c.mass + (10000 - c.hunger) + c.broodEnergy;
  for (const item of world.items) if (item.landsAtTick <= world.meta.tick) total += item.energy;
  for (const colony of world.colonies) total += colony.population * world.tuning.colonies.insectEnergy;
  return total;
}

function ledgerBalance(world: World): number {
  const l = world.ledger;
  return l.growth + l.gathered + l.drops + l.arrivals - l.metabolism - l.waste - l.decay;
}

describe("determinism", () => {
  it("gives the same hash at every checkpoint for the same seed", () => {
    const a = createWorld({ seed: 11, size: SIZE });
    const b = createWorld({ seed: 11, size: SIZE });
    expect(hashWorld(a)).toBe(hashWorld(b));
    for (let tick = 1; tick <= 3000; tick++) {
      step(a, []);
      step(b, []);
      if (tick % 500 === 0) expect(hashWorld(a)).toBe(hashWorld(b));
    }
    expect(a.meta.tick).toBe(3000);
    expect(hashWorld(a)).toBe(hashWorld(b));
  });

  it("gives a different world for a different seed", () => {
    const a = createWorld({ seed: 11, size: SIZE });
    const b = createWorld({ seed: 12, size: SIZE });
    for (let tick = 1; tick <= 200; tick++) {
      step(a, []);
      step(b, []);
    }
    expect(hashWorld(a)).not.toBe(hashWorld(b));
  });

  it("gives the same result when the same commands arrive at the same ticks", () => {
    const run = (withCommands: boolean): number => {
      const world = createWorld({ seed: 4, size: SIZE });
      const commands = withCommands ? commandsFor(world) : [];
      for (let tick = 1; tick <= 1500; tick++) step(world, tick === 1 ? commands : []);
      return hashWorld(world);
    };
    const first = run(true);
    expect(run(true)).toBe(first);
    expect(run(false)).not.toBe(first);
  });

  it("does not care whether a command is handed over early or on its own tick", () => {
    const early = createWorld({ seed: 4, size: SIZE });
    const onTime = createWorld({ seed: 4, size: SIZE });
    const commands = commandsFor(early);
    for (let tick = 1; tick <= 1000; tick++) {
      step(early, tick === 1 ? commands : []);
      step(
        onTime,
        commands.filter((c) => c.applyAtTick === tick),
      );
    }
    expect(hashWorld(onTime)).toBe(hashWorld(early));
  });

  it("continues from a snapshot exactly as if it had never stopped", () => {
    const straight = createWorld({ seed: 9, size: SIZE });
    const stopped = createWorld({ seed: 9, size: SIZE });
    const commands = commandsFor(straight);
    for (let tick = 1; tick <= 800; tick++) {
      step(straight, tick === 1 ? commands : []);
      step(stopped, tick === 1 ? commands : []);
    }
    const snapshot = serialize(stopped);
    expect(snapshot.meta.schemaVersion).toBe(SCHEMA_VERSION);
    // The snapshot is a copy: the world moving on must not change it.
    for (let tick = 0; tick < 50; tick++) step(stopped, []);
    const restored = deserialize(snapshot);
    expect(hashWorld(restored)).toBe(hashWorld(deserialize(snapshot)));
    for (let tick = 801; tick <= 2000; tick++) {
      step(straight, []);
      step(restored, []);
      if (tick % 400 === 0) expect(hashWorld(restored)).toBe(hashWorld(straight));
    }
    expect(hashWorld(restored)).toBe(hashWorld(straight));
  });

  it("keeps its counts true and accounts for every unit of food energy", () => {
    const world = createWorld({ seed: 3, size: SIZE });
    const commands = commandsFor(world);
    const start = storedEnergy(world) - ledgerBalance(world);
    for (let tick = 1; tick <= 4000; tick++) {
      step(world, tick === 1 ? commands : []);
      if (tick % 1000 !== 0) continue;
      // Stored energy changes only by what the ledger says came in and went out.
      expect(storedEnergy(world) - ledgerBalance(world)).toBe(start);
      const counts = SPECIES_IDS.map(() => 0);
      const unborn = SPECIES_IDS.map(() => 0);
      for (const c of world.creatures) {
        counts[c.sp] = (counts[c.sp] ?? 0) + 1;
        unborn[c.sp] = (unborn[c.sp] ?? 0) + c.brood;
      }
      for (const colony of world.colonies) {
        const sp = SPECIES_IDS.indexOf(colony.speciesId);
        counts[sp] = (counts[sp] ?? 0) + 1;
      }
      expect(world.census.fauna).toEqual(counts);
      expect(world.census.unborn).toEqual(unborn);
      // Entity lists stay in ascending id order.
      for (let i = 1; i < world.creatures.length; i++) {
        expect(world.creatures[i]?.id ?? 0).toBeGreaterThan(world.creatures[i - 1]?.id ?? 0);
      }
    }
    expect(world.ledger.metabolism).toBeGreaterThan(0);
    expect(world.ledger.growth + world.ledger.gathered).toBeGreaterThan(0);
  });
});

describe("snapshots", () => {
  it("refuses a snapshot from a newer engine or with no usable version", () => {
    const snapshot = serialize(createWorld({ seed: 1, size: 32 }));
    snapshot.meta.schemaVersion = SCHEMA_VERSION + 1;
    expect(() => deserialize(snapshot)).toThrow(/schema version/);
    snapshot.meta.schemaVersion = 0;
    expect(() => deserialize(snapshot)).toThrow(/schema version/);
  });

  it("is plain data: typed arrays for the tiles, nothing shared with the running world", () => {
    const world = createWorld({ seed: 1, size: 32 });
    const snapshot = serialize(world);
    expect(snapshot.tiles.terrain).toBeInstanceOf(Uint8Array);
    expect(snapshot.tiles.floraRegrowTick).toBeInstanceOf(Uint32Array);
    expect(snapshot.tiles.refugeDist).toBeInstanceOf(Uint16Array);
    expect(snapshot.tiles.terrain).not.toBe(world.tiles.terrain);
    expect(snapshot.creatures[0]).not.toBe(world.creatures[0]);
    expect(snapshot.creatures[0]).toEqual(world.creatures[0]);
    expect(snapshot.rng.decisions).not.toBe(world.rng.decisions);
    const before = hashWorld(deserialize(snapshot));
    for (let tick = 0; tick < 20; tick++) step(world, []);
    expect(hashWorld(deserialize(snapshot))).toBe(before);
    expect(hashWorld(world)).not.toBe(before);
  });

  it("carries the tuning it was created with", () => {
    const world = createWorld({ seed: 1, size: 32, tuning: { hunt: { killPermille: 111 } } });
    expect(world.tuning.hunt.killPermille).toBe(111);
    expect(deserialize(serialize(world)).tuning.hunt.killPermille).toBe(111);
  });
});
