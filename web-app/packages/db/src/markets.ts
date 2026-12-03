import { ECONOMY, MARKET_KINDS, type MarketKind, type MarketStatus } from "@ecofight/shared";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { Executor, Tx } from "./client";
import {
  DuplicateRequestError,
  InvalidInputError,
  InvalidStateError,
  InvariantViolationError,
  MarketNotOpenError,
  NotFoundError,
  OptionConflictError,
  StakeOutOfRangeError,
} from "./errors";
import { clientSpendKey, settleKey } from "./keys";
import {
  appendLedgerEntryTx,
  assertAccount,
  findLedgerEntryByKey,
  getBalance,
  lockLedgerUser,
  lockLedgerUsers,
} from "./ledger";
import type { LedgerEntry } from "./schema/ledger";
import {
  type MarketOption,
  type MarketRow,
  type MarketSubject,
  marketOptions,
  marketSubjectSchema,
  markets,
  type Stake,
  stakes,
} from "./schema/markets";
import { holdOpenSeason } from "./season-guard";
import { computeShares } from "./shares";

// Prediction markets (documentation/architecture/data-model.md sections 4 and 6; documentation/product/economy.md
// section 2; overview.md walkthrough c). The game server decides when a market opens, locks and what won; these
// functions make the Seeds side of each step all-or-nothing.
//
// A market moves one way: open -> locked -> settled, or open/locked -> void; settling an open market locks it in the
// same transaction. Every function below locks the market row first, then the spectators' wallet rows, so stakes, the
// lock and the settlement of one market happen one at a time.

const isInt = (value: number): boolean => Number.isSafeInteger(value);

/** A market with its options in display order. `subject` has been parsed with its schema. */
export interface MarketView extends MarketRow {
  readonly options: MarketOption[];
}

function toView(row: MarketRow, options: MarketOption[]): MarketView {
  const sorted = [...options].sort((a, b) => a.sortOrder - b.sortOrder);
  return { ...row, subject: marketSubjectSchema.parse(row.subject), options: sorted };
}

async function lockMarketRow(tx: Tx, marketId: string): Promise<MarketRow | undefined> {
  const [row] = await tx.select().from(markets).where(eq(markets.id, marketId)).for("update");
  return row;
}

function optionsOf(executor: Executor, marketId: string): Promise<MarketOption[]> {
  return executor.select().from(marketOptions).where(eq(marketOptions.marketId, marketId));
}

export interface OpenMarketInput {
  readonly seasonId: string;
  readonly kind: MarketKind;
  /** Names this market within the season, for example `survive-the-night:d12:c3`. Opening the same key again returns the first market. */
  readonly key: string;
  readonly subject: MarketSubject;
  readonly opensAtTick: number;
  readonly locksAtTick: number;
  /** At least two, in display order. `key` is `yes`, `no`, `over`, `under` or a Contender index as text. */
  readonly options: readonly { readonly key: string; readonly label: string }[];
}

/**
 * Creates a market with its options, open and empty.
 * Idempotent on `(seasonId, key)`: a second call returns the stored market with `repeat: true`, so replaying the ticks
 * after a restore cannot open a market twice.
 * Throws `InvalidInputError`, `NotFoundError` (season) and `SeasonNotRunningError`.
 */
