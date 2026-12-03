import { randomUUID } from "node:crypto";
import {
  type Command,
  commandSchema,
  DROPS,
  dropPrice,
  ITEM_LIMITS,
  ITEMS,
  type ItemId,
  REGION_IDS,
  type RegionId,
  WORLD,
} from "@ecofight/shared";
import { and, count, desc, eq, gte, ne, sql } from "drizzle-orm";
import type { Executor, Tx } from "./client";
import {
  DuplicateRequestError,
  InvalidInputError,
  InvalidStateError,
  InvariantViolationError,
  ItemLimitReachedError,
  NotFoundError,
  PG_UNIQUE_VIOLATION,
  PriceChangedError,
  pgErrorCode,
  pgErrorConstraint,
  RateLimitedError,
  RegionCooldownError,
  SeasonNotRunningError,
} from "./errors";
import { clientSpendKey, DROP_ITEM_LOCK_NAMESPACE, dropItemLockKey, dropRefundKey } from "./keys";
import { appendLedgerEntryTx, assertAccount, findLedgerEntryByKey, getBalance, lockLedgerUser } from "./ledger";
import { type Drop, type DropStatus, drops } from "./schema/drops";
import type { LedgerEntry } from "./schema/ledger";
import { seasons } from "./schema/seasons";
import { simEvents } from "./schema/world";

// Drops (documentation/architecture/data-model.md sections 4 and 6; overview.md walkthrough b; canon section 5).
// `placeDrop` makes the Seeds side and the world side commit together and, given the rules' context, checks the
// limits and counts the price inside that same transaction, so simultaneous buyers cannot all pass a cap.
//
// Lock order, shared with the rest of the package: the season row (shared), then a drop row, then the spectator's
// wallet row, then the (season, item) advisory lock.

export type PlaceDropCommand = Extract<Command, { type: "place-drop" }>;

const isInt = (value: number): boolean => Number.isSafeInteger(value);
const MAP_UNITS = WORLD.size * WORLD.unitsPerTile;

function parsePlaceDropCommand(value: unknown): PlaceDropCommand {
  const parsed = commandSchema.safeParse(value);
  if (!parsed.success || parsed.data.type !== "place-drop") {
    throw new InvalidInputError("a drop needs its `place-drop` command as the simulation will take it");
  }
  return parsed.data;
}

async function commandOf(executor: Executor, seasonId: string, seq: number): Promise<PlaceDropCommand> {
  const [row] = await executor
    .select({ payload: simEvents.payload })
    .from(simEvents)
    .where(and(eq(simEvents.seasonId, seasonId), eq(simEvents.kind, "command"), eq(simEvents.seq, seq)));
  if (row === undefined) throw new InvariantViolationError(`drop command ${seq} of season ${seasonId} is not logged`);
  return parsePlaceDropCommand(row.payload);
}

/** What `placeDrop` needs to apply the drop rules itself (economy.md section 3; canon section 5). */
export interface DropRules {
  /** The world's tick when the request is judged. The cooldowns count back from it. */
  readonly atTick: number;
  /** The first tick of the current in-game day, for the rain totem's and the hornet nest's daily caps. */
  readonly dayStartTick: number;
  /** Ten real minutes ago: purchases of the item since then set its price. */
  readonly demandSince: Date;
  /** The price the spectator saw and agreed to; a higher one is refused. */
  readonly maxPrice: number;
}

export interface PlaceDropInput {
  readonly userId: string;
  readonly seasonId: string;
  /** The UUID the browser made for this drop; the same on every retry. */
  readonly clientKey: string;
  /** The region that holds the point, worked out by the game server from the world. */
  readonly regionId: RegionId;
  /**
   * The canon demand price the game server worked out, between the item's base price and 3 times it. Charged as it is
   * when `rules` is absent; with `rules` the price is counted again inside the transaction and that is charged.
   */
  readonly price: number;
  /**
   * The command exactly as it will be queued. Its `itemId`, `x` and `y` are the drop's; its `seq` and `applyAtTick`
   * are stored with it, and `applyAtTick` becomes the drop's `placed_at_tick`.
   */
  readonly command: PlaceDropCommand;
  /** Pass these to have the limits and the price checked in the same transaction as the charge (recommended). */
  readonly rules?: DropRules;
}

