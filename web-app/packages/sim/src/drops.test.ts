import {
  type Command,
  DROPS,
  ITEM_IDS,
  ITEMS,
  type ItemDef,
  type ItemId,
  REGION_IDS,
  TIME,
  TUNING,
} from "@ecofight/shared";
import { describe, expect, it } from "vitest";
import { createWorld, step } from "./index";
import type { World } from "./state";
import { centre, flatWorld, ofType, plant, put, run, runUntil } from "./testing";

// The nine drop items and the commands that carry outside influence into the jungle (canon section 5; simulation.md section 8).
const CALM = { weather: { changePermille: 0 } };
const HOUR = TIME.ticksPerHour;

function drop(itemId: ItemId, x: number, y: number, seq = 1, tick = 1): Command {
  return { seq, applyAtTick: tick, type: "place-drop", itemId, x: centre(x), y: centre(y) };
}

/** Places a drop and steps the world until it has landed. Returns the tick it landed on. */
function land(world: World, itemId: ItemId, x: number, y: number): number {
  const events = run(world, 1, [drop(itemId, x, y, 1, world.meta.tick + 1)]);
  const incoming = ofType(events, "drop-incoming")[0];
  if (incoming === undefined) throw new Error("the drop was not accepted");
  run(world, incoming.landsAtTick - world.meta.tick);
  return incoming.landsAtTick;
}

