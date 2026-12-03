import { DIRECTOR_RULES, type NarrationLine, type SimEvent, TIME } from "@ecofight/shared";
import { createWorld, type World } from "@ecofight/sim";
import { beforeEach, describe, expect, it } from "vitest";
import { createBreaker } from "./breaker";
import { ModelCallError, type ModelClient } from "./claude";
import { EventLog } from "./digest";
import { checkPick, createDirector, type DirectorRecord } from "./director";
import { textProblem } from "./filter";
import { createNarrator, fillTemplate, type Narration } from "./narrator";
import { SYSTEM_PROMPT } from "./prompt";

let world: World;
beforeEach(() => {
  world = createWorld({ seed: 5, size: 60 });
  world.meta.tick = 50_000; // well into a season, long before The Flood
});

const usage = { inputTokens: 100, outputTokens: 20, cacheReadTokens: 80 };
const answering =
  (json: unknown): ModelClient =>
  async () => ({ json, model: "test-model", usage });
const star = () => {
  const k = world.contenders[0];
  if (!k) throw new Error("the test world has no Contenders");
  return k;
};
const fell = (): SimEvent => ({
  type: "contender-fell",
  tick: world.meta.tick,
  x: 2000,
  y: 2000,
  contenderIndex: 0,
  creatureId: star().creatureId,
  cause: "drowned",
  killerId: null,
  legacyPoints: 12,
});

describe("the director's rules", () => {
  it("never accepts the flood or anything off the list", () => {
    expect(checkPick("the-flood", world, [], -1e9)).toBe("not-pickable");
    expect(checkPick("meteor-strike", world, [], -1e9)).toBe("not-pickable");
    expect(checkPick("rain-burst", world, [], -1e9)).toBeNull();
  });

  it("allows one disaster an hour", () => {
    const now = world.meta.tick;
    const history = [{ eventId: "storm" as const, tick: now - DIRECTOR_RULES.eventGapTicks - 1 }];
    expect(checkPick("drought", world, history, -1e9)).toBe("disaster-too-soon");
    expect(checkPick("fog-bank", world, history, -1e9)).toBeNull(); // a minor event is fine
    world.meta.tick = now + DIRECTOR_RULES.disasterGapTicks;
    expect(checkPick("drought", world, history, -1e9)).toBeNull();
  });

  it("keeps events apart, does not repeat one within a day, and stops for the flood", () => {
    const now = world.meta.tick;
    expect(checkPick("fog-bank", world, [{ eventId: "rain-burst", tick: now - 100 }], -1e9)).toBe("too-soon");
    expect(checkPick("rain-burst", world, [{ eventId: "rain-burst", tick: now - TIME.ticksPerDay + 10 }], -1e9)).toBe(
      "same-event-too-soon",
    );
    expect(checkPick("heatwave", world, [], now - 100)).toBe("weather-conflict");
    world.meta.tick = world.meta.floodStartTick;
    expect(checkPick("rain-burst", world, [], -1e9)).toBe("during-flood");
  });

  it("refuses a second disaster and anything outside the list, even when Claude asks", async () => {
    const started: string[] = [];
    const records: DirectorRecord[] = [];
    let answer: unknown = { event: "storm", reason: "The air is too still." };
    const director = createDirector({
      world,
      model: async () => ({ json: answer, model: "test-model", usage }),
      intervalMs: 1000,
      digest: () => createNarrator({ world, model: null, intervalMs: 1, watching: () => 1, emit: () => {} }).peek(),
      lastRainTotemTick: () => -1e9,
      start: (id) => started.push(id),
      save: (r) => records.push(r),
    });
    director.pump(10_000);
    await director.idle();
    expect(started).toEqual(["storm"]);

    world.meta.tick += DIRECTOR_RULES.eventGapTicks + 5; // ten minutes later: a minor event would pass, a disaster must not
    answer = { event: "river-surge", reason: "More water." };
    director.pump(20_000);
    await director.idle();
    answer = { event: "the-flood", reason: "Let us end it." };
    director.pump(30_000);
    await director.idle();

    expect(started).toEqual(["storm"]);
    expect(records.map((r) => [r.eventId, r.accepted, r.refusal])).toEqual([
      ["storm", true, null],
      ["river-surge", false, "disaster-too-soon"],
      [null, false, "unusable"], // not in the schema's list, so it never reaches the rules
    ]);
  });

  it("starts the vote's winner through the same rules, and proposes three minor events without Claude", async () => {
    const started: string[] = [];
    const director = createDirector({
      world,
      model: null,
      intervalMs: 1000,
      digest: () => createNarrator({ world, model: null, intervalMs: 1, watching: () => 1, emit: () => {} }).peek(),
      lastRainTotemTick: () => -1e9,
      start: (id) => started.push(id),
    });
    expect(director.request("the-flood")).toBe("not-pickable");
    expect(director.request("fruit-bloom")).toBeNull();
    expect(director.request("fog-bank")).toBe("too-soon");
    expect(started).toEqual(["fruit-bloom"]);
    const options = await director.proposeVote();
    expect(new Set(options).size).toBe(3);
    expect(options).not.toContain("storm");
  });
});

