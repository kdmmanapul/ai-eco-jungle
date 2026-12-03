import { LIFE, TUNING } from "@ecofight/shared";
import { describe, expect, it } from "vitest";
import { startFlee } from "./creatures";
import { GOAL_HIDE, GOAL_SLEEP } from "./goals";
import { strike } from "./interact";
import { getRuntime } from "./runtime";
import { finishGround, flatWorld, ofType, plant, put, run, runUntil, setHour, setTerrain } from "./testing";

// Hunting and its four endings, and what prey does about it: alarm, hiding, sleeping lightly (game design section 3).
const CALM = { weather: { changePermille: 0 } };
const ASLEEP = { goal: GOAL_SLEEP, action: "rest", activity: "sleep" } as const;

describe("hunting", () => {
  it("runs down sleeping prey, kills it, and eats from the carcass", () => {
    // Certain kill: with the kill chance at its ceiling, the few strikes that only wound still finish prey this weak.
    const world = flatWorld({ tuning: { ...CALM, hunt: { killPermille: 1000 } } });
    setHour(world, 22);
    const jaguar = put(world, "jaguar", 10, 10, { hunger: 8000 });
    const prey = put(world, "capybara", 15, 10, { ...ASLEEP, health: 3000 });
    const preyId = prey.id;
    const { events, reached } = runUntil(world, 200, () => prey.health <= 0);
    expect(reached).toBe(true);
    const started = ofType(events, "hunt-started")[0];
    expect(started?.hunterId).toBe(jaguar.id);
    expect(started?.preyId).toBe(preyId);
    const death = ofType(events, "creature-died")[0];
    expect(death?.creatureId).toBe(preyId);
    expect(death?.cause).toBe("killed");
    expect(death?.killerId).toBe(jaguar.id);
    expect(jaguar.kills).toBe(1);
    const carcass = world.items.find((i) => i.kind === "carcass");
    expect(carcass?.speciesId).toBe("capybara");
    // It strikes, then eats until it is full, a bite at a time; what it leaves stays for others.
    expect(jaguar.activity).toBe("strike");
    run(world, 150);
    expect(jaguar.hunger).toBeLessThan(500);
    expect(jaguar.meals).toBeGreaterThanOrEqual(2);
    expect(carcass?.energy ?? 0).toBeLessThan(TUNING.species.capybara.mass);
    expect(carcass?.energy ?? 0).toBeGreaterThan(0);
  });

  it("marks the prey as hunted through the hunter's action and target", () => {
    const world = flatWorld({ tuning: CALM });
    setHour(world, 22);
    const jaguar = put(world, "jaguar", 10, 10, { hunger: 8000 });
    const prey = put(world, "tapir", 17, 10, ASLEEP);
    runUntil(world, 20, () => jaguar.action === "hunt");
    expect(jaguar.action).toBe("hunt");
    expect(jaguar.targetId).toBe(prey.id);
    expect(jaguar.activity).toBe("run");
  });

  it("does not hunt on a full stomach", () => {
    const world = flatWorld({ tuning: CALM });
    setHour(world, 22);
    const jaguar = put(world, "jaguar", 10, 10, { hunger: 1000 });
    put(world, "capybara", 13, 10, ASLEEP);
    const events = run(world, 100);
    expect(ofType(events, "hunt-started").length).toBe(0);
    expect(jaguar.action).not.toBe("hunt");
  });

  it("ends a strike in a kill, a wound, a miss, or prey that fights back", () => {
    const world = flatWorld({ tuning: CALM });
    const rt = getRuntime(world);
    const seen = new Set<string>();
    let wounded = 0;
    let hunterHurt = 0;
    for (let i = 0; i < 300; i++) {
      const jaguar = put(world, "jaguar", 10, 10, { hunger: 8000 });
      const tapir = put(world, "tapir", 10, 10);
      jaguar.action = "hunt";
      jaguar.targetId = tapir.id;
      rt.events = [];
      strike(world, rt, jaguar);
      for (const e of rt.events) {
        if (e.type.startsWith("hunt-")) seen.add(e.type);
        if (e.type === "hunt-wounded") {
          wounded++;
          expect(tapir.health).toBe(10000 - TUNING.hunt.woundDamage);
          expect(tapir.action).toBe("flee");
        }
        if (e.type === "hunt-repelled") {
          hunterHurt++;
          expect(jaguar.health).toBe(10000 - TUNING.hunt.repelDamage);
          expect(tapir.action).toBe("flee");
        }
        if (e.type === "hunt-missed") expect(tapir.health).toBe(10000);
        if (e.type === "hunt-success") expect(tapir.health).toBe(0);
      }
      // Clear the stage for the next strike.
      world.creatures.length = 0;
      world.items.length = 0;
      world.census.fauna.fill(0);
    }
    expect([...seen].sort()).toEqual(["hunt-missed", "hunt-repelled", "hunt-success", "hunt-wounded"]);
    expect(wounded).toBeGreaterThan(20);
    expect(hunterHurt).toBeGreaterThan(10);
  });

  it("favors the strong: a strong hunter kills weak prey more often than strong prey", () => {
    const world = flatWorld({ tuning: CALM });
    const rt = getRuntime(world);
    const kills = (preyStrength: number): number => {
      let count = 0;
      for (let i = 0; i < 400; i++) {
        const jaguar = put(world, "jaguar", 10, 10, { strength: 90 });
        const prey = put(world, "capybara", 10, 10, { strength: preyStrength });
        jaguar.targetId = prey.id;
        rt.events = [];
        strike(world, rt, jaguar);
        if (prey.health <= 0) count++;
        world.creatures.length = 0;
        world.items.length = 0;
        world.census.fauna.fill(0);
      }
      return count;
    };
    expect(kills(10)).toBeGreaterThan(kills(90) + 40);
  });

  it("gives up a chase it cannot win, and rests", () => {
    const world = flatWorld({ size: 64, tuning: CALM });
    setHour(world, 22);
    const python = put(world, "python", 10, 32, { hunger: 9000 });
    const toucan = put(world, "toucan", 12, 32, ASLEEP);
    const { reached } = runUntil(world, 400, () => python.action === "hunt");
    expect(reached).toBe(true);
    // Wake the bird: it flies off faster than a python can follow.
    startFlee(toucan, world.meta.tick, 200, python.id);
    toucan.heading = 0;
    const gone = runUntil(world, 300, () => python.action !== "hunt");
    expect(gone.reached).toBe(true);
    expect(toucan.health).toBe(10000);
    expect(python.energy).toBeLessThan(10000);
  });
});