export async function openMarket(
  executor: Executor,
  input: OpenMarketInput,
): Promise<{ market: MarketView; repeat: boolean }> {
  if (!(MARKET_KINDS as readonly string[]).includes(input.kind)) {
    throw new InvalidInputError(`unknown market kind ${String(input.kind)}`);
  }
  if (input.key === "") throw new InvalidInputError("a market needs a key");
  if (!isInt(input.opensAtTick) || !isInt(input.locksAtTick) || input.locksAtTick < input.opensAtTick) {
    throw new InvalidInputError("a market's lock tick must not be before its open tick");
  }
  const optionKeys = new Set(input.options.map((option) => option.key));
  if (input.options.length < 2 || optionKeys.size !== input.options.length || optionKeys.has("")) {
    throw new InvalidInputError("a market needs at least two options with different keys");
  }
  const parsedSubject = marketSubjectSchema.safeParse(input.subject);
  if (!parsedSubject.success) throw new InvalidInputError("the market subject does not match its schema");

  return executor.transaction(async (tx) => {
    await holdOpenSeason(tx, input.seasonId);
    const [created] = await tx
      .insert(markets)
      .values({
        seasonId: input.seasonId,
        kind: input.kind,
        key: input.key,
        subject: parsedSubject.data,
        opensAtTick: input.opensAtTick,
        locksAtTick: input.locksAtTick,
      })
      .onConflictDoNothing({ target: [markets.seasonId, markets.key] })
      .returning();
    if (created === undefined) {
      const [stored] = await tx
        .select()
        .from(markets)
        .where(and(eq(markets.seasonId, input.seasonId), eq(markets.key, input.key)));
      if (stored === undefined) throw new InvariantViolationError(`market ${input.key} conflicted but is not stored`);
      return { market: toView(stored, await optionsOf(tx, stored.id)), repeat: true };
    }
    const options = await tx
      .insert(marketOptions)
      .values(
        input.options.map((option, index) => ({
          marketId: created.id,
          key: option.key,
          label: option.label,
          sortOrder: index,
        })),
      )
      .returning();
    return { market: toView(created, options), repeat: false };
  });
}

/**
 * Stops a market taking stakes. Calling it on a market that is already locked, settled or void changes nothing
 * (`changed: false`), so it is safe to repeat.
 * Throws `NotFoundError`.
 */
export async function lockMarket(
  executor: Executor,
  marketId: string,
): Promise<{ market: MarketView; changed: boolean }> {
  return executor.transaction(async (tx) => {
    const row = await lockMarketRow(tx, marketId);
    if (row === undefined) throw new NotFoundError("market", marketId);
    const options = await optionsOf(tx, marketId);
    if (row.status !== "open") return { market: toView(row, options), changed: false };
    const [locked] = await tx
      .update(markets)
      .set({ status: "locked", lockedAt: sql`now()` })
      .where(eq(markets.id, marketId))
      .returning();
    if (locked === undefined) throw new InvariantViolationError(`market ${marketId} vanished while locked`);
    return { market: toView(locked, options), changed: true };
  });
}

export interface PlaceStakeInput {
  readonly userId: string;
  readonly marketId: string;
  readonly optionId: string;
  /** Whole Seeds, 10 to 1,000. */
  readonly amount: number;
  /** The UUID the browser made for this action; the same on every retry. */
  readonly clientKey: string;
  /** The world's tick when the request is judged. A stake at or after the market's lock tick is refused. */
  readonly atTick: number;
}

export interface PlaceStakeResult {
  readonly repeat: boolean;
  readonly stake: Stake;
  /** The debit. */
  readonly entry: LedgerEntry;
  readonly balance: number;
  readonly optionPoolTotal: number;
  readonly marketPoolTotal: number;
}

/**
 * Stakes Seeds on one option of an open market: the ledger debit, the `stakes` row and both pool totals, together.
 *
 * Enforces: the market is open and `atTick` is before its lock tick; the amount is at least 10; the spectator's total
 * in this market stays at or under 1,000; the spectator has no stake on another option; the balance covers it.
 * A repeated `clientKey` with the same market, option and amount returns the first result and charges nothing, even
 * after the market has locked.
 *
 * Throws `MarketNotOpenError` (also for an unknown market), `StakeOutOfRangeError`, `OptionConflictError`,
 * `InsufficientSeedsError`, `DuplicateRequestError` (key reused for something else), `GuestNotAllowedError`,
 * `NotFoundError` (user, option), `InvalidInputError`.
 */
