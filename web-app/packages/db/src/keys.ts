import { ECONOMY } from "@ecofight/shared";

// Idempotency keys (documentation/architecture/data-model.md, invariant 4) and the advisory lock numbers.
// Every ledger row has a key; a retry of anything meets the unique index instead of charging or crediting twice.

/** A spend the spectator asked for. `clientKey` is the UUID the browser made for the action and reuses on every retry. */
export const clientSpendKey = (userId: string, clientKey: string): string => `u:${userId}:${clientKey}`;
export const signupKey = (userId: string): string => `signup:${userId}`;
/** `day` is a UTC date, `2026-12-03`. */
export const dailyClaimKey = (userId: string, day: string): string => `daily:${userId}:${day}`;
/** `slot` numbers the five-minute stretches of wall-clock time since 1970, so one stretch can pay a spectator once. */
export const watchDripKey = (userId: string, slot: number): string => `drip:${userId}:${slot}`;
/**
 * The one credit a stake can ever receive when its market closes: a share if it won, the stake back if the market was
 * voided. Both use this key, so a stake cannot be awarded and refunded.
 */
export const settleKey = (stakeId: string): string => `settle:${stakeId}`;
export const dropRefundKey = (dropId: string): string => `refund:${dropId}`;
/** A correction made by an operator. `key` names the correction, so running it twice applies it once. */
export const adminAdjustKey = (key: string): string => `admin:${key}`;

/**
 * The one game server that may tick the world holds this session lock (render.md section 4). It is the single-number
 * form of an advisory lock; the drop item locks below use the two-number form, which Postgres keeps apart.
 * The digits spell "ECOFIGHT" in ASCII.
 */
export const WORLD_LOCK_KEY = 0x45434f4649474854n;
/** Held while migrations are applied, so two deploys cannot run them at once. Spells "ECOFMIGR". */
export const MIGRATION_LOCK_KEY = 0x45434f464d494752n;
/** First number of the lock `placeDrop` holds on one item of one season while it checks and charges. */
export const DROP_ITEM_LOCK_NAMESPACE = 0xd209;

/**
 * Second number of a drop item lock: a 32-bit FNV-1a hash of the season and item. Two pairs may share a number; that
 * only makes their drops wait for each other.
 */
export function dropItemLockKey(seasonId: string, itemId: string): number {
  const text = `${seasonId}:${itemId}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return hash | 0;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The UTC date of a moment, `2026-12-03`. Daily claims and the drip cap count by this. */
export function utcDay(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/** The UTC date before `day`. */
export function previousUtcDay(day: string): string {
  return utcDay(new Date(Date.parse(`${day}T00:00:00.000Z`) - DAY_MS));
}

/** Which five-minute stretch of wall-clock time a moment falls in. */
export function watchDripSlot(at: Date): number {
  return Math.floor(at.getTime() / (ECONOMY.watchDripEverySeconds * 1000));
}
