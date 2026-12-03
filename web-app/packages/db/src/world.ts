import {
  type Command,
  commandSchema,
  type DirectorEventId,
  REGION_IDS,
  type RegionId,
  SEASON,
  SPECIES,
  type SpeciesId,
  TIME,
} from "@ecofight/shared";
import { and, asc, desc, eq, gt, inArray, isNull, max, ne, notInArray, sql } from "drizzle-orm";
import type { Executor } from "./client";
import {
  DuplicateRequestError,
  InvalidInputError,
  InvalidStateError,
  InvariantViolationError,
  NotFoundError,
  PG_UNIQUE_VIOLATION,
  pgErrorCode,
  SeasonAlreadyActiveError,
} from "./errors";
import { lockLedgerUsers } from "./ledger";
import { type CloseMarketResult, settleMarketTx, voidMarketTx } from "./markets";
import { markets, stakes } from "./schema/markets";
import { type Contender, type ContenderStatus, contenders, type Season, seasons } from "./schema/seasons";
import type { Sponsorship } from "./schema/sponsorships";
import {
  type CameraFocus,
  cameraFocusSchema,
  type EventPayload,
  eventPayloadSchema,
  type Narration,
  type NarrationKind,
  type NarrationLines,
  type NarrationSource,
  narrationLinesSchema,
  narrations,
  type SimEventRow,
  type SnapshotKind,
  simEvents,
  type WorldSnapshot,
  worldSnapshots,
} from "./schema/world";
import { endSponsorshipsTx } from "./sponsorships";
import { closeOpenVotesTx, type VoteView } from "./votes";

// The season and the world's durable record (data-model.md section 5): seasons and Contenders, snapshots and their
// pruning (section 7), the command log that replays the world after a restore (invariant 8), notable events and
// Old Kapok's narrations.

const isInt = (value: number): boolean => Number.isSafeInteger(value);

// ---------- seasons ----------

export interface CreateSeasonInput {
  /** The seed actually used. */
  readonly worldSeed: string;
  readonly lengthTicks: number;
  readonly floodStartsAtTick: number;
  /** Rules version the season starts on. */
  readonly simVersion: string;
}

/**
 * Starts the next season, numbered one past the highest so far, with status `running`.
 * Throws `SeasonAlreadyActiveError` if a season that has not ended exists (invariant 7), `InvalidInputError`.
 */
export async function createSeason(executor: Executor, input: CreateSeasonInput): Promise<Season> {
  if (
    !isInt(input.lengthTicks) ||
    !isInt(input.floodStartsAtTick) ||
    input.lengthTicks <= 0 ||
    input.floodStartsAtTick < 0 ||
    input.floodStartsAtTick >= input.lengthTicks
  ) {
    throw new InvalidInputError("a season needs a positive length and a flood that starts inside it");
  }
  if (input.worldSeed === "" || input.simVersion === "") {
    throw new InvalidInputError("a season needs its world seed and rules version");
  }
  try {
    return await executor.transaction(async (tx) => {
      const [active] = await tx.select({ id: seasons.id }).from(seasons).where(ne(seasons.status, "ended"));
      if (active !== undefined) throw new SeasonAlreadyActiveError();
      const [created] = await tx
        .insert(seasons)
        .values({
          number: sql`(select coalesce(max(${seasons.number}), 0) + 1 from ${seasons})`,
          worldSeed: input.worldSeed,
          lengthTicks: input.lengthTicks,
          floodStartsAtTick: input.floodStartsAtTick,
          simVersion: input.simVersion,
        })
        .returning();
      if (created === undefined) throw new InvariantViolationError("a season was not written");
      return created;
    });
  } catch (error) {
    // two at once: the partial unique index lets one through
    if (pgErrorCode(error) === PG_UNIQUE_VIOLATION) throw new SeasonAlreadyActiveError();
    throw error;
  }
}

/** The season that has not ended (`running` or `flood`), or null. */
export async function getActiveSeason(executor: Executor): Promise<Season | null> {
  const [season] = await executor.select().from(seasons).where(ne(seasons.status, "ended"));
  return season ?? null;
}

export async function getSeason(executor: Executor, seasonId: string): Promise<Season | null> {
  const [season] = await executor.select().from(seasons).where(eq(seasons.id, seasonId));
  return season ?? null;
}

