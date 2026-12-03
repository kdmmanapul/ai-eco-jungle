import { LEDGER_REASONS, type LedgerReason } from "@ecofight/shared";
import { and, desc, eq, lt, sql } from "drizzle-orm";
import type { Executor, Tx } from "./client";
import {
  DuplicateRequestError,
  GuestNotAllowedError,
  InsufficientSeedsError,
  InvalidInputError,
  InvariantViolationError,
  NotFoundError,
  PG_FOREIGN_KEY_VIOLATION,
  pgErrorCode,
  pgErrorConstraint,
} from "./errors";
import { adminAdjustKey } from "./keys";
import { user } from "./schema/auth";
import { type LedgerEntry, ledgerEntries, wallets } from "./schema/ledger";

// The Seeds ledger (documentation/architecture/data-model.md sections 4 and 6; documentation/product/economy.md
// section 4). Every balance change in the package goes through `appendLedgerEntryTx`.
//
// How the invariants hold:
// - One spectator's entries are written one at a time. Each writer first locks the spectator's `wallets` row
//   (creating it if needed), so the "read the latest entry, add, insert" below never runs twice at once for the same
//   person. This relies on the default READ COMMITTED isolation: the read after the lock sees what the previous holder
//   committed. The unique (user_id, seq) index and the `balance_after >= 0` check stand behind it. Row locks live in
//   the rows themselves, so a settlement that locks thousands of spectators cannot run out of lock-table space.
// - An idempotency key that already exists returns the stored row instead of inserting.
// - Lock order across the package: a season row, then a vote row, then market rows, then a drop row, then
//   spectators' wallet rows (several at once in user id order, by `lockLedgerUsers`). The season row is only ever
//   held `FOR SHARE` (by spends) or `FOR NO KEY UPDATE` (by `endSeason`), which do not block the key-share lock a
//   foreign key to it takes.

/** Seeds are stored as 32-bit integers. This keeps well inside that. */
const MAX_AMOUNT = 1_000_000_000;
const MAX_BALANCE = 2_000_000_000;
const MAX_KEY_LENGTH = 200;

/** Which way each reason may move a balance: 1 adds Seeds, -1 spends them, 0 may do either. */
const REASON_SIGN: Record<LedgerReason, 1 | -1 | 0> = {
  "signup-bonus": 1,
  "daily-claim": 1,
  "watch-drip": 1,
  drop: -1,
  "drop-refund": 1,
  stake: -1,
  "stake-award": 1,
  "stake-refund": 1,
  "vote-boost": -1,
  sponsorship: -1,
  "admin-adjust": 0,
};

export interface LedgerEntryInput {
  readonly userId: string;
  /** Signed whole Seeds, never zero. Positive adds, negative spends. */
  readonly amount: number;
  readonly reason: LedgerReason;
  /** Unique across the whole ledger. See `keys.ts` for how each kind of entry builds its key. */
  readonly idempotencyKey: string;
  readonly refType?: string | null;
  readonly refId?: string | null;
  readonly seasonId?: string | null;
}

export interface AppendResult {
  readonly entry: LedgerEntry;
  /** True when the key had been used before for this same entry: nothing was written and `entry` is the stored row. */
  readonly repeat: boolean;
}

function validate(input: LedgerEntryInput): void {
  if (!Number.isSafeInteger(input.amount) || input.amount === 0 || Math.abs(input.amount) > MAX_AMOUNT) {
    throw new InvalidInputError(`a ledger amount must be a non-zero whole number of Seeds, got ${input.amount}`);
  }
  if (!(LEDGER_REASONS as readonly string[]).includes(input.reason)) {
    throw new InvalidInputError(`unknown ledger reason ${String(input.reason)}`);
  }
  const sign = REASON_SIGN[input.reason];
  if (sign !== 0 && Math.sign(input.amount) !== sign) {
    throw new InvalidInputError(
      `a ${input.reason} entry must ${sign === 1 ? "add" : "spend"} Seeds, got ${input.amount}`,
    );
  }
  if (input.userId === "") throw new InvalidInputError("a ledger entry needs a user id");
  if (input.idempotencyKey === "" || input.idempotencyKey.length > MAX_KEY_LENGTH) {
    throw new InvalidInputError("a ledger entry needs an idempotency key of 1 to 200 characters");
  }
}

