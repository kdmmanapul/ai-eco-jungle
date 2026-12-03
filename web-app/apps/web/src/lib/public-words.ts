import type { Contender, Season } from "@ecofight/db";
import { DEATH_CAUSES, type DeathCause } from "@ecofight/shared";
import { causeText } from "../jungle/net/feed-text";
import { tickText } from "./public-data";

// Words the public pages share. Wording rule: predict, stake, pool, share, Seeds only.

export function seasonStatusText(season: Season): string {
  switch (season.status) {
    case "running":
      return "Live now";
    case "flood":
      return "Live now: The Flood is rising";
    case "ended":
      return "Ended";
    default: {
      const unknown: never = season.status;
      return unknown;
    }
  }
}

const isCause = (text: string | null): text is DeathCause =>
  text !== null && (DEATH_CAUSES as readonly string[]).includes(text);

/** "Winner", "Alive", or "Fell on Day 4 · 21:10: was taken by a hunter". */
export function contenderStatusText(c: Contender, winner: boolean): string {
  if (winner) return "Winner";
  if (c.status === "alive") return "Alive";
  const when = c.fellAtTick === null ? "Fell" : `Fell on ${tickText(c.fellAtTick)}`;
  return isCause(c.cause) ? `${when}: ${causeText(c.cause)}` : when;
}

/** "harpy-eagle" -> "Harpy eagle". */
export function speciesTitle(id: string): string {
  const words = id.replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function dateText(date: Date): string {
  return date.toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "UTC" });
}

export const creatureHref = (seasonNumber: number, creatureId: number): string =>
  `/creature/${seasonNumber}/${creatureId}`;