export async function getSeasonByNumber(executor: Executor, number: number): Promise<Season | null> {
  if (!isInt(number)) return null;
  const [season] = await executor.select().from(seasons).where(eq(seasons.number, number));
  return season ?? null;
}

/**
 * Marks a running season as in The Flood. Repeating it changes nothing.
 * Throws `NotFoundError`, and `InvalidStateError` if the season has ended.
 */
export async function startSeasonFlood(executor: Executor, seasonId: string): Promise<Season> {
  return executor.transaction(async (tx) => {
    const [season] = await tx.select().from(seasons).where(eq(seasons.id, seasonId)).for("no key update");
    if (season === undefined) throw new NotFoundError("season", seasonId);
    if (season.status === "flood") return season;
    if (season.status === "ended") throw new InvalidStateError(`season ${seasonId} has ended`);
    const [updated] = await tx.update(seasons).set({ status: "flood" }).where(eq(seasons.id, seasonId)).returning();
    if (updated === undefined) throw new InvariantViolationError(`season ${seasonId} vanished`);
    return updated;
  });
}

export interface EndSeasonResult {
  /** True when the season had already ended: nothing was written and the lists are empty. */
  readonly repeat: boolean;
  readonly season: Season;
  /**
   * Markets still open or locked, closed here: settled as recorded if they had been decided (`decideMarket`), otherwise
   * voided with every stake returned (settle `season-winner` before this).
   */
  readonly voidedMarkets: CloseMarketResult[];
  /** Votes still open, closed with no winner. */
  readonly closedVotes: VoteView[];
  /** Sponsorships ended with the season. */
  readonly endedSponsorships: Sponsorship[];
}

/**
 * Ends a season, in one transaction: every market of it still open or locked is settled as decided if it was, or else
 * voided (stakes returned in full, no cut), every open vote is closed, every active sponsorship ends, and the season is marked `ended` with its winner.
 * It waits for drops, markets and votes being written against the season, and nothing new can attach to it afterwards.
 * Settle the `season-winner` market before calling this, or it is voided too.
 * Repeating it writes nothing and returns `repeat: true`.
 * Throws `NotFoundError` (season, or no Contender at `winnerContenderIndex`), `InvalidInputError`.
 */
export async function endSeason(
  executor: Executor,
  input: { readonly seasonId: string; readonly atTick: number; readonly winnerContenderIndex: number | null },
): Promise<EndSeasonResult> {
  if (!isInt(input.atTick)) throw new InvalidInputError("the tick must be a whole number");
  return executor.transaction(async (tx) => {
    const [season] = await tx.select().from(seasons).where(eq(seasons.id, input.seasonId)).for("no key update");
    if (season === undefined) throw new NotFoundError("season", input.seasonId);
    if (season.status === "ended") {
      return { repeat: true, season, voidedMarkets: [], closedVotes: [], endedSponsorships: [] };
    }
    let winnerContenderId: string | null = null;
    if (input.winnerContenderIndex !== null) {
      const [winner] = await tx
        .select({ id: contenders.id })
        .from(contenders)
        .where(and(eq(contenders.seasonId, season.id), eq(contenders.contenderIndex, input.winnerContenderIndex)));
      if (winner === undefined) throw new NotFoundError("contender", `${input.winnerContenderIndex} of ${season.id}`);
      winnerContenderId = winner.id;
    }

    // Lock order: votes, then every market row, then every spectator with a stake in them. A ballot holds its vote
    // before its spectator, and a stake or a settlement its market before its spectators, so none of them can wait
    // on this transaction while holding something it needs.
    const closedVotes = await closeOpenVotesTx(tx, season.id);
    const unsettled = await tx
      .select({ id: markets.id, decidedAtTick: markets.decidedAtTick, decidedOptionKey: markets.decidedOptionKey })
      .from(markets)
      .where(and(eq(markets.seasonId, season.id), inArray(markets.status, ["open", "locked"])))
      .orderBy(asc(markets.id))
      .for("update");
    const marketIds = unsettled.map((row) => row.id);
    if (marketIds.length > 0) {
      const stakers = await tx
        .selectDistinct({ userId: stakes.userId })
        .from(stakes)
        .where(inArray(stakes.marketId, marketIds));
      await lockLedgerUsers(
        tx,
        stakers.map((row) => row.userId),
      );
    }
    const voidedMarkets: CloseMarketResult[] = [];
    for (const market of unsettled) {
      // one already decided (its payout had not gone through yet) is settled as decided; the rest cannot be any more
      voidedMarkets.push(
        market.decidedAtTick !== null && market.decidedOptionKey !== null
          ? await settleMarketTx(tx, {
              marketId: market.id,
              winningOptionKey: market.decidedOptionKey,
              atTick: market.decidedAtTick,
            })
          : await voidMarketTx(tx, { marketId: market.id, reason: "season-ended", atTick: input.atTick }),
      );
    }
    const endedSponsorships = await endSponsorshipsTx(tx, { seasonId: season.id });

    const [ended] = await tx
      .update(seasons)
      .set({ status: "ended", endedAt: sql`now()`, winnerContenderId })
      .where(eq(seasons.id, season.id))
      .returning();
    if (ended === undefined) throw new InvariantViolationError(`season ${season.id} vanished`);
    return { repeat: false, season: ended, voidedMarkets, closedVotes, endedSponsorships };
  });
}