export interface PlaceDropResult {
  /** True when the key had been used before for this same drop: nothing was written; everything below is the first. */
  readonly repeat: boolean;
  /** `drop.price` is what was charged. */
  readonly drop: Drop;
  /** The debit. */
  readonly entry: LedgerEntry;
  /** The first attempt's command, with its `seq` and `applyAtTick`. Queue it only when `repeat` is false. */
  readonly command: PlaceDropCommand;
  /** The spectator's balance now. */
  readonly balance: number;
}

/**
 * The drop rules, checked under the (season, item) lock, in the order the game server checks them: the spectator's
 * 20-second cooldown, the region's 30-second cooldown for the item, the daily caps, then the price. Returns the price.
 * Refused drops cost nothing. Drops refunded because the world rejected them do not count.
 */
async function applyDropRules(
  tx: Tx,
  input: { seasonId: string; userId: string; itemId: ItemId; regionId: RegionId; rules: DropRules },
): Promise<number> {
  const { rules } = input;
  await tx.execute(
    sql`select pg_advisory_xact_lock(${DROP_ITEM_LOCK_NAMESPACE}::integer, ${dropItemLockKey(input.seasonId, input.itemId)}::integer)`,
  );
  const [mine] = await tx
    .select({ tick: drops.placedAtTick })
    .from(drops)
    .where(and(eq(drops.userId, input.userId), eq(drops.seasonId, input.seasonId), ne(drops.status, "refunded")))
    .orderBy(desc(drops.placedAtTick))
    .limit(1);
  if (mine !== undefined && rules.atTick - mine.tick < DROPS.perSpectatorCooldownTicks) {
    throw new RateLimitedError(DROPS.perSpectatorCooldownTicks - (rules.atTick - mine.tick));
  }
  const last = await lastDropInRegion(tx, input);
  if (last !== null && rules.atTick - last.placedAtTick < DROPS.perRegionSameItemTicks) {
    throw new RegionCooldownError(DROPS.perRegionSameItemTicks - (rules.atTick - last.placedAtTick));
  }
  if (input.itemId === "rain-totem" || input.itemId === "hornet-nest") {
    const today = await countDropsSinceTick(tx, { ...input, sinceTick: rules.dayStartTick });
    if (input.itemId === "rain-totem" && today.inRegion >= ITEM_LIMITS.rainTotemPerRegionPerDay) {
      throw new ItemLimitReachedError("this region has had its rain totem for today");
    }
    if (input.itemId === "hornet-nest" && today.worldwide >= ITEM_LIMITS.hornetNestPerDay) {
      throw new ItemLimitReachedError("no more hornet nests today");
    }
  }
  const recent = await countDropPurchasesSince(tx, { ...input, since: rules.demandSince });
  const price = dropPrice(ITEMS[input.itemId].price, recent);
  if (price > rules.maxPrice) throw new PriceChangedError(price);
  return price;
}

/**
 * Buys a drop: the ledger debit, the `drops` row (`pending`) and the command row in `sim_events`, in one transaction
 * (invariant 5). Queue the command only after this returns.
 *
 * Enforces: the user is an account; the season has not ended; the price is a whole number between the item's base and
 * three times it; the point is on the map; the balance covers the price; the command's `seq` is new for the season.
 * With `rules` it also enforces, in the same transaction and one drop of an item at a time: the spectator's cooldown,
 * the region cooldown, the daily caps, and that the price counted now is within `maxPrice`; that price is charged.
 * A repeated `clientKey` is answered before any rule, from what the spectator chose (`itemId`, `x`, `y`): if they
 * match, the first drop, price, command and the current balance come back with `repeat: true` and nothing is written
 * (the price, rules and command passed on the retry are ignored, and the `seq` it carried stays unused); if not,
 * `DuplicateRequestError`.
 *
 * Throws `InsufficientSeedsError`, `DuplicateRequestError`, `GuestNotAllowedError`, `NotFoundError` (user, season),
 * `SeasonNotRunningError`, `InvalidInputError`, `InvalidStateError` (the command's `seq` is already logged), and with
 * `rules`: `RateLimitedError`, `RegionCooldownError`, `ItemLimitReachedError`, `PriceChangedError`.
 */