describe("drops", () => {
  it("delivers every item after 10 to 30 real seconds, drawn inside the engine", () => {
    const delays = new Set<number>();
    for (const itemId of ITEM_IDS) {
      for (const seed of [1, 2, 3]) {
        const world = flatWorld({ seed, tuning: CALM });
        const events = run(world, 1, [drop(itemId, 10, 10)]);
        const incoming = ofType(events, "drop-incoming")[0];
        expect(incoming?.itemId).toBe(itemId);
        const delay = (incoming?.landsAtTick ?? 0) - 1;
        expect(delay).toBeGreaterThanOrEqual(DROPS.delayMinTicks);
        expect(delay).toBeLessThanOrEqual(DROPS.delayMaxTicks);
        delays.add(delay);
        const item = world.items[0];
        expect(item?.kind).toBe("drop");
        const def: ItemDef = ITEMS[itemId];
        expect(item?.portions).toBe(def.portions ?? 0);
        const before = run(world, delay - 1);
        expect(ofType(before, "drop-landed")).toEqual([]);
        const landed = ofType(run(world, 1), "drop-landed");
        expect(landed.length).toBe(1);
        expect(landed[0]?.itemEntityId).toBe(incoming?.itemEntityId);
      }
    }
    // The delay comes from the seed, not from the caller: different seeds, different waits.
    expect(delays.size).toBeGreaterThan(1);
  });

  it("first-aid-kit: the claimer gains 60 health and is cured of poison", () => {
    const world = flatWorld({ tuning: CALM });
    const c = put(world, "tapir", 12, 10, { health: 2000, poisonedUntilTick: 100_000 });
    land(world, "first-aid-kit", 10, 10);
    const { events, reached } = runUntil(world, 200, () => c.poisonedUntilTick === 0);
    expect(reached).toBe(true);
    const claimed = ofType(events, "drop-claimed")[0];
    expect(claimed?.itemId).toBe("first-aid-kit");
    expect(claimed?.creatureId).toBe(c.id);
    // 60 points back, less what the poison took while it walked over.
    expect(c.health).toBeGreaterThan(2000 + TUNING.drops.firstAidHeal - 1500);
    expect(ofType(events, "creature-healed").length).toBe(1);
    step(world, []);
    expect(world.items.length).toBe(0);
  });

  it("first-aid-kit: a healthy creature leaves it alone, and it expires", () => {
    const world = flatWorld({ tuning: CALM });
    put(world, "tapir", 12, 10);
    land(world, "first-aid-kit", 10, 10);
    const events = run(world, TUNING.drops.lifetimeHours * HOUR + 1);
    expect(ofType(events, "drop-claimed")).toEqual([]);
    expect(ofType(events, "drop-expired").map((e) => e.itemId)).toEqual(["first-aid-kit"]);
    expect(world.items.length).toBe(0);
  });

  it("water-canteen: five drinks, gone after three in-game hours", () => {
    const world = flatWorld({ tuning: CALM });
    const drinkers = [0, 1, 2].map((i) => put(world, "tapir", 8 + i * 2, 12, { thirst: 6000 }));
    const landed = land(world, "water-canteen", 10, 10);
    const { events } = runUntil(world, 300, () => drinkers.every((c) => c.thirst < 1000));
    expect(drinkers.every((c) => c.thirst < 1000)).toBe(true);
    expect(ofType(events, "drop-claimed").length).toBe(3);
    expect(world.items[0]?.portions).toBe(2);
    const rest = run(world, landed + TUNING.drops.canteenHours * HOUR - world.meta.tick + 1);
    expect(ofType(rest, "drop-expired").map((e) => e.itemId)).toEqual(["water-canteen"]);
  });

  it("meat-cache: four portions for hunters, which plant eaters ignore", () => {
    const world = flatWorld({ tuning: CALM });
    const jaguar = put(world, "jaguar", 12, 10);
    // A toucan: a plant eater that a jaguar does not hunt.
    const toucan = put(world, "toucan", 9, 10);
    land(world, "meat-cache", 10, 10);
    // Both are starving by the time it lands.
    jaguar.hunger = 9900;
    toucan.hunger = 9000;
    expect(world.ledger.drops).toBe(4 * TUNING.drops.meatEnergy);
    const { events, reached } = runUntil(world, 300, () => jaguar.hunger < 1000);
    expect(reached).toBe(true);
    const claims = ofType(events, "drop-claimed");
    expect(claims.length).toBeGreaterThanOrEqual(2);
    expect(claims.every((e) => e.creatureId === jaguar.id)).toBe(true);
    expect(toucan.hunger).toBeGreaterThan(9000);
    expect(jaguar.meals).toBe(claims.length);
  });

  it("fruit-crate: six portions for plant eaters, which hunters ignore", () => {
    const world = flatWorld({ tuning: CALM });
    // A harpy eagle: a hunter that does not take tapirs.
    const eagle = put(world, "harpy-eagle", 12, 10);
    const tapir = put(world, "tapir", 9, 10);
    land(world, "fruit-crate", 10, 10);
    eagle.hunger = 9000;
    tapir.hunger = 6000;
    const { events, reached } = runUntil(world, 300, () => tapir.hunger < 1000);
    expect(reached).toBe(true);
    expect(ofType(events, "drop-claimed").every((e) => e.creatureId === tapir.id)).toBe(true);
    expect(eagle.meals).toBe(0);
    expect(world.items[0]?.portions).toBe(5);
    expect(world.items[0]?.energy).toBe(5 * TUNING.drops.fruitEnergy);
  });

  it("camo-paint: the claimer is harder to see for one in-game day", () => {
    const world = flatWorld({ tuning: CALM });
    const c = put(world, "tapir", 12, 10);
    land(world, "camo-paint", 10, 10);
    const { reached } = runUntil(world, 200, () => c.camoUntilTick > 0);
    expect(reached).toBe(true);
    expect(c.camoUntilTick - world.meta.tick).toBe(TUNING.drops.camoHours * HOUR);
    expect(c.stealth).toBe(TUNING.species.tapir.stealth);
  });

  it("camo-paint: a hunter that would have seen it walks past", () => {
    const hunted = (painted: boolean): boolean => {
      const world = flatWorld({ size: 48, tuning: CALM });
      const jaguar = put(world, "jaguar", 10, 24, { hunger: 6000 });
      // Just inside the reach of this jaguar's sight for prey of plain stealth.
      const prey = put(world, "tapir", 21, 24, { stealth: 50 });
      if (painted) prey.camoUntilTick = 100_000;
      run(world, 6);
      return jaguar.action === "hunt";
    };
    expect(hunted(false)).toBe(true);
    expect(hunted(true)).toBe(false);
  });

  it("fertilizer: a 5 by 5 patch gets the richest soil and its plants are back at once", () => {
    const world = flatWorld({ terrain: "grass", tuning: CALM });
    world.tiles.grass.fill(0);
    const inside = plant(world, "berry-bush", 11, 9, 0);
    const outside = plant(world, "berry-bush", 14, 10, 0);
    world.tiles.floraRegrowTick[inside] = 1_000_000;
    world.tiles.floraRegrowTick[outside] = 1_000_000;
    land(world, "fertilizer", 10, 10);
    let rich = 0;
    for (let i = 0; i < 32 * 32; i++) if (world.tiles.fertility[i] === 255) rich++;
    expect(rich).toBe(25);
    expect(world.tiles.fertility[8 * 32 + 8]).toBe(255);
    expect(world.tiles.fertility[13 * 32 + 10]).toBeLessThan(255);
    expect(world.tiles.floraFood[inside]).toBe(TUNING.flora["berry-bush"].maxFood);
    expect(world.tiles.floraFood[outside]).toBe(0);
    expect(world.tiles.grass[10 * 32 + 10]).toBe(TUNING.soil.grassMax);
    expect(world.tiles.grass[20 * 32 + 20]).toBe(0);
    expect(world.items.length).toBe(0);
    // The richness sinks back toward ordinary soil over about a day.
    run(world, 30 * HOUR);
    expect(world.tiles.fertility[10 * 32 + 10]).toBeLessThanOrEqual(TUNING.soil.fertilityCap);
  });

  it("rain-totem: rain over the region it lands in, for six in-game hours", () => {
    const world = flatWorld({ tuning: CALM });
    for (let i = 0; i < 32 * 32; i++) world.tiles.region[i] = i % 32 < 16 ? 3 : 4;
    const landed = land(world, "rain-totem", 5, 5);
    expect(world.env.weather[3]).toBe("rain");
    expect(world.env.weather[4]).toBe("clear");
    expect(world.env.weatherEndTick[3]).toBe(landed + TUNING.drops.rainTotemHours * HOUR);
    const events = run(world, TUNING.drops.rainTotemHours * HOUR);
    expect(ofType(events, "weather-changed")).toEqual([
      { type: "weather-changed", tick: landed + 6 * HOUR, regionId: REGION_IDS[3], weather: "clear" },
    ]);
  });

  it("smoke-bomb: everything within six tiles runs, and hunts nearby are called off", () => {
    const world = flatWorld({ size: 48, tuning: CALM });
    const near = put(world, "tapir", 22, 20);
    const far = put(world, "tapir", 40, 40);
    const jaguar = put(world, "jaguar", 16, 20, { hunger: 8000 });
    const prey = put(world, "capybara", 14, 20);
    const events = run(world, 1, [drop("smoke-bomb", 20, 20)]);
    const landsAt = ofType(events, "drop-incoming")[0]?.landsAtTick ?? 0;
    run(world, landsAt - 2);
    jaguar.action = "hunt";
    jaguar.targetId = prey.id;
    jaguar.x = centre(16);
    jaguar.y = centre(20);
    run(world, 1);
    expect(world.zones.map((z) => [z.kind, z.radius, z.endTick])).toEqual([
      ["smoke", TUNING.drops.smokeRadius, landsAt + TUNING.drops.smokeTicks],
    ]);
    expect(near.action).toBe("flee");
    expect(near.fleeUntilTick - world.meta.tick).toBeGreaterThan(TUNING.drops.smokeTicks / 2);
    expect(far.action).not.toBe("flee");
    expect(jaguar.action).not.toBe("hunt");
    run(world, TUNING.drops.smokeTicks + 1);
    expect(world.zones.length).toBe(0);
  });

  it("hornet-nest: a swarm that stings whatever stays in it, for two in-game hours", () => {
    const world = flatWorld({ tuning: CALM });
    const c = put(world, "tapir", 11, 10);
    const landed = land(world, "hornet-nest", 10, 10);
    expect(world.zones.map((z) => [z.kind, z.radius, z.endTick])).toEqual([
      ["hornets", TUNING.drops.hornetRadius, landed + TUNING.drops.hornetHours * HOUR],
    ]);
    run(world, 20);
    expect(c.health).toBeLessThan(10000);
    expect(c.health).toBeGreaterThan(10000 - 40 * TUNING.drops.hornetDamage);
    // It was driven out, and stops being stung once clear.
    const out = runUntil(
      world,
      100,
      () => Math.hypot(c.x - centre(10), c.y - centre(10)) > TUNING.drops.hornetRadius * 256,
    );
    expect(out.reached).toBe(true);
    run(world, TUNING.drops.hornetHours * HOUR);
    expect(world.zones.length).toBe(0);
  });
});