// ---------- Contenders ----------

export interface ContenderInput {
  /** Place in the lineup, 0 to 11. */
  readonly index: number;
  readonly creatureId: number;
  readonly speciesId: SpeciesId;
  readonly name: string;
  readonly status: ContenderStatus;
  readonly legacyPoints: number;
  readonly fellAtTick?: number | null;
  readonly cause?: string | null;
  readonly finalRank?: number | null;
}

/**
 * Writes the season's Contenders, matched by index: inserted the first time, brought up to date afterwards (status,
 * legacy points, fall, rank). A Contender keeps its creature for the whole season.
 * Throws `InvalidInputError` (an index outside 0 to 11, a colony, a repeated index), `InvalidStateError` (an index
 * already held by another creature), `NotFoundError` (season).
 */
export async function upsertContenders(
  executor: Executor,
  seasonId: string,
  input: readonly ContenderInput[],
): Promise<Contender[]> {
  const indexes = new Set<number>();
  for (const c of input) {
    if (!isInt(c.index) || c.index < 0 || c.index >= SEASON.contenders) {
      throw new InvalidInputError(`a Contender index is 0 to ${SEASON.contenders - 1}, got ${c.index}`);
    }
    if (indexes.has(c.index)) throw new InvalidInputError(`Contender ${c.index} is listed twice`);
    indexes.add(c.index);
    const species: { readonly group: string } | undefined = SPECIES[c.speciesId];
    if (species === undefined || species.group === "colony") {
      throw new InvalidInputError(`${String(c.speciesId)} cannot be a Contender`);
    }
    if (!isInt(c.creatureId) || !isInt(c.legacyPoints) || c.legacyPoints < 0 || c.name === "") {
      throw new InvalidInputError(`Contender ${c.index} needs a creature, a name and whole legacy points`);
    }
  }
  if (input.length === 0) return [];
  return executor.transaction(async (tx) => {
    const [season] = await tx.select({ id: seasons.id }).from(seasons).where(eq(seasons.id, seasonId));
    if (season === undefined) throw new NotFoundError("season", seasonId);
    let rows: Contender[];
    try {
      rows = await tx
        .insert(contenders)
        .values(
          input.map((c) => ({
            seasonId,
            contenderIndex: c.index,
            creatureId: c.creatureId,
            speciesId: c.speciesId,
            name: c.name,
            status: c.status,
            legacyPoints: c.legacyPoints,
            fellAtTick: c.fellAtTick ?? null,
            cause: c.cause ?? null,
            finalRank: c.finalRank ?? null,
          })),
        )
        .onConflictDoUpdate({
          target: [contenders.seasonId, contenders.contenderIndex],
          set: {
            name: sql`excluded.name`,
            status: sql`excluded.status`,
            legacyPoints: sql`excluded.legacy_points`,
            fellAtTick: sql`excluded.fell_at_tick`,
            cause: sql`excluded.cause`,
            finalRank: sql`excluded.final_rank`,
          },
          setWhere: sql`${contenders.creatureId} = excluded.creature_id`,
        })
        .returning();
    } catch (error) {
      if (pgErrorCode(error) === PG_UNIQUE_VIOLATION) {
        throw new InvalidStateError(`a creature is listed as two Contenders of season ${seasonId}`);
      }
      throw error;
    }
    if (rows.length !== input.length) {
      throw new InvalidStateError(`a Contender index of season ${seasonId} is already held by another creature`);
    }
    return rows.sort((a, b) => a.contenderIndex - b.contenderIndex);
  });
}