export async function placeStake(executor: Executor, input: PlaceStakeInput): Promise<PlaceStakeResult> {
  if (!isInt(input.amount) || !isInt(input.atTick)) {
    throw new InvalidInputError("a stake and its tick must be whole numbers");
  }
  if (input.clientKey === "") throw new InvalidInputError("a stake needs the client's idempotency key");
  if (input.amount < ECONOMY.stakeMin || input.amount > ECONOMY.stakeMax) {
    throw new StakeOutOfRangeError(
      `a stake must be ${ECONOMY.stakeMin} to ${ECONOMY.stakeMax} Seeds, got ${input.amount}`,
    );
  }
  const key = clientSpendKey(input.userId, input.clientKey);

  return executor.transaction(async (tx) => {
    const market = await lockMarketRow(tx, input.marketId);
    if (market === undefined) throw new MarketNotOpenError(input.marketId, null);
    await lockLedgerUser(tx, input.userId);

    const stored = await findLedgerEntryByKey(tx, key);
    if (stored !== undefined) {
      const [first] = await tx.select().from(stakes).where(eq(stakes.ledgerEntryId, stored.id));
      const same =
        first !== undefined &&
        first.userId === input.userId &&
        first.marketId === input.marketId &&
        first.optionId === input.optionId &&
        first.amount === input.amount;
      if (!same) throw new DuplicateRequestError(key);
      const [option] = await tx.select().from(marketOptions).where(eq(marketOptions.id, first.optionId));
      return {
        repeat: true,
        stake: first,
        entry: stored,
        balance: await getBalance(tx, input.userId),
        optionPoolTotal: option?.poolTotal ?? 0,
        marketPoolTotal: market.poolTotal,
      };
    }

    if (market.status !== "open") throw new MarketNotOpenError(market.id, market.status);
    if (input.atTick >= market.locksAtTick) throw new MarketNotOpenError(market.id, "locked");
    await assertAccount(tx, input.userId);

    const [option] = await tx
      .select()
      .from(marketOptions)
      .where(and(eq(marketOptions.id, input.optionId), eq(marketOptions.marketId, market.id)));
    if (option === undefined) throw new NotFoundError("market option", input.optionId);

    const held = await tx
      .select({ optionId: stakes.optionId, amount: stakes.amount })
      .from(stakes)
      .where(and(eq(stakes.marketId, market.id), eq(stakes.userId, input.userId)));
    const other = held.find((stake) => stake.optionId !== option.id);
    if (other !== undefined) throw new OptionConflictError(market.id, other.optionId);
    const already = held.reduce((sum, stake) => sum + stake.amount, 0);
    if (already + input.amount > ECONOMY.stakeMax) {
      throw new StakeOutOfRangeError(
        `${already} Seeds are already staked in this market; ${input.amount} more would pass ${ECONOMY.stakeMax}`,
      );
    }

    const stakeId = crypto.randomUUID();
    const { entry } = await appendLedgerEntryTx(tx, {
      userId: input.userId,
      amount: -input.amount,
      reason: "stake",
      idempotencyKey: key,
      refType: "stake",
      refId: stakeId,
      seasonId: market.seasonId,
    });
    const [stake] = await tx
      .insert(stakes)
      .values({
        id: stakeId,
        marketId: market.id,
        optionId: option.id,
        userId: input.userId,
        amount: input.amount,
        ledgerEntryId: entry.id,
        placedAtTick: input.atTick,
      })
      .returning();
    const [optionAfter] = await tx
      .update(marketOptions)
      .set({ poolTotal: sql`${marketOptions.poolTotal} + ${input.amount}` })
      .where(eq(marketOptions.id, option.id))
      .returning({ poolTotal: marketOptions.poolTotal });
    const [marketAfter] = await tx
      .update(markets)
      .set({ poolTotal: sql`${markets.poolTotal} + ${input.amount}` })
      .where(eq(markets.id, market.id))
      .returning({ poolTotal: markets.poolTotal });
    if (stake === undefined || optionAfter === undefined || marketAfter === undefined) {
      throw new InvariantViolationError(`stake ${stakeId} was not fully written`);
    }
    return {
      repeat: false,
      stake,
      entry,
      balance: entry.balanceAfter,
      optionPoolTotal: optionAfter.poolTotal,
      marketPoolTotal: marketAfter.poolTotal,
    };
  });
}

