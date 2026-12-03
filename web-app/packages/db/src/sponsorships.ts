import { SPONSOR } from "@ecofight/shared";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { Executor, Tx } from "./client";
import { InvalidInputError, InvariantViolationError } from "./errors";
import { assertAccount, lockLedgerUser } from "./ledger";
import { contenders } from "./schema/seasons";
import { type Sponsorship, sponsorships } from "./schema/sponsorships";
import { holdOpenSeason } from "./season-guard";

// Sponsoring (canon section 6; game-design.md section 7): a spectator pins their display name to a creature. Free in
// the MVP, one active sponsorship per spectator per season (a partial unique index), ended when the creature dies or
// the season ends. Several spectators may sponsor the same creature; the panel shows the first of them.
//
// Lock order: the season row (shared), then the spectator (the same advisory lock the ledger uses).

export interface SetSponsorshipInput {
  readonly seasonId: string;
  readonly userId: string;
  /** The creature to sponsor, or null to end the spectator's sponsorship. The game server checks it is alive. */
  readonly creatureId: number | null;
  /** Untrusted text, 1 to 24 characters after trimming. The game server filters it before it is shown. */
  readonly displayName: string;
}

export interface SetSponsorshipResult {
  /** False when the spectator already sponsored this creature (or had none to end): nothing was written. */
  readonly changed: boolean;
  /** The active sponsorship after the call, or null. */
  readonly sponsorship: Sponsorship | null;
  /** The sponsorship this call ended, if any. */
  readonly ended: Sponsorship | null;
}

/**
 * Starts, moves or ends a spectator's sponsorship. Moving to another creature ends the old one in the same
 * transaction. Sponsoring the creature already sponsored changes nothing, so a retry is harmless. A Contender's row
 * is linked when the creature is one.
 * Throws `GuestNotAllowedError`, `NotFoundError` (user, season), `SeasonNotRunningError`, `InvalidInputError`.
 */
export async function setSponsorship(executor: Executor, input: SetSponsorshipInput): Promise<SetSponsorshipResult> {
  const displayName = input.displayName.trim();
  if (input.creatureId !== null) {
    if (!Number.isSafeInteger(input.creatureId) || input.creatureId < 0) {
      throw new InvalidInputError("a creature id is a whole number");
    }
    if (displayName.length < 1 || [...displayName].length > SPONSOR.nameMaxLength) {
      throw new InvalidInputError(`a sponsor's name is 1 to ${SPONSOR.nameMaxLength} characters`);
    }
  }
  return executor.transaction(async (tx) => {
    await holdOpenSeason(tx, input.seasonId);
    await lockLedgerUser(tx, input.userId);
    await assertAccount(tx, input.userId);
    const [active] = await tx
      .select()
      .from(sponsorships)
      .where(
        and(
          eq(sponsorships.seasonId, input.seasonId),
          eq(sponsorships.userId, input.userId),
          isNull(sponsorships.endedAt),
        ),
      );
    if (active !== undefined && active.creatureId === input.creatureId) {
      return { changed: false, sponsorship: active, ended: null };
    }
    let ended: Sponsorship | null = null;
    if (active !== undefined) {
      [ended = null] = await tx
        .update(sponsorships)
        .set({ endedAt: sql`now()` })
        .where(eq(sponsorships.id, active.id))
        .returning();
    }
    if (input.creatureId === null) return { changed: ended !== null, sponsorship: null, ended };

    const [contender] = await tx
      .select({ id: contenders.id })
      .from(contenders)
      .where(and(eq(contenders.seasonId, input.seasonId), eq(contenders.creatureId, input.creatureId)));
    const [created] = await tx
      .insert(sponsorships)
      .values({
        seasonId: input.seasonId,
        userId: input.userId,
        creatureId: input.creatureId,
        contenderId: contender?.id ?? null,
        displayName,
      })
      .returning();
    if (created === undefined) throw new InvariantViolationError("a sponsorship was not written");
    return { changed: true, sponsorship: created, ended };
  });
}

/** Ends every active sponsorship of a creature inside the caller's transaction, or of every creature of the season. */
export async function endSponsorshipsTx(
  tx: Tx,
  input: { readonly seasonId: string; readonly creatureId?: number },
): Promise<Sponsorship[]> {
  const conditions = [eq(sponsorships.seasonId, input.seasonId), isNull(sponsorships.endedAt)];
  if (input.creatureId !== undefined) conditions.push(eq(sponsorships.creatureId, input.creatureId));
  return tx
    .update(sponsorships)
    .set({ endedAt: sql`now()` })
    .where(and(...conditions))
    .returning();
}

/**
 * Ends every active sponsorship of a creature (it died). Returns the ones it ended, so their sponsors can be told;
 * a second call returns an empty list.
 */
export async function endSponsorshipsFor(
  executor: Executor,
  input: { readonly seasonId: string; readonly creatureId: number },
): Promise<Sponsorship[]> {
  return executor.transaction((tx) => endSponsorshipsTx(tx, input));
}

/** The sponsor a creature's panel shows: the first active sponsorship of it, or null. */
export async function getCreatureSponsor(
  executor: Executor,
  input: { readonly seasonId: string; readonly creatureId: number },
): Promise<Sponsorship | null> {
  const [row] = await executor
    .select()
    .from(sponsorships)
    .where(
      and(
        eq(sponsorships.seasonId, input.seasonId),
        eq(sponsorships.creatureId, input.creatureId),
        isNull(sponsorships.endedAt),
      ),
    )
    .orderBy(asc(sponsorships.startedAt), asc(sponsorships.id))
    .limit(1);
  return row ?? null;
}

/** A spectator's active sponsorship in a season, or null. */
export async function getActiveSponsorship(
  executor: Executor,
  input: { readonly seasonId: string; readonly userId: string },
): Promise<Sponsorship | null> {
  const [row] = await executor
    .select()
    .from(sponsorships)
    .where(
      and(
        eq(sponsorships.seasonId, input.seasonId),
        eq(sponsorships.userId, input.userId),
        isNull(sponsorships.endedAt),
      ),
    );
  return row ?? null;
}

/** Every active sponsorship of a season, oldest first, for the game server to hold in memory. */
export function listActiveSponsorships(executor: Executor, seasonId: string): Promise<Sponsorship[]> {
  return executor
    .select()
    .from(sponsorships)
    .where(and(eq(sponsorships.seasonId, seasonId), isNull(sponsorships.endedAt)))
    .orderBy(asc(sponsorships.startedAt), asc(sponsorships.id));
}