/** The season's Contenders in lineup order. */
export function listContenders(executor: Executor, seasonId: string): Promise<Contender[]> {
  return executor
    .select()
    .from(contenders)
    .where(eq(contenders.seasonId, seasonId))
    .orderBy(asc(contenders.contenderIndex));
}

// ---------- snapshots ----------

export interface SaveSnapshotInput {
  readonly seasonId: string;
  readonly tick: number;
  readonly kind: SnapshotKind;
  readonly schemaVersion: number;
  readonly simVersion: string;
  /** The encoded, compressed world. Stored as it is. */
  readonly state: Uint8Array;
  readonly checksum: string;
  readonly instanceId: string;
}

/** What a snapshot row says about itself, without the state. */
export type SnapshotInfo = Omit<WorldSnapshot, "state">;

const snapshotInfoColumns = {
  id: worldSnapshots.id,
  seasonId: worldSnapshots.seasonId,
  tick: worldSnapshots.tick,
  kind: worldSnapshots.kind,
  schemaVersion: worldSnapshots.schemaVersion,
  simVersion: worldSnapshots.simVersion,
  checksum: worldSnapshots.checksum,
  sizeBytes: worldSnapshots.sizeBytes,
  instanceId: worldSnapshots.instanceId,
  discardedAt: worldSnapshots.discardedAt,
  createdAt: worldSnapshots.createdAt,
};

/** Stores a snapshot of the world. `size_bytes` is the state's length. Throws `InvalidInputError`. */
export async function saveSnapshot(executor: Executor, input: SaveSnapshotInput): Promise<SnapshotInfo> {
  if (!isInt(input.tick) || input.tick < 0 || !isInt(input.schemaVersion)) {
    throw new InvalidInputError("a snapshot's tick and schema version are whole numbers");
  }
  if (input.state.byteLength === 0) throw new InvalidInputError("a snapshot needs its state");
  const [row] = await executor
    .insert(worldSnapshots)
    .values({ ...input, sizeBytes: input.state.byteLength })
    .returning(snapshotInfoColumns);
  if (row === undefined) throw new InvariantViolationError("a snapshot was not written");
  return row;
}

/**
 * The snapshot a restore starts from: the season's row with the highest tick that an operator has not discarded, or
 * null.
 */
export async function loadLatestSnapshot(executor: Executor, seasonId: string): Promise<WorldSnapshot | null> {
  const [row] = await executor
    .select()
    .from(worldSnapshots)
    .where(and(eq(worldSnapshots.seasonId, seasonId), isNull(worldSnapshots.discardedAt)))
    .orderBy(desc(worldSnapshots.tick), desc(worldSnapshots.createdAt))
    .limit(1);
  return row ?? null;
}

/** A season's snapshots without their state, newest first. */
export function listSnapshots(executor: Executor, seasonId: string): Promise<SnapshotInfo[]> {
  return executor
    .select(snapshotInfoColumns)
    .from(worldSnapshots)
    .where(eq(worldSnapshots.seasonId, seasonId))
    .orderBy(desc(worldSnapshots.tick), desc(worldSnapshots.createdAt));
}

/** Kept for good, whatever the season's state (data-model.md section 7). Other kinds than `periodic` are kept while it runs. */
const KEPT_FOR_GOOD: readonly SnapshotKind[] = ["season-start", "season-end"];

/**
 * Deletes the snapshots the retention rule no longer keeps (data-model.md section 7) and returns how many.
 * While the season runs it keeps the newest `keepPeriodic` (20) `periodic` rows, the first `periodic` row of each
 * in-game day (counted from the season's first tick) and every row of another kind. After the season has ended it
 * keeps only `season-start` and `season-end`. Run it after each successful snapshot write.
 * Throws `NotFoundError`.
 */
