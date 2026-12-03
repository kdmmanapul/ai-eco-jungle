import { type PickableEventId, TIME, VOTE } from "@ecofight/shared";
import { createWorld } from "@ecofight/sim";
import { describe, expect, it } from "vitest";
import { createVoteManager, type VoteRow, type VoteStore, winnerOf } from "./votes";

const FIRST_DAWN = 21 * TIME.ticksPerHour;

function setup(start: (id: PickableEventId) => string | null = () => null) {
  const world = createWorld({ seed: 3, size: 60 });
  const rows = new Map<string, VoteRow>();
  const started: string[] = [];
  const sent: VoteRow[] = [];
  const store: VoteStore = {
    async open(v) {
      const row: VoteRow = {
        id: `v${rows.size + 1}`,
        inGameDay: v.inGameDay,
        status: "open",
        options: v.options.map((eventId) => ({ eventId, tally: 0 })),
        closesAtTick: v.closesAtTick,
        winnerEventId: null,
      };
      rows.set(row.id, row);
      return row;
    },
    async close(id, winnerEventId) {
      const before = rows.get(id);
      if (!before) throw new Error("no such vote");
      const row = { ...before, status: "closed" as const, winnerEventId };
      rows.set(id, row);
      return row;
    },
  };
  const manager = createVoteManager({
    world: () => world,
    store,
    propose: async () => ["rain-burst", "fog-bank", "migration"],
    start: (id) => {
      const refusal = start(id);
      if (!refusal) started.push(id);
      return refusal;
    },
    changed: (v) => sent.push(v),
  });
  const at = async (tick: number) => {
    world.meta.tick = tick;
    manager.observe();
    await manager.idle();
  };
  /** A stored ballot: the database keeps the tally, and the manager is told so it can show it. */
  const ballot = (eventId: PickableEventId, weight = 1) => {
    const v = manager.current();
    if (!v) throw new Error("no open vote");
    const row = rows.get(v.id);
    if (row)
      rows.set(v.id, {
        ...row,
        options: row.options.map((o) => (o.eventId === eventId ? { ...o, tally: o.tally + weight } : o)),
      });
    manager.counted(v.id, eventId, weight);
  };
  return { world, manager, rows, started, sent, at, ballot };
}

describe("the daily vote", () => {
  it("opens once at dawn with three options and closes six in-game hours later with the winner started", async () => {
    const t = setup();
    await t.at(FIRST_DAWN);
    await t.at(FIRST_DAWN); // the same dawn again (a restored world) opens nothing new
    expect(t.rows.size).toBe(1);
    expect(t.manager.current()).toMatchObject({
      status: "open",
      inGameDay: 1,
      closesAtTick: FIRST_DAWN + VOTE.openHours * TIME.ticksPerHour,
    });
    t.ballot("fog-bank");
    t.ballot("migration", 3); // one boosted ballot
    t.ballot("fog-bank");
    await t.at(FIRST_DAWN + VOTE.openHours * TIME.ticksPerHour);
    expect(t.manager.current()).toMatchObject({ status: "closed", winnerEventId: "migration" });
    expect(t.started).toEqual(["migration"]);
    expect(t.sent.at(-1)).toMatchObject({ status: "closed", winnerEventId: "migration" });
  });

  it("runs nothing when nobody voted, and records a winner the pacing rules would not start", async () => {
    const empty = setup();
    await empty.at(FIRST_DAWN);
    await empty.at(FIRST_DAWN + VOTE.openHours * TIME.ticksPerHour);
    expect(empty.manager.current()).toMatchObject({ status: "closed", winnerEventId: null });
    expect(empty.started).toEqual([]);

    const refused = setup(() => "too-soon");
    await refused.at(FIRST_DAWN);
    refused.ballot("rain-burst");
    await refused.at(FIRST_DAWN + VOTE.openHours * TIME.ticksPerHour);
    expect(refused.manager.current()).toMatchObject({ status: "closed", winnerEventId: "rain-burst" });
    expect(refused.started).toEqual([]);
  });

  it("breaks a tie in favour of the option listed first, and holds no vote during The Flood", async () => {
    const tie: VoteRow = {
      id: "v",
      inGameDay: 1,
      status: "open",
      closesAtTick: 0,
      winnerEventId: null,
      options: [
        { eventId: "heatwave", tally: 2 },
        { eventId: "storm", tally: 2 },
        { eventId: "fog-bank", tally: 1 },
      ],
    };
    expect(winnerOf(tie)).toBe("heatwave");
    const t = setup();
    t.world.meta.floodStartTick = FIRST_DAWN - 10;
    await t.at(FIRST_DAWN);
    expect(t.manager.current()).toBeNull();
  });
});
