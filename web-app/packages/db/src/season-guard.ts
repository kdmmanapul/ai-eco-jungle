import { eq } from "drizzle-orm";
import type { Tx } from "./client";
import { NotFoundError, SeasonNotRunningError } from "./errors";
import { type Season, seasons } from "./schema/seasons";

/**
 * Reads a season and holds it against `endSeason` until the transaction ends, so nothing new (a drop, a market, a
 * vote, a sponsorship) can be attached to a season while it is being closed. Take this before any market, vote or
 * spectator lock.
 * Throws `NotFoundError`, and `SeasonNotRunningError` if the season has ended.
 */
export async function holdOpenSeason(tx: Tx, seasonId: string): Promise<Season> {
  const [season] = await tx.select().from(seasons).where(eq(seasons.id, seasonId)).for("share");
  if (season === undefined) throw new NotFoundError("season", seasonId);
  if (season.status === "ended") throw new SeasonNotRunningError(seasonId);
  return season;
}
