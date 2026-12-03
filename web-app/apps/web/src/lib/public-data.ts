import {
  type Contender,
  type ContenderStanding,
  getActiveSeason,
  getCreatureEvents,
  getCreatureSponsor,
  getSeasonByNumber,
  getSeasonSummary,
  listContenders,
  listSeasons,
  type PredictorStanding,
  recentNarrations,
  type Season,
  type SeasonSummary,
  topContenders,
  topPredictors,
} from "@ecofight/db";
import { dayAtTick, hourAtTick, TIME } from "@ecofight/shared";
import { connection } from "next/server";
import { cache } from "react";
import { type FeedLine, feedLine, type Names } from "../jungle/net/feed-text";
import { wireEvent } from "../jungle/net/sim-events";
import { database } from "./db";

// What the public pages read (seasons, creatures, leaderboards). Server code only, read-only (frontend rules: public
// pages read the database through packages/db). Every function waits for a request first, so nothing is read at build
// time, when there is no database.

/** A page address segment as a whole number of at least `min`, or null. */
export function wholeNumber(text: string, min = 0): number | null {
  if (!/^\d{1,9}$/.test(text)) return null;
  const n = Number(text);
  return n >= min ? n : null;
}

/** In-game time of a tick: "Day 3 · 06:40". */
export function tickText(tick: number): string {
  const hour = hourAtTick(tick);
  const whole = Math.floor(hour);
  const minute = Math.floor((hour - whole) * 60);
  return `Day ${dayAtTick(tick)} · ${String(whole).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** How long a season ran, or has run, in in-game days. */
export function seasonDays(lengthTicks: number): number {
  return Math.round(lengthTicks / TIME.ticksPerDay);
}

export interface SeasonPage {
  readonly season: Season;
  readonly summary: SeasonSummary;
  /** Winner first, then the living by legacy points, then the fallen from last to first to fall. */
  readonly lineup: Contender[];
  readonly headlines: { readonly tick: number; readonly headline: string }[];
}

function lineupOrder(a: Contender, b: Contender): number {
  if (a.finalRank !== null && b.finalRank !== null) return a.finalRank - b.finalRank;
  if (a.status !== b.status) return a.status === "alive" ? -1 : 1;
  if (a.status === "alive") return b.legacyPoints - a.legacyPoints;
  return (b.fellAtTick ?? 0) - (a.fellAtTick ?? 0);
}

/** Cached for one request, so a page, its metadata and its preview image read the database once. */
export const loadSeason = cache(async (number: number): Promise<SeasonPage | null> => {
  await connection();
  const db = database();
  const season = await getSeasonByNumber(db, number);
  if (!season) return null;
  const [summary, contenders, narrations] = await Promise.all([
    getSeasonSummary(db, season.id),
    listContenders(db, season.id),
    recentNarrations(db, { seasonId: season.id, kind: "narration", limit: 12 }),
  ]);
  if (!summary) return null;
  const lineup = [...contenders].sort(lineupOrder);
  const winnerId = summary.winner?.id;
  if (winnerId) lineup.sort((a, b) => Number(b.id === winnerId) - Number(a.id === winnerId));
  return {
    season,
    summary,
    lineup,
    headlines: narrations.flatMap((n) => (n.headline ? [{ tick: n.tick, headline: n.headline }] : [])),
  };
});

export async function loadSeasons(): Promise<Season[]> {
  await connection();
  return listSeasons(database(), { limit: 100 });
}

export interface CreaturePage {
  readonly season: Season;
  readonly creatureId: number;
  /** Set when the creature was one of the season's Contenders. */
  readonly contender: Contender | null;
  /** Its species, when a Contender or when one of its events names it. */
  readonly speciesId: string | null;
  /** The display name of its first sponsor while the season runs. Untrusted text, shown as plain text. */
  readonly sponsor: string | null;
  /** Its notable events as feed sentences, newest first. */
  readonly story: FeedLine[];
}

export const loadCreature = cache(async (seasonNumber: number, creatureId: number): Promise<CreaturePage | null> => {
  await connection();
  const db = database();
  const season = await getSeasonByNumber(db, seasonNumber);
  if (!season) return null;
  const [contenders, events, sponsorship] = await Promise.all([
    listContenders(db, season.id),
    getCreatureEvents(db, { seasonId: season.id, creatureId, limit: 200 }),
    season.status === "ended" ? Promise.resolve(null) : getCreatureSponsor(db, { seasonId: season.id, creatureId }),
  ]);
  const contender = contenders.find((c) => c.creatureId === creatureId) ?? null;
  if (!contender && events.length === 0) return null;

  // stored events are a database JSON column: parsed again before use, and anything unreadable is left out
  const parsed = events.flatMap((e) => {
    const event = wireEvent.safeParse(e.payload);
    return event.success ? [{ id: e.id, event: event.data }] : [];
  });
  const speciesFromEvents = parsed
    .map(({ event }) =>
      "speciesId" in event && "creatureId" in event && event.creatureId === creatureId ? event.speciesId : null,
    )
    .find((id) => id !== null);
  const speciesId = contender?.speciesId ?? speciesFromEvents ?? null;
  const names: Names = {
    contenderName: (id) => contenders.find((c) => c.creatureId === id)?.name ?? null,
    speciesOf: (id) => (id === creatureId ? speciesId : null),
    contenderNameByIndex: (index) => contenders.find((c) => c.contenderIndex === index)?.name ?? null,
  };
  return {
    season,
    creatureId,
    contender,
    speciesId,
    sponsor: sponsorship?.displayName ?? null,
    story: parsed.flatMap(({ id, event }) => {
      const line = feedLine(id, event, names);
      return line ? [line] : [];
    }),
  };
});

export interface Leaderboards {
  readonly current: Season | null;
  readonly predictorsThisSeason: PredictorStanding[];
  readonly predictorsAllTime: PredictorStanding[];
  readonly contendersAllTime: ContenderStanding[];
}

export async function loadLeaderboards(): Promise<Leaderboards> {
  await connection();
  const db = database();
  const current = await getActiveSeason(db);
  const [predictorsThisSeason, predictorsAllTime, contendersAllTime] = await Promise.all([
    current ? topPredictors(db, { seasonId: current.id, limit: 20 }) : Promise.resolve([]),
    topPredictors(db, { limit: 20 }),
    topContenders(db, { limit: 20 }),
  ]);
  return { current, predictorsThisSeason, predictorsAllTime, contendersAllTime };
}