describe("commands", () => {
  it("applies commands of the same tick in seq order, however they were handed over", () => {
    const world = flatWorld({ tuning: CALM });
    const c = put(world, "tapir", 10, 10);
    const events = run(world, 3, [
      { seq: 7, applyAtTick: 2, type: "rename-creature", creatureId: c.id, name: "Later" },
      { seq: 5, applyAtTick: 2, type: "rename-creature", creatureId: c.id, name: "Sooner" },
      { seq: 6, applyAtTick: 2, type: "set-contender-sponsor-flag", creatureId: c.id, sponsored: true },
    ]);
    expect(c.name).toBe("Later");
    expect(c.sponsored).toBe(true);
    expect(ofType(events, "command-rejected")).toEqual([]);
  });

  it("holds a command until its tick, and keeps it in the snapshot meanwhile", () => {
    const world = flatWorld({ tuning: CALM });
    const c = put(world, "tapir", 10, 10);
    step(world, [{ seq: 1, applyAtTick: 5, type: "rename-creature", creatureId: c.id, name: "Five" }]);
    expect(world.pendingCommands.length).toBe(1);
    run(world, 3);
    expect(c.name).toBeNull();
    step(world, []);
    expect(world.meta.tick).toBe(5);
    expect(c.name).toBe("Five");
    expect(world.pendingCommands.length).toBe(0);
  });

  it("ignores a second copy of a queued command, so a replay after a restore cannot apply a drop twice", () => {
    const world = flatWorld({ tuning: CALM });
    step(world, [drop("fruit-crate", 10, 10, 4, 5)]);
    const copy = drop("fruit-crate", 10, 10, 4, 5);
    const events = run(world, 5, [copy]);
    expect(world.pendingCommands.length).toBe(0);
    expect(ofType(events, "drop-incoming").length).toBe(1);
    expect(world.items.length).toBe(1);
  });

  it("applies a command that arrives late instead of losing it", () => {
    const world = flatWorld({ tuning: CALM });
    const c = put(world, "tapir", 10, 10);
    run(world, 10);
    step(world, [{ seq: 1, applyAtTick: 3, type: "rename-creature", creatureId: c.id, name: "Late" }]);
    expect(c.name).toBe("Late");
  });

  it("rejects a command whose target does not exist, and carries on", () => {
    const world = flatWorld({ tuning: CALM });
    put(world, "tapir", 10, 10);
    const events = run(world, 1, [
      { seq: 1, applyAtTick: 1, type: "rename-creature", creatureId: 999_999, name: "Nobody" },
      { seq: 2, applyAtTick: 1, type: "set-contender-sponsor-flag", creatureId: 999_999, sponsored: true },
      { seq: 3, applyAtTick: 1, type: "place-drop", itemId: "fruit-crate", x: 32 * 256 + 500, y: 100 },
      { seq: 4, applyAtTick: 1, type: "place-drop", itemId: "fruit-crate", x: centre(5), y: centre(5) },
    ]);
    expect(ofType(events, "command-rejected").map((e) => [e.seq, e.reason])).toEqual([
      [1, "unknown-creature"],
      [2, "unknown-creature"],
      [3, "out-of-bounds"],
    ]);
    expect(ofType(events, "drop-incoming").length).toBe(1);
  });

  it("renames a Contender in the cast list too", () => {
    const world = createWorld({ seed: 2, size: 96 });
    const k = world.contenders[0];
    if (k === undefined) throw new Error("no contender");
    step(world, [{ seq: 1, applyAtTick: 1, type: "rename-creature", creatureId: k.creatureId, name: "Renamed" }]);
    expect(k.name).toBe("Renamed");
    expect(world.creatures.find((c) => c.id === k.creatureId)?.name).toBe("Renamed");
  });

  it("refuses a second flood while The Flood is running", () => {
    const world = flatWorld({ tuning: CALM });
    const first = run(world, 1, [{ seq: 1, applyAtTick: 1, type: "start-flood" }]);
    expect(ofType(first, "flood-started")).toEqual([{ type: "flood-started", tick: 1, finale: true }]);
    const second = run(world, 1, [
      { seq: 2, applyAtTick: 2, type: "start-flood" },
      { seq: 3, applyAtTick: 2, type: "director-event", eventId: "river-surge" },
    ]);
    expect(ofType(second, "command-rejected").map((e) => e.reason)).toEqual(["flood-active", "flood-active"]);
  });
});
