import { describe, expect, it } from "vitest";
import { watchClock } from "./watch-time";

const MINUTE = 60_000;
const clock = () => watchClock({ blockMs: 5 * MINUTE, maxGapMs: 1.5 * MINUTE, forgetAfterMs: 60 * MINUTE });

/** Runs a check every minute from minute 0; `who(m)` says who is active at minute m. Returns the minutes each user earned at. */
function run(minutes: number, who: (minute: number) => string[]): Record<string, number[]> {
  const watch = clock();
  const earned: Record<string, number[]> = {};
  for (let m = 0; m <= minutes; m++) {
    for (const user of watch.check(m * MINUTE, who(m))) earned[user] = [...(earned[user] ?? []), m];
  }
  return earned;
}

describe("watch clock", () => {
  it("pays after each full five minutes of watching, never sooner", () => {
    expect(run(20, () => ["ana"])).toEqual({ ana: [5, 10, 15, 20] });
  });

  it("pays nothing to someone who shows up for one check in every five minutes", () => {
    expect(run(60, (m) => (m % 5 === 0 ? ["blip"] : []))).toEqual({});
  });

  it("counts only time between two checks in a row, and keeps a count across a break", () => {
    // active minutes 0-3 (3 counted), away at 4-5, back 6-8 (2 more): the fifth counted minute ends at minute 8
    const earned = run(8, (m) => (m === 4 || m === 5 ? [] : ["cal"]));
    expect(earned).toEqual({ cal: [8] });
  });

  it("counts one account once however many tabs it has", () => {
    expect(run(5, () => ["dee", "dee", "dee"])).toEqual({ dee: [5] });
  });

  it("caps one gap, so a stalled timer cannot bank time in one go", () => {
    const watch = clock();
    expect(watch.check(0, ["eve"])).toEqual([]);
    expect(watch.check(30 * MINUTE, ["eve"])).toEqual([]); // counted as 1.5 minutes, not 30
    expect(watch.check(31 * MINUTE, ["eve"])).toEqual([]);
    expect(watch.check(32 * MINUTE, ["eve"])).toEqual([]);
    expect(watch.check(33 * MINUTE, ["eve"])).toEqual([]); // 1.5 + 1 + 1 + 1 = 4.5
    expect(watch.check(34 * MINUTE, ["eve"])).toEqual(["eve"]);
  });

  it("forgets an unfinished count after an hour away", () => {
    const watch = clock();
    for (let m = 0; m <= 4; m++) watch.check(m * MINUTE, ["fay"]); // 4 minutes banked
    for (let m = 5; m <= 66; m++) watch.check(m * MINUTE, []);
    const back: number[] = [];
    for (let m = 67; m <= 72; m++) if (watch.check(m * MINUTE, ["fay"]).length) back.push(m);
    expect(back).toEqual([72]); // a fresh five minutes, not one
  });
});
