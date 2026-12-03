import {
  type ActionId,
  type ActivityId,
  type ContenderState,
  type DirectorEventId,
  type ItemId,
  type MarketKind,
  type MarketUpdate,
  REGIONS,
  type RegionId,
  type WeatherId,
} from "@ecofight/shared";
import { plainName } from "./net/feed-text";

// The words the interface uses for catalog ids. Wording rule (documentation/product/economy.md): predict, stake, pool,
// share and Seeds; never "bet", "wager", "odds", "cash" or "payout".

export const ACTIVITY_TEXT: Record<ActivityId, string> = {
  idle: "standing still",
  walk: "on the move",
  run: "running",
  eat: "eating",
  drink: "drinking",
  sleep: "asleep",
  hide: "hiding up a tree",
  fight: "fighting",
  strike: "striking",
  swim: "swimming",
};

export const ACTION_TEXT: Record<ActionId, string> = {
  forage: "looking for food",
  hunt: "hunting",
  flee: "running for its life",
  drink: "going for water",
  rest: "resting",
  mate: "looking for a mate",
  flock: "keeping with its group",
  wander: "wandering",
};

/** A text id from the server as words, falling back to the id itself for one this build does not know. */
export function lookup<K extends string>(table: Record<K, string>, id: string): string {
  const known: Record<string, string | undefined> = table;
  return known[id] ?? plainName(id);
}

export const WEATHER_TEXT: Record<WeatherId, string> = {
  clear: "Clear",
  rain: "Rain",
  fog: "Fog",
  storm: "Storm",
  drought: "Drought",
};

/** Plain symbols rather than emoji, which some systems draw as empty boxes. */
export const WEATHER_ICON: Record<WeatherId, string> = {
  clear: "☀",
  rain: "☂",
  fog: "≋",
  storm: "ϟ",
  drought: "☼",
};

export function regionName(id: RegionId | null): string {
  return id ? REGIONS[id].name : "the jungle";
}

export const ITEM_TEXT: Record<ItemId, { name: string; does: string }> = {
  // what each does, from canon section 5
  "first-aid-kit": { name: "First aid kit", does: "The creature that claims it heals and is cured of poison." },
  "water-canteen": { name: "Water canteen", does: "Five drinks of water, for three in-game hours." },
  "meat-cache": { name: "Meat cache", does: "Four meat portions for carnivores and scavengers." },
  "fruit-crate": { name: "Fruit crate", does: "Six fruit portions for herbivores and omnivores." },
  "camo-paint": { name: "Camo paint", does: "Its claimer is harder to spot for a day." },
  fertilizer: { name: "Fertilizer", does: "Plants around it grow three times faster for a day." },
  "rain-totem": { name: "Rain totem", does: "Rain over the whole region for six hours." },
  "smoke-bomb": { name: "Smoke bomb", does: "Everything nearby flees; hunts are called off." },
  "hornet-nest": { name: "Hornet nest", does: "A hostile swarm for two in-game hours." },
};

export const EVENT_TEXT: Record<DirectorEventId, { name: string; does: string }> = {
  "rain-burst": { name: "Rain burst", does: "A short, heavy rain over one region." },
  "fog-bank": { name: "Fog bank", does: "Fog rolls into one region." },
  "fruit-bloom": { name: "Fruit bloom", does: "Fig trees and berry bushes fruit at once." },
  "spore-bloom": { name: "Spore bloom", does: "Mushrooms sprout: more healing, more poison." },
  migration: { name: "Migration", does: "A herd crosses into another region." },
  heatwave: { name: "Heatwave", does: "Everything gets thirsty, fast." },
  drought: { name: "Drought", does: "The river becomes the only water." },
  storm: { name: "Storm", does: "Fliers are grounded; the exposed get hurt." },
  "river-surge": { name: "River surge", does: "Fang River floods its banks for a while." },
  "the-flood": { name: "The Flood", does: "The season's finale." },
};

const KIND_TEXT: Record<MarketKind, string> = {
  "season-winner": "Who wins the season?",
  "survive-the-night": "Survives the night?",
  "next-to-fall": "Who falls next?",
  "population-over-under": "How many at dawn?",
};

/** The question a market asks, in words. */
export function marketQuestion(m: MarketUpdate, contenders: readonly ContenderState[]): string {
  const s = m.subject;
  switch (m.kind) {
    case "survive-the-night": {
      const c = contenders.find((o) => o.index === s.contenderIndex);
      return c ? `Will ${c.name} survive the night?` : KIND_TEXT[m.kind];
    }
    case "population-over-under":
      return s.speciesId && s.threshold !== undefined
        ? `More than ${s.threshold + 0.5} ${plainName(s.speciesId)}s at dawn?`
        : KIND_TEXT[m.kind];
    case "season-winner":
    case "next-to-fall":
      return KIND_TEXT[m.kind];
    default: {
      const unknown: never = m.kind;
      return unknown;
    }
  }
}

/** Seeds as a number with thousands marked: 1,250. */
export function seeds(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}

/** The in-game clock as text: "Day 3 · 06:40". */
export function clockText(day: number, hour: number, minute: number): string {
  return `Day ${day} · ${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}
