import { type SimEvent, SPECIES_IDS, TIME } from "@ecofight/shared";
import { createWorld, type World } from "@ecofight/sim";
import { beforeEach, describe, expect, it } from "vitest";
import {
  createMarketManager,
  isDawn,
  type MarketManager,
  type MarketRow,
  type MarketStore,
  type NewMarket,
} from "./markets";

// The store here keeps markets in memory and records what was asked of it; the real one is the database.
function memoryStore() {
  const rows = new Map<string, MarketRow>();
  const calls: string[] = [];
  /** How many of the next payouts fail, as a database outage would make them. */
  const failing = { settles: 0 };
  let n = 0;
  const get = (id: string): MarketRow => {
    const row = rows.get(id);
    if (!row) throw new Error(`no market ${id}`);
    return row;
  };
  const store: MarketStore = {
    async open(m: NewMarket) {
      const id = `m${++n}`;
      const row: MarketRow = {
        id,
        kind: m.kind,
        status: "open",
        subject: m.subject,
        opensAtTick: m.opensAtTick,
        locksAtTick: m.locksAtTick,
        options: m.options.map((o, i) => ({ id: `${id}o${i}`, key: o.key, label: o.label, poolSeeds: 0 })),
        poolSeeds: 0,
        winningOptionId: null,
        cutSeeds: null,
        decision: null,
      };
      rows.set(id, row);
      calls.push(`open ${m.kind}`);
      return row;
    },
    async decide(id, winningKey, tick) {
      const row = get(id);
      if (row.decision) return row.decision; // the first decision stands
      const decision = { winningKey, atTick: tick };
      rows.set(id, { ...row, decision });
      return decision;
    },
    async lock(id) {
      const row = { ...get(id), status: "locked" as const };
      rows.set(id, row);
      calls.push(`lock ${row.kind}`);
      return row;
    },
    async settle(id, winningKey) {
      if (failing.settles > 0) {
        failing.settles--;
        throw new Error("the database is unreachable");
      }
      const before = get(id);
      const row = {
        ...before,
        status: "settled" as const,
        winningOptionId: before.options.find((o) => o.key === winningKey)?.id ?? null,
        cutSeeds: 0,
      };
      rows.set(id, row);
      calls.push(`settle ${row.kind} ${winningKey}`);
      return row;
    },
    async cancel(id) {
      const row = { ...get(id), status: "void" as const };
      rows.set(id, row);
      calls.push(`void ${row.kind}`);
      return row;
    },
  };
  return { store, rows, calls, failing };
}

let world: World;
let memory: ReturnType<typeof memoryStore>;
let manager: MarketManager;
let snapshots = 0;
const FIRST_DAWN = 21 * TIME.ticksPerHour;

const at = async (tick: number, events: SimEvent[] = []) => {
  world.meta.tick = tick;
  manager.observe(events);
  await manager.idle();
};
const fall = (index: number): SimEvent => {
  const k = world.contenders[index];
  if (!k) throw new Error("no such Contender");
  k.alive = false;
  return {
    type: "contender-fell",
    tick: world.meta.tick,
    x: 0,
    y: 0,
    contenderIndex: index,
    creatureId: k.creatureId,
    cause: "killed",
    killerId: null,
    legacyPoints: 0,
  };
};
const kinds = (status: string) => [...memory.rows.values()].filter((m) => m.status === status).map((m) => m.kind);

beforeEach(() => {
  world = createWorld({ seed: 9, size: 60 });
  memory = memoryStore();
  snapshots = 0;
  manager = createMarketManager({
    world: () => world,
    store: memory.store,
    beforeSettle: async () => {
      snapshots++;
    },
    changed: () => {},
  });
});

