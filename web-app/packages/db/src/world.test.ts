import { randomUUID } from "node:crypto";
import { type Command, dropPrice, ITEMS, type RegionId, TIME } from "@ecofight/shared";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkLedger } from "./check-ledger";
import { connect, type DbHandle } from "./client";
import {
  attachDropEntity,
  countDropPurchasesSince,
  countDropsSinceTick,
  findDropByClientKey,
  findDropByCommandSeq,
  lastDropInRegion,
  markDrop,
  type PlaceDropCommand,
  placeDrop,
  refundDrop,
} from "./drops";
import {
  DuplicateRequestError,
  GuestNotAllowedError,
  InsufficientSeedsError,
  InvalidInputError,
  InvalidStateError,
  ItemLimitReachedError,
  PriceChangedError,
  RateLimitedError,
  RegionCooldownError,
  SeasonAlreadyActiveError,
  SeasonNotRunningError,
  VoteClosedError,
} from "./errors";
import { adjustBalance, getBalance } from "./ledger";
import { decideMarket, lockMarket, openMarket, placeStake } from "./markets";
import { getCreatureEvents, getSeasonSummary, topContenders, topPredictors } from "./public-queries";
import { ledgerEntries } from "./schema/ledger";
import { worldSnapshots } from "./schema/world";
import { getActiveSponsorship, getCreatureSponsor, setSponsorship } from "./sponsorships";
import { createTestUser, startTestDatabase, type TestDatabase } from "./testing";
import { castVote, closeVote, getOpenVote, openVote } from "./votes";
import {
  commandsAfter,
  createSeason,
  endSeason,
  eventRecord,
  getActiveSeason,
  listContenders,
  listSnapshots,
  loadLatestSnapshot,
  logCommand,
  logEvents,
  pruneSnapshots,
  saveNarration,
  saveSnapshot,
  upsertContenders,
} from "./world";
import { acquireWorldLock } from "./world-lock";

let database: TestDatabase;
let handle: DbHandle;
let seasonId: string;

const seasonInput = {
  worldSeed: "seed-1",
  lengthTicks: 4_320_000,
  floodStartsAtTick: 4_104_000,
  simVersion: "test",
};

beforeAll(async () => {
  database = await startTestDatabase();
  handle = connect(database.url, { max: 6 });
  seasonId = (await createSeason(handle.db, seasonInput)).id;
}, 120_000);

afterAll(async () => {
  await handle?.close();
  await database?.stop();
}, 60_000);

const db = () => handle.db;

async function spectator(seeds: number, guest = false): Promise<string> {
  const userId = await createTestUser(db(), { guest });
  if (seeds > 0) await adjustBalance(db(), { userId, amount: seeds, key: randomUUID(), reason: "test funding" });
  return userId;
}

let nextSeq = 1;
function dropCommand(itemId: PlaceDropCommand["itemId"], x: number, y: number, applyAtTick = 100): PlaceDropCommand {
  return { type: "place-drop", seq: nextSeq++, applyAtTick, itemId, x, y };
}

describe("seasons", () => {
  it("allows one season that has not ended", async () => {
    await expect(createSeason(db(), seasonInput)).rejects.toThrow(SeasonAlreadyActiveError);
    expect((await getActiveSeason(db()))?.id).toBe(seasonId);
  });

  it("writes Contenders by index and keeps each on its creature", async () => {
    const lineup = await upsertContenders(db(), seasonId, [
      { index: 0, creatureId: 501, speciesId: "jaguar", name: "Kira", status: "alive", legacyPoints: 0 },
      { index: 1, creatureId: 502, speciesId: "capybara", name: "Biscuit", status: "alive", legacyPoints: 0 },
    ]);
    expect(lineup.map((c) => c.name)).toEqual(["Kira", "Biscuit"]);
    await upsertContenders(db(), seasonId, [
      { index: 1, creatureId: 502, speciesId: "capybara", name: "Biscuit", status: "fallen", legacyPoints: 40 },
    ]);
    const stored = await listContenders(db(), seasonId);
    expect(stored.map((c) => [c.contenderIndex, c.status, c.legacyPoints])).toEqual([
      [0, "alive", 0],
      [1, "fallen", 40],
    ]);
    await expect(
      upsertContenders(db(), seasonId, [
        { index: 1, creatureId: 999, speciesId: "capybara", name: "Other", status: "alive", legacyPoints: 0 },
      ]),
    ).rejects.toThrow(InvalidStateError);
    await expect(
      upsertContenders(db(), seasonId, [
        { index: 2, creatureId: 7, speciesId: "ant-colony", name: "Hill", status: "alive", legacyPoints: 0 },
      ]),
    ).rejects.toThrow(InvalidInputError);
    expect((await topContenders(db(), { seasonId }))[0]?.name).toBe("Biscuit");
  });
});

