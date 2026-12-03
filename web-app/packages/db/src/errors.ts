// The typed errors of this package. Each has a stable `code`; the game server's socket layer maps codes to the error
// codes of the protocol (documentation/architecture/realtime-protocol.md section 7). Where a code below has the same
// spelling as a protocol code, it means the same thing.

export const DB_ERROR_CODES = [
  "INSUFFICIENT_SEEDS",
  "DUPLICATE_REQUEST",
  "GUEST_NOT_ALLOWED",
  "MARKET_NOT_OPEN",
  "STAKE_OUT_OF_RANGE",
  "OPTION_CONFLICT",
  "VOTE_CLOSED",
  "NOT_FOUND",
  "INVALID_INPUT",
  "INVALID_STATE",
  "SEASON_ALREADY_ACTIVE",
  "SEASON_NOT_RUNNING",
  "INVARIANT_VIOLATION",
  "PRICE_CHANGED",
  "REGION_COOLDOWN",
  "ITEM_LIMIT_REACHED",
  "RATE_LIMITED",
] as const;
export type DbErrorCode = (typeof DB_ERROR_CODES)[number];

export abstract class DbError extends Error {
  abstract readonly code: DbErrorCode;

  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/** The spend would take the balance below zero. Nothing was written. */
export class InsufficientSeedsError extends DbError {
  readonly code = "INSUFFICIENT_SEEDS";

  constructor(
    readonly userId: string,
    readonly balance: number,
    readonly needed: number,
  ) {
    super(`balance ${balance} is less than the ${needed} Seeds needed`);
  }
}

/** The idempotency key was already used for a different request. */
export class DuplicateRequestError extends DbError {
  readonly code = "DUPLICATE_REQUEST";

  constructor(readonly idempotencyKey: string) {
    super(`idempotency key ${idempotencyKey} was already used for a different request`);
  }
}

/** Guests cannot hold Seeds, vote or sponsor (canon section 6). */
export class GuestNotAllowedError extends DbError {
  readonly code = "GUEST_NOT_ALLOWED";

  constructor(readonly userId: string) {
    super(`user ${userId} is a guest`);
  }
}

/** The market is locked, settled, void or unknown. `status` is null when there is no such market. */
export class MarketNotOpenError extends DbError {
  readonly code = "MARKET_NOT_OPEN";

  constructor(
    readonly marketId: string,
    readonly status: string | null,
  ) {
    super(status === null ? `market ${marketId} does not exist` : `market ${marketId} is ${status}`);
  }
}

/** The stake is below the minimum, or the spectator's total in the market would pass the maximum. */
export class StakeOutOfRangeError extends DbError {
  readonly code = "STAKE_OUT_OF_RANGE";
}

/** The spectator already has a stake on another option of this market. */
export class OptionConflictError extends DbError {
  readonly code = "OPTION_CONFLICT";

  constructor(
    readonly marketId: string,
    readonly heldOptionId: string,
  ) {
    super(`a stake is already held on option ${heldOptionId} of market ${marketId}`);
  }
}

/** The vote is not open, or the spectator has already cast a different ballot in it. */
export class VoteClosedError extends DbError {
  readonly code = "VOTE_CLOSED";

  constructor(
    readonly voteId: string,
    readonly why: "closed" | "already-voted",
  ) {
    super(why === "closed" ? `vote ${voteId} is not open` : `a ballot was already cast in vote ${voteId}`);
  }
}

export class NotFoundError extends DbError {
  readonly code = "NOT_FOUND";

  constructor(
    readonly entity: string,
    readonly id: string,
  ) {
    super(`${entity} ${id} does not exist`);
  }
}

/** An argument is outside what the operation accepts: not a whole number, an unknown catalog id, a price outside canon. */
export class InvalidInputError extends DbError {
  readonly code = "INVALID_INPUT";
}

/** The row is in a state the operation cannot start from: settling a market that is still open, refunding a landed drop. */
export class InvalidStateError extends DbError {
  readonly code = "INVALID_STATE";
}

/** A season that has not ended already exists. */
export class SeasonAlreadyActiveError extends DbError {
  readonly code = "SEASON_ALREADY_ACTIVE";

  constructor() {
    super("a season that has not ended already exists");
  }
}

/** The season has ended (or, for a spend, is not the one in progress). */
export class SeasonNotRunningError extends DbError {
  readonly code = "SEASON_NOT_RUNNING";

  constructor(readonly seasonId: string) {
    super(`season ${seasonId} has ended`);
  }
}

/** The drop's price, counted again when it was charged, is above what the spectator agreed to pay. Nothing was charged. */
export class PriceChangedError extends DbError {
  readonly code = "PRICE_CHANGED";

  constructor(readonly price: number) {
    super(`the price is now ${price}`);
  }
}

/** The same item was dropped in this region too recently. Nothing was charged. */
export class RegionCooldownError extends DbError {
  readonly code = "REGION_COOLDOWN";

  constructor(readonly retryAfterTicks: number) {
    super(`the same item was dropped in this region too recently; wait ${retryAfterTicks} ticks`);
  }
}

/** The item's daily cap (rain totem per region, hornet nest worldwide) is reached. Nothing was charged. */
export class ItemLimitReachedError extends DbError {
  readonly code = "ITEM_LIMIT_REACHED";
}

/** The spectator dropped something too recently. Nothing was charged. */
export class RateLimitedError extends DbError {
  readonly code = "RATE_LIMITED";

  constructor(readonly retryAfterTicks: number) {
    super(`too soon after the last drop; wait ${retryAfterTicks} ticks`);
  }
}

/** Stored numbers that must agree do not. Nothing was written; run `checkLedger` and look before retrying. */
export class InvariantViolationError extends DbError {
  readonly code = "INVARIANT_VIOLATION";
}

/** The SQLSTATE of a Postgres error, looking through the wrapper Drizzle puts around driver errors. */
export function pgErrorCode(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current instanceof Error; depth++) {
    const code: unknown = "code" in current ? current.code : undefined;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
    current = current.cause;
  }
  return undefined;
}

/** The name of the constraint a Postgres error is about, if it names one. */
export function pgErrorConstraint(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current instanceof Error; depth++) {
    const constraint: unknown = "constraint" in current ? current.constraint : undefined;
    if (typeof constraint === "string" && constraint !== "") return constraint;
    current = current.cause;
  }
  return undefined;
}

export const PG_UNIQUE_VIOLATION = "23505";
export const PG_FOREIGN_KEY_VIOLATION = "23503";
