import { dailyClaimAmount, dayAtTick, dropPrice, ITEMS, TIME } from "@ecofight/shared";
import { createWorld } from "@ecofight/sim";
import { describe, expect, it } from "vitest";
import { checkDropTarget, dayStartTick, dropRegion } from "./drop-rules";

describe("drop prices", () => {
  it("follow the worked example in the economy doc", () => {
    const base = ITEMS["first-aid-kit"].price;
    expect([0, 1, 4, 10, 13, 14, 40].map((n) => dropPrice(base, n))).toEqual([150, 173, 240, 375, 443, 450, 450]);
  });

  it("stop at three times the base for every item", () => {
    for (const item of Object.values(ITEMS)) expect(dropPrice(item.price, 1000)).toBe(item.price * 3);
  });
});

describe("the daily claim", () => {
  it("pays 100, then 10 more a day, up to 200 from day 11", () => {
    expect([1, 2, 3, 10, 11, 12, 300].map(dailyClaimAmount)).toEqual([100, 110, 120, 190, 200, 200, 200]);
  });
});

describe("where a drop may land", () => {
  const world = createWorld({ seed: 4, size: 60 });
  world.meta.tick = 20_000;
  const middle = 30 * 256;
  const kit = { itemId: "first-aid-kit" as const, x: middle, y: middle };

  it("accepts a point on the map and names its region", () => {
    const target = checkDropTarget(world, kit);
    expect(target).toMatchObject({ ok: true });
    expect(target.ok && target.regionId).toBe(dropRegion(world, middle, middle));
  });

  it("refuses a point off the map", () => {
    expect(checkDropTarget(world, { ...kit, x: 61 * 256 })).toMatchObject({ ok: false, code: "INVALID_TARGET" });
    expect(dropRegion(world, -1, middle)).toBeNull();
  });

  it("refuses everything once the season has ended", () => {
    const over = createWorld({ seed: 4, size: 60 });
    over.env.seasonEnded = true;
    expect(checkDropTarget(over, kit)).toMatchObject({ ok: false, code: "SEASON_NOT_RUNNING" });
  });

  it("finds the first tick of an in-game day", () => {
    const firstMidnight = (24 - TIME.startHour) * TIME.ticksPerHour;
    expect(dayStartTick(100)).toBe(0);
    expect(dayStartTick(firstMidnight - 1)).toBe(0);
    expect(dayStartTick(firstMidnight)).toBe(firstMidnight);
    expect(dayStartTick(firstMidnight + 5000)).toBe(firstMidnight);
    expect(dayAtTick(dayStartTick(firstMidnight + TIME.ticksPerDay + 7))).toBe(3);
  });
});