describe("prediction markets", () => {
  it("knows when dawn is", () => {
    expect(isDawn(FIRST_DAWN)).toBe(true);
    expect(isDawn(FIRST_DAWN + TIME.ticksPerDay)).toBe(true);
    expect(isDawn(0)).toBe(false);
    expect(isDawn(FIRST_DAWN + 1)).toBe(false);
  });

  it("opens the season-long markets once, however often it is asked", async () => {
    manager.ensure();
    manager.ensure();
    await manager.idle();
    expect(memory.calls).toEqual(["open season-winner", "open next-to-fall"]);
    const winner = [...memory.rows.values()].find((m) => m.kind === "season-winner");
    expect(winner?.options).toHaveLength(world.contenders.length);
    expect(winner?.locksAtTick).toBe(world.meta.seasonTicks / 2);
  });

  it("runs a day of markets: open at dawn, lock at midday and dusk, settle at the next dawn", async () => {
    await at(FIRST_DAWN);
    const alive = world.contenders.filter((k) => k.alive).length;
    expect(kinds("open").filter((k) => k === "survive-the-night")).toHaveLength(alive);
    expect(kinds("open").filter((k) => k === "population-over-under")).toHaveLength(1);

    await at(FIRST_DAWN + 7 * TIME.ticksPerHour); // midday
    expect(kinds("locked")).toEqual(["population-over-under"]);
    await at(FIRST_DAWN + 13 * TIME.ticksPerHour); // dusk
    expect(kinds("locked").filter((k) => k === "survive-the-night")).toHaveLength(alive);

    const population = [...memory.rows.values()].find((m) => m.kind === "population-over-under");
    const speciesIndex = SPECIES_IDS.findIndex((id) => id === population?.subject.speciesId);
    world.census.fauna[speciesIndex] = (world.census.fauna[speciesIndex] ?? 0) + 3; // the species grew overnight
    memory.calls.length = 0;
    await at(FIRST_DAWN + TIME.ticksPerDay);
    expect(memory.calls.filter((c) => c === "settle survive-the-night yes")).toHaveLength(alive);
    expect(memory.calls).toContain("settle population-over-under over");
    expect(snapshots).toBeGreaterThan(0); // a snapshot is taken before any result is paid
    expect(kinds("open").filter((k) => k === "survive-the-night")).toHaveLength(alive); // and the new day's markets are open
  });

  it("handles a Contender's death: who fell next, their night, and a fresh market", async () => {
    manager.ensure();
    await at(FIRST_DAWN);
    memory.calls.length = 0;
    await at(FIRST_DAWN + 100, [fall(3)]); // before dusk: that Contender's night market is void
    expect(memory.calls).toContain("settle next-to-fall 3");
    expect(memory.calls).toContain("void survive-the-night");
    expect(memory.calls).toContain("open next-to-fall");

    await at(FIRST_DAWN + 13 * TIME.ticksPerHour); // dusk: the rest lock
    memory.calls.length = 0;
    await at(FIRST_DAWN + 14 * TIME.ticksPerHour, [fall(5)]); // after dusk: the answer is known early
    expect(memory.calls).toContain("settle survive-the-night no");
    expect(memory.calls).toContain("settle next-to-fall 5");
  });

  it("ends the season: the winner's market is settled and everything else is void", async () => {
    manager.ensure();
    await at(FIRST_DAWN);
    memory.calls.length = 0;
    world.env.seasonEnded = true;
    await at(FIRST_DAWN + 500, [{ type: "season-ended", tick: FIRST_DAWN + 500, winnerContenderIndex: 4 }]);
    expect(memory.calls).toContain("settle season-winner 4");
    expect(memory.calls).toContain("void next-to-fall");
    expect(kinds("open")).toHaveLength(0);
    expect(kinds("locked")).toHaveLength(0);
  });

  it("does not open a market twice after a restart", async () => {
    manager.ensure();
    await at(FIRST_DAWN);
    const before = memory.rows.size;
    const again = createMarketManager({
      world: () => world,
      store: memory.store,
      beforeSettle: async () => {},
      changed: () => {},
    });
    again.resume([...memory.rows.values()], [...memory.rows.values()]);
    again.ensure();
    world.meta.tick = FIRST_DAWN;
    again.observe([]); // the restored world reaches the same dawn again
    await again.idle();
    expect(memory.rows.size).toBe(before);
  });

  it("voids 'who falls next' when two Contenders fall in the same tick", async () => {
    manager.ensure();
    await at(FIRST_DAWN);
    memory.calls.length = 0;
    await at(FIRST_DAWN + 100, [fall(2), fall(7)]);
    expect(memory.calls).toContain("void next-to-fall");
    expect(memory.calls.filter((c) => c.startsWith("settle next-to-fall"))).toEqual([]);
  });

  it("retries a payout that failed, and pays it once", async () => {
    manager.ensure();
    await at(FIRST_DAWN);
    memory.calls.length = 0;
    memory.failing.settles = 1;
    await at(FIRST_DAWN + 100, [fall(3)]);
    expect(memory.calls).not.toContain("settle next-to-fall 3");
    await new Promise((done) => setTimeout(done, 2300)); // the first retry comes two seconds later
    expect(memory.calls.filter((c) => c === "settle next-to-fall 3")).toHaveLength(1);
  });

  it("after a restart, pays a market as it was decided, not by what happens next", async () => {
    manager.ensure();
    await at(FIRST_DAWN);
    memory.failing.settles = 1;
    await at(FIRST_DAWN + 100, [fall(3)]); // decided for 3; the payout fails, then the process stops
    manager.reset(); // stops its retries, as a crash would
    const decided = [...memory.rows.values()].find((m) => m.kind === "next-to-fall" && m.decision !== null);
    expect(decided?.decision).toEqual({ winningKey: "3", atTick: FIRST_DAWN + 100 });
    expect(decided?.status).toBe("open");

    memory.calls.length = 0;
    const again = createMarketManager({
      world: () => world,
      store: memory.store,
      beforeSettle: async () => {},
      changed: () => {},
    });
    again.resume([...memory.rows.values()], [...memory.rows.values()]);
    world.meta.tick = FIRST_DAWN + 200;
    again.observe([fall(6)]); // a later death must not decide the old market (it settles the one opened after it)
    await again.idle();
    const old = memory.rows.get(decided?.id ?? "");
    expect(old?.status).toBe("settled");
    expect(old?.options.find((o) => o.id === old.winningOptionId)?.key).toBe("3");
  });
});