describe("the narrator", () => {
  const run = async (model: ModelClient | null, events: SimEvent[] = [fell()]) => {
    const lines: NarrationLine[] = [];
    const saved: Narration[] = [];
    const narrator = createNarrator({
      world,
      model,
      intervalMs: 1000,
      watching: () => 3,
      emit: (line) => lines.push(line),
      save: (n) => saved.push(n),
      lineGapMs: 0,
    });
    narrator.observe(events);
    narrator.pump(10_000);
    await narrator.idle();
    await new Promise((done) => setTimeout(done, 20));
    return { lines, saved, narrator };
  };

  it("speaks from a template when there is no API key", async () => {
    const { lines, saved } = await run(null);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.source).toBe("template");
    expect(lines[0]?.text).toContain(star().name);
    expect(lines[0]?.text).not.toMatch(/[{}]/);
    expect(saved[0]).toMatchObject({ source: "template", accepted: true });
  });

  it("uses Claude's lines when they pass, and points the camera only at what the digest offered", async () => {
    const { lines, saved } = await run(
      answering({
        lines: ["The river took one today.", "It usually does."],
        headline: "A Contender falls",
        cameraFocus: { kind: "creature", id: "c999999" },
      }),
    );
    expect(lines.map((l) => l.text)).toEqual(["The river took one today.", "It usually does."]);
    expect(lines[0]).toMatchObject({
      source: "claude",
      headline: "A Contender falls",
      cameraFocus: { kind: "none", id: 0 },
      total: 2,
    });
    expect(lines[1]?.headline).toBeUndefined();
    expect(saved[0]).toMatchObject({ source: "claude", accepted: true, model: "test-model", usage });
  });

  it("falls back to a template when the answer is unusable, a refusal or an error", async () => {
    const withLink = await run(
      answering({
        lines: ["See www.example.com for more."],
        headline: "News",
        cameraFocus: { kind: "none", id: null },
      }),
    );
    expect(withLink.lines[0]?.source).toBe("template");
    expect(withLink.saved[0]?.accepted).toBe(false);

    const wrongShape = await run(answering({ lines: [], headline: "" }));
    expect(wrongShape.lines[0]?.source).toBe("template");

    const refused = await run(async () => {
      throw new ModelCallError("refusal", "the model declined");
    });
    expect(refused.lines[0]?.source).toBe("template");
    expect(refused.saved[0]?.accepted).toBe(false);
  });

  it("stops calling after three failures in a row", async () => {
    let calls = 0;
    const lines: NarrationLine[] = [];
    const narrator = createNarrator({
      world,
      model: async () => {
        calls++;
        throw new ModelCallError("timeout", "the call timed out");
      },
      intervalMs: 1000,
      watching: () => 1,
      emit: (line) => lines.push(line),
      lineGapMs: 0,
    });
    for (let n = 1; n <= 5; n++) {
      narrator.observe([fell()]);
      narrator.pump(n * 2000);
      await narrator.idle();
    }
    expect(calls).toBe(3);
    expect(narrator.breaker.state).toBe("open");
    await new Promise((done) => setTimeout(done, 20));
    expect(lines).toHaveLength(5); // the commentary itself never stopped
  });

  it("says nothing and calls nothing when nobody is watching or nothing happened", async () => {
    let calls = 0;
    const lines: NarrationLine[] = [];
    const counting: ModelClient = async () => {
      calls++;
      return { json: {}, model: "m", usage };
    };
    const empty = createNarrator({
      world,
      model: counting,
      intervalMs: 1000,
      watching: () => 0,
      emit: (l) => lines.push(l),
    });
    empty.observe([fell()]);
    empty.pump(10_000);
    const quiet = createNarrator({
      world,
      model: counting,
      intervalMs: 1000,
      watching: () => 5,
      emit: (l) => lines.push(l),
    });
    quiet.pump(10_000);
    await Promise.all([empty.idle(), quiet.idle()]);
    expect(calls).toBe(0);
    expect(lines).toHaveLength(0);
  });
});

describe("the pieces", () => {
  it("scores a fallen Contender far above an ordinary birth, and merges repeats", () => {
    const log = new EventLog();
    const parent = world.creatures.find((c) => c.contender < 0);
    if (!parent) throw new Error("no ordinary creature");
    const birth: SimEvent = {
      type: "birth",
      tick: world.meta.tick,
      x: parent.x,
      y: parent.y,
      creatureId: parent.id,
      parentId: parent.id,
      speciesId: parent.speciesId,
    };
    log.add(world, [birth, birth, birth, fell()]);
    const events = log.drain();
    expect(events[0]).toMatchObject({ type: "contender-fell", score: 100 });
    expect(events[1]).toMatchObject({ type: "birth", count: 3 });
    expect(log.drain()).toHaveLength(0);
  });

  it("filters links, handles, markup and the words the product does not use", () => {
    expect(textProblem("The jaguar waits by the river.")).toBeNull();
    expect(textProblem("Read more at https://example.com")).not.toBeNull();
    expect(textProblem("Thanks @someone")).not.toBeNull();
    expect(textProblem("<b>bold</b>")).not.toBeNull();
    expect(textProblem("What are the odds?")).not.toBeNull();
    expect(textProblem("Place your bets")).not.toBeNull();
  });

  it("fills every slot of a template", () => {
    expect(fillTemplate("{name} claims the {item} in {region}.", null)).toBe(
      "something claims the gift in the jungle.",
    );
  });

  it("keeps the cached part of the prompt free of anything that changes", () => {
    expect(SYSTEM_PROMPT).toBe(SYSTEM_PROMPT.trim());
    expect(SYSTEM_PROMPT).not.toMatch(/\d{4}-\d{2}-\d{2}|tick \d|season-\d/);
    expect(SYSTEM_PROMPT.length).toBeGreaterThan(2500); // comfortably past the smallest size the API will cache
  });

  it("opens the breaker after repeated failures and tries once after the wait", () => {
    const breaker = createBreaker({ failures: 2, openMs: 1000 });
    breaker.failure(0);
    expect(breaker.allow(1)).toBe(true);
    breaker.failure(1);
    expect(breaker.allow(500)).toBe(false);
    expect(breaker.allow(1002)).toBe(true); // the trial call
    expect(breaker.allow(1003)).toBe(false);
    breaker.success();
    expect(breaker.allow(1004)).toBe(true);
  });
});
