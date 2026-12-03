import { dailyClaimAmount, ECONOMY } from "@ecofight/shared";
import { eq, sql } from "drizzle-orm";
import type { Executor, Tx } from "./client";
import { InvalidInputError, InvalidStateError } from "./errors";
import { dailyClaimKey, previousUtcDay, signupKey, utcDay, watchDripKey, watchDripSlot } from "./keys";
import {
  type AppendResult,
  appendLedgerEntryTx,
  assertAccount,
  findLedgerEntryByKey,
  getBalance,
  lockLedgerUser,
} from "./ledger";
import { type LedgerEntry, type WalletRow, wallets } from "./schema/ledger";

// The three sources of Seeds (canon section 6; documentation/product/economy.md section 1). Each has a cap from
// canon and each is refused for guests. The `wallets` row only remembers the streak and today's drip total; the
// ledger rows carry the day they count for (`ref_type = 'day'`), so `checkLedger` can re-add the caps from the ledger.

const DAY_REF = "day";
/** How far ahead of the database's clock a claimed moment may be before it is refused. */
const CLOCK_SKEW_MS = 60_000;

/**
 * Refuses a moment ahead of the database's clock, so a wrong or tampered time cannot open a later day's claim or drip
 * early. Throws `InvalidInputError`.
 */
async function assertNotFuture(tx: Tx, at: Date): Promise<void> {
  const result = await tx.execute<{ now: string }>(sql`select (extract(epoch from now()) * 1000)::text as now`);
  const now = Number(result.rows[0]?.now);
  if (!Number.isFinite(at.getTime()) || at.getTime() > now + CLOCK_SKEW_MS) {
    throw new InvalidInputError(`${at.toISOString()} is ahead of the database's clock`);
  }
}

async function readWalletRow(executor: Executor, userId: string): Promise<WalletRow | undefined> {
  const [row] = await executor.select().from(wallets).where(eq(wallets.userId, userId)).limit(1);
  return row;
}

async function writeWalletRow(
  tx: Tx,
  userId: string,
  values: Partial<Pick<WalletRow, "claimStreak" | "lastClaimDay" | "dripDay" | "dripToday">>,
): Promise<void> {
  await tx
    .insert(wallets)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: wallets.userId, set: { ...values, updatedAt: sql`now()` } });
}

/** What the next daily claim would be, given what has been claimed so far. */
export function dailyClaimPreview(
  row: Pick<WalletRow, "claimStreak" | "lastClaimDay"> | undefined,
  today: string,
): { available: boolean; amount: number; streakDay: number } {
  const last = row?.lastClaimDay ?? null;
  const streak = row?.claimStreak ?? 0;
  if (last !== null && last >= today) {
    // already claimed today (or the clock is behind the last claim): show what was taken
    return { available: false, amount: dailyClaimAmount(streak), streakDay: streak };
  }
  const streakDay = last === previousUtcDay(today) ? streak + 1 : 1;
  return { available: true, amount: dailyClaimAmount(streakDay), streakDay };
}

export interface GrantResult extends AppendResult {
  /** The spectator's balance after this call. */
  readonly balance: number;
}

/**
 * Pays the signup bonus (500 Seeds). Paid once per account for ever: the key is `signup:<userId>`, and a second call
 * returns the first row with `repeat: true`.
 * Throws `GuestNotAllowedError` for a guest and `NotFoundError` for an unknown user.
 */
export async function grantSignupBonus(executor: Executor, userId: string): Promise<GrantResult> {
  return executor.transaction(async (tx) => {
    await lockLedgerUser(tx, userId);
    await assertAccount(tx, userId);
    const result = await appendLedgerEntryTx(tx, {
      userId,
      amount: ECONOMY.signupBonus,
      reason: "signup-bonus",
      idempotencyKey: signupKey(userId),
    });
    return { ...result, balance: result.repeat ? await getBalance(tx, userId) : result.entry.balanceAfter };
  });
}

export interface DailyClaimResult extends GrantResult {
  /** Seeds this day's claim paid. */
  readonly amount: number;
  /** Which day of the streak it was: 1 pays 100, 2 pays 110, up to 200 from day 11. */
  readonly streakDay: number;
}

/**
 * Takes the daily claim for the UTC day of `now`: 100 Seeds plus 10 per extra day of the streak, the bonus capped at
 * 100 (canon section 6). One per spectator per UTC day: the key is `daily:<userId>:<date>`, and a second call on the
 * same day returns the first row with `repeat: true`. A day missed resets the streak to 1.
 *
 * Throws `GuestNotAllowedError`, `NotFoundError`, `InvalidStateError` if `now` falls on a day before the last
 * claimed one (a clock that went backwards must not open an old day), and `InvalidInputError` if `now` is ahead of the
 * database's clock.
 */
