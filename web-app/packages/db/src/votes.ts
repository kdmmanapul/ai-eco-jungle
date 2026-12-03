import { randomUUID } from "node:crypto";
import { type DirectorEventId, PICKABLE_EVENT_IDS, VOTE } from "@ecofight/shared";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { Executor, Tx } from "./client";
import {
  DuplicateRequestError,
  InvalidInputError,
  InvalidStateError,
  InvariantViolationError,
  NotFoundError,
  VoteClosedError,
} from "./errors";
import { clientSpendKey } from "./keys";
import { appendLedgerEntryTx, assertAccount, findLedgerEntryByKey, getBalance, lockLedgerUser } from "./ledger";
import type { LedgerEntry } from "./schema/ledger";
import { type VoteBallot, type VoteRow, voteBallots, voteOptionsSchema, votes } from "./schema/votes";
import { holdOpenSeason } from "./season-guard";

// The daily vote on the next director event (canon sections 6 and 7; data-model.md section 4). One free ballot per
// spectator per vote; a ballot may add extra votes at 25 Seeds each, up to 250 Seeds, paid with a `vote-boost` entry.
//
// Lock order: the vote row (shared by ballots, exclusive for closing), then the spectator's wallet row. `openVote` holds
// the season row (shared) instead; `endSeason` closes votes before it locks any market or spectator.

const isInt = (value: number): boolean => Number.isSafeInteger(value);

/** How many votes a ballot counts for: 1, plus one for each 25 Seeds of boost. */
export function ballotWeight(boostSeeds: number): number {
  return 1 + Math.floor(boostSeeds / VOTE.boostSeedsPerVote);
}

export interface VoteOptionTally {
  readonly eventId: DirectorEventId;
  /** Votes, boosts included. */
  readonly tally: number;
  /** Ballots cast for it. */
  readonly ballots: number;
  /** Seeds spent boosting it. */
  readonly boostSeeds: number;
}

/** A vote with its options in proposal order and their tallies. `options` has been parsed with its schema. */
export interface VoteView {
  readonly id: string;
  readonly seasonId: string;
  readonly inGameDay: number;
  readonly status: VoteRow["status"];
  readonly opensAtTick: number;
  readonly closesAtTick: number;
  readonly winnerEventId: DirectorEventId | null;
  readonly options: readonly VoteOptionTally[];
}

async function tallies(executor: Executor, vote: VoteRow): Promise<VoteOptionTally[]> {
  const options = voteOptionsSchema.parse(vote.options);
  const rows = await executor
    .select({
      eventId: voteBallots.eventId,
      ballots: sql<number>`count(*)`.mapWith(Number),
      boostSeeds: sql<number>`coalesce(sum(${voteBallots.boostSeeds}), 0)`.mapWith(Number),
      extra: sql<number>`coalesce(sum(${voteBallots.boostSeeds} / ${VOTE.boostSeedsPerVote}), 0)`.mapWith(Number),
    })
    .from(voteBallots)
    .where(eq(voteBallots.voteId, vote.id))
    .groupBy(voteBallots.eventId);
  return options.map((eventId) => {
    const row = rows.find((r) => r.eventId === eventId);
    const ballots = row?.ballots ?? 0;
    return { eventId, ballots, boostSeeds: row?.boostSeeds ?? 0, tally: ballots + (row?.extra ?? 0) };
  });
}

async function toView(executor: Executor, vote: VoteRow): Promise<VoteView> {
  return {
    id: vote.id,
    seasonId: vote.seasonId,
    inGameDay: vote.inGameDay,
    status: vote.status,
    opensAtTick: vote.opensAtTick,
    closesAtTick: vote.closesAtTick,
    winnerEventId: vote.winningEventId ?? null,
    options: await tallies(executor, vote),
  };
}

export interface OpenVoteInput {
  readonly seasonId: string;
  readonly inGameDay: number;
  /** The three director events proposed, in display order. `the-flood` is never one. */
  readonly options: readonly DirectorEventId[];
  readonly opensAtTick: number;
  readonly closesAtTick: number;
}