describe("what prey does", () => {
  it("flees a hunter it sees coming", () => {
    const world = flatWorld({ size: 48, tuning: CALM });
    const jaguar = put(world, "jaguar", 10, 24, { hunger: 8000 });
    const capybara = put(world, "capybara", 15, 24);
    const { reached } = runUntil(world, 30, () => capybara.action === "flee");
    expect(reached).toBe(true);
    expect(capybara.targetId).toBe(jaguar.id);
    expect(capybara.fear).toBeGreaterThan(5000);
    const x = capybara.x;
    run(world, 10);
    // It runs away from the hunter, which is to its west.
    expect(capybara.x).toBeGreaterThan(x);
    expect(capybara.activity).toBe("run");
  });

  it("spreads alarm through a herd: when one bolts, its neighbors bolt too", () => {
    const world = flatWorld({ tuning: CALM });
    const herd = [put(world, "capybara", 10, 10), put(world, "capybara", 11, 10), put(world, "capybara", 10, 11)];
    const far = put(world, "capybara", 28, 28);
    const first = herd[0];
    if (first === undefined) throw new Error("no herd");
    startFlee(first, world.meta.tick, 40, -1);
    let bolted = 0;
    runUntil(world, 12, () => {
      bolted = herd.filter((c) => c.action === "flee").length;
      return bolted === herd.length;
    });
    expect(bolted).toBe(herd.length);
    expect(far.action).not.toBe("flee");
  });

  it("hides a fleeing monkey in a tree, where a hunter on foot cannot follow", () => {
    const world = flatWorld({ tuning: CALM });
    plant(world, "kapok-tree", 16, 10);
    const jaguar = put(world, "jaguar", 10, 10, { hunger: 8000 });
    const monkey = put(world, "monkey", 16, 10);
    const { reached } = runUntil(world, 60, () => monkey.goal === GOAL_HIDE);
    expect(reached).toBe(true);
    expect(monkey.activity).toBe("hide");
    const until = monkey.busyUntilTick;
    expect(until - world.meta.tick).toBeGreaterThanOrEqual(TUNING.hunt.hideTicksMin - 1);
    run(world, 60);
    expect(monkey.health).toBe(10000);
    expect(jaguar.action).not.toBe("hunt");
    expect(jaguar.kills).toBe(0);
  });

  it("lets a sleeper notice a hunter much later than one that is awake", () => {
    const world = flatWorld({ tuning: CALM });
    setHour(world, 23);
    // A fed jaguar walking past: not hunting, so only its nearness can give it away.
    put(world, "jaguar", 10, 10);
    const awake = put(world, "capybara", 12, 10, { hunger: 7000 });
    const asleep = put(world, "capybara", 10, 12, ASLEEP);
    run(world, 10);
    expect(awake.action).toBe("flee");
    expect(asleep.goal).toBe(GOAL_SLEEP);
  });

  it("keeps the young beside their mother", () => {
    const world = flatWorld({ tuning: CALM });
    const mother = put(world, "tapir", 20, 16);
    const young = put(world, "tapir", 12, 16, { ageTicks: 100, parentId: mother.id, motherId: mother.id });
    expect(young.ageTicks).toBeLessThan(LIFE.adultAgeTicks);
    const { reached } = runUntil(world, 400, () => Math.abs(mother.x - young.x) < 2 * 256);
    expect(reached).toBe(true);
    expect(young.action).toBe("flock");
  });

  it("does not see a crocodile lying still at the bank, which lunges at whatever comes down to drink", () => {
    const world = flatWorld({ tuning: CALM });
    setTerrain(world, "water", 14, 0, 16, 31);
    finishGround(world);
    // Hungry enough to hunt, not yet hungry enough to leave its spot and go looking.
    const croc = put(world, "crocodile", 14, 10, { hunger: 5500 });
    const capybara = put(world, "capybara", 9, 10, { thirst: 8000 });
    const preyId = capybara.id;
    const { events, reached } = runUntil(world, 600, () => croc.action === "hunt" || croc.kills > 0);
    expect(reached).toBe(true);
    const launched = ofType(events, "hunt-started").find((e) => e.hunterId === croc.id);
    expect(launched?.preyId).toBe(preyId);
    // It got close: a moving hunter would have been seen from further off.
    expect(Math.abs((launched?.x ?? 0) - capybara.x)).toBeLessThan(3 * 256);
  });
});