export async function placeDrop(executor: Executor, input: PlaceDropInput): Promise<PlaceDropResult> {
  const command = parsePlaceDropCommand(input.command);
  const base = ITEMS[command.itemId].price;
  if (!isInt(input.price) || input.price < base || input.price > base * DROPS.priceCapMultiple) {
    throw new InvalidInputError(
      `a ${command.itemId} costs ${base} to ${base * DROPS.priceCapMultiple} Seeds, got ${input.price}`,
    );
  }
  if (!(REGION_IDS as readonly string[]).includes(input.regionId)) {
    throw new InvalidInputError(`unknown region ${String(input.regionId)}`);
  }
  if (command.x >= MAP_UNITS || command.y >= MAP_UNITS) throw new InvalidInputError("the drop point is off the map");
  if (input.clientKey === "") throw new InvalidInputError("a drop needs the client's idempotency key");
  const { rules } = input;
  if (
    rules !== undefined &&
    (!isInt(rules.atTick) || !isInt(rules.dayStartTick) || !isInt(rules.maxPrice) || rules.dayStartTick > rules.atTick)
  ) {
    throw new InvalidInputError("the drop rules need whole ticks, a day that has started, and a whole maxPrice");
  }
  const key = clientSpendKey(input.userId, input.clientKey);

  return executor.transaction(async (tx) => {
    // Held against `endSeason` until this commits. Read without throwing first, so a retry is answered even late.
    const [season] = await tx.select().from(seasons).where(eq(seasons.id, input.seasonId)).for("share");
    if (season === undefined) throw new NotFoundError("season", input.seasonId);
    await lockLedgerUser(tx, input.userId);

    const stored = await findLedgerEntryByKey(tx, key);
    if (stored !== undefined) {
      const [first] = await tx.select().from(drops).where(eq(drops.ledgerEntryId, stored.id));
      const same =
        first !== undefined &&
        first.userId === input.userId &&
        first.itemId === command.itemId &&
        first.x === command.x &&
        first.y === command.y;
      if (!same) throw new DuplicateRequestError(key);
      return {
        repeat: true,
        drop: first,
        entry: stored,
        command: await commandOf(tx, first.seasonId, first.commandSeq),
        balance: await getBalance(tx, input.userId),
      };
    }

    if (season.status === "ended") throw new SeasonNotRunningError(season.id);
    await assertAccount(tx, input.userId);
    const price =
      rules === undefined
        ? input.price
        : await applyDropRules(tx, {
            seasonId: season.id,
            userId: input.userId,
            itemId: command.itemId,
            regionId: input.regionId,
            rules,
          });

    const dropId = randomUUID();
    const { entry } = await appendLedgerEntryTx(tx, {
      userId: input.userId,
      amount: -price,
      reason: "drop",
      idempotencyKey: key,
      refType: "drop",
      refId: dropId,
      seasonId: season.id,
    });
    try {
      await tx.insert(simEvents).values({
        seasonId: season.id,
        tick: command.applyAtTick,
        kind: "command",
        type: command.type,
        seq: command.seq,
        regionId: input.regionId,
        payload: command,
      });
    } catch (error) {
      // the whole transaction, debit included, is rolled back
      if (pgErrorCode(error) === PG_UNIQUE_VIOLATION) {
        throw new InvalidStateError(`command ${command.seq} of season ${season.id} is already logged`);
      }
      throw error;
    }
    const [drop] = await tx
      .insert(drops)
      .values({
        id: dropId,
        seasonId: season.id,
        userId: input.userId,
        itemId: command.itemId,
        regionId: input.regionId,
        x: command.x,
        y: command.y,
        price,
        ledgerEntryId: entry.id,
        commandSeq: command.seq,
        placedAtTick: command.applyAtTick,
      })
      .returning();
    if (drop === undefined) throw new InvariantViolationError(`drop ${dropId} was not written`);
    return { repeat: false, drop, entry, command, balance: entry.balanceAfter };
  });
}