describe("drops", () => {
  it("charges a repeated key once and answers it with the first drop", async () => {
    const userId = await spectator(500);
    const clientKey = randomUUID();
    const first = await placeDrop(db(), {
      userId,
      seasonId,
      clientKey,
      regionId: "mud-basin",
      price: 150,
      command: dropCommand("first-aid-kit", 2560, 2816),
    });
    expect(first.repeat).toBe(false);
    expect(first.balance).toBe(350);
    expect(first.drop).toMatchObject({ status: "pending", price: 150, x: 2560, y: 2816, regionId: "mud-basin" });

    // the retry carries a higher price and a new command; both are ignored
    const retry = await placeDrop(db(), {
      userId,
      seasonId,
      clientKey,
      regionId: "mud-basin",
      price: 173,
      command: dropCommand("first-aid-kit", 2560, 2816, 140),
    });
    expect(retry.repeat).toBe(true);
    expect(retry.drop.id).toBe(first.drop.id);
    expect(retry.drop.price).toBe(150);
    expect(retry.command).toEqual(first.command);
    expect(retry.balance).toBe(350);
    expect((await findDropByClientKey(db(), userId, clientKey))?.drop.id).toBe(first.drop.id);

    await expect(
      placeDrop(db(), {
        userId,
        seasonId,
        clientKey,
        regionId: "mud-basin",
        price: 150,
        command: dropCommand("first-aid-kit", 2561, 2816),
      }),
    ).rejects.toThrow(DuplicateRequestError);
    const debits = await db().select().from(ledgerEntries).where(eq(ledgerEntries.userId, userId));
    expect(debits.filter((e) => e.reason === "drop")).toHaveLength(1);
    expect(await getBalance(db(), userId)).toBe(350);
  });

  it("refuses a price outside canon, a reused command seq, a guest and an empty wallet, charging nothing", async () => {
    const userId = await spectator(200);
    const base = { userId, seasonId, regionId: "fang-river" as const };
    await expect(
      placeDrop(db(), { ...base, clientKey: randomUUID(), price: 59, command: dropCommand("water-canteen", 10, 10) }),
    ).rejects.toThrow(InvalidInputError);
    const placed = await placeDrop(db(), {
      ...base,
      clientKey: randomUUID(),
      price: 60,
      command: dropCommand("water-canteen", 10, 10),
    });
    await expect(
      placeDrop(db(), {
        ...base,
        clientKey: randomUUID(),
        price: 60,
        command: { ...dropCommand("water-canteen", 10, 10), seq: placed.command.seq },
      }),
    ).rejects.toThrow(InvalidStateError);
    await expect(
      placeDrop(db(), { ...base, clientKey: randomUUID(), price: 180, command: dropCommand("smoke-bomb", 10, 10) }),
    ).rejects.toThrow(InsufficientSeedsError);
    expect(await getBalance(db(), userId)).toBe(140);
    const guest = await spectator(0, true);
    await expect(
      placeDrop(db(), {
        ...base,
        userId: guest,
        clientKey: randomUUID(),
        price: 60,
        command: dropCommand("water-canteen", 10, 10),
      }),
    ).rejects.toThrow(GuestNotAllowedError);
  });

  it("follows a drop through the world, refunds a rejected one once, and feeds the drop rules", async () => {
    const userId = await spectator(1200);
    const since = new Date(Date.now() - 60_000);
    const landed = await placeDrop(db(), {
      userId,
      seasonId,
      clientKey: randomUUID(),
      regionId: "stone-teeth",
      price: 500,
      command: dropCommand("hornet-nest", 5000, 5000, 300),
    });
    const rejected = await placeDrop(db(), {
      userId,
      seasonId,
      clientKey: randomUUID(),
      regionId: "glowcap-grove",
      price: 575,
      command: dropCommand("hornet-nest", 9000, 9000, 310),
    });
    expect(await getBalance(db(), userId)).toBe(1200 - 500 - 575);

    await attachDropEntity(db(), landed.drop.id, 9001);
    expect((await attachDropEntity(db(), landed.drop.id, 9001)).changed).toBe(false);
    await expect(attachDropEntity(db(), rejected.drop.id, 9001)).rejects.toThrow(InvalidStateError);
    const ref = { seasonId, itemEntityId: 9001 };
    expect((await markDrop(db(), { ...ref, status: "landed", atTick: 400 })).drop.status).toBe("landed");
    const claimed = await markDrop(db(), { ...ref, status: "claimed", atTick: 450, claimedByCreatureId: 77 });
    expect(claimed.drop).toMatchObject({ status: "claimed", claimedByCreatureId: 77, resolvedAtTick: 450 });
    // a replayed landing after a restore changes nothing
    expect((await markDrop(db(), { ...ref, status: "landed", atTick: 400 })).changed).toBe(false);
    await expect(markDrop(db(), { ...ref, status: "expired", atTick: 900 })).rejects.toThrow(InvalidStateError);

    const found = await findDropByCommandSeq(db(), seasonId, rejected.command.seq);
    expect(found?.id).toBe(rejected.drop.id);
    const refund = await refundDrop(db(), { dropId: rejected.drop.id, atTick: 311, commandSeq: rejected.command.seq });
    expect(refund).toMatchObject({ repeat: false, balance: 1200 - 500 });
    expect(refund.entry).toMatchObject({
      reason: "drop-refund",
      amount: 575,
      idempotencyKey: `refund:${rejected.drop.id}`,
    });
    expect(
      (await refundDrop(db(), { dropId: rejected.drop.id, atTick: 311, commandSeq: rejected.command.seq })).repeat,
    ).toBe(true);
    await expect(
      refundDrop(db(), { dropId: landed.drop.id, atTick: 500, commandSeq: landed.command.seq }),
    ).rejects.toThrow(InvalidStateError);
    await expect(markDrop(db(), { dropId: rejected.drop.id, status: "landed", atTick: 330 })).rejects.toThrow(
      InvalidStateError,
    );
    expect(await getBalance(db(), userId)).toBe(700);

    // refunded drops never entered the world, so the rules do not count them
    expect(await countDropPurchasesSince(db(), { seasonId, itemId: "hornet-nest", since })).toBe(1);
    expect(
      await countDropsSinceTick(db(), { seasonId, itemId: "hornet-nest", regionId: "stone-teeth", sinceTick: 0 }),
    ).toEqual({
      inRegion: 1,
      worldwide: 1,
    });
    expect(
      await countDropsSinceTick(db(), { seasonId, itemId: "hornet-nest", regionId: "fang-river", sinceTick: 301 }),
    ).toEqual({ inRegion: 0, worldwide: 0 });
    expect(await lastDropInRegion(db(), { seasonId, regionId: "stone-teeth", itemId: "hornet-nest" })).toMatchObject({
      dropId: landed.drop.id,
      placedAtTick: 300,
    });
    expect(await lastDropInRegion(db(), { seasonId, regionId: "glowcap-grove", itemId: "hornet-nest" })).toBeNull();
    expect(await checkLedger(db())).toEqual([]);
  });

  it("checks the limits and counts the price inside the charge, so simultaneous buyers cannot pass a cap", async () => {
    const rules = (atTick: number, maxPrice: number) => ({
      atTick,
      dayStartTick: 20_000,
      demandSince: new Date(Date.now() - 600_000),
      maxPrice,
    });
    const buy = (
      userId: string,
      regionId: RegionId,
      itemId: PlaceDropCommand["itemId"],
      atTick: number,
      maxPrice: number,
      clientKey = randomUUID(),
    ) =>
      placeDrop(db(), {
        userId,
        seasonId,
        clientKey,
        regionId,
        price: ITEMS[itemId].price,
        command: dropCommand(itemId, 4000, 4000, atTick),
        rules: rules(atTick, maxPrice),
      });
    // two hornet nests already today
    const early = [await spectator(2000), await spectator(2000)];
    await buy(early[0] ?? "", "fang-river", "hornet-nest", 20_100, 1500);
    await buy(early[1] ?? "", "moss-hollow", "hornet-nest", 20_100, 1500);

    // three more at the same moment, in three regions: only one fits under the cap of three a day
    const racers = [await spectator(2000), await spectator(2000), await spectator(2000)];
    const regions: RegionId[] = ["canopy-ridge", "mud-basin", "glowcap-grove"];
    const keys = racers.map(() => randomUUID());
    const results = await Promise.allSettled(
      racers.map((userId, i) => buy(userId, regions[i] ?? "mud-basin", "hornet-nest", 20_100, 1500, keys[i])),
    );
    const won = results.flatMap((r, i) => (r.status === "fulfilled" ? [{ i, result: r.value }] : []));
    expect(won).toHaveLength(1);
    for (const r of results) if (r.status === "rejected") expect(r.reason).toBeInstanceOf(ItemLimitReachedError);
    // the earlier test's claimed nest and these two are the recent purchases it was priced on
    const winner = won[0];
    expect(winner?.result.drop.price).toBe(dropPrice(ITEMS["hornet-nest"].price, 3));
    expect(winner?.result.balance).toBe(2000 - dropPrice(ITEMS["hornet-nest"].price, 3));
    const losers = racers.filter((_, i) => i !== winner?.i);
    for (const userId of losers) expect(await getBalance(db(), userId)).toBe(2000);
    // a retry of the drop that went through is answered with it, before any rule could refuse it
    if (winner !== undefined) {
      const retry = await buy(
        racers[winner.i] ?? "",
        regions[winner.i] ?? "mud-basin",
        "hornet-nest",
        20_150,
        500,
        keys[winner.i],
      );
      expect(retry.repeat).toBe(true);
      expect(retry.drop.id).toBe(winner.result.drop.id);
    }

    // the spectator's own 20 seconds, the region's 30 seconds for an item, and the price the spectator agreed to
    await expect(buy(early[0] ?? "", "stone-teeth", "fruit-crate", 20_150, 240)).rejects.toThrow(RateLimitedError);
    const x = await spectator(500);
    const y = await spectator(500);
    await buy(x, "stone-teeth", "fruit-crate", 20_100, 80);
    await expect(buy(y, "stone-teeth", "fruit-crate", 20_200, 240)).rejects.toThrow(RegionCooldownError);
    await expect(buy(y, "fang-river", "fruit-crate", 20_200, 80)).rejects.toThrow(PriceChangedError);
    expect((await buy(y, "fang-river", "fruit-crate", 20_200, 92)).drop.price).toBe(92);
    expect(await checkLedger(db())).toEqual([]);
  });

  it("never refunds a drop that is in the world, and never puts a refunded one there", async () => {
    const userId = await spectator(500);
    const inWorld = await placeDrop(db(), {
      userId,
      seasonId,
      clientKey: randomUUID(),
      regionId: "mud-basin",
      price: 80,
      command: dropCommand("fruit-crate", 7000, 7000, 30_000),
    });
    await attachDropEntity(db(), inWorld.drop.id, 9500);
    await expect(
      refundDrop(db(), { dropId: inWorld.drop.id, atTick: 30_001, commandSeq: inWorld.command.seq }),
    ).rejects.toThrow(InvalidStateError);
    const rejected = await placeDrop(db(), {
      userId,
      seasonId,
      clientKey: randomUUID(),
      regionId: "mud-basin",
      price: 80,
      command: dropCommand("fruit-crate", 7100, 7000, 30_000),
    });
    await expect(
      refundDrop(db(), { dropId: rejected.drop.id, atTick: 30_001, commandSeq: inWorld.command.seq }),
    ).rejects.toThrow(InvalidStateError);
    await refundDrop(db(), { dropId: rejected.drop.id, atTick: 30_001, commandSeq: rejected.command.seq });
    await expect(attachDropEntity(db(), rejected.drop.id, 9501)).rejects.toThrow(InvalidStateError);
    expect(await getBalance(db(), userId)).toBe(420);
  });
});

