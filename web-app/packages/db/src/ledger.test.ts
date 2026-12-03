import { randomUUID } from "node:crypto";
import { ECONOMY } from "@ecofight/shared";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkLedger } from "./check-ledger";
import { connect, type DbHandle } from "./client";
import {
  DuplicateRequestError,
  GuestNotAllowedError,
  InsufficientSeedsError,
  InvalidInputError,
  pgErrorCode,
} from "./errors";
import { adjustBalance, appendLedgerEntry, getBalance } from "./ledger";
import { ledgerEntries } from "./schema/ledger";
import { createTestUser, startTestDatabase, type TestDatabase } from "./testing";
import { claimDaily, getWallet, grantSignupBonus, grantWatchDrip } from "./wallet";

// The ledger's guarantees (data-model.md section 6; economy.md section 4) against a real PostgreSQL.

let database: TestDatabase;
let main: DbHandle;
let second: DbHandle;

beforeAll(async () => {
  database = await startTestDatabase();
  main = connect(database.url, { max: 4 });
  second = connect(database.url, { max: 4 });
}, 120_000);

afterAll(async () => {
  await main?.close();
  await second?.close();
  await database?.stop();
}, 60_000);

const credit = (userId: string, amount: number) =>
  adjustBalance(main.db, { userId, amount, key: randomUUID(), reason: "test funding" });

describe("idempotency", () => {
  it("charges a repeated key once and returns the first row", async () => {
    const userId = await createTestUser(main.db);
    await credit(userId, 300);
    const spend = { userId, amount: -120, reason: "drop" as const, idempotencyKey: `u:${userId}:k1`, refType: "drop" };
    const first = await appendLedgerEntry(main.db, { ...spend, refId: "d1" });
    const again = await appendLedgerEntry(main.db, { ...spend, refId: "d1" });
    expect(first.repeat).toBe(false);
    expect(again.repeat).toBe(true);
    expect(again.entry.id).toBe(first.entry.id);
    expect(await getBalance(main.db, userId)).toBe(180);
    const rows = await main.db.select().from(ledgerEntries).where(eq(ledgerEntries.userId, userId));
    expect(rows).toHaveLength(2);
  });

  it("refuses the same key for a different request", async () => {
    const userId = await createTestUser(main.db);
    await credit(userId, 300);
    const key = `u:${userId}:k2`;
    await appendLedgerEntry(main.db, { userId, amount: -50, reason: "drop", idempotencyKey: key });
    await expect(
      appendLedgerEntry(main.db, { userId, amount: -60, reason: "drop", idempotencyKey: key }),
    ).rejects.toThrow(DuplicateRequestError);
    expect(await getBalance(main.db, userId)).toBe(250);
  });

  it("refuses amounts that are zero, fractional or of the wrong sign", async () => {
    const userId = await createTestUser(main.db);
    for (const [amount, reason] of [
      [0, "admin-adjust"],
      [1.5, "admin-adjust"],
      [10, "drop"],
      [-10, "daily-claim"],
    ] as const) {
      await expect(
        appendLedgerEntry(main.db, { userId, amount, reason, idempotencyKey: `test:${randomUUID()}` }),
      ).rejects.toThrow(InvalidInputError);
    }
  });
});

describe("no negative balances", () => {
  it("lets only one of two simultaneous spends through, from two connections, every time", async () => {
    for (let round = 0; round < 25; round++) {
      const userId = await createTestUser(main.db);
      await credit(userId, 100);
      const spend = (handle: DbHandle) =>
        appendLedgerEntry(handle.db, {
          userId,
          amount: -70,
          reason: "drop",
          idempotencyKey: `u:${userId}:${randomUUID()}`,
        });
      const results = await Promise.allSettled([spend(main), spend(second)]);
      const passed = results.filter((r) => r.status === "fulfilled");
      const refused = results.filter((r) => r.status === "rejected");
      expect(passed).toHaveLength(1);
      expect(refused).toHaveLength(1);
      expect(refused[0]?.status === "rejected" && refused[0].reason).toBeInstanceOf(InsufficientSeedsError);
      expect(await getBalance(main.db, userId)).toBe(30);
    }
  });

  it("keeps a balance at or above zero under many spends at once", async () => {
    const pools = [main, second, connect(database.url, { max: 4 }), connect(database.url, { max: 4 })];
    try {
      for (let round = 0; round < 5; round++) {
        const userId = await createTestUser(main.db);
        await credit(userId, 1000);
        const attempts = Array.from({ length: 24 }, (_, i) => {
          const handle = pools[i % pools.length] ?? main;
          return appendLedgerEntry(handle.db, {
            userId,
            amount: -150,
            reason: "stake",
            idempotencyKey: `u:${userId}:${randomUUID()}`,
          });
        });
        const results = await Promise.allSettled(attempts);
        const passed = results.filter((r) => r.status === "fulfilled").length;
        expect(passed).toBe(6); // 6 × 150 = 900; a seventh would take 1,000 below zero
        expect(await getBalance(main.db, userId)).toBe(100);
        const seqs = (await main.db.select().from(ledgerEntries).where(eq(ledgerEntries.userId, userId))).map(
          (row) => row.seq,
        );
        expect(seqs.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7]);
      }
    } finally {
      await pools[2]?.close();
      await pools[3]?.close();
    }
  });
});

