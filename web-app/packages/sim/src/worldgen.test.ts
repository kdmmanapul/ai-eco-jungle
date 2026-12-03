import { FLORA, FLORA_IDS, LANDMARK_IDS, LIFE, REGION_IDS, SPECIES, SPECIES_IDS, TERRAIN_IDS } from "@ecofight/shared";
import { describe, expect, it } from "vitest";
import { createWorld, hashWorld } from "./index";
import { CONTENDER_LINEUP } from "./populate";
import { FLOOD_KEYS_PER_LEVEL } from "./worldgen";

const WATER = TERRAIN_IDS.indexOf("water");

describe("world generation", () => {
  const world = createWorld({ seed: 5, size: 120 });
  const size = world.meta.size;
  const tiles = world.tiles;
  const n = size * size;

  it("is the same world for the same seed and a different one for another", () => {
    expect(hashWorld(createWorld({ seed: 5, size: 120 }))).toBe(hashWorld(world));
    expect(hashWorld(createWorld({ seed: 6, size: 120 }))).not.toBe(hashWorld(world));
  });

  it("gives every tile a terrain, a region and an elevation", () => {
    for (let i = 0; i < n; i++) {
      expect(tiles.terrain[i]).toBeLessThan(TERRAIN_IDS.length);
      expect(tiles.region[i]).toBeLessThan(REGION_IDS.length);
      expect(tiles.elevation[i]).toBeLessThanOrEqual(3);
    }
  });

  it("measures water distance and orders the flood by elevation, then by distance from water", () => {
    let water = 0;
    for (let i = 0; i < n; i++) {
      const wet = tiles.terrain[i] === WATER;
      if (wet) water++;
      expect((tiles.waterDist[i] ?? 0) === 0).toBe(wet);
      const expected = wet
        ? 0
        : (tiles.elevation[i] ?? 0) * FLOOD_KEYS_PER_LEVEL +
          Math.min(tiles.waterDist[i] ?? 0, FLOOD_KEYS_PER_LEVEL - 1);
      expect(tiles.floodKey[i]).toBe(expected);
      // A neighbor is never more than one step further from water.
      if (i % size > 0)
        expect(Math.abs((tiles.waterDist[i] ?? 0) - (tiles.waterDist[i - 1] ?? 0))).toBeLessThanOrEqual(1);
    }
    expect(water).toBeGreaterThan(n * 0.03);
    expect(water).toBeLessThan(n * 0.3);
  });

  it("leaves some land dry at the height of The Flood, and a way to walk there", () => {
    let dry = 0;
    let reachable = 0;
    let land = 0;
    for (let i = 0; i < n; i++) {
      if (tiles.terrain[i] === WATER) continue;
      land++;
      if ((tiles.floodKey[i] ?? 0) > world.meta.floodMaxLevel) {
        dry++;
        expect(tiles.refugeDist[i]).toBe(0);
      }
      if ((tiles.refugeDist[i] ?? 65535) < 65535) reachable++;
    }
    expect(dry).toBeGreaterThan(0);
    expect(dry).toBeLessThan(land * 0.1);
    expect(reachable).toBeGreaterThan(land * 0.5);
  });

  it("plants the scaled canon count of each plant, one per tile at most, never on water or under a landmark", () => {
    const counts = FLORA_IDS.map(() => 0);
    for (let i = 0; i < n; i++) {
      const plant = tiles.flora[i] ?? 0;
      if (plant === 0) continue;
      counts[plant - 1] = (counts[plant - 1] ?? 0) + 1;
      expect(tiles.terrain[i]).not.toBe(WATER);
      expect(tiles.blocked[i]).toBe(0);
      const id = FLORA_IDS[plant - 1] ?? "kapok-tree";
      expect(tiles.floraFood[i]).toBe(world.tuning.flora[id].maxFood);
    }
    expect(counts).toEqual(world.meta.startFlora);
    const scale = (size * size) / (500 * 500);
    FLORA_IDS.forEach((id, f) => {
      expect(counts[f]).toBe(Math.round(FLORA[id].startingCount * scale));
    });
  });

  it("places one of each landmark on dry ground with a clear footprint, Old Kapok near the middle", () => {
    expect(world.landmarks.map((m) => m.type).sort()).toEqual([...LANDMARK_IDS].sort());
    for (const m of world.landmarks) {
      const x = m.x >> 8;
      const y = m.y >> 8;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const i = (y + dy) * size + x + dx;
          expect(tiles.blocked[i]).toBe(1);
          expect(tiles.flora[i]).toBe(0);
          expect(tiles.terrain[i]).not.toBe(WATER);
        }
      }
    }
    const kapok = world.landmarks.find((m) => m.type === "old-kapok");
    expect(Math.abs(((kapok?.x ?? 0) >> 8) - size / 2)).toBeLessThan(size / 3);
    expect(Math.abs(((kapok?.y ?? 0) >> 8) - size / 2)).toBeLessThan(size / 3);
  });

  it("starts every species with at least a pair, on ground it can stand on, grown and in id order", () => {
    const counts = SPECIES_IDS.map(() => 0);
    let last = 0;
    for (const c of world.creatures) {
      counts[c.sp] = (counts[c.sp] ?? 0) + 1;
      expect(c.id).toBeGreaterThan(last);
      last = c.id;
      expect(c.ageTicks).toBeGreaterThanOrEqual(LIFE.adultAgeTicks);
      expect(c.ageTicks).toBeLessThan(c.lifespanTicks);
      const terrain = tiles.terrain[(c.y >> 8) * size + (c.x >> 8)];
      const def = SPECIES[c.speciesId];
      if (!("flies" in def) && !("swims" in def)) expect(terrain).not.toBe(WATER);
    }
    for (const colony of world.colonies) {
      const sp = SPECIES_IDS.indexOf(colony.speciesId);
      counts[sp] = (counts[sp] ?? 0) + 1;
      expect(colony.population).toBeGreaterThan(0);
    }
    expect(counts).toEqual(world.meta.startFauna);
    expect(counts).toEqual(world.census.fauna);
    for (const count of counts) expect(count).toBeGreaterThanOrEqual(2);
  });

  it("starts herd animals in herds", () => {
    const capybaras = world.creatures.filter((c) => c.speciesId === "capybara");
    let withCompany = 0;
    for (const a of capybaras) {
      if (capybaras.some((b) => b !== a && Math.hypot(a.x - b.x, a.y - b.y) < 8 * 256)) withCompany++;
    }
    expect(withCompany).toBeGreaterThan(capybaras.length * 0.8);
  });

  it("names twelve Contenders in the canon lineup, each a grown animal with years enough for the season", () => {
    expect(world.contenders.map((k) => k.speciesId)).toEqual(CONTENDER_LINEUP);
    world.contenders.forEach((k, index) => {
      const c = world.creatures.find((o) => o.id === k.creatureId);
      expect(c?.contender).toBe(index);
      expect(c?.name).toBe(k.name);
      expect(c?.speciesId).toBe(k.speciesId);
      expect(k.name.length).toBeGreaterThan(0);
      expect(k.alive).toBe(true);
      expect((c?.lifespanTicks ?? 0) - (c?.ageTicks ?? 0)).toBeGreaterThan(world.meta.seasonTicks);
    });
    expect(new Set(world.contenders.map((k) => k.creatureId)).size).toBe(12);
  });

  it("rejects sizes and seeds it cannot use", () => {
    expect(() => createWorld({ seed: 1, size: 8 })).toThrow(/size/);
    expect(() => createWorld({ seed: 1.5, size: 64 })).toThrow(/seed/);
    expect(() => createWorld({ seed: 1, size: 64, tuning: { ai: { noSuchNumber: 1 } as never } })).toThrow(
      /Unknown tuning/,
    );
  });
});

