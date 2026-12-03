import { and, arrayContains, count, desc, eq, inArray, sql } from "drizzle-orm";
import type { Executor } from "./client";
import { user } from "./schema/auth";
import { drops } from "./schema/drops";
import { markets, stakes } from "./schema/markets";
import { type Contender, contenders, type Season, seasons } from "./schema/seasons";
import { simEvents } from "./schema/world";
import { type LoggedEvent, toLoggedEvent } from "./world";

// Read-only queries for the public web pages (season, Contender and creature pages, leaderboards). The web app is
// read-only for game data (data-model.md section 2): nothing here writes. Display names come from Better Auth's
// `user.name` and are untrusted text: escape them wherever they are shown.

const clampLimit = (limit: number | undefined, fallback: number, most: number): number =>
  Math.min(Math.max(Math.trunc(limit ?? fallback), 1), most);

export interface SeasonSummary {
  readonly season: Season;
  readonly contendersAlive: number;
  readonly contendersTotal: number;
  /** The winning Contender once the season has ended with one. */
  readonly winner: Contender | null;
  /** Drops bought in the season (refunded ones not counted). */
  readonly drops: number;
  readonly marketsSettled: number;
  /** Seeds staked across every market of the season. */
  readonly seedsStaked: number;
}

/** A season with its headline numbers, or null if there is no such season. */
export async function getSeasonSummary(executor: Executor, seasonId: string): Promise<SeasonSummary | null> {
  const [season] = await executor.select().from(seasons).where(eq(seasons.id, seasonId));
  if (season === undefined) return null;
  const lineup = await executor.select().from(contenders).where(eq(contenders.seasonId, seasonId));
  const [dropCount] = await executor
    .select({ n: count() })
    .from(drops)
    .where(and(eq(drops.seasonId, seasonId), sql`${drops.status} <> 'refunded'`));
  const [marketTotals] = await executor
    .select({
      settled: sql<number>`count(*) filter (where ${markets.status} = 'settled')`.mapWith(Number),
      staked: sql<number>`coalesce(sum(${markets.poolTotal}), 0)`.mapWith(Number),
    })
    .from(markets)
    .where(eq(markets.seasonId, seasonId));
  return {
    season,
    contendersAlive: lineup.filter((c) => c.status === "alive").length,
    contendersTotal: lineup.length,
    winner: lineup.find((c) => c.id === season.winnerContenderId) ?? null,
    drops: dropCount?.n ?? 0,
    marketsSettled: marketTotals?.settled ?? 0,
    seedsStaked: marketTotals?.staked ?? 0,
  };
}

/** Every season, newest first, for the season list. */
export function listSeasons(executor: Executor, options: { readonly limit?: number } = {}): Promise<Season[]> {
  return executor
    .select()
    .from(seasons)
    .orderBy(desc(seasons.number))
    .limit(clampLimit(options.limit, 50, 500));
}

/**
 * A creature's notable events in a season (deaths, kills, births, claims, milestones), newest first. Commands are
 * not included.
 */
export async function getCreatureEvents(
  executor: Executor,
  input: { readonly seasonId: string; readonly creatureId: number; readonly limit?: number },
): Promise<LoggedEvent[]> {
  if (!Number.isSafeInteger(input.creatureId)) return [];
  const rows = await executor
    .select()
    .from(simEvents)
    .where(
      and(
        eq(simEvents.seasonId, input.seasonId),
        eq(simEvents.kind, "event"),
        arrayContains(simEvents.creatureIds, [input.creatureId]),
      ),
    )
    .orderBy(desc(simEvents.tick), desc(simEvents.id))
    .limit(clampLimit(input.limit, 100, 500));
  return rows.map(toLoggedEvent);
}

export interface PredictorStanding {
  readonly userId: string;
  /** Untrusted display name from the account. */
  readonly name: string;
  /** Shares received from markets that settled, Seeds. */
  readonly seedsWon: number;
  /** Shares received minus what was staked on settled markets: the leaderboard's order. */
  readonly netSeeds: number;
  readonly stakesWon: number;
  readonly stakesLost: number;
}

/**
 * The prediction leaderboard: spectators by Seeds won from predictions, over one season or all of them. Only settled
 * markets count; a void market's refunded stakes count neither way. Ordered by net Seeds (shares minus stakes), then
 * by Seeds won.
 */
export async function topPredictors(
  executor: Executor,
  options: { readonly seasonId?: string; readonly limit?: number } = {},
): Promise<PredictorStanding[]> {
  const settled = inArray(stakes.status, ["won", "lost"]);
  const where = options.seasonId === undefined ? settled : and(settled, eq(markets.seasonId, options.seasonId));
  const seedsWon = sql<number>`coalesce(sum(${stakes.awardedAmount}) filter (where ${stakes.status} = 'won'), 0)`;
  const netSeeds = sql<number>`coalesce(sum(coalesce(${stakes.awardedAmount}, 0) - ${stakes.amount}), 0)`;
  const rows = await executor
    .select({
      userId: stakes.userId,
      name: user.name,
      seedsWon: seedsWon.mapWith(Number),
      netSeeds: netSeeds.mapWith(Number),
      stakesWon: sql<number>`count(*) filter (where ${stakes.status} = 'won')`.mapWith(Number),
      stakesLost: sql<number>`count(*) filter (where ${stakes.status} = 'lost')`.mapWith(Number),
    })
    .from(stakes)
    .innerJoin(markets, eq(markets.id, stakes.marketId))
    .innerJoin(user, eq(user.id, stakes.userId))
    .where(where)
    .groupBy(stakes.userId, user.name)
    .orderBy(desc(netSeeds), desc(seedsWon), stakes.userId)
    .limit(clampLimit(options.limit, 50, 500));
  return rows;
}

export interface ContenderStanding extends Contender {
  readonly seasonNumber: number;
}

/** The Contender leaderboard: Contenders by legacy points, over one season or all of them. */
export async function topContenders(
  executor: Executor,
  options: { readonly seasonId?: string; readonly limit?: number } = {},
): Promise<ContenderStanding[]> {
  const rows = await executor
    .select({ contender: contenders, seasonNumber: seasons.number })
    .from(contenders)
    .innerJoin(seasons, eq(seasons.id, contenders.seasonId))
    .where(options.seasonId === undefined ? undefined : eq(contenders.seasonId, options.seasonId))
    .orderBy(desc(contenders.legacyPoints), desc(seasons.number), contenders.contenderIndex)
    .limit(clampLimit(options.limit, 50, 500));
  return rows.map((row) => ({ ...row.contender, seasonNumber: row.seasonNumber }));
}