describe("sources of Seeds", () => {
  it("pays the signup bonus exactly once, even when asked twice at once", async () => {
    const userId = await createTestUser(main.db);
    const [a, b] = await Promise.all([grantSignupBonus(main.db, userId), grantSignupBonus(second.db, userId)]);
    const c = await grantSignupBonus(main.db, userId);
    expect([a.repeat, b.repeat].sort()).toEqual([false, true]);
    expect(c.repeat).toBe(true);
    expect(c.balance).toBe(ECONOMY.signupBonus);
    expect(await getBalance(main.db, userId)).toBe(500);
  });

  it("refuses Seeds to a guest", async () => {
    const guest = await createTestUser(main.db, { guest: true });
    await expect(grantSignupBonus(main.db, guest)).rejects.toThrow(GuestNotAllowedError);
    await expect(claimDaily(main.db, guest)).rejects.toThrow(GuestNotAllowedError);
  });

  it("pays the daily claim by the canon streak, once a day, capped at 200, reset by a missed day", async () => {
    const userId = await createTestUser(main.db);
    const day = (n: number) => new Date(Date.UTC(2026, 9, 1 + n, 9, 30));
    const paid: number[] = [];
    for (let n = 0; n < 13; n++) {
      const result = await claimDaily(main.db, userId, day(n));
      expect(result.repeat).toBe(false);
      paid.push(result.amount);
      const again = await claimDaily(second.db, userId, new Date(day(n).getTime() + 3_600_000));
      expect(again.repeat).toBe(true);
      expect(again.entry.id).toBe(result.entry.id);
    }
    expect(paid).toEqual([100, 110, 120, 130, 140, 150, 160, 170, 180, 190, 200, 200, 200]);
    // day 13 is missed
    const afterGap = await claimDaily(main.db, userId, day(14));
    expect(afterGap.amount).toBe(100);
    expect(afterGap.streakDay).toBe(1);
    const total = paid.reduce((a, b) => a + b, 0) + 100;
    expect(await getBalance(main.db, userId)).toBe(total);
    const wallet = await getWallet(main.db, userId, day(14));
    expect(wallet.daily.available).toBe(false);
    expect((await getWallet(main.db, userId, day(15))).daily).toEqual({ available: true, amount: 110, streakDay: 2 });
  });

  it("pays the drip 5 Seeds per five minutes and stops at 100 a day", async () => {
    const userId = await createTestUser(main.db);
    const start = Date.UTC(2026, 9, 3, 8, 0);
    const at = (block: number) => new Date(start + block * 5 * 60_000 + 1_000);
    for (let block = 0; block < 20; block++) {
      const result = await grantWatchDrip(main.db, userId, at(block));
      expect(result.granted).toBe(true);
      if (result.granted) expect(result.dripToday).toBe(5 * (block + 1));
    }
    const repeat = await grantWatchDrip(main.db, userId, at(19));
    expect(repeat.granted && repeat.repeat).toBe(true);
    const capped = await grantWatchDrip(main.db, userId, at(20));
    expect(capped).toMatchObject({ granted: false, why: "daily-cap", dripToday: 100 });
    expect(await getBalance(main.db, userId)).toBe(ECONOMY.watchDripDailyCap);
    const nextDay = await grantWatchDrip(main.db, userId, new Date(start + 24 * 3_600_000));
    expect(nextDay.granted).toBe(true);
    expect(await getBalance(main.db, userId)).toBe(105);
  });
});

describe("append-only", () => {
  it("rejects UPDATE, DELETE and TRUNCATE on the ledger", async () => {
    const userId = await createTestUser(main.db);
    await credit(userId, 40);
    const update = main.db.execute(sql`update ledger_entries set amount = 400 where user_id = ${userId}`);
    await expect(update).rejects.toSatisfy((error: unknown) => pgErrorCode(error) === "23001");
    const remove = main.db.execute(sql`delete from ledger_entries where user_id = ${userId}`);
    await expect(remove).rejects.toSatisfy((error: unknown) => pgErrorCode(error) === "23001");
    await expect(main.db.execute(sql`truncate ledger_entries cascade`)).rejects.toSatisfy(
      (error: unknown) => pgErrorCode(error) === "23001",
    );
    expect(await getBalance(main.db, userId)).toBe(40);
  });
});