describe("the command and event log", () => {
  it("returns the commands after a tick in order, with the highest seq", async () => {
    // seqs and ticks well past the drops above, which logged commands of their own in this season
    const own = seasonId;
    const commands: Command[] = [
      { type: "director-event", seq: 1003, applyAtTick: 50_050, eventId: "fog-bank" },
      { type: "start-flood", seq: 1001, applyAtTick: 50_070 },
      { type: "director-event", seq: 1002, applyAtTick: 50_050, eventId: "rain-burst" },
      { type: "director-event", seq: 1004, applyAtTick: 50_010, eventId: "heatwave" },
    ];
    for (const command of commands) await logCommand(db(), { seasonId: own, command });
    expect((await logCommand(db(), { seasonId: own, command: commands[0] as Command })).repeat).toBe(true);
    await expect(
      logCommand(db(), { seasonId: own, command: { type: "start-flood", seq: 1003, applyAtTick: 50_050 } }),
    ).rejects.toThrow(DuplicateRequestError);
    const after = await commandsAfter(db(), own, 50_010);
    expect(after.commands.map((c) => c.seq)).toEqual([1002, 1003, 1001]);
    expect(after.lastSeq).toBe(1004);
    expect(await commandsAfter(db(), randomUUID(), 0)).toEqual({ commands: [], lastSeq: null });

    const written = await logEvents(db(), own, [
      eventRecord({ type: "hunt-success", tick: 60, x: 1, y: 2, hunterId: 11, preyId: 12 }, 30),
      eventRecord({ type: "weather-changed", tick: 61, regionId: "moss-hollow", weather: "rain" }),
    ]);
    expect(written).toBe(2);
    const prey = await getCreatureEvents(db(), { seasonId: own, creatureId: 12 });
    expect(prey.map((e) => [e.type, e.drama, e.payload.hunterId])).toEqual([["hunt-success", 30, 11]]);
    const narration = await saveNarration(db(), {
      seasonId: own,
      tick: 62,
      kind: "narration",
      source: "template",
      headline: "Rain",
      lines: ["The rain comes."],
      cameraFocus: { kind: "region", id: 1 },
    });
    expect(narration.lines).toEqual(["The rain comes."]);
    await expect(
      saveNarration(db(), { seasonId: own, tick: 62, kind: "narration", source: "template", lines: ["x".repeat(401)] }),
    ).rejects.toThrow(InvalidInputError);
  });
});