/**
 * Opens the day's vote. Idempotent on (season, in-game day): a second call returns the stored vote with
 * `repeat: true`, whatever options it was given.
 * Throws `InvalidInputError` (not three different pickable events, ticks out of order), `NotFoundError` (season),
 * `SeasonNotRunningError`.
 */
export async function openVote(executor: Executor, input: OpenVoteInput): Promise<{ vote: VoteView; repeat: boolean }> {
  const distinct = new Set(input.options);
  const pickable = input.options.every((id) => (PICKABLE_EVENT_IDS as readonly string[]).includes(id));
  if (input.options.length !== VOTE.options || distinct.size !== VOTE.options || !pickable) {
    throw new InvalidInputError(`a vote needs ${VOTE.options} different director events that can be picked`);
  }
  if (!isInt(input.inGameDay) || input.inGameDay < 1) throw new InvalidInputError("the in-game day counts from 1");
  if (!isInt(input.opensAtTick) || !isInt(input.closesAtTick) || input.closesAtTick < input.opensAtTick) {
    throw new InvalidInputError("a vote's close tick must not be before its open tick");
  }
  const options = voteOptionsSchema.parse([...input.options]);
  return executor.transaction(async (tx) => {
    await holdOpenSeason(tx, input.seasonId);
    const [created] = await tx
      .insert(votes)
      .values({
        seasonId: input.seasonId,
        inGameDay: input.inGameDay,
        options,
        opensAtTick: input.opensAtTick,
        closesAtTick: input.closesAtTick,
      })
      .onConflictDoNothing({ target: [votes.seasonId, votes.inGameDay] })
      .returning();
    if (created !== undefined) return { vote: await toView(tx, created), repeat: false };
    const [stored] = await tx
      .select()
      .from(votes)
      .where(and(eq(votes.seasonId, input.seasonId), eq(votes.inGameDay, input.inGameDay)));
    if (stored === undefined)
      throw new InvariantViolationError(`vote of day ${input.inGameDay} conflicted but is gone`);
    return { vote: await toView(tx, stored), repeat: true };
  });
}

export interface CastVoteInput {
  readonly voteId: string;
  readonly userId: string;
  readonly eventId: DirectorEventId;
  /** 0, or a multiple of 25 up to 250. */
  readonly boostSeeds: number;
  /** The UUID the browser made for this ballot; the same on every retry. */
  readonly clientKey: string;
  /** The world's tick when the request is judged. A ballot at or after the close tick is refused. */
  readonly atTick: number;
}

export interface CastVoteResult {
  /** True when this ballot had already been cast with this key: nothing was written. */
  readonly repeat: boolean;
  readonly ballot: VoteBallot;
  /** What the ballot counts for: 1 plus one per 25 Seeds of boost. */
  readonly weight: number;
  /** The boost's debit, if it had one. */
  readonly entry: LedgerEntry | null;
  readonly balance: number;
  /** The vote with its current tallies, this ballot included. */
  readonly vote: VoteView;
}

/**
 * Casts a spectator's one ballot in an open vote, with an optional boost debited as a `vote-boost` entry under the
 * client key. The ballot and the debit commit together.
 *
 * A repeated `clientKey` with the same event and boost returns the first ballot with `repeat: true` and charges
 * nothing (even after the vote has closed); with a different event or boost it throws `DuplicateRequestError`.
 * Throws `VoteClosedError` (`closed`: not open, past its close tick or unknown; `already-voted`: a ballot with another
 * key exists), `InvalidInputError` (event not among the options, boost not a multiple of 25 up to 250),
 * `InsufficientSeedsError`, `GuestNotAllowedError`, `NotFoundError` (user).
 */