/**
 * The drop a spectator already bought with this client key, with its first command and the current balance, or null.
 * The game server asks this before its rules, so a retry is answered with the first result instead of being refused
 * by a rate limit or charged the price demand has reached since.
 */
export async function findDropByClientKey(
  executor: Executor,
  userId: string,
  clientKey: string,
): Promise<Omit<PlaceDropResult, "repeat"> | null> {
  const entry = await findLedgerEntryByKey(executor, clientSpendKey(userId, clientKey));
  if (entry === undefined) return null;
  const [drop] = await executor.select().from(drops).where(eq(drops.ledgerEntryId, entry.id));
  if (drop === undefined) return null;
  return {
    drop,
    entry,
    command: await commandOf(executor, drop.seasonId, drop.commandSeq),
    balance: await getBalance(executor, userId),
  };
}

export async function getDrop(executor: Executor, dropId: string): Promise<Drop | null> {
  const [drop] = await executor.select().from(drops).where(eq(drops.id, dropId));
  return drop ?? null;
}

/** The drop whose `place-drop` command has this `seq`, for a `command-rejected` event. */
export async function findDropByCommandSeq(executor: Executor, seasonId: string, seq: number): Promise<Drop | null> {
  const [drop] = await executor
    .select()
    .from(drops)
    .where(and(eq(drops.seasonId, seasonId), eq(drops.commandSeq, seq)));
  return drop ?? null;
}

/** The drop the simulation knows by this item entity id, once `attachDropEntity` has recorded it. */
export async function findDropByEntity(
  executor: Executor,
  seasonId: string,
  itemEntityId: number,
): Promise<Drop | null> {
  const [drop] = await executor
    .select()
    .from(drops)
    .where(and(eq(drops.seasonId, seasonId), eq(drops.itemEntityId, itemEntityId)));
  return drop ?? null;
}

export type DropRef = { readonly dropId: string } | { readonly seasonId: string; readonly itemEntityId: number };

async function lockDropRow(tx: Tx, ref: DropRef): Promise<Drop> {
  const where =
    "dropId" in ref
      ? eq(drops.id, ref.dropId)
      : and(eq(drops.seasonId, ref.seasonId), eq(drops.itemEntityId, ref.itemEntityId));
  const [drop] = await tx.select().from(drops).where(where).for("update");
  if (drop === undefined) {
    throw new NotFoundError("drop", "dropId" in ref ? ref.dropId : `entity ${ref.itemEntityId} of ${ref.seasonId}`);
  }
  return drop;
}

/**
 * Records the simulation's entity id for a drop (from its `drop-incoming` event), so later events can find it.
 * Recording the same id again changes nothing (`changed: false`).
 * Throws `NotFoundError`, `InvalidInputError`, and `InvalidStateError` if the drop already has a different entity,
 * another drop of the season has this one, or the drop was refunded (a refunded drop must never be in the world).
 */
export async function attachDropEntity(
  executor: Executor,
  dropId: string,
  itemEntityId: number,
): Promise<{ drop: Drop; changed: boolean }> {
  if (!isInt(itemEntityId) || itemEntityId < 0) throw new InvalidInputError("an entity id is a whole number");
  return executor.transaction(async (tx) => {
    const drop = await lockDropRow(tx, { dropId });
    if (drop.status === "refunded")
      throw new InvalidStateError(`drop ${dropId} was refunded; it cannot be in the world`);
    if (drop.itemEntityId === itemEntityId) return { drop, changed: false };
    if (drop.itemEntityId !== null) {
      throw new InvalidStateError(`drop ${dropId} is already entity ${drop.itemEntityId}, not ${itemEntityId}`);
    }
    try {
      const [updated] = await tx.update(drops).set({ itemEntityId }).where(eq(drops.id, dropId)).returning();
      if (updated === undefined) throw new InvariantViolationError(`drop ${dropId} vanished`);
      return { drop: updated, changed: true };
    } catch (error) {
      if (pgErrorCode(error) === PG_UNIQUE_VIOLATION && pgErrorConstraint(error) === "drops_season_item_entity_idx") {
        throw new InvalidStateError(`another drop of season ${drop.seasonId} is already entity ${itemEntityId}`);
      }
      throw error;
    }
  });
}