describe("votes", () => {
  it("counts one ballot per spectator, boosts as extra votes, and charges a boost once", async () => {
    const opened = await openVote(db(), {
      seasonId,
      inGameDay: 2,
      options: ["rain-burst", "fog-bank", "heatwave"],
      opensAtTick: 1000,
      closesAtTick: 1000 + 6 * TIME.ticksPerHour,
    });
    expect(opened.repeat).toBe(false);
    const again = await openVote(db(), {
      seasonId,
      inGameDay: 2,
      options: ["storm", "drought", "migration"],
      opensAtTick: 1,
      closesAtTick: 2,
    });
    expect(again.repeat).toBe(true);
    expect(again.vote.id).toBe(opened.vote.id);
    await expect(
      openVote(db(), {
        seasonId,
        inGameDay: 3,
        options: ["the-flood", "storm", "fog-bank"],
        opensAtTick: 1,
        closesAtTick: 2,
      }),
    ).rejects.toThrow(InvalidInputError);

    const voteId = opened.vote.id;
    const booster = await spectator(300);
    const key = randomUUID();
    const boosted = await castVote(db(), {
      voteId,
      userId: booster,
      eventId: "heatwave",
      boostSeeds: 50,
      clientKey: key,
      atTick: 1500,
    });
    expect(boosted).toMatchObject({ repeat: false, weight: 3, balance: 250 });
    expect(boosted.entry).toMatchObject({ reason: "vote-boost", amount: -50, refType: "vote_ballot" });
    const retry = await castVote(db(), {
      voteId,
      userId: booster,
      eventId: "heatwave",
      boostSeeds: 50,
      clientKey: key,
      atTick: 1500,
    });
    expect(retry.repeat).toBe(true);
    expect(retry.balance).toBe(250);
    await expect(
      castVote(db(), { voteId, userId: booster, eventId: "heatwave", boostSeeds: 75, clientKey: key, atTick: 1500 }),
    ).rejects.toThrow(DuplicateRequestError);
    await expect(
      castVote(db(), {
        voteId,
        userId: booster,
        eventId: "fog-bank",
        boostSeeds: 0,
        clientKey: randomUUID(),
        atTick: 1500,
      }),
    ).rejects.toThrow(VoteClosedError);
    await expect(
      castVote(db(), {
        voteId,
        userId: booster,
        eventId: "fog-bank",
        boostSeeds: 30,
        clientKey: randomUUID(),
        atTick: 1500,
      }),
    ).rejects.toThrow(InvalidInputError);

    const free = await spectator(0);
    const plain = await castVote(db(), {
      voteId,
      userId: free,
      eventId: "fog-bank",
      boostSeeds: 0,
      clientKey: randomUUID(),
      atTick: 1500,
    });
    expect(plain).toMatchObject({ weight: 1, entry: null, balance: 0 });
    const poor = await spectator(10);
    await expect(
      castVote(db(), {
        voteId,
        userId: poor,
        eventId: "fog-bank",
        boostSeeds: 25,
        clientKey: randomUUID(),
        atTick: 1500,
      }),
    ).rejects.toThrow(InsufficientSeedsError);
    await expect(
      castVote(db(), { voteId, userId: poor, eventId: "storm", boostSeeds: 0, clientKey: randomUUID(), atTick: 1500 }),
    ).rejects.toThrow(InvalidInputError);

    const tallies = (await getOpenVote(db(), seasonId))?.options.map((o) => [o.eventId, o.tally]);
    expect(tallies).toEqual([
      ["rain-burst", 0],
      ["fog-bank", 1],
      ["heatwave", 3],
    ]);
    const closed = await closeVote(db(), voteId, null);
    expect(closed).toMatchObject({ changed: true, vote: { status: "closed", winnerEventId: null } });
    expect((await closeVote(db(), voteId, "heatwave")).vote.winnerEventId).toBe("heatwave");
    expect((await closeVote(db(), voteId, "heatwave")).changed).toBe(false);
    await expect(closeVote(db(), voteId, "fog-bank")).rejects.toThrow(InvalidStateError);
    await expect(
      castVote(db(), {
        voteId,
        userId: poor,
        eventId: "fog-bank",
        boostSeeds: 0,
        clientKey: randomUUID(),
        atTick: 1500,
      }),
    ).rejects.toThrow(VoteClosedError);
    expect(await getOpenVote(db(), seasonId)).toBeNull();
    expect(await checkLedger(db())).toEqual([]);
  });
});