/**
 * The stake a spectator already placed with this client key, with the pools and balance as they are now, or null.
 * The game server asks this before its rate limit, so a retry of a stake that went through gets its first answer.
 */
export async function findStakeByClientKey(
  executor: Executor,
  userId: string,
  clientKey: string,
): Promise<Omit<PlaceStakeResult, "repeat"> | null> {
  const entry = await findLedgerEntryByKey(executor, clientSpendKey(userId, clientKey));
  if (entry === undefined) return null;
  const [stake] = await executor.select().from(stakes).where(eq(stakes.ledgerEntryId, entry.id));
  if (stake === undefined) return null;
  const [option] = await executor.select().from(marketOptions).where(eq(marketOptions.id, stake.optionId));
  const [market] = await executor.select().from(markets).where(eq(markets.id, stake.marketId));
  return {
    stake,
    entry,
    balance: await getBalance(executor, userId),
    optionPoolTotal: option?.poolTotal ?? 0,
    marketPoolTotal: market?.poolTotal ?? 0,
  };
}

/** One credit written when a market closed: a winner's share, or a stake returned by a void. */
export interface StakeCredit {
  readonly stakeId: string;
  readonly userId: string;
  readonly amount: number;
  readonly entry: LedgerEntry;
}

export interface CloseMarketResult {
  readonly outcome: "settled" | "void";
  /** True when the market had already been closed: this call wrote nothing and `credits` is empty. */
  readonly repeat: boolean;
  readonly market: MarketView;
  /** The ledger credits this call wrote, for the wallet updates. */
  readonly credits: StakeCredit[];
  /** Seeds removed from the economy. 0 for a void market. */
  readonly cut: number;
}

/** The stakes of a market that is about to close, checked against the stored pool totals (invariant 6). */
async function stakesToClose(tx: Tx, market: MarketRow, options: MarketOption[]): Promise<Stake[]> {
  const rows = await tx
    .select()
    .from(stakes)
    .where(eq(stakes.marketId, market.id))
    .orderBy(asc(stakes.createdAt), asc(stakes.id));
  const perOption = new Map<string, number>();
  let total = 0;
  for (const stake of rows) {
    if (stake.status !== "active") {
      throw new InvariantViolationError(`stake ${stake.id} of unclosed market ${market.id} is already ${stake.status}`);
    }
    total += stake.amount;
    perOption.set(stake.optionId, (perOption.get(stake.optionId) ?? 0) + stake.amount);
  }
  if (total !== market.poolTotal) {
    throw new InvariantViolationError(
      `market ${market.id} holds ${market.poolTotal} but its stakes add up to ${total}`,
    );
  }
  for (const option of options) {
    const staked = perOption.get(option.id) ?? 0;
    if (staked !== option.poolTotal) {
      throw new InvariantViolationError(
        `option ${option.id} holds ${option.poolTotal} but its stakes add up to ${staked}`,
      );
    }
  }
  return rows;
}

/**
 * Writes one closing credit per stake. `settle:<stakeId>` is the key for a share and for a refund alike. The caller has
 * already locked every staker with `lockLedgerUsers`, so the locks are taken in one order.
 */
async function creditStakes(
  tx: Tx,
  market: MarketRow,
  toCredit: readonly { readonly stake: Stake; readonly amount: number }[],
  reason: "stake-award" | "stake-refund",
): Promise<StakeCredit[]> {
  const credits: StakeCredit[] = [];
  for (const { stake, amount } of toCredit) {
    if (amount <= 0) continue;
    const { entry, repeat } = await appendLedgerEntryTx(tx, {
      userId: stake.userId,
      amount,
      reason,
      idempotencyKey: settleKey(stake.id),
      refType: "stake",
      refId: stake.id,
      seasonId: market.seasonId,
    });
    // The stake is still `active`, so a credit under its key means the ledger and the stakes table disagree.
    if (repeat) throw new InvariantViolationError(`stake ${stake.id} is active but was already credited`);
    credits.push({ stakeId: stake.id, userId: stake.userId, amount, entry });
  }
  return credits;
}