export async function pruneSnapshots(
  executor: Executor,
  seasonId: string,
  options: { readonly keepPeriodic?: number } = {},
): Promise<number> {
  const keepPeriodic = options.keepPeriodic ?? 20;
  if (!isInt(keepPeriodic) || keepPeriodic < 1) throw new InvalidInputError("keep at least one periodic snapshot");
  return executor.transaction(async (tx) => {
    const [season] = await tx.select({ status: seasons.status }).from(seasons).where(eq(seasons.id, seasonId));
    if (season === undefined) throw new NotFoundError("season", seasonId);
    if (season.status === "ended") {
      const deleted = await tx
        .delete(worldSnapshots)
        .where(and(eq(worldSnapshots.seasonId, seasonId), notInArray(worldSnapshots.kind, [...KEPT_FOR_GOOD])))
        .returning({ id: worldSnapshots.id });
      return deleted.length;
    }
    const result = await tx.execute(sql`
      with periodic as (
        select ${worldSnapshots.id} as id,
          row_number() over (order by ${worldSnapshots.tick} desc, ${worldSnapshots.createdAt} desc, ${worldSnapshots.id}) as newest,
          row_number() over (
            partition by ${worldSnapshots.tick} / ${TIME.ticksPerDay}
            order by ${worldSnapshots.tick}, ${worldSnapshots.createdAt}, ${worldSnapshots.id}
          ) as first_of_day
        from ${worldSnapshots}
        where ${worldSnapshots.seasonId} = ${seasonId} and ${worldSnapshots.kind} = 'periodic'
      )
      delete from ${worldSnapshots}
      where ${worldSnapshots.id} in (select id from periodic where newest > ${keepPeriodic} and first_of_day > 1)
    `);
    return result.rowCount ?? 0;
  });
}

// ---------- the command and event log ----------

/** The key a command's `seq` acts as, for `DuplicateRequestError`. */
const commandKey = (seasonId: string, seq: number): string => `command:${seasonId}:${seq}`;

/**
 * Logs a command before it is queued (invariant 8), with `tick` = its `applyAtTick`. Commands that cost Seeds are
 * logged by their own operation (`placeDrop`); use this for the rest (director events, the flood, sponsor flags).
 * Logging the same command again returns the stored row with `repeat: true`.
 * Throws `InvalidInputError` (not a valid command), `DuplicateRequestError` (the `seq` holds a different command).
 */
export async function logCommand(
  executor: Executor,
  input: { readonly seasonId: string; readonly command: Command; readonly regionId?: RegionId | null },
): Promise<{ row: SimEventRow; repeat: boolean }> {
  const parsed = commandSchema.safeParse(input.command);
  if (!parsed.success) throw new InvalidInputError("not a valid simulation command");
  const command = parsed.data;
  if (input.regionId !== undefined && input.regionId !== null && !REGION_IDS.includes(input.regionId)) {
    throw new InvalidInputError(`unknown region ${String(input.regionId)}`);
  }
  const [inserted] = await executor
    .insert(simEvents)
    .values({
      seasonId: input.seasonId,
      tick: command.applyAtTick,
      kind: "command",
      type: command.type,
      seq: command.seq,
      regionId: input.regionId ?? null,
      payload: command,
    })
    // the partial unique index `sim_events_command_seq_idx`; its predicate is repeated so Postgres can infer it
    .onConflictDoNothing({ target: [simEvents.seasonId, simEvents.seq], where: sql.raw(`kind = 'command'`) })
    .returning();
  if (inserted !== undefined) return { row: inserted, repeat: false };
  const [stored] = await executor
    .select()
    .from(simEvents)
    .where(and(eq(simEvents.seasonId, input.seasonId), eq(simEvents.kind, "command"), eq(simEvents.seq, command.seq)));
  if (stored === undefined) throw new InvariantViolationError(`command ${command.seq} conflicted but is not stored`);
  const same = JSON.stringify(commandSchema.parse(stored.payload)) === JSON.stringify(command);
  if (!same) throw new DuplicateRequestError(commandKey(input.seasonId, command.seq));
  return { row: stored, repeat: true };
}

/**
 * The commands to replay over a snapshot taken at `tick`: those with `applyAtTick > tick`, ordered by
 * (`applyAtTick`, `seq`) and parsed with the command schema. `lastSeq` is the highest `seq` ever logged for the
 * season (null before the first), so numbering can continue after a restart.
 */