describe("rivals", () => {
  it("has two grown jaguars of the same sex square up; the loser is hurt and driven off", () => {
    const world = flatWorld({ tuning: { ...CALM, ai: { rivalFightPermille: 1000 } } });
    const a = put(world, "jaguar", 10, 10, { hunger: 3000 });
    const b = put(world, "jaguar", 11, 10, { hunger: 3000 });
    const { events, reached } = runUntil(world, 20, () => a.activity === "fight");
    expect(reached).toBe(true);
    expect(b.activity).toBe("fight");
    const started = ofType(events, "fight-started");
    expect(started.length).toBe(1);
    const after = run(world, TUNING.hunt.fightTicks + 2);
    const ended = ofType(after, "fight-ended");
    expect(ended.length).toBe(1);
    const loser = ended[0]?.loserId === a.id ? a : b;
    const winner = loser === a ? b : a;
    expect(ended[0]?.winnerId).toBe(winner.id);
    // The blow, less at most a moment of healing.
    expect(loser.health).toBeGreaterThanOrEqual(10000 - TUNING.hunt.fightDamage);
    expect(loser.health).toBeLessThan(10000 - TUNING.hunt.fightDamage + 100);
    expect(winner.health).toBe(10000);
    expect(loser.action).toBe("flee");
  });

  it("does not set a male against a female, or the young against anyone", () => {
    const world = flatWorld({ tuning: { ...CALM, ai: { rivalFightPermille: 1000 } } });
    put(world, "jaguar", 10, 10, { hunger: 3000, sex: 0 });
    put(world, "jaguar", 11, 10, { hunger: 3000, sex: 1 });
    put(world, "jaguar", 10, 11, { hunger: 3000, ageTicks: 200 });
    const events = run(world, 60);
    expect(ofType(events, "fight-started").length).toBe(0);
  });
});