/** Returns stakes in full and marks them `refunded`. */
async function refundStakes(tx: Tx, market: MarketRow, toRefund: readonly Stake[]): Promise<StakeCredit[]> {
  if (toRefund.length === 0) return [];
  const credits = await creditStakes(
    tx,
    market,
    toRefund.map((stake) => ({ stake, amount: stake.amount })),
    "stake-refund",
  );
  await tx
    .update(stakes)
    .set({ status: "refunded", awardedAmount: sql`${stakes.amount}` })
    .where(
      inArray(
        stakes.id,
        toRefund.map((stake) => stake.id),
      ),
    );
  return credits;
}

async function closeAsVoid(
  tx: Tx,
  market: MarketRow,
  options: MarketOption[],
  open: Stake[],
  details: { reason: string; atTick: number; winningOptionId: string | null },
): Promise<CloseMarketResult> {
  const credits = await refundStakes(tx, market, open);
  const [closed] = await tx
    .update(markets)
    .set({
      status: "void",
      cutAmount: 0,
      voidReason: details.reason,
      winningOptionId: details.winningOptionId,
      settledAtTick: details.atTick,
      lockedAt: sql`coalesce(${markets.lockedAt}, now())`,
      settledAt: sql`now()`,
    })
    .where(eq(markets.id, market.id))
    .returning();
  if (closed === undefined) throw new InvariantViolationError(`market ${market.id} vanished while voided`);
  return { outcome: "void", repeat: false, market: toView(closed, options), credits, cut: 0 };
}

/** How a market ended: the winning option's key (null when it could not be decided) and the tick it became known. */
export interface MarketDecision {
  readonly winningOptionKey: string | null;
  readonly atTick: number;
}

/**
 * Records how a market ended, before anything is paid, so that a restart pays from this record instead of deciding
 * again from whatever happens later. The first decision stands: a second call writes nothing and returns the stored
 * one (`repeat: true`), whatever it was asked to record. On a market closed before decisions were recorded it returns
 * the result it was closed with.
 * Throws `NotFoundError` (market, or no option with that key), `InvalidInputError`.
 */
export async function decideMarket(
  executor: Executor,
  input: { readonly marketId: string; readonly winningOptionKey: string | null; readonly atTick: number },
): Promise<{ decision: MarketDecision; repeat: boolean }> {
  if (!isInt(input.atTick)) throw new InvalidInputError("the decision tick must be a whole number");
  return executor.transaction(async (tx) => {
    const market = await lockMarketRow(tx, input.marketId);
    if (market === undefined) throw new NotFoundError("market", input.marketId);
    if (market.decidedAtTick !== null) {
      return { decision: { winningOptionKey: market.decidedOptionKey, atTick: market.decidedAtTick }, repeat: true };
    }
    const options = await optionsOf(tx, market.id);
    if (market.status === "settled" || market.status === "void") {
      const winner = options.find((option) => option.id === market.winningOptionId);
      return {
        decision: { winningOptionKey: winner?.key ?? null, atTick: market.settledAtTick ?? input.atTick },
        repeat: true,
      };
    }
    if (input.winningOptionKey !== null && !options.some((option) => option.key === input.winningOptionKey)) {
      throw new NotFoundError("market option", `${input.winningOptionKey} of market ${market.id}`);
    }
    await tx
      .update(markets)
      .set({ decidedAtTick: input.atTick, decidedOptionKey: input.winningOptionKey })
      .where(eq(markets.id, market.id));
    return { decision: { winningOptionKey: input.winningOptionKey, atTick: input.atTick }, repeat: false };
  });
}

export type SettleMarketInput = {
  readonly marketId: string;
  /**
   * The world's tick at which the outcome became known. Stakes placed at or after it are returned in full instead of
   * sharing in the pool: they were placed when the answer was already decided.
   */
  readonly atTick: number;
} & ({ readonly winningOptionId: string } | { readonly winningOptionKey: string });