/** A stored row answers a repeated key only if it is the same entry; otherwise the key was reused for something else. */
function repeatOf(stored: LedgerEntry, input: LedgerEntryInput): AppendResult {
  const same =
    stored.userId === input.userId &&
    stored.amount === input.amount &&
    stored.reason === input.reason &&
    stored.refType === (input.refType ?? null) &&
    stored.refId === (input.refId ?? null);
  if (!same) throw new DuplicateRequestError(input.idempotencyKey);
  return { entry: stored, repeat: true };
}

/**
 * Makes this transaction the only one writing these spectators' ledgers until it ends, by locking their `wallets` rows
 * in user id order (so two transactions doing this can never deadlock). Safe to call again for the same spectators.
 * Throws `NotFoundError` for an unknown user.
 */
export async function lockLedgerUsers(tx: Tx, userIds: Iterable<string>): Promise<void> {
  const ids = [...new Set(userIds)].sort();
  if (ids.length === 0) return;
  try {
    // one array parameter, whatever the number of spectators
    await tx.execute(
      sql`insert into ${wallets} (user_id) select unnest(${sql.param(ids)}::text[]) on conflict (user_id) do nothing`,
    );
  } catch (error) {
    if (pgErrorCode(error) === PG_FOREIGN_KEY_VIOLATION) throw new NotFoundError("user", ids.join(", "));
    throw error;
  }
  await tx.execute(
    sql`select user_id from ${wallets} where user_id = any(${sql.param(ids)}::text[]) order by user_id for update`,
  );
}

/** Makes this transaction the only one writing the spectator's ledger until it ends. Safe to call more than once. */
export function lockLedgerUser(tx: Tx, userId: string): Promise<void> {
  return lockLedgerUsers(tx, [userId]);
}

export async function findLedgerEntryByKey(
  executor: Executor,
  idempotencyKey: string,
): Promise<LedgerEntry | undefined> {
  const [entry] = await executor
    .select()
    .from(ledgerEntries)
    .where(eq(ledgerEntries.idempotencyKey, idempotencyKey))
    .limit(1);
  return entry;
}

/**
 * Appends one entry inside the caller's transaction. Use this to make a spend and its effect commit together
 * (invariant 5); everything else should call `appendLedgerEntry`.
 */
export async function appendLedgerEntryTx(tx: Tx, input: LedgerEntryInput): Promise<AppendResult> {
  validate(input);
  await lockLedgerUser(tx, input.userId);

  const stored = await findLedgerEntryByKey(tx, input.idempotencyKey);
  if (stored !== undefined) return repeatOf(stored, input);

  const [last] = await tx
    .select({ seq: ledgerEntries.seq, balanceAfter: ledgerEntries.balanceAfter })
    .from(ledgerEntries)
    .where(eq(ledgerEntries.userId, input.userId))
    .orderBy(desc(ledgerEntries.seq))
    .limit(1);
  const balance = last?.balanceAfter ?? 0;
  const balanceAfter = balance + input.amount;
  if (balanceAfter < 0) throw new InsufficientSeedsError(input.userId, balance, -input.amount);
  if (balanceAfter > MAX_BALANCE) {
    throw new InvalidInputError(`a balance cannot pass ${MAX_BALANCE} Seeds`);
  }

  let inserted: LedgerEntry[];
  try {
    inserted = await tx
      .insert(ledgerEntries)
      .values({
        userId: input.userId,
        seq: (last?.seq ?? 0) + 1,
        amount: input.amount,
        balanceAfter,
        reason: input.reason,
        refType: input.refType ?? null,
        refId: input.refId ?? null,
        idempotencyKey: input.idempotencyKey,
        seasonId: input.seasonId ?? null,
      })
      .onConflictDoNothing({ target: ledgerEntries.idempotencyKey })
      .returning();
  } catch (error) {
    if (pgErrorCode(error) === PG_FOREIGN_KEY_VIOLATION) {
      const missingSeason = pgErrorConstraint(error)?.includes("season") === true;
      throw missingSeason ? new NotFoundError("season", input.seasonId ?? "") : new NotFoundError("user", input.userId);
    }
    throw error;
  }

  const entry = inserted[0];
  if (entry !== undefined) return { entry, repeat: false };

  // The key was taken between the look above and the insert. Keys are per spectator and the spectator is locked, so
  // this means another spectator's transaction used the same key: answer from the row that won.
  const winner = await findLedgerEntryByKey(tx, input.idempotencyKey);
  if (winner === undefined) {
    throw new InvariantViolationError(`idempotency key ${input.idempotencyKey} conflicted but no row holds it`);
  }
  return repeatOf(winner, input);
}