export async function commandsAfter(
  executor: Executor,
  seasonId: string,
  tick: number,
): Promise<{ commands: Command[]; lastSeq: number | null }> {
  const rows = await executor
    .select({ payload: simEvents.payload })
    .from(simEvents)
    .where(and(eq(simEvents.seasonId, seasonId), eq(simEvents.kind, "command"), gt(simEvents.tick, tick)))
    .orderBy(asc(simEvents.tick), asc(simEvents.seq));
  const [last] = await executor
    .select({ seq: max(simEvents.seq) })
    .from(simEvents)
    .where(and(eq(simEvents.seasonId, seasonId), eq(simEvents.kind, "command")));
  return { commands: rows.map((row) => commandSchema.parse(row.payload)), lastSeq: last?.seq ?? null };
}

export interface LoggedEventInput {
  readonly tick: number;
  /** The simulation event's `type`. */
  readonly type: string;
  /** The simulation event, unchanged. */
  readonly payload: Record<string, unknown>;
  readonly regionId?: RegionId | null;
  /** Creatures involved, for their pages. `eventRecord` fills this from the event. */
  readonly creatureIds?: readonly number[];
  /** The drama score the narrator's digest gave it. */
  readonly drama?: number | null;
}

const CREATURE_FIELDS = [
  "creatureId",
  "parentId",
  "killerId",
  "hunterId",
  "preyId",
  "aId",
  "bId",
  "winnerId",
  "loserId",
] as const;

/** A simulation event as `logEvents` stores it: its creatures and region read from its own fields. */
export function eventRecord<E extends { readonly type: string; readonly tick: number }>(
  // any event shape: its other fields are read by name below
  event: E,
  drama?: number,
): LoggedEventInput {
  const fields: Record<string, unknown> = { ...event };
  const creatureIds = new Set<number>();
  for (const field of CREATURE_FIELDS) {
    const value = fields[field];
    if (typeof value === "number" && isInt(value)) creatureIds.add(value);
  }
  const region = fields.regionId;
  const regionId = typeof region === "string" ? REGION_IDS.find((id) => id === region) : undefined;
  return {
    tick: event.tick,
    type: event.type,
    payload: fields,
    regionId: regionId ?? null,
    creatureIds: [...creatureIds],
    ...(drama === undefined ? {} : { drama }),
  };
}

/** Stores notable simulation events (not routine ones such as every meal). Returns how many rows were written. */
export async function logEvents(
  executor: Executor,
  seasonId: string,
  events: readonly LoggedEventInput[],
): Promise<number> {
  if (events.length === 0) return 0;
  for (const event of events) {
    if (!isInt(event.tick) || event.type === "") throw new InvalidInputError("an event needs a tick and a type");
    if (event.drama !== undefined && event.drama !== null && (!isInt(event.drama) || Math.abs(event.drama) > 32_767)) {
      throw new InvalidInputError("a drama score is a whole number that fits a smallint");
    }
  }
  const rows = await executor
    .insert(simEvents)
    .values(
      events.map((event) => ({
        seasonId,
        tick: event.tick,
        kind: "event" as const,
        type: event.type,
        regionId: event.regionId ?? null,
        creatureIds: [...(event.creatureIds ?? [])],
        drama: event.drama ?? null,
        payload: eventPayloadSchema.parse(event.payload),
      })),
    )
    .returning({ id: simEvents.id });
  return rows.length;
}

/** The highest tick of an event already logged for the season, or null: events replayed after a restore up to it are already stored. */
export async function lastLoggedEventTick(executor: Executor, seasonId: string): Promise<number | null> {
  const [row] = await executor
    .select({ tick: max(simEvents.tick) })
    .from(simEvents)
    .where(and(eq(simEvents.seasonId, seasonId), eq(simEvents.kind, "event")));
  return row?.tick ?? null;
}

/** A stored event with its payload parsed. */
export interface LoggedEvent {
  readonly id: number;
  readonly seasonId: string;
  readonly tick: number;
  readonly type: string;
  readonly regionId: RegionId | null;
  readonly creatureIds: number[];
  readonly drama: number | null;
  readonly payload: EventPayload;
  readonly createdAt: Date;
}