/**
 * Settles a market once its outcome is known (economy.md section 2). An open market (a `next-to-fall` market whose
 * next death comes before its lock tick) is locked and settled in the same transaction.
 *
 * Stakes placed at or after `atTick` are refunded in full (`stake-refund`). Of the rest, 5% of their pool is removed
 * and each stake on the winning option receives its share of what is left, rounded down, as a `stake-award` entry with
 * key `settle:<stakeId>`; what rounding leaves over joins the cut, so shares, refunds and cut add up to the pool
 * exactly. If the counted stakes are on one option only, or none are on the winner, the market is voided instead and
 * every stake is returned in full with no cut (`outcome: "void"`).
 *
 * Runs once: on a market already settled with the same winner, or already void, it writes nothing and returns
 * `repeat: true`.
 *
 * Throws `NotFoundError` (market or option), `InvalidStateError` (settled before with a different winner),
 * `InvariantViolationError` (stored pool totals disagree with the stakes; nothing is paid), `InvalidInputError`.
 */
export async function settleMarket(executor: Executor, input: SettleMarketInput): Promise<CloseMarketResult> {
  if (!isInt(input.atTick)) throw new InvalidInputError("the settlement tick must be a whole number");
  return executor.transaction((tx) => settleMarketTx(tx, input));
}

/** `settleMarket` inside a transaction that already holds whatever must be held before market rows. */
export async function settleMarketTx(tx: Tx, input: SettleMarketInput): Promise<CloseMarketResult> {
  const market = await lockMarketRow(tx, input.marketId);
  if (market === undefined) throw new NotFoundError("market", input.marketId);
  const options = await optionsOf(tx, market.id);
  const winner =
    "winningOptionId" in input
      ? options.find((option) => option.id === input.winningOptionId)
      : options.find((option) => option.key === input.winningOptionKey);
  if (winner === undefined) throw new NotFoundError("market option", `of market ${market.id}`);
  if (market.decidedAtTick !== null && market.decidedOptionKey !== winner.key) {
    throw new InvalidStateError(`market ${market.id} was decided otherwise`);
  }

  if (market.status === "settled") {
    if (market.winningOptionId !== winner.id) {
      throw new InvalidStateError(`market ${market.id} was already settled with a different winner`);
    }
    return {
      outcome: "settled",
      repeat: true,
      market: toView(market, options),
      credits: [],
      cut: market.cutAmount ?? 0,
    };
  }
  if (market.status === "void") {
    return { outcome: "void", repeat: true, market: toView(market, options), credits: [], cut: 0 };
  }

  const open = await stakesToClose(tx, market, options);
  await lockLedgerUsers(
    tx,
    open.map((stake) => stake.userId),
  );
  const counted = open.filter((stake) => stake.placedAtTick < input.atTick);
  const late = open.filter((stake) => stake.placedAtTick >= input.atTick);
  const result = computeShares(counted, winner.id);
  if (result.outcome === "void") {
    return closeAsVoid(tx, market, options, open, {
      reason: result.reason,
      atTick: input.atTick,
      winningOptionId: winner.id,
    });
  }

  const refunds = await refundStakes(tx, market, late);
  const winners = counted.filter((stake) => stake.optionId === winner.id);
  const awards = await creditStakes(
    tx,
    market,
    winners.map((stake) => ({ stake, amount: result.awards.get(stake.id) ?? 0 })),
    "stake-award",
  );
  for (const stake of winners) {
    await tx
      .update(stakes)
      .set({ status: "won", awardedAmount: result.awards.get(stake.id) ?? 0 })
      .where(eq(stakes.id, stake.id));
  }
  // every stake still active now is a counted stake on a losing option
  await tx
    .update(stakes)
    .set({ status: "lost", awardedAmount: 0 })
    .where(and(eq(stakes.marketId, market.id), eq(stakes.status, "active")));
  const [closed] = await tx
    .update(markets)
    .set({
      status: "settled",
      cutAmount: result.cut,
      winningOptionId: winner.id,
      settledAtTick: input.atTick,
      lockedAt: sql`coalesce(${markets.lockedAt}, now())`,
      settledAt: sql`now()`,
    })
    .where(eq(markets.id, market.id))
    .returning();
  if (closed === undefined) throw new InvariantViolationError(`market ${market.id} vanished while settled`);
  return {
    outcome: "settled",
    repeat: false,
    market: toView(closed, options),
    credits: [...refunds, ...awards],
    cut: result.cut,
  };
}