/** How far along a drop is. A mark that is not ahead of the stored status changes nothing. */
const STATUS_STEP: Record<DropStatus, number> = { pending: 0, landed: 1, claimed: 2, expired: 2, refunded: 2 };

export type MarkDropInput = DropRef &
  (
    | { readonly status: "landed"; readonly atTick: number }
    | { readonly status: "claimed"; readonly atTick: number; readonly claimedByCreatureId: number }
    | { readonly status: "expired"; readonly atTick: number }
  );

/**
 * Moves a drop along `pending` -> `landed` -> `claimed` or `expired`, from the simulation's events. Keyed by drop id or
 * by (season, item entity id).
 *
 * Marks only go forward: a mark at or behind the stored status (an event replayed after a restore) changes nothing
 * and returns `changed: false`. A claimed drop cannot become expired or the other way round, and a refunded drop
 * cannot be marked at all: both throw `InvalidStateError`, since the simulation is deterministic and that means a bug.
 * Throws `NotFoundError`, `InvalidInputError`, `InvalidStateError`.
 */
export async function markDrop(executor: Executor, input: MarkDropInput): Promise<{ drop: Drop; changed: boolean }> {
  if (!isInt(input.atTick)) throw new InvalidInputError("the tick must be a whole number");
  return executor.transaction(async (tx) => {
    const drop = await lockDropRow(tx, input);
    if (drop.status === "refunded") throw new InvalidStateError(`drop ${drop.id} was refunded and never landed`);
    if (drop.status === input.status) return { drop, changed: false };
    if (STATUS_STEP[input.status] <= STATUS_STEP[drop.status]) {
      if (STATUS_STEP[input.status] === STATUS_STEP[drop.status]) {
        throw new InvalidStateError(`drop ${drop.id} is ${drop.status}; it cannot also be ${input.status}`);
      }
      return { drop, changed: false };
    }
    const values =
      input.status === "landed"
        ? { status: input.status, landedAtTick: input.atTick }
        : input.status === "claimed"
          ? { status: input.status, resolvedAtTick: input.atTick, claimedByCreatureId: input.claimedByCreatureId }
          : { status: input.status, resolvedAtTick: input.atTick };
    const [updated] = await tx.update(drops).set(values).where(eq(drops.id, drop.id)).returning();
    if (updated === undefined) throw new InvariantViolationError(`drop ${drop.id} vanished`);
    return { drop: updated, changed: true };
  });
}

export interface RefundDropResult {
  /** True when the drop had already been refunded: nothing was written. */
  readonly repeat: boolean;
  readonly drop: Drop;
  /** The credit (`drop-refund`, key `refund:<dropId>`). */
  readonly entry: LedgerEntry;
  readonly balance: number;
}

/**
 * Returns the full price of a drop that never entered the world (its command was rejected), as a new `drop-refund`
 * entry with key `refund:<dropId>`, and marks it `refunded`. Allowed after the season has ended.
 * Runs once: a second call writes nothing and returns `repeat: true`.
 * `commandSeq` is the `seq` of the `command-rejected` event and must be the drop's own command: the proof that the
 * world refused it.
 * Throws `NotFoundError`, and `InvalidStateError` if the drop is in the world (it has an entity, has landed, been
 * claimed or expired) or the command does not match.
 */