describe("sponsorship", () => {
  it("keeps one active sponsorship per spectator and shows the first sponsor of a creature", async () => {
    const a = await spectator(0);
    const b = await spectator(0);
    const first = await setSponsorship(db(), { seasonId, userId: a, creatureId: 501, displayName: " Ana " });
    expect(first.sponsorship).toMatchObject({ creatureId: 501, displayName: "Ana" });
    expect(first.sponsorship?.contenderId).not.toBeNull();
    expect((await setSponsorship(db(), { seasonId, userId: a, creatureId: 501, displayName: "Ana" })).changed).toBe(
      false,
    );
    await setSponsorship(db(), { seasonId, userId: b, creatureId: 501, displayName: "Ben" });
    expect((await getCreatureSponsor(db(), { seasonId, creatureId: 501 }))?.displayName).toBe("Ana");
    const moved = await setSponsorship(db(), { seasonId, userId: a, creatureId: 640, displayName: "Ana" });
    expect(moved.ended?.creatureId).toBe(501);
    expect((await getActiveSponsorship(db(), { seasonId, userId: a }))?.creatureId).toBe(640);
    expect((await getCreatureSponsor(db(), { seasonId, creatureId: 501 }))?.displayName).toBe("Ben");
    await expect(
      setSponsorship(db(), { seasonId, userId: b, creatureId: 3, displayName: "x".repeat(25) }),
    ).rejects.toThrow(InvalidInputError);
  });
});

