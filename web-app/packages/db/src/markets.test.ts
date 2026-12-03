import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkLedger } from "./check-ledger";
import { connect, type DbHandle } from "./client";
import {
  DuplicateRequestError,
  InvalidStateError,
  MarketNotOpenError,
  NotFoundError,
  OptionConflictError,
  StakeOutOfRangeError,
} from "./errors";
import { adjustBalance, getBalance } from "./ledger";
import { decideMarket, lockMarket, type MarketView, openMarket, placeStake, settleMarket, voidMarket } from "./markets";
import { ledgerEntries } from "./schema/ledger";
import { stakes } from "./schema/markets";
import { computeShares } from "./shares";
import { createTestUser, startTestDatabase, type TestDatabase } from "./testing";
import { createSeason } from "./world";

// Prediction markets end to end (economy.md section 2; overview.md walkthrough c).

let database: TestDatabase;
let handle: DbHandle;
let seasonId: string;

beforeAll(async () => {
  database = await startTestDatabase();
  handle = connect(database.url, { max: 6 });
  const season = await createSeason(handle.db, {
    worldSeed: "test",
    lengthTicks: 4_320_000,
    floodStartsAtTick: 4_104_000,
    simVersion: "test",
  });
  seasonId = season.id;
}, 120_000);

afterAll(async () => {
  await handle?.close();
  await database?.stop();
}, 60_000);

const db = () => handle.db;

async function spectator(name: string, seeds: number): Promise<string> {
  const userId = await createTestUser(db(), { name });
  await adjustBalance(db(), { userId, amount: seeds, key: randomUUID(), reason: "test funding" });
  return userId;
}

async function market(keys: readonly string[]): Promise<MarketView> {
  const { market } = await openMarket(db(), {
    seasonId,
    kind: "survive-the-night",
    key: `test:${randomUUID()}`,
    subject: { contenderIndex: 0, day: 1 },
    opensAtTick: 0,
    locksAtTick: 1000,
    options: keys.map((key) => ({ key, label: key })),
  });
  return market;
}

function optionId(view: MarketView, key: string): string {
  const option = view.options.find((o) => o.key === key);
  if (option === undefined) throw new Error(`no option ${key}`);
  return option.id;
}

const stake = (userId: string, view: MarketView, key: string, amount: number, clientKey = randomUUID()) =>
  placeStake(db(), { userId, marketId: view.id, optionId: optionId(view, key), amount, clientKey, atTick: 10 });

const ledgerRows = async (userId: string) =>
  (await db().select().from(ledgerEntries).where(eq(ledgerEntries.userId, userId))).length;

describe("computeShares", () => {
  it("matches the worked example of economy.md section 2", () => {
    const pool = [
      { id: "ana", optionId: "yes", amount: 100 },
      { id: "ben", optionId: "yes", amount: 200 },
      { id: "chi", optionId: "yes", amount: 300 },
      { id: "dev", optionId: "no", amount: 400 },
      { id: "eli", optionId: "no", amount: 1000 },
    ];
    const survives = computeShares(pool, "yes");
    expect(survives.outcome).toBe("settled");
    expect([...survives.awards.values()]).toEqual([316, 633, 950, 0, 0]);
    expect(survives.cut).toBe(101);
    const falls = computeShares(pool, "no");
    expect([...falls.awards.values()]).toEqual([0, 0, 0, 542, 1357]);
    expect(falls.cut).toBe(101);
  });
});