export async function refundDrop(
  executor: Executor,
  input: { readonly dropId: string; readonly atTick: number; readonly commandSeq: number },
): Promise<RefundDropResult> {
  if (!isInt(input.atTick)) throw new InvalidInputError("the tick must be a whole number");
  return executor.transaction(async (tx) => {
    const drop = await lockDropRow(tx, { dropId: input.dropId });
    if (input.commandSeq !== drop.commandSeq) {
      throw new InvalidStateError(`drop ${drop.id} is command ${drop.commandSeq}, not ${input.commandSeq}`);
    }
    await lockLedgerUser(tx, drop.userId);
    const key = dropRefundKey(drop.id);
    if (drop.status === "refunded") {
      const entry = await findLedgerEntryByKey(tx, key);
      if (entry === undefined) throw new InvariantViolationError(`drop ${drop.id} is refunded but has no refund entry`);
      return { repeat: true, drop, entry, balance: await getBalance(tx, drop.userId) };
    }
    if (drop.status !== "pending" || drop.itemEntityId !== null) {
      throw new InvalidStateError(`drop ${drop.id} is in the world (${drop.status}); only a rejected drop is refunded`);
    }
    const { entry, repeat } = await appendLedgerEntryTx(tx, {
      userId: drop.userId,
      amount: drop.price,
      reason: "drop-refund",
      idempotencyKey: key,
      refType: "drop",
      refId: drop.id,
      seasonId: drop.seasonId,
    });
    // The drop is still pending, so a credit under its key means the ledger and the drops table disagree.
    if (repeat) throw new InvariantViolationError(`drop ${drop.id} is pending but was already refunded`);
    const [updated] = await tx
      .update(drops)
      .set({ status: "refunded", resolvedAtTick: input.atTick })
      .where(eq(drops.id, drop.id))
      .returning();
    if (updated === undefined) throw new InvariantViolationError(`drop ${drop.id} vanished`);
    return { repeat: false, drop: updated, entry, balance: entry.balanceAfter };
  });
}

// ---------- what the drop rules read (economy.md section 3). A refunded drop never entered the world: not counted. ----------

/** Purchases of an item in a season since a wall-clock moment: the demand count for its price (ten real minutes). */
export async function countDropPurchasesSince(
  executor: Executor,
  input: { readonly seasonId: string; readonly itemId: ItemId; readonly since: Date },
): Promise<number> {
  const [row] = await executor
    .select({ n: count() })
    .from(drops)
    .where(
      and(
        eq(drops.seasonId, input.seasonId),
        eq(drops.itemId, input.itemId),
        gte(drops.createdAt, input.since),
        ne(drops.status, "refunded"),
      ),
    );
  return row?.n ?? 0;
}

/** The latest drop of an item in a region, for the 30-second region cooldown, or null. */
export async function lastDropInRegion(
  executor: Executor,
  input: { readonly seasonId: string; readonly regionId: RegionId; readonly itemId: ItemId },
): Promise<{ readonly dropId: string; readonly placedAtTick: number; readonly createdAt: Date } | null> {
  const [row] = await executor
    .select({ dropId: drops.id, placedAtTick: drops.placedAtTick, createdAt: drops.createdAt })
    .from(drops)
    .where(
      and(
        eq(drops.seasonId, input.seasonId),
        eq(drops.regionId, input.regionId),
        eq(drops.itemId, input.itemId),
        ne(drops.status, "refunded"),
      ),
    )
    .orderBy(desc(drops.placedAtTick), desc(drops.createdAt))
    .limit(1);
  return row ?? null;
}

/**
 * Drops of an item placed at or after a tick, in one region and in the whole world: for the rain totem's one per
 * region per in-game day and the hornet nest's three per day (pass the first tick of the in-game day).
 */
export async function countDropsSinceTick(
  executor: Executor,
  input: {
    readonly seasonId: string;
    readonly itemId: ItemId;
    readonly regionId: RegionId;
    readonly sinceTick: number;
  },
): Promise<{ readonly inRegion: number; readonly worldwide: number }> {
  const [row] = await executor
    .select({
      worldwide: count(),
      inRegion: sql<number>`count(*) filter (where ${drops.regionId} = ${input.regionId})`.mapWith(Number),
    })
    .from(drops)
    .where(
      and(
        eq(drops.seasonId, input.seasonId),
        eq(drops.itemId, input.itemId),
        gte(drops.placedAtTick, input.sinceTick),
        ne(drops.status, "refunded"),
      ),
    );
  return { inRegion: row?.inRegion ?? 0, worldwide: row?.worldwide ?? 0 };
}

/** A spectator's drops, newest first. */
export function listUserDrops(
  executor: Executor,
  input: { readonly userId: string; readonly limit?: number },
): Promise<Drop[]> {
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);
  return executor
    .select()
    .from(drops)
    .where(eq(drops.userId, input.userId))
    .orderBy(desc(drops.createdAt))
    .limit(limit);
}