describe("snapshots", () => {
  it("saves, loads the newest usable one, and prunes by the retention rule", async () => {
    const day = TIME.ticksPerDay;
    const state = (n: number) => new Uint8Array([1, 2, 3, n % 256]);
    const save = (tick: number, kind: "periodic" | "season-start" | "shutdown" | "season-end") =>
      saveSnapshot(db(), {
        seasonId,
        tick,
        kind,
        schemaVersion: 1,
        simVersion: "test",
        state: state(tick),
        checksum: `c${tick}`,
        instanceId: "test",
      });
    await save(0, "season-start");
    // 3 in-game days of periodic snapshots, 12 a day, plus one shutdown snapshot
    const ticks: number[] = [];
    for (let i = 0; i < 36; i++) ticks.push(i * (day / 12) + 300);
    for (const tick of ticks) await save(tick, "periodic");
    await save(15_000, "shutdown");

    const latest = await loadLatestSnapshot(db(), seasonId);
    expect(latest?.tick).toBe(ticks[35]);
    expect(latest?.state).toEqual(state(ticks[35] ?? 0));
    expect(latest?.sizeBytes).toBe(4);
    await db()
      .update(worldSnapshots)
      .set({ discardedAt: sql`now()` })
      .where(eq(worldSnapshots.id, latest?.id ?? ""));
    expect((await loadLatestSnapshot(db(), seasonId))?.tick).toBe(ticks[34]);

    const deleted = await pruneSnapshots(db(), seasonId);
    const kept = await listSnapshots(db(), seasonId);
    const keptPeriodic = kept.filter((s) => s.kind === "periodic").map((s) => s.tick);
    // the newest 20, and the first of days 0 and 1 (day 2's first is among the newest 20)
    const expected = [...ticks.slice(16), ticks[0], ticks[12]].sort((x, y) => (y ?? 0) - (x ?? 0));
    expect(keptPeriodic).toEqual(expected);
    expect(deleted).toBe(36 - 22);
    expect(
      kept
        .filter((s) => s.kind !== "periodic")
        .map((s) => s.kind)
        .sort(),
    ).toEqual(["season-start", "shutdown"]);
    expect(await pruneSnapshots(db(), seasonId)).toBe(0);
  });
});