/**
 * Appends one entry to a spectator's ledger in its own transaction (or a savepoint, when given a transaction).
 *
 * Guarantees: entries of one spectator are serialised; `seq` continues without a gap and `balance_after` is the running
 * sum; a key that was already used for the same entry returns the stored row with `repeat: true` and writes nothing.
 *
 * Throws `InsufficientSeedsError` if the balance would go below zero, `DuplicateRequestError` if the key was used for a
 * different entry, `InvalidInputError` for a zero, fractional or wrongly signed amount, `NotFoundError` for an unknown
 * user or season.
 *
 * Internal to the package (and its tests): it takes any reason and any key, so it is not exported. Callers use the
 * operation that owns each reason, or `adjustBalance` for a correction.
 */
export async function appendLedgerEntry(executor: Executor, input: LedgerEntryInput): Promise<AppendResult> {
  return executor.transaction((tx) => appendLedgerEntryTx(tx, input));
}

/**
 * An operator's correction: a new `admin-adjust` entry that adds or removes Seeds (a mistake is corrected with a new,
 * opposite row; nothing is ever edited). `key` names the correction, for example a ticket number, and is stored as
 * `admin:<key>`, so running the same correction twice applies it once (`repeat: true`).
 * Throws `InsufficientSeedsError`, `DuplicateRequestError` (the key named a different correction), `InvalidInputError`
 * (no reason given, a zero or fractional amount), `NotFoundError`.
 */
export async function adjustBalance(
  executor: Executor,
  input: { readonly userId: string; readonly amount: number; readonly key: string; readonly reason: string },
): Promise<AppendResult> {
  if (input.key === "" || input.reason.trim() === "") {
    throw new InvalidInputError("a correction needs a key and a written reason");
  }
  return appendLedgerEntry(executor, {
    userId: input.userId,
    amount: input.amount,
    reason: "admin-adjust",
    idempotencyKey: adminAdjustKey(input.key),
    refType: "admin",
    refId: input.reason.trim().slice(0, 200),
  });
}

/** The spectator's balance: `balance_after` of their latest entry, or 0 if they have none. */
export async function getBalance(executor: Executor, userId: string): Promise<number> {
  const [last] = await executor
    .select({ balanceAfter: ledgerEntries.balanceAfter })
    .from(ledgerEntries)
    .where(eq(ledgerEntries.userId, userId))
    .orderBy(desc(ledgerEntries.seq))
    .limit(1);
  return last?.balanceAfter ?? 0;
}

/** A spectator's entries, newest first, for the wallet history. `beforeSeq` continues from an earlier page. */
export function listLedgerEntries(
  executor: Executor,
  userId: string,
  options: { limit?: number; beforeSeq?: number } = {},
): Promise<LedgerEntry[]> {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
  const where =
    options.beforeSeq === undefined
      ? eq(ledgerEntries.userId, userId)
      : and(eq(ledgerEntries.userId, userId), lt(ledgerEntries.seq, options.beforeSeq));
  return executor.select().from(ledgerEntries).where(where).orderBy(desc(ledgerEntries.seq)).limit(limit);
}

/**
 * Checks that the user exists and is not a guest. Guests can watch but cannot hold Seeds, vote or sponsor
 * (canon section 6), so every source of Seeds starts here.
 */
export async function assertAccount(executor: Executor, userId: string): Promise<void> {
  const [row] = await executor.select({ isAnonymous: user.isAnonymous }).from(user).where(eq(user.id, userId)).limit(1);
  if (row === undefined) throw new NotFoundError("user", userId);
  if (row.isAnonymous === true) throw new GuestNotAllowedError(userId);
}
