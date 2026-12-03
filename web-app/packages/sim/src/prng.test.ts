import { describe, expect, it } from "vitest";
import { chance, makeStream, makeStreams, nextU32, randInt, randRange, STREAMS, streamOf } from "./prng";

describe("the seeded generator", () => {
  it("gives the same numbers for the same seed and label", () => {
    const a = makeStream(42, "decisions");
    const b = makeStream(42, "decisions");
    for (let i = 0; i < 100; i++) expect(nextU32(a)).toBe(nextU32(b));
  });

  it("gives different numbers for a different seed or label", () => {
    const base = Array.from(
      { length: 8 },
      (
        (s) => () =>
          nextU32(s)
      )(makeStream(42, "decisions")),
    );
    const otherSeed = Array.from(
      { length: 8 },
      (
        (s) => () =>
          nextU32(s)
      )(makeStream(43, "decisions")),
    );
    const otherLabel = Array.from(
      { length: 8 },
      (
        (s) => () =>
          nextU32(s)
      )(makeStream(42, "flora")),
    );
    expect(otherSeed).not.toEqual(base);
    expect(otherLabel).not.toEqual(base);
  });

  it("keeps the streams independent: drawing from one does not move another", () => {
    const rng = makeStreams(7);
    const flora = streamOf(rng, "flora");
    const expected = [...makeStream(7, "weather")];
    for (let i = 0; i < 50; i++) nextU32(flora);
    expect(rng.weather).toEqual(expected);
    expect(Object.keys(rng).sort()).toEqual([...STREAMS].sort());
  });

  it("stays inside the range asked for and reaches both ends", () => {
    const s = makeStream(1, "test");
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      const n = randInt(s, 6);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThan(6);
      seen.add(n);
      const r = randRange(s, -3, 3);
      expect(r).toBeGreaterThanOrEqual(-3);
      expect(r).toBeLessThanOrEqual(3);
    }
    expect(seen.size).toBe(6);
    expect(randRange(s, 5, 5)).toBe(5);
  });

  it("rolls chances per thousand", () => {
    const s = makeStream(1, "test");
    let hits = 0;
    for (let i = 0; i < 10000; i++) if (chance(s, 250)) hits++;
    expect(hits).toBeGreaterThan(2300);
    expect(hits).toBeLessThan(2700);
    expect(chance(s, 0)).toBe(false);
    expect(chance(s, 1000)).toBe(true);
  });

  it("refuses a world without the stream", () => {
    expect(() => streamOf({}, "flora")).toThrow(/no random stream/);
  });
});
