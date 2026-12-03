import { type DeathCause, LANDMARKS, REGIONS, type WeatherId, WORLD } from "@ecofight/shared";
import type { WireEvent } from "./sim-events";

// The feed's sentences. The server sends events, never prose (realtime-protocol.md, `feed:event`); these templates are
// the accessible version of the show, so every event a spectator could see on the canvas has a line here.
// Wording rule: predict, stake, pool, share, Seeds only (documentation/product/economy.md).

/** "kapok" marks a line of Old Kapok's own commentary (`narration:line`); the rest are built here from events. */
export type FeedTone = "plain" | "big" | "bad" | "good" | "kapok";

export interface FeedLine {
  readonly id: number;
  readonly tick: number;
  readonly text: string;
  readonly tone: FeedTone;
  /** Where it happened, in tiles, when it happened somewhere. */
  readonly x: number | null;
  readonly y: number | null;
  /** The creature to watch for it, when there is one. */
  readonly creatureId: number | null;
}

/** What the templates need to know about a creature id. */
export interface Names {
  /** A Contender's name, or null. */
  contenderName(creatureId: number): string | null;
  /** A species id for a creature this browser has seen, or null. */
  speciesOf(creatureId: number): string | null;
  contenderNameByIndex(index: number): string | null;
}

/** "harpy-eagle" -> "harpy eagle". */
export function plainName(id: string): string {
  return id.replace(/-/g, " ");
}

function article(word: string): string {
  return /^[aeiou]/i.test(word) ? `an ${word}` : `a ${word}`;
}

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function plural(word: string, count: number): string {
  if (count === 1) return word;
  return word.endsWith("y") ? `${word.slice(0, -1)}ies` : `${word}s`;
}

/** A Contender by name, anything else by its kind: "Kira", "a capybara", or "an animal" when this browser never saw it. */
function who(names: Names, creatureId: number): string {
  const name = names.contenderName(creatureId);
  if (name) return name;
  const species = names.speciesOf(creatureId);
  return species ? article(plainName(species)) : "an animal";
}

const CAUSE_TEXT: Record<DeathCause, string> = {
  starved: "starved",
  dehydrated: "died of thirst",
  killed: "was taken by a hunter",
  poisoned: "was poisoned",
  drowned: "drowned",
  "old-age": "died of old age",
};

const WEATHER_TEXT: Record<WeatherId, string> = {
  clear: "The sky clears over",
  rain: "Rain falls on",
  fog: "Fog settles on",
  storm: "A storm breaks over",
  drought: "Drought grips",
};

export function causeText(cause: DeathCause): string {
  return CAUSE_TEXT[cause];
}

function regionName(id: keyof typeof REGIONS): string {
  return REGIONS[id].name;
}

/** A landmark's canon name, for anything that only has its id. */
export function landmarkName(type: string): string {
  const known: Record<string, { name: string } | undefined> = LANDMARKS;
  return known[type]?.name ?? plainName(type);
}

interface Text {
  text: string;
  tone: FeedTone;
  creatureId: number | null;
}