describe("ending a season", () => {
  it("voids its markets, closes its vote, ends its sponsorships, and refuses new drops", async () => {
    const a = await spectator(500);
    const b = await spectator(500);
    const { market } = await openMarket(db(), {
      seasonId,
      kind: "next-to-fall",
      key: "next-to-fall:1",
      subject: {},
      opensAtTick: 0,
      locksAtTick: 50_000,
      options: [
        { key: "0", label: "Kira" },
        { key: "1", label: "Biscuit" },
      ],
    });
    const optionOf = (key: string) => market.options.find((o) => o.key === key)?.id ?? "";
    await placeStake(db(), {
      userId: a,
      marketId: market.id,
      optionId: optionOf("0"),
      amount: 100,
      clientKey: randomUUID(),
      atTick: 5,
    });
    await placeStake(db(), {
      userId: b,
      marketId: market.id,
      optionId: optionOf("1"),
      amount: 200,
      clientKey: randomUUID(),
      atTick: 5,
    });
    const { market: winnerMarket } = await openMarket(db(), {
      seasonId,
      kind: "season-winner",
      key: "season-winner",
      subject: {},
      opensAtTick: 0,
      locksAtTick: 10,
      options: [
        { key: "0", label: "Kira" },
        { key: "1", label: "Biscuit" },
      ],
    });
    await lockMarket(db(), winnerMarket.id);
    // decided before the end, but its payout had not gone through: settled as decided, not voided
    const c = await spectator(500);
    const d = await spectator(500);
    const { market: decided } = await openMarket(db(), {
      seasonId,
      kind: "next-to-fall",
      key: "next-to-fall:2",
      subject: {},
      opensAtTick: 0,
      locksAtTick: 50_000,
      options: [
        { key: "0", label: "Kira" },
        { key: "1", label: "Biscuit" },
      ],
    });
    for (const [userId, key] of [
      [c, "0"],
      [d, "1"],
    ] as const) {
      await placeStake(db(), {
        userId,
        marketId: decided.id,
        optionId: decided.options.find((o) => o.key === key)?.id ?? "",
        amount: 100,
        clientKey: randomUUID(),
        atTick: 5,
      });
    }
    await decideMarket(db(), { marketId: decided.id, winningOptionKey: "1", atTick: 70_000 });
    await openVote(db(), {
      seasonId,
      inGameDay: 9,
      options: ["rain-burst", "fog-bank", "heatwave"],
      opensAtTick: 1,
      closesAtTick: 2,
    });
    await saveSnapshot(db(), {
      seasonId,
      tick: 99_999,
      kind: "season-end",
      schemaVersion: 1,
      simVersion: "test",
      state: new Uint8Array([9]),
      checksum: "end",
      instanceId: "test",
    });

    const result = await endSeason(db(), { seasonId, atTick: 100_000, winnerContenderIndex: 0 });
    expect(result.repeat).toBe(false);
    expect(result.season.status).toBe("ended");
    expect(result.voidedMarkets.map((m) => m.market.status).sort()).toEqual(["settled", "void", "void"]);
    expect(await getBalance(db(), c)).toBe(400);
    expect(await getBalance(db(), d)).toBe(590); // the pool of 200, less the 5% cut
    expect(result.closedVotes).toHaveLength(1);
    expect(result.endedSponsorships.length).toBeGreaterThanOrEqual(2);
    expect(await getBalance(db(), a)).toBe(500);
    expect(await getBalance(db(), b)).toBe(500);
    expect((await endSeason(db(), { seasonId, atTick: 100_001, winnerContenderIndex: 0 })).repeat).toBe(true);

    const summary = await getSeasonSummary(db(), seasonId);
    expect(summary?.winner?.name).toBe("Kira");
    expect(summary?.season.status).toBe("ended");
    await expect(
      placeDrop(db(), {
        userId: a,
        seasonId,
        clientKey: randomUUID(),
        regionId: "mud-basin",
        price: 80,
        command: dropCommand("fruit-crate", 1, 1),
      }),
    ).rejects.toThrow(SeasonNotRunningError);
    await expect(setSponsorship(db(), { seasonId, userId: a, creatureId: 1, displayName: "A" })).rejects.toThrow(
      SeasonNotRunningError,
    );

    // after the season, only its first and last snapshots stay
    await pruneSnapshots(db(), seasonId);
    expect((await listSnapshots(db(), seasonId)).map((s) => s.kind).sort()).toEqual(["season-end", "season-start"]);
    const next = await createSeason(db(), seasonInput);
    expect(next.number).toBe(2);
    // only the market settled as decided counts; the voided ones do not
    expect((await topPredictors(db())).map((p) => [p.userId, p.netSeeds])).toEqual([
      [d, 90],
      [c, -100],
    ]);
    expect(await checkLedger(db())).toEqual([]);
  });
});