/** Voids one market inside a transaction that already holds whatever must be held before market rows. */
export async function voidMarketTx(
  tx: Tx,
  input: { marketId: string; reason: string; atTick: number },
): Promise<CloseMarketResult> {
  const market = await lockMarketRow(tx, input.marketId);
  if (market === undefined) throw new NotFoundError("market", input.marketId);
  const options = await optionsOf(tx, market.id);
  if (market.status === "void") {
    return { outcome: "void", repeat: true, market: toView(market, options), credits: [], cut: 0 };
  }
  if (market.status === "settled") {
    throw new InvalidStateError(`market ${market.id} is settled and cannot be voided`);
  }
  if (market.decidedOptionKey !== null) {
    throw new InvalidStateError(`market ${market.id} was decided and must be settled, not voided`);
  }
  const open = await stakesToClose(tx, market, options);
  await lockLedgerUsers(
    tx,
    open.map((stake) => stake.userId),
  );
  return closeAsVoid(tx, market, options, open, { reason: input.reason, atTick: input.atTick, winningOptionId: null });
}

/**
 * Voids an open or locked market that cannot be decided: every stake is returned in full as a `stake-refund` entry
 * (key `settle:<stakeId>`, so a stake can never be both awarded and refunded) and no cut is taken.
 * On a market that is already void it writes nothing and returns `repeat: true`.
 * Throws `NotFoundError`, `InvalidStateError` (already settled), `InvariantViolationError`.
 */
export async function voidMarket(
  executor: Executor,
  input: { marketId: string; reason: string; atTick: number },
): Promise<CloseMarketResult> {
  if (!isInt(input.atTick)) throw new InvalidInputError("the void tick must be a whole number");
  if (input.reason === "") throw new InvalidInputError("voiding a market needs a reason");
  return executor.transaction((tx) => voidMarketTx(tx, input));
}

/** One market with its options, or null. */
export async function getMarket(executor: Executor, marketId: string): Promise<MarketView | null> {
  const [row] = await executor.select().from(markets).where(eq(markets.id, marketId));
  if (row === undefined) return null;
  return toView(row, await optionsOf(executor, marketId));
}

/** A season's markets with their options, oldest first. `statuses` narrows it, for example to `["open", "locked"]`. */
export async function listMarkets(
  executor: Executor,
  filter: { seasonId: string; statuses?: readonly MarketStatus[] },
): Promise<MarketView[]> {
  const where =
    filter.statuses === undefined
      ? eq(markets.seasonId, filter.seasonId)
      : and(eq(markets.seasonId, filter.seasonId), inArray(markets.status, [...filter.statuses]));
  const rows = await executor.select().from(markets).where(where).orderBy(asc(markets.openedAt), asc(markets.id));
  if (rows.length === 0) return [];
  const options = await executor
    .select()
    .from(marketOptions)
    .where(
      inArray(
        marketOptions.marketId,
        rows.map((row) => row.id),
      ),
    );
  return rows.map((row) =>
    toView(
      row,
      options.filter((option) => option.marketId === row.id),
    ),
  );
}

/** A spectator's stakes, newest first. `unsettledOnly` keeps those in markets that are still open or locked. */
export async function listUserStakes(
  executor: Executor,
  filter: { userId: string; seasonId?: string; unsettledOnly?: boolean },
): Promise<Stake[]> {
  const conditions = [eq(stakes.userId, filter.userId)];
  if (filter.seasonId !== undefined) conditions.push(eq(markets.seasonId, filter.seasonId));
  if (filter.unsettledOnly === true) conditions.push(inArray(markets.status, ["open", "locked"]));
  const rows = await executor
    .select({ stake: stakes })
    .from(stakes)
    .innerJoin(markets, eq(markets.id, stakes.marketId))
    .where(and(...conditions))
    .orderBy(sql`${stakes.createdAt} desc`);
  return rows.map((row) => row.stake);
}
