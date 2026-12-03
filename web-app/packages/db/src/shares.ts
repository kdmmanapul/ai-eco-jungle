import { ECONOMY } from "@ecofight/shared";

// How a parimutuel pool is divided (documentation/product/economy.md section 2; canon section 6). Pure: no database.
//
// All stakes on a market form one pool. 5% of it is removed from the economy and the rest is split among the stakes
// on the winning option in proportion to their size. Each share is rounded down to a whole Seed, and what rounding
// leaves over is removed with the cut, so the pool never gives out more than it holds.

export interface StakeForShares {
  readonly id: string;
  readonly optionId: string;
  /** Whole Seeds, at least 1. */
  readonly amount: number;
}

export type VoidReason = "no-stakes" | "one-sided" | "no-stake-on-winner";

export type ShareResult =
  | {
      readonly outcome: "settled";
      /** Sum of every stake. */
      readonly pool: number;
      /** Sum of the stakes on the winning option. */
      readonly winningPool: number;
      /** Seeds removed from the economy: the 5% plus the rounding remainder. `pool - cut` is what the winners receive. */
      readonly cut: number;
      /** What each stake receives, keyed by stake id. A stake on a losing option receives 0. */
      readonly awards: ReadonlyMap<string, number>;
    }
  | {
      readonly outcome: "void";
      readonly reason: VoidReason;
      readonly pool: number;
      readonly cut: 0;
      /** Every stake is returned in full. */
      readonly awards: ReadonlyMap<string, number>;
    };

/**
 * Divides a market's pool once the winning option is known.
 *
 * A market with stakes on fewer than two options, or with none on the winner, is void: every stake goes back in full
 * and nothing is cut. Otherwise a stake of `s` on the winner receives `floor(pool × (100 − cut%) × s ÷ (100 × winning
 * pool))`. One division per stake, so each winner loses less than 1 Seed to rounding and the shares can never add up
 * to more than 95% of the pool.
 */
export function computeShares(
  stakes: readonly StakeForShares[],
  winningOptionId: string,
  cutPercent: number = ECONOMY.predictionCutPercent,
): ShareResult {
  if (!Number.isInteger(cutPercent) || cutPercent < 0 || cutPercent > 100) {
    throw new RangeError(`the cut must be a whole percentage from 0 to 100, got ${cutPercent}`);
  }
  let pool = 0;
  let winningPool = 0;
  const optionsStaked = new Set<string>();
  for (const stake of stakes) {
    if (!Number.isSafeInteger(stake.amount) || stake.amount <= 0) {
      throw new RangeError(`stake ${stake.id} is not a positive whole number of Seeds`);
    }
    pool += stake.amount;
    if (stake.optionId === winningOptionId) winningPool += stake.amount;
    optionsStaked.add(stake.optionId);
  }

  const reason: VoidReason | null =
    stakes.length === 0
      ? "no-stakes"
      : optionsStaked.size < 2
        ? "one-sided"
        : winningPool === 0
          ? "no-stake-on-winner"
          : null;
  if (reason !== null) {
    return { outcome: "void", reason, pool, cut: 0, awards: new Map(stakes.map((stake) => [stake.id, stake.amount])) };
  }

  // BigInt keeps the product exact however large the pool is.
  const numeratorPerSeed = BigInt(pool) * BigInt(100 - cutPercent);
  const denominator = 100n * BigInt(winningPool);
  const awards = new Map<string, number>();
  let awarded = 0;
  for (const stake of stakes) {
    const share =
      stake.optionId === winningOptionId ? Number((numeratorPerSeed * BigInt(stake.amount)) / denominator) : 0;
    awards.set(stake.id, share);
    awarded += share;
  }
  return { outcome: "settled", pool, winningPool, cut: pool - awarded, awards };
}