describe("ending a season while spends are in flight", () => {
  /** Holds a spectator's wallet row from another connection, as a slow moment inside a spend would. */
  async function holdWallet(userId: string): Promise<() => Promise<void>> {
    const client = await handle.pool.connect();
    await client.query("begin");
    await client.query("insert into wallets (user_id) values ($1) on conflict do nothing", [userId]);
    await client.query("select user_id from wallets where user_id = $1 for update", [userId]);
    return async () => {
      await client.query("commit");
      client.release();
    };
  }
  const settle = (promise: Promise<unknown>): Promise<unknown> =>
    promise.then(
      () => "ok",
      (error: unknown) => error,
    );
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it("finishes, without a deadlock, against a stake and against a boosted ballot", async () => {
    for (const kind of ["stake", "ballot"] as const) {
      const season = (await getActiveSeason(db())) ?? (await createSeason(db(), seasonInput));
      const userId = await spectator(500);
      let spend: () => Promise<unknown>;
      if (kind === "stake") {
        const { market } = await openMarket(db(), {
          seasonId: season.id,
          kind: "survive-the-night",
          key: `race:${randomUUID()}`,
          subject: { contenderIndex: 0, day: 1 },
          opensAtTick: 0,
          locksAtTick: 1000,
          options: [
            { key: "yes", label: "yes" },
            { key: "no", label: "no" },
          ],
        });
        const optionId = market.options[0]?.id ?? "";
        spend = () =>
          placeStake(db(), { userId, marketId: market.id, optionId, amount: 100, clientKey: randomUUID(), atTick: 5 });
      } else {
        const { vote } = await openVote(db(), {
          seasonId: season.id,
          inGameDay: 1,
          options: ["rain-burst", "fog-bank", "fruit-bloom"],
          opensAtTick: 0,
          closesAtTick: 1000,
        });
        spend = () =>
          castVote(db(), {
            voteId: vote.id,
            userId,
            eventId: "rain-burst",
            boostSeeds: 25,
            clientKey: randomUUID(),
            atTick: 5,
          });
      }
      const release = await holdWallet(userId);
      const spending = settle(spend()); // takes its market or vote row, then waits for the wallet row
      await pause(300);
      const ending = settle(endSeason(db(), { seasonId: season.id, atTick: 50, winnerContenderIndex: null }));
      await pause(300); // endSeason now holds the season row and waits for that market or vote row
      await release();
      const [spent, ended] = await Promise.all([spending, ending]);
      expect(ended).toBe("ok");
      expect(spent).toBe("ok");
      // the stake went in first and the season's end returned it; the ballot's boost bought its vote
      expect(await getBalance(db(), userId)).toBe(kind === "stake" ? 500 : 475);
    }
    expect(await checkLedger(db())).toEqual([]);
  });
});

describe("the world lock", () => {
  it("is held by one session at a time, can be taken again after release, and reports a lost session", async () => {
    const lost: Error[] = [];
    const a = acquireWorldLock(database.url, { heartbeatMs: 0 });
    const b = acquireWorldLock(database.url, { heartbeatMs: 200, onLost: (error) => lost.push(error) });
    try {
      expect(await a.tryAcquire()).toBe(true);
      expect(await a.tryAcquire()).toBe(true);
      expect(await b.tryAcquire()).toBe(false);
      expect(b.held).toBe(false);
      await a.release();
      expect(a.held).toBe(false);
      expect(await b.tryAcquire()).toBe(true);
      expect(await a.tryAcquire()).toBe(false);

      // the database ends b's session: b is told, and a can take over
      const admin = new pg.Client({ connectionString: database.url });
      await admin.connect();
      try {
        await admin.query(
          `select pg_terminate_backend(pid) from pg_locks
           where locktype = 'advisory' and granted and pid <> pg_backend_pid()`,
        );
      } finally {
        await admin.end();
      }
      const deadline = Date.now() + 5_000;
      while (lost.length === 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
      expect(lost).toHaveLength(1);
      expect(b.held).toBe(false);
      expect(await a.tryAcquire()).toBe(true);
      expect(await b.tryAcquire()).toBe(false);
    } finally {
      await a.release();
      await b.release();
    }
  });
});