describe("the canon world", () => {
  const world = createWorld({ seed: 1 });
  const tiles = world.tiles;
  const n = world.meta.size * world.meta.size;

  it("is 500 by 500 with the canon starting counts", () => {
    expect(world.meta.size).toBe(500);
    SPECIES_IDS.forEach((id, sp) => {
      expect(world.meta.startFauna[sp]).toBe(SPECIES[id].startingCount);
    });
    FLORA_IDS.forEach((id, f) => {
      expect(world.meta.startFlora[f]).toBe(FLORA[id].startingCount);
    });
    expect(world.creatures.length).toBe(3315);
    expect(world.colonies.length).toBe(350);
    expect(world.landmarks.length).toBe(8);
    expect(world.contenders.length).toBe(12);
  });

  it("has six regions that match their character", () => {
    const area = REGION_IDS.map(() => 0);
    const waterNear = REGION_IDS.map(() => 0);
    const high = REGION_IDS.map(() => 0);
    const rock = REGION_IDS.map(() => 0);
    const swamp = REGION_IDS.map(() => 0);
    const open = REGION_IDS.map(() => 0);
    for (let i = 0; i < n; i++) {
      const r = tiles.region[i] ?? 0;
      area[r] = (area[r] ?? 0) + 1;
      if ((tiles.waterDist[i] ?? 255) <= 7) waterNear[r] = (waterNear[r] ?? 0) + 1;
      if ((tiles.elevation[i] ?? 0) >= 2) high[r] = (high[r] ?? 0) + 1;
      const t = TERRAIN_IDS[tiles.terrain[i] ?? 0];
      if (t === "rock") rock[r] = (rock[r] ?? 0) + 1;
      if (t === "swamp") swamp[r] = (swamp[r] ?? 0) + 1;
      if (t === "grass" || t === "mud") open[r] = (open[r] ?? 0) + 1;
    }
    const share = (list: number[], id: (typeof REGION_IDS)[number]): number => {
      const r = REGION_IDS.indexOf(id);
      return (list[r] ?? 0) / Math.max(1, area[r] ?? 0);
    };
    for (const a of area) expect(a).toBeGreaterThan(n * 0.02);
    // Fang River hugs the water; Canopy Ridge is the high ground; Stone Teeth holds the rock; the grove the swamp; the basin the open ground.
    expect(share(waterNear, "fang-river")).toBeGreaterThan(0.95);
    expect(share(high, "canopy-ridge")).toBeGreaterThan(0.7);
    for (const id of REGION_IDS) {
      if (id !== "canopy-ridge" && id !== "fang-river") expect(share(high, id)).toBe(0);
      if (id !== "stone-teeth") expect(share(rock, id)).toBeLessThan(share(rock, "stone-teeth"));
      if (id !== "glowcap-grove") expect(share(swamp, id)).toBeLessThan(share(swamp, "glowcap-grove"));
      if (id !== "mud-basin" && id !== "fang-river") expect(share(open, id)).toBeLessThan(share(open, "mud-basin"));
    }
  });
});