export async function castVote(executor: Executor, input: CastVoteInput): Promise<CastVoteResult> {
  const { boostSeeds } = input;
  if (
    !isInt(boostSeeds) ||
    boostSeeds < 0 ||
    boostSeeds > VOTE.boostMaxSeeds ||
    boostSeeds % VOTE.boostSeedsPerVote !== 0
  ) {
    throw new InvalidInputError(
      `a boost is 0 or a multiple of ${VOTE.boostSeedsPerVote} up to ${VOTE.boostMaxSeeds} Seeds, got ${boostSeeds}`,
    );
  }
  if (!isInt(input.atTick)) throw new InvalidInputError("the tick must be a whole number");
  if (input.clientKey === "") throw new InvalidInputError("a ballot needs the client's idempotency key");
  const key = clientSpendKey(input.userId, input.clientKey);

  return executor.transaction(async (tx) => {
    // Shared: ballots of different spectators go side by side, and `closeVote` waits for them.
    const [vote] = await tx.select().from(votes).where(eq(votes.id, input.voteId)).for("share");
    if (vote === undefined) throw new VoteClosedError(input.voteId, "closed");
    await lockLedgerUser(tx, input.userId);

    const [held] = await tx
      .select()
      .from(voteBallots)
      .where(and(eq(voteBallots.voteId, vote.id), eq(voteBallots.userId, input.userId)));
    if (held !== undefined) {
      if (held.idempotencyKey !== key) throw new VoteClosedError(vote.id, "already-voted");
      if (held.eventId !== input.eventId || held.boostSeeds !== boostSeeds) throw new DuplicateRequestError(key);
      const entry = held.ledgerEntryId === null ? null : ((await findLedgerEntryByKey(tx, key)) ?? null);
      return {
        repeat: true,
        ballot: held,
        weight: ballotWeight(held.boostSeeds),
        entry,
        balance: await getBalance(tx, input.userId),
        vote: await toView(tx, vote),
      };
    }
    // the key belongs to some other request: a stake, a drop, or a ballot in another vote
    const [elsewhere] = await tx.select().from(voteBallots).where(eq(voteBallots.idempotencyKey, key));
    if (elsewhere !== undefined || (await findLedgerEntryByKey(tx, key)) !== undefined) {
      throw new DuplicateRequestError(key);
    }

    if (vote.status !== "open") throw new VoteClosedError(vote.id, "closed");
    if (input.atTick >= vote.closesAtTick) throw new VoteClosedError(vote.id, "closed");
    const options = voteOptionsSchema.parse(vote.options);
    if (!options.includes(input.eventId)) {
      throw new InvalidInputError(`${input.eventId} is not one of the options of vote ${vote.id}`);
    }
    await assertAccount(tx, input.userId);

    const ballotId = randomUUID();
    let entry: LedgerEntry | null = null;
    if (boostSeeds > 0) {
      ({ entry } = await appendLedgerEntryTx(tx, {
        userId: input.userId,
        amount: -boostSeeds,
        reason: "vote-boost",
        idempotencyKey: key,
        refType: "vote_ballot",
        refId: ballotId,
        seasonId: vote.seasonId,
      }));
    }
    const [ballot] = await tx
      .insert(voteBallots)
      .values({
        id: ballotId,
        voteId: vote.id,
        userId: input.userId,
        eventId: input.eventId,
        boostSeeds,
        ledgerEntryId: entry?.id ?? null,
        idempotencyKey: key,
      })
      .returning();
    if (ballot === undefined) throw new InvariantViolationError(`ballot ${ballotId} was not written`);
    return {
      repeat: false,
      ballot,
      weight: ballotWeight(boostSeeds),
      entry,
      balance: entry?.balanceAfter ?? (await getBalance(tx, input.userId)),
      vote: await toView(tx, vote),
    };
  });
}

/**
 * The ballot a spectator already cast with this client key, with its boost's debit (if any) and the balance now, or
 * null. The game server asks this before its rate limit, so a retry of a ballot that went through gets its first answer.
 */