describe("settleMarket", () => {
  it("settles the worked example end to end, and a second settlement awards nothing more", async () => {
    const people = {
      ana: await spectator("Ana", 500),
      ben: await spectator("Ben", 500),
      chi: await spectator("Chi", 500),
      dev: await spectator("Dev", 500),
      eli: await spectator("Eli", 1000),
    };
    const kira = await market(["yes", "no"]);
    await stake(people.ana, kira, "yes", 100);
    await stake(people.ben, kira, "yes", 200);
    await stake(people.chi, kira, "yes", 300);
    await stake(people.dev, kira, "no", 400);
    const eli = await stake(people.eli, kira, "no", 1000);
    expect(eli.marketPoolTotal).toBe(2000);
    expect(eli.optionPoolTotal).toBe(1400);

    await lockMarket(db(), kira.id);
    await expect(stake(people.ana, kira, "yes", 50)).rejects.toThrow(MarketNotOpenError);

    const result = await settleMarket(db(), { marketId: kira.id, winningOptionKey: "yes", atTick: 2000 });
    expect(result.outcome).toBe("settled");
    expect(result.cut).toBe(101);
    expect(result.market.status).toBe("settled");
    expect(result.market.cutAmount).toBe(101);
    expect(result.credits.map((c) => c.amount).sort((a, b) => a - b)).toEqual([316, 633, 950]);
    expect(await getBalance(db(), people.ana)).toBe(500 - 100 + 316);
    expect(await getBalance(db(), people.ben)).toBe(500 - 200 + 633);
    expect(await getBalance(db(), people.chi)).toBe(500 - 300 + 950);
    expect(await getBalance(db(), people.dev)).toBe(100);
    expect(await getBalance(db(), people.eli)).toBe(0);
    const rows = await db().select().from(stakes).where(eq(stakes.marketId, kira.id));
    expect(rows.map((s) => [s.status, s.awardedAmount]).sort()).toEqual(
      [
        ["lost", 0],
        ["lost", 0],
        ["won", 316],
        ["won", 633],
        ["won", 950],
      ].sort(),
    );

    const before = await ledgerRows(people.ana);
    const again = await settleMarket(db(), { marketId: kira.id, winningOptionKey: "yes", atTick: 2001 });
    expect(again.repeat).toBe(true);
    expect(again.credits).toEqual([]);
    expect(await ledgerRows(people.ana)).toBe(before);
    expect(await getBalance(db(), people.ana)).toBe(716);
    await expect(settleMarket(db(), { marketId: kira.id, winningOptionKey: "no", atTick: 2001 })).rejects.toThrow(
      /different winner/,
    );
    expect(await checkLedger(db())).toEqual([]);
  });

  it("settles the other branch of the example: Dev 542, Eli 1,357", async () => {
    const dev = await spectator("Dev", 400);
    const eli = await spectator("Eli", 1000);
    const others = [await spectator("Ana", 100), await spectator("Ben", 200), await spectator("Chi", 300)];
    const kira = await market(["yes", "no"]);
    await stake(others[0] ?? "", kira, "yes", 100);
    await stake(others[1] ?? "", kira, "yes", 200);
    await stake(others[2] ?? "", kira, "yes", 300);
    await stake(dev, kira, "no", 400);
    await stake(eli, kira, "no", 1000);
    await lockMarket(db(), kira.id);
    const result = await settleMarket(db(), { marketId: kira.id, winningOptionKey: "no", atTick: 2000 });
    expect(result.cut).toBe(101);
    expect(await getBalance(db(), dev)).toBe(542);
    expect(await getBalance(db(), eli)).toBe(1357);
  });

  it("settles once when two settlements race", async () => {
    const a = await spectator("A", 100);
    const b = await spectator("B", 100);
    const view = await market(["yes", "no"]);
    await stake(a, view, "yes", 50);
    await stake(b, view, "no", 50);
    await lockMarket(db(), view.id);
    const second = connect(database.url, { max: 2 });
    try {
      const results = await Promise.all([
        settleMarket(db(), { marketId: view.id, winningOptionKey: "yes", atTick: 2000 }),
        settleMarket(second.db, { marketId: view.id, winningOptionKey: "yes", atTick: 2000 }),
      ]);
      expect(results.map((r) => r.repeat).sort()).toEqual([false, true]);
    } finally {
      await second.close();
    }
    expect(await getBalance(db(), a)).toBe(50 + 95);
    expect(await getBalance(db(), b)).toBe(50);
  });
});

describe("void markets", () => {
  it("voids a market with no stakes, with no cut", async () => {
    const view = await market(["yes", "no"]);
    await lockMarket(db(), view.id);
    const result = await settleMarket(db(), { marketId: view.id, winningOptionKey: "yes", atTick: 2000 });
    expect(result).toMatchObject({ outcome: "void", cut: 0, credits: [] });
    expect(result.market).toMatchObject({ status: "void", voidReason: "no-stakes", cutAmount: 0 });
  });

  it("voids a market staked on one side only and returns every stake in full", async () => {
    const a = await spectator("A", 300);
    const b = await spectator("B", 300);
    const view = await market(["yes", "no"]);
    await stake(a, view, "yes", 120);
    await stake(a, view, "yes", 30);
    await stake(b, view, "yes", 200);
    await lockMarket(db(), view.id);
    const result = await settleMarket(db(), { marketId: view.id, winningOptionKey: "yes", atTick: 2000 });
    expect(result.outcome).toBe("void");
    expect(result.market.voidReason).toBe("one-sided");
    expect(result.cut).toBe(0);
    expect(result.credits.map((c) => c.amount).sort((x, y) => x - y)).toEqual([30, 120, 200]);
    expect(await getBalance(db(), a)).toBe(300);
    expect(await getBalance(db(), b)).toBe(300);
    const again = await settleMarket(db(), { marketId: view.id, winningOptionKey: "yes", atTick: 2001 });
    expect(again.repeat).toBe(true);
    expect(await getBalance(db(), a)).toBe(300);
  });

  it("voids a market where nobody picked the winner", async () => {
    const a = await spectator("A", 300);
    const b = await spectator("B", 300);
    const view = await market(["0", "1", "2"]);
    await stake(a, view, "0", 100);
    await stake(b, view, "1", 250);
    await lockMarket(db(), view.id);
    const result = await settleMarket(db(), { marketId: view.id, winningOptionKey: "2", atTick: 2000 });
    expect(result.market).toMatchObject({ status: "void", voidReason: "no-stake-on-winner", cutAmount: 0 });
    expect(await getBalance(db(), a)).toBe(300);
    expect(await getBalance(db(), b)).toBe(300);
  });

  it("voids an open market that cannot be decided", async () => {
    const a = await spectator("A", 300);
    const b = await spectator("B", 300);
    const view = await market(["yes", "no"]);
    await stake(a, view, "yes", 100);
    await stake(b, view, "no", 100);
    const result = await voidMarket(db(), { marketId: view.id, reason: "subject-died", atTick: 500 });
    expect(result.market).toMatchObject({ status: "void", voidReason: "subject-died", cutAmount: 0 });
    expect(await getBalance(db(), a)).toBe(300);
    expect(await getBalance(db(), b)).toBe(300);
    expect((await voidMarket(db(), { marketId: view.id, reason: "subject-died", atTick: 500 })).repeat).toBe(true);
    expect(await checkLedger(db())).toEqual([]);
  });
});