export async function claimDaily(
  executor: Executor,
  userId: string,
  now: Date = new Date(),
): Promise<DailyClaimResult> {
  return executor.transaction(async (tx) => {
    await lockLedgerUser(tx, userId);
    await assertAccount(tx, userId);
    await assertNotFuture(tx, now);
    const today = utcDay(now);
    const key = dailyClaimKey(userId, today);
    const row = await readWalletRow(tx, userId);

    const stored = await findLedgerEntryByKey(tx, key);
    if (stored !== undefined) {
      return {
        entry: stored,
        repeat: true,
        amount: stored.amount,
        streakDay: row?.lastClaimDay === today ? row.claimStreak : 1,
        balance: await getBalance(tx, userId),
      };
    }
    const preview = dailyClaimPreview(row, today);
    if (!preview.available) {
      throw new InvalidStateError(
        `the daily claim for ${today} is not after the last claimed day ${row?.lastClaimDay}`,
      );
    }
    const result = await appendLedgerEntryTx(tx, {
      userId,
      amount: preview.amount,
      reason: "daily-claim",
      idempotencyKey: key,
      refType: DAY_REF,
      refId: today,
    });
    await writeWalletRow(tx, userId, { claimStreak: preview.streakDay, lastClaimDay: today });
    return { ...result, amount: preview.amount, streakDay: preview.streakDay, balance: result.entry.balanceAfter };
  });
}

export type WatchDripResult =
  | {
      readonly granted: true;
      readonly entry: LedgerEntry;
      readonly repeat: boolean;
      readonly balance: number;
      /** Seeds the drip has paid on that UTC day, this grant included. */
      readonly dripToday: number;
    }
  | {
      readonly granted: false;
      /** `daily-cap`: the day's 100 Seeds are used up. `stale`: the block belongs to a day before the one being counted. */
      readonly why: "daily-cap" | "stale";
      readonly balance: number;
      readonly dripToday: number;
    };

/**
 * Pays one block of the watch-time drip: 5 Seeds for 5 active minutes, at most 100 Seeds per UTC day (canon section 6).
 * The game server decides when a block has been earned and passes that moment as `earnedAt`; on a retry it must pass
 * the same moment.
 *
 * Guarantees: a spectator is paid at most once per five-minute stretch of wall-clock time (the key is
 * `drip:<userId>:<stretch>`), so a retry returns the first row and several sockets cannot multiply the rate; the day's
 * total never passes the cap, after which the answer is `granted: false`.
 * Throws `GuestNotAllowedError`, `NotFoundError`, and `InvalidInputError` if `earnedAt` is ahead of the database's
 * clock.
 */
export async function grantWatchDrip(executor: Executor, userId: string, earnedAt: Date): Promise<WatchDripResult> {
  return executor.transaction(async (tx) => {
    await lockLedgerUser(tx, userId);
    await assertAccount(tx, userId);
    await assertNotFuture(tx, earnedAt);
    const day = utcDay(earnedAt);
    const key = watchDripKey(userId, watchDripSlot(earnedAt));
    const row = await readWalletRow(tx, userId);
    const countedDay = row?.dripDay ?? null;
    const paidThatDay = countedDay === day ? (row?.dripToday ?? 0) : 0;

    const stored = await findLedgerEntryByKey(tx, key);
    if (stored !== undefined) {
      return {
        granted: true,
        entry: stored,
        repeat: true,
        balance: await getBalance(tx, userId),
        dripToday: paidThatDay,
      };
    }
    if (countedDay !== null && day < countedDay) {
      return { granted: false, why: "stale", balance: await getBalance(tx, userId), dripToday: row?.dripToday ?? 0 };
    }
    if (paidThatDay + ECONOMY.watchDrip > ECONOMY.watchDripDailyCap) {
      return { granted: false, why: "daily-cap", balance: await getBalance(tx, userId), dripToday: paidThatDay };
    }
    const result = await appendLedgerEntryTx(tx, {
      userId,
      amount: ECONOMY.watchDrip,
      reason: "watch-drip",
      idempotencyKey: key,
      refType: DAY_REF,
      refId: day,
    });
    const dripToday = paidThatDay + ECONOMY.watchDrip;
    await writeWalletRow(tx, userId, { dripDay: day, dripToday });
    return { granted: true, entry: result.entry, repeat: false, balance: result.entry.balanceAfter, dripToday };
  });
}

export interface WalletView {
  readonly userId: string;
  /** Derived from the ledger. */
  readonly balance: number;
  readonly claimStreak: number;
  readonly lastClaimDay: string | null;
  /** Seeds the drip has paid on the UTC day of `now`. */
  readonly dripToday: number;
  /** The daily claim as `wallet:update` shows it: whether it can be taken now, what it would pay, the streak day. */
  readonly daily: { readonly available: boolean; readonly amount: number; readonly streakDay: number };
}

/** A spectator's balance with the state of their daily claim and drip. Read-only; a user with no rows gets zeroes. */
export async function getWallet(executor: Executor, userId: string, now: Date = new Date()): Promise<WalletView> {
  const today = utcDay(now);
  const row = await readWalletRow(executor, userId);
  return {
    userId,
    balance: await getBalance(executor, userId),
    claimStreak: row?.claimStreak ?? 0,
    lastClaimDay: row?.lastClaimDay ?? null,
    dripToday: row?.dripDay === today ? row.dripToday : 0,
    daily: dailyClaimPreview(row, today),
  };
}