export async function findBallotByClientKey(
  executor: Executor,
  userId: string,
  clientKey: string,
): Promise<Omit<CastVoteResult, "repeat" | "vote"> | null> {
  const key = clientSpendKey(userId, clientKey);
  const [ballot] = await executor.select().from(voteBallots).where(eq(voteBallots.idempotencyKey, key));
  if (ballot === undefined || ballot.userId !== userId) return null;
  const entry = ballot.ledgerEntryId === null ? null : ((await findLedgerEntryByKey(executor, key)) ?? null);
  return {
    ballot,
    weight: ballotWeight(ballot.boostSeeds),
    entry,
    balance: await getBalance(executor, userId),
  };
}

/** A vote with its current tallies, or null. */
export async function getVote(executor: Executor, voteId: string): Promise<VoteView | null> {
  const [vote] = await executor.select().from(votes).where(eq(votes.id, voteId));
  return vote === undefined ? null : toView(executor, vote);
}

/** The season's open vote with its tallies, or null. */
export async function getOpenVote(executor: Executor, seasonId: string): Promise<VoteView | null> {
  const [vote] = await executor
    .select()
    .from(votes)
    .where(and(eq(votes.seasonId, seasonId), eq(votes.status, "open")))
    .orderBy(desc(votes.inGameDay))
    .limit(1);
  return vote === undefined ? null : toView(executor, vote);
}

/** The in-game days of the season that already had a vote, oldest first. */
export async function listVoteDays(executor: Executor, seasonId: string): Promise<number[]> {
  const rows = await executor
    .select({ day: votes.inGameDay })
    .from(votes)
    .where(eq(votes.seasonId, seasonId))
    .orderBy(asc(votes.inGameDay));
  return rows.map((row) => row.day);
}

async function closeVoteTx(
  tx: Tx,
  voteId: string,
  winnerEventId: DirectorEventId | null,
): Promise<{ vote: VoteView; changed: boolean }> {
  const [vote] = await tx.select().from(votes).where(eq(votes.id, voteId)).for("update");
  if (vote === undefined) throw new NotFoundError("vote", voteId);
  if (winnerEventId !== null && !voteOptionsSchema.parse(vote.options).includes(winnerEventId)) {
    throw new InvalidInputError(`${winnerEventId} is not one of the options of vote ${voteId}`);
  }
  const stored = vote.winningEventId ?? null;
  if (vote.status === "closed" && (winnerEventId === null || winnerEventId === stored)) {
    return { vote: await toView(tx, vote), changed: false };
  }
  if (stored !== null && winnerEventId !== stored) {
    throw new InvalidStateError(`vote ${voteId} was already won by ${stored}`);
  }
  const [closed] = await tx
    .update(votes)
    .set({ status: "closed", winningEventId: winnerEventId })
    .where(eq(votes.id, voteId))
    .returning();
  if (closed === undefined) throw new InvariantViolationError(`vote ${voteId} vanished`);
  return { vote: await toView(tx, closed), changed: true };
}

/**
 * Closes a vote and returns its final tallies. It waits for ballots still being written, so the tallies are final.
 * `winnerEventId` may be null, to close first and record the winner with a second call once it has been started;
 * a closed vote's winner can be set once. Repeating a call changes nothing (`changed: false`).
 * Throws `NotFoundError`, `InvalidInputError` (winner not among the options), `InvalidStateError` (a different winner
 * was already recorded).
 */
export async function closeVote(
  executor: Executor,
  voteId: string,
  winnerEventId: DirectorEventId | null,
): Promise<{ vote: VoteView; changed: boolean }> {
  return executor.transaction((tx) => closeVoteTx(tx, voteId, winnerEventId));
}

/** Closes every open vote of a season with no winner, inside the caller's transaction (used by `endSeason`). */
export async function closeOpenVotesTx(tx: Tx, seasonId: string): Promise<VoteView[]> {
  const open = await tx
    .select({ id: votes.id })
    .from(votes)
    .where(and(eq(votes.seasonId, seasonId), eq(votes.status, "open")))
    .orderBy(asc(votes.id));
  const closed: VoteView[] = [];
  for (const { id } of open) closed.push((await closeVoteTx(tx, id, null)).vote);
  return closed;
}