describe("placeStake", () => {
  it("enforces the stake limits, one option per spectator, and idempotency", async () => {
    const a = await spectator("A", 2000);
    const view = await market(["yes", "no"]);
    await expect(stake(a, view, "yes", 9)).rejects.toThrow(StakeOutOfRangeError);
    const key = randomUUID();
    const first = await stake(a, view, "yes", 600, key);
    const retry = await stake(a, view, "yes", 600, key);
    expect(retry.repeat).toBe(true);
    expect(retry.stake.id).toBe(first.stake.id);
    await expect(stake(a, view, "yes", 500, key)).rejects.toThrow(DuplicateRequestError);
    await expect(stake(a, view, "no", 50)).rejects.toThrow(OptionConflictError);
    await expect(stake(a, view, "yes", 401)).rejects.toThrow(StakeOutOfRangeError);
    await stake(a, view, "yes", 400);
    expect(await getBalance(db(), a)).toBe(1000);
  });
});

describe("a market decided while still open", () => {
  it("locks and settles it at once, and returns in full the stakes placed after the outcome", async () => {
    const a = await spectator("A", 300);
    const b = await spectator("B", 300);
    const late = await spectator("Late", 300);
    const view = await market(["0", "1"]);
    const at = (userId: string, key: string, amount: number, atTick: number) =>
      placeStake(db(), {
        userId,
        marketId: view.id,
        optionId: optionId(view, key),
        amount,
        clientKey: randomUUID(),
        atTick,
      });
    await at(a, "0", 100, 10);
    await at(b, "1", 100, 20);
    // Contender 1 falls at tick 30; this stake arrives before the market is settled, knowing the answer
    await at(late, "1", 200, 35);

    const result = await settleMarket(db(), { marketId: view.id, winningOptionKey: "1", atTick: 30 });
    expect(result.outcome).toBe("settled");
    expect(result.market.status).toBe("settled");
    expect(result.market.lockedAt).not.toBeNull();
    // the counted pool is 200: 10 is cut and b takes the other 190
    expect(result.cut).toBe(10);
    expect(result.credits.map((c) => [c.userId, c.amount, c.entry.reason])).toEqual([
      [late, 200, "stake-refund"],
      [b, 190, "stake-award"],
    ]);
    expect(await getBalance(db(), a)).toBe(200);
    expect(await getBalance(db(), b)).toBe(390);
    expect(await getBalance(db(), late)).toBe(300);
    expect(await checkLedger(db())).toEqual([]);
  });
});

describe("decideMarket", () => {
  it("records the first decision only, and settlement must follow it", async () => {
    const a = await spectator("Dee", 300);
    const b = await spectator("Eve", 300);
    const view = await market(["yes", "no"]);
    await stake(a, view, "yes", 100);
    await stake(b, view, "no", 100);

    const first = await decideMarket(db(), { marketId: view.id, winningOptionKey: "no", atTick: 500 });
    expect(first).toEqual({ decision: { winningOptionKey: "no", atTick: 500 }, repeat: false });
    // a restart that saw a later event asks again: the stored decision stands
    const again = await decideMarket(db(), { marketId: view.id, winningOptionKey: "yes", atTick: 900 });
    expect(again).toEqual({ decision: { winningOptionKey: "no", atTick: 500 }, repeat: true });
    await expect(settleMarket(db(), { marketId: view.id, winningOptionKey: "yes", atTick: 900 })).rejects.toThrow(
      InvalidStateError,
    );
    await expect(voidMarket(db(), { marketId: view.id, reason: "undecidable", atTick: 900 })).rejects.toThrow(
      InvalidStateError,
    );
    const paid = await settleMarket(db(), { marketId: view.id, winningOptionKey: "no", atTick: 500 });
    expect(paid.outcome).toBe("settled");
    expect(await getBalance(db(), b)).toBe(390);
    expect(await checkLedger(db())).toEqual([]);
  });

  it("refuses an option the market does not have", async () => {
    const view = await market(["yes", "no"]);
    await expect(decideMarket(db(), { marketId: view.id, winningOptionKey: "maybe", atTick: 1 })).rejects.toThrow(
      NotFoundError,
    );
  });
});