export function toLoggedEvent(row: SimEventRow): LoggedEvent {
  return {
    id: row.id,
    seasonId: row.seasonId,
    tick: row.tick,
    type: row.type,
    regionId: row.regionId ?? null,
    creatureIds: row.creatureIds,
    drama: row.drama ?? null,
    payload: eventPayloadSchema.parse(row.payload),
    createdAt: row.createdAt,
  };
}

/** The season's latest events, newest first, for the feed after a restart. */
export async function recentEvents(
  executor: Executor,
  input: { readonly seasonId: string; readonly limit?: number },
): Promise<LoggedEvent[]> {
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 500);
  const rows = await executor
    .select()
    .from(simEvents)
    .where(and(eq(simEvents.seasonId, input.seasonId), eq(simEvents.kind, "event")))
    .orderBy(desc(simEvents.tick), desc(simEvents.id))
    .limit(limit);
  return rows.map(toLoggedEvent);
}

// ---------- narrations ----------

export interface SaveNarrationInput {
  readonly seasonId: string;
  /** The tick at which the digest was taken. */
  readonly tick: number;
  readonly kind: NarrationKind;
  readonly source: NarrationSource;
  readonly model?: string | null;
  readonly headline?: string | null;
  readonly lines?: NarrationLines | null;
  readonly cameraFocus?: CameraFocus | null;
  readonly directorEventId?: DirectorEventId | null;
  readonly reason?: string | null;
  /** False when the server's validation rejected the output. Defaults to true. */
  readonly accepted?: boolean;
  readonly inputTokens?: number | null;
  readonly outputTokens?: number | null;
  readonly cacheReadTokens?: number | null;
}

/** Stores what Old Kapok said or picked. `lines` and `cameraFocus` are checked against their schemas. */
export async function saveNarration(executor: Executor, input: SaveNarrationInput): Promise<Narration> {
  if (!isInt(input.tick)) throw new InvalidInputError("the tick must be a whole number");
  const lines = input.lines == null ? null : narrationLinesSchema.safeParse(input.lines);
  if (lines !== null && !lines.success) throw new InvalidInputError("narration lines are too long");
  const focus = input.cameraFocus == null ? null : cameraFocusSchema.safeParse(input.cameraFocus);
  if (focus !== null && !focus.success) throw new InvalidInputError("the camera focus does not match its schema");
  const [row] = await executor
    .insert(narrations)
    .values({
      seasonId: input.seasonId,
      tick: input.tick,
      kind: input.kind,
      source: input.source,
      model: input.model ?? null,
      headline: input.headline ?? null,
      lines: lines?.data ?? null,
      cameraFocus: focus?.data ?? null,
      directorEventId: input.directorEventId ?? null,
      reason: input.reason ?? null,
      accepted: input.accepted ?? true,
      inputTokens: input.inputTokens ?? null,
      outputTokens: input.outputTokens ?? null,
      cacheReadTokens: input.cacheReadTokens ?? null,
    })
    .returning();
  if (row === undefined) throw new InvariantViolationError("a narration was not written");
  return row;
}

/** A narration with its JSON columns parsed. */
export type NarrationView = Omit<Narration, "lines" | "cameraFocus"> & {
  readonly lines: NarrationLines | null;
  readonly cameraFocus: CameraFocus | null;
};

/** The season's latest narrations, newest first. */
export async function recentNarrations(
  executor: Executor,
  input: { readonly seasonId: string; readonly limit?: number; readonly kind?: NarrationKind },
): Promise<NarrationView[]> {
  const limit = Math.min(Math.max(input.limit ?? 20, 1), 200);
  const where =
    input.kind === undefined
      ? eq(narrations.seasonId, input.seasonId)
      : and(eq(narrations.seasonId, input.seasonId), eq(narrations.kind, input.kind));
  const rows = await executor
    .select()
    .from(narrations)
    .where(where)
    .orderBy(desc(narrations.tick), desc(narrations.createdAt))
    .limit(limit);
  return rows.map((row) => ({
    ...row,
    lines: row.lines == null ? null : narrationLinesSchema.parse(row.lines),
    cameraFocus: row.cameraFocus == null ? null : cameraFocusSchema.parse(row.cameraFocus),
  }));
}