describe("clock guard", () => {
  it("refuses a claim or a drip dated ahead of the database's clock", async () => {
    const userId = await createTestUser(main.db);
    const tomorrow = new Date(Date.now() + 26 * 3_600_000);
    await expect(claimDaily(main.db, userId, tomorrow)).rejects.toThrow(InvalidInputError);
    await expect(grantWatchDrip(main.db, userId, tomorrow)).rejects.toThrow(InvalidInputError);
    expect(await getBalance(main.db, userId)).toBe(0);
  });
});

describe("checkLedger", () => {
  /** This file writes bare debits on purpose (no drop or stake behind them), so each test looks at its own rows. */
  async function mismatchesOf(userId: string) {
    const rows = await main.db
      .select({ id: ledgerEntries.id })
      .from(ledgerEntries)
      .where(eq(ledgerEntries.userId, userId));
    const mine = new Set([userId, ...rows.map((row) => row.id)]);
    return (await checkLedger(main.db)).filter((m) => mine.has(m.subject) || m.subject.startsWith(`${userId} on `));
  }

  it("is clean after a mixed sequence, and finds a row corrupted on purpose", async () => {
    const userId = await createTestUser(main.db);
    await grantSignupBonus(main.db, userId);
    await claimDaily(main.db, userId);
    await grantWatchDrip(main.db, userId, new Date());
    await adjustBalance(main.db, { userId, amount: -200, key: randomUUID(), reason: "test correction" });
    expect(await mismatchesOf(userId)).toEqual([]);

    // Corrupt the second row the only way the trigger allows: switched off inside this one transaction.
    await main.db.transaction(async (tx) => {
      await tx.execute(sql`alter table ledger_entries disable trigger ledger_entries_append_only`);
      await tx.execute(sql`update ledger_entries set amount = amount + 7 where user_id = ${userId} and seq = 2`);
      await tx.execute(sql`alter table ledger_entries enable trigger ledger_entries_append_only`);
    });
    const found = await mismatchesOf(userId);
    expect(found.map((m) => m.kind)).toEqual(expect.arrayContaining(["balance", "running-balance", "ledger-origin"]));
    const balance = found.find((m) => m.kind === "balance");
    expect(balance).toMatchObject({ expected: 500 + 100 + 5 - 200 + 7, actual: 405 });
    // the claim now pays 107 on the first day of a streak, where canon says 100
    expect(found.find((m) => m.kind === "ledger-origin")).toMatchObject({ expected: 100, actual: 107 });
  });

  it("finds a claim or a drip dated to another day than the one it was written on", async () => {
    const userId = await createTestUser(main.db);
    const claim = await claimDaily(main.db, userId, new Date(Date.now() - 5 * 86_400_000));
    const drip = await grantWatchDrip(main.db, userId, new Date(Date.now() - 30 * 86_400_000));
    const flagged = (await mismatchesOf(userId)).filter((m) => m.kind === "ledger-origin").map((m) => m.subject);
    expect(new Set(flagged)).toEqual(new Set([claim.entry.id, drip.granted ? drip.entry.id : ""]));
  });

  it("finds credits that nothing explains", async () => {
    const userId = await createTestUser(main.db);
    await grantSignupBonus(main.db, userId);
    const futureSlot = Math.floor((Date.now() + 2 * 86_400_000) / 300_000);
    const orphans = [
      // a share for a stake that does not exist
      {
        amount: 5000,
        reason: "stake-award" as const,
        idempotencyKey: `x:${randomUUID()}`,
        refType: "stake",
        refId: randomUUID(),
      },
      // a refund tied to no drop
      { amount: 700, reason: "drop-refund" as const, idempotencyKey: `y:${randomUUID()}` },
      // a second signup bonus under another key
      { amount: 500, reason: "signup-bonus" as const, idempotencyKey: `z:${randomUUID()}` },
      // a claim of the wrong size for the first day of a streak
      {
        amount: 150,
        reason: "daily-claim" as const,
        idempotencyKey: `daily:${userId}:2026-09-01`,
        refType: "day",
        refId: "2026-09-01",
      },
      // a drip for a five-minute slot two days from now
      {
        amount: 5,
        reason: "watch-drip" as const,
        idempotencyKey: `drip:${userId}:${futureSlot}`,
        refType: "day",
        refId: new Date(futureSlot * 300_000).toISOString().slice(0, 10),
      },
      // a correction outside the `admin:` keys
      { amount: 50, reason: "admin-adjust" as const, idempotencyKey: `test:${randomUUID()}` },
    ];
    const ids: string[] = [];
    for (const orphan of orphans) ids.push((await appendLedgerEntry(main.db, { userId, ...orphan })).entry.id);
    const flagged = (await mismatchesOf(userId)).filter((m) => m.kind === "ledger-origin").map((m) => m.subject);
    expect(new Set(flagged)).toEqual(new Set(ids));
  });
});