function sentence(e: WireEvent, names: Names): Text | null {
  const line = (text: string, tone: FeedTone = "plain", creatureId: number | null = null): Text => ({
    text: capital(text),
    tone,
    creatureId,
  });
  switch (e.type) {
    case "birth": {
      const parent = names.contenderName(e.parentId);
      return line(
        parent ? `${parent} has a newborn` : `${article(plainName(e.speciesId))} is born`,
        "good",
        e.creatureId,
      );
    }
    case "creature-died":
      return line(
        `${names.contenderName(e.creatureId) ?? article(plainName(e.speciesId))} ${CAUSE_TEXT[e.cause]}`,
        "bad",
      );
    case "hunt-started": {
      const prey = names.contenderName(e.preyId);
      return prey
        ? line(`${prey} is being hunted by ${who(names, e.hunterId)}`, "bad", e.preyId)
        : line(`${who(names, e.hunterId)} is hunting ${who(names, e.preyId)}`, "plain", e.hunterId);
    }
    case "hunt-success": {
      const prey = names.contenderName(e.preyId);
      return prey
        ? line(`${prey} is taken by ${who(names, e.hunterId)}`, "bad", e.hunterId)
        : line(`${who(names, e.hunterId)} took ${who(names, e.preyId)}`, "big", e.hunterId);
    }
    case "hunt-wounded": {
      const prey = names.contenderName(e.preyId);
      return prey
        ? line(`${prey} is mauled by ${who(names, e.hunterId)}, and breaks free`, "bad", e.preyId)
        : line(`${who(names, e.hunterId)} draws blood, but ${who(names, e.preyId)} gets away`, "plain", e.hunterId);
    }
    case "hunt-missed": {
      const prey = names.contenderName(e.preyId);
      return prey
        ? line(`${prey} slips away from ${who(names, e.hunterId)}`, "good", e.preyId)
        : line(`${who(names, e.hunterId)} misses ${who(names, e.preyId)}`, "plain", e.hunterId);
    }
    case "hunt-repelled":
      return line(`${who(names, e.preyId)} kicks ${who(names, e.hunterId)} back`, "plain", e.preyId);
    case "fight-started":
      return line(`${who(names, e.aId)} squares up to ${who(names, e.bId)}`, "plain", e.aId);
    case "fight-ended":
      return line(`${who(names, e.winnerId)} sees off ${who(names, e.loserId)}`, "plain", e.winnerId);
    case "creature-poisoned":
      return line(`${who(names, e.creatureId)} is poisoned`, "bad", e.creatureId);
    case "creature-healed":
      return line(`${who(names, e.creatureId)} is healed`, "good", e.creatureId);
    case "drop-incoming":
      return line(`${article(plainName(e.itemId))} is on its way down`);
    case "drop-landed":
      return line(`${article(plainName(e.itemId))} has landed`);
    case "drop-claimed":
      return line(`${who(names, e.creatureId)} claimed the ${plainName(e.itemId)}`, "good", e.creatureId);
    case "drop-expired":
      return line(`the ${plainName(e.itemId)} went unclaimed`);
    case "contender-fell": {
      const name = names.contenderNameByIndex(e.contenderIndex) ?? "A Contender";
      return line(`${name} has fallen: ${CAUSE_TEXT[e.cause]}. Legacy ${e.legacyPoints}`, "big");
    }
    case "came-of-age":
      return line(`a young ${plainName(e.speciesId)} has grown up`, "good", e.creatureId);
    case "colony-collapsed":
      return line(`${article(plainName(e.speciesId))} has collapsed`, "bad");
    case "colony-founded":
      return line(`a new ${plainName(e.speciesId)} is founded`, "good");
    case "newcomers-arrived":
      return line(`${e.count} ${plural(plainName(e.speciesId), e.count)} arrived at the edge of the jungle`);
    case "lightning":
      return line("lightning strikes");
    case "migration":
      return line(`${e.count} ${plural(plainName(e.speciesId), e.count)} have wandered in`);
    case "weather-changed":
      return line(`${WEATHER_TEXT[e.weather]} ${regionName(e.regionId)}`);
    case "director-event":
      return line(
        `Old Kapok calls ${e.eventId === "the-flood" ? "The Flood" : article(plainName(e.eventId))}${e.regionId ? ` over ${regionName(e.regionId)}` : ""}`,
        "big",
      );
    case "species-extinct":
      return line(`the last ${plainName(e.speciesId)} is gone`, "bad");
    case "flood-started":
      return line(e.finale ? "The Flood has begun. The water is rising" : "the river surges over its banks", "big");
    case "flood-ended":
      return line("the water is going down", "good");
    case "season-ended": {
      const winner = e.winnerContenderIndex === null ? null : names.contenderNameByIndex(e.winnerContenderIndex);
      return line(
        winner ? `the season is over. ${winner} is the last one standing` : "the season is over. No Contender survived",
        "big",
      );
    }
    case "flood-level":
    case "command-rejected":
      return null; // bookkeeping, not something to read
    default: {
      const unhandled: never = e;
      return unhandled;
    }
  }
}

/** The feed line for an event, or null for one that is not worth a line. */
export function feedLine(id: number, e: WireEvent, names: Names): FeedLine | null {
  const s = sentence(e, names);
  if (!s) return null;
  const placed = "x" in e;
  return {
    id,
    tick: e.tick,
    text: s.text,
    tone: s.tone,
    x: placed ? e.x / WORLD.unitsPerTile : null,
    y: placed ? e.y / WORLD.unitsPerTile : null,
    creatureId: s.creatureId,
  };
}
