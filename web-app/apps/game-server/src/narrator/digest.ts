import {
  DIRECTOR_EVENTS,
  DRAMA,
  dayAtTick,
  hourAtTick,
  REGION_IDS,
  type RegionId,
  type SimEvent,
  SPECIES_IDS,
  type SpeciesId,
  TIME,
  WORLD,
} from "@ecofight/shared";
import type { Creature, World } from "@ecofight/sim";

// The digest: a compact summary of what just happened, which is the only changing part of the narrator's prompt
// (documentation/architecture/ai-narrator.md, section 2). It is built by the server from simulation state alone:
// nothing a spectator typed ever goes into it.

export interface Subject {
  /** A short handle such as "c12", which `cameraFocus` may point back to. */
  handle: string;
  /** A Contender's server-generated name, or null for an ordinary animal. */
  name: string | null;
  speciesId: SpeciesId | null;
}

export interface DigestEvent {
  type: string;
  tick: number;
  regionId: RegionId | null;
  subjects: Subject[];
  /** How many events of this kind in this region were merged into this one. */
  count: number;
  data: Record<string, string | number | null>;
  score: number;
}

export interface Digest {
  now: { day: number; hour: number; phase: string; season: string; hoursUntilFlood: number };
  weather: Record<string, string>;
  populations: { species: SpeciesId; count: number; change: number }[];
  contenders: {
    handle: string;
    name: string;
    species: SpeciesId;
    region: RegionId | null;
    state: string;
    legacy: number;
  }[];
  fallen: { name: string; species: SpeciesId; cause: string | null }[];
  events: {
    type: string;
    region: RegionId | null;
    who: string[];
    count: number;
    data: Record<string, string | number | null>;
  }[];
  crowd: { watching: number; dropsLanded: number; dropsClaimed: number };
  recentHeadlines: string[];
  /** What `cameraFocus` may name. */
  focus: { creatures: string[]; regions: readonly RegionId[] };
}

export const handleOf = (creatureId: number): string => `c${creatureId}`;

/** The region a point is in (fixed-point coordinates). */
export function regionAt(world: World, x: number, y: number): RegionId | null {
  const size = world.meta.size;
  const tx = Math.floor(x / WORLD.unitsPerTile);
  const ty = Math.floor(y / WORLD.unitsPerTile);
  if (tx < 0 || ty < 0 || tx >= size || ty >= size) return null;
  const index = world.tiles.region[ty * size + tx];
  return index === undefined ? null : (REGION_IDS[index] ?? null);
}

/** Creatures are kept in ascending id order, so a living one is found by halving. */
export function findCreature(world: World, id: number): Creature | undefined {
  const list = world.creatures;
  let lo = 0;
  let hi = list.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const c = list[mid];
    if (c === undefined) return undefined;
    if (c.id === id) return c;
    if (c.id < id) lo = mid + 1;
    else hi = mid - 1;
  }
  return undefined;
}

function dayPhase(hour: number): string {
  if (hour >= TIME.dawnHour && hour < TIME.dayHour) return "dawn";
  if (hour >= TIME.dayHour && hour < TIME.duskHour) return "day";
  if (hour >= TIME.duskHour && hour < TIME.nightHour) return "dusk";
  return "night";
}

/** The most pressing thing about a creature, in a word and a number, for the Contender list. */
function mostUrgent(c: Creature): string {
  const needs: [string, number][] = [
    ["hungry", c.hunger / 100],
    ["thirsty", c.thirst / 100],
    ["frightened", c.fear / 100],
    ["hurt", 100 - c.health / 100],
    ["tired", 100 - c.energy / 100],
  ];
  let best = needs[0] ?? ["fine", 0];
  for (const need of needs) if (need[1] > best[1]) best = need;
  return best[1] < 45 ? "fine" : `${best[0]} ${Math.round(best[1])}`;
}

/**
 * Collects the events worth talking about as they happen. It is fed every tick, while the animals an event names
 * can still be looked up, and drained when the narrator is ready to speak.
 */
export class EventLog {
  private kept: DigestEvent[] = [];
  private lowSpecies = new Set<SpeciesId>();
  dropsLanded = 0;
  dropsClaimed = 0;
  /** The tick a rain totem last landed: the director leaves the weather alone for a while after one. */
  lastRainTotemTick = -1_000_000;

  add(world: World, events: readonly SimEvent[]): void {
    if (events.length > 0) {
      // an animal killed this tick is already gone from the world; its `creature-died` event still says what it was
      const died = new Map<number, SpeciesId>();
      for (const e of events) if (e.type === "creature-died") died.set(e.creatureId, e.speciesId);
      for (const e of events) {
        const scored = this.score(world, e, died);
        if (scored) this.kept.push(scored);
      }
      if (this.kept.length > 400) this.kept = this.kept.sort((a, b) => b.score - a.score).slice(0, 200);
    }
    if (world.meta.tick % TIME.ticksPerHour === 0) this.watchPopulations(world);
  }

  /** A species falling under a quarter of its starting count is news once, until it recovers. */
  private watchPopulations(world: World): void {
    SPECIES_IDS.forEach((speciesId, i) => {
      const start = world.meta.startFauna[i] ?? 0;
      const count = world.census.fauna[i] ?? 0;
      if (start < 8) return;
      if (count * 4 < start && !this.lowSpecies.has(speciesId)) {
        this.lowSpecies.add(speciesId);
        this.kept.push({
          type: "species-low",
          tick: world.meta.tick,
          regionId: null,
          subjects: [],
          count: 1,
          data: { species: speciesId, left: count, started: start },
          score: DRAMA.speciesLow,
        });
      } else if (count * 3 >= start) this.lowSpecies.delete(speciesId);
    });
  }

  private score(world: World, e: SimEvent, died: ReadonlyMap<number, SpeciesId>): DigestEvent | null {
    const subject = (id: number): Subject => {
      const c = findCreature(world, id);
      if (c) return { handle: handleOf(id), name: c.name, speciesId: c.speciesId };
      const fallen = world.contenders.find((k) => k.creatureId === id);
      if (fallen) return { handle: handleOf(id), name: fallen.name, speciesId: fallen.speciesId };
      return { handle: handleOf(id), name: null, speciesId: died.get(id) ?? null };
    };
    const star = (id: number): boolean => world.contenders.some((k) => k.creatureId === id);
    const sponsored = (id: number): boolean => findCreature(world, id)?.sponsored === true;
    const at = "x" in e ? regionAt(world, e.x, e.y) : null;
    const make = (score: number, subjects: Subject[], data: DigestEvent["data"] = {}, regionId = at): DigestEvent => ({
      type: e.type,
      tick: e.tick,
      regionId,
      subjects,
      count: 1,
      data,
      score,
    });
    switch (e.type) {
      case "contender-fell":
        return make(DRAMA.contenderFell, [subject(e.creatureId)], { cause: e.cause, legacyPoints: e.legacyPoints });
      case "hunt-success": {
        const big = star(e.hunterId) || star(e.preyId);
        const boost = sponsored(e.hunterId) ? DRAMA.sponsoredMultiplier : 1;
        return make((big ? DRAMA.contenderAction : DRAMA.hunt) * boost, [subject(e.hunterId), subject(e.preyId)]);
      }
      case "hunt-missed":
      case "hunt-wounded":
      case "hunt-repelled":
        // a narrow escape only matters when a Contender or a sponsored animal was the one escaping, or hunting
        if (star(e.preyId) || star(e.hunterId))
          return make(DRAMA.contenderAction, [subject(e.hunterId), subject(e.preyId)]);
        if (sponsored(e.preyId))
          return make(DRAMA.hunt * DRAMA.sponsoredMultiplier, [subject(e.hunterId), subject(e.preyId)]);
        return null;
      case "fight-ended": {
        const big = star(e.winnerId) || star(e.loserId);
        return make(big ? DRAMA.contenderAction : DRAMA.fungus, [subject(e.winnerId), subject(e.loserId)]);
      }
      case "creature-died":
        // deaths by hunting are told by the hunt; a Contender's death by `contender-fell`
        if (sponsored(e.creatureId))
          return make(DRAMA.hunt * DRAMA.sponsoredMultiplier, [subject(e.creatureId)], { cause: e.cause });
        return null;
      case "creature-poisoned":
      case "creature-healed":
        return make(DRAMA.fungus * (star(e.creatureId) ? DRAMA.contenderMultiplier : 1), [subject(e.creatureId)]);
      case "birth":
        return make(DRAMA.birth * (star(e.parentId) ? DRAMA.contenderMultiplier : 1), [subject(e.parentId)], {
          species: e.speciesId,
        });
      case "drop-landed":
        this.dropsLanded++;
        if (e.itemId === "rain-totem") this.lastRainTotemTick = e.tick;
        return make(DRAMA.minor, [], { item: e.itemId });
      case "drop-claimed":
        this.dropsClaimed++;
        return make(DRAMA.dropClaimed * (star(e.creatureId) ? DRAMA.contenderMultiplier : 1), [subject(e.creatureId)], {
          item: e.itemId,
        });
      case "weather-changed":
        return e.weather === "clear" ? null : make(DRAMA.minor, [], { weather: e.weather }, e.regionId);
      case "director-event":
        return make(
          DIRECTOR_EVENTS[e.eventId].tier === "minor" ? DRAMA.minor : DRAMA.disaster,
          [],
          { event: e.eventId },
          e.regionId,
        );
      case "migration":
      case "newcomers-arrived":
        return make(DRAMA.minor, [], { species: e.speciesId, count: e.count });
      case "species-extinct":
        return make(DRAMA.speciesLow * 2, [], { species: e.speciesId });
      case "colony-collapsed":
        return make(DRAMA.fungus, [], { species: e.speciesId });
      case "flood-started":
        return make(DRAMA.disaster * (e.finale ? 2 : 1), [], { finale: e.finale ? 1 : 0 });
      case "flood-ended":
        return make(DRAMA.minor, []);
      case "season-ended":
        return make(DRAMA.contenderFell * 2, [], { winner: e.winnerContenderIndex });
      default:
        return null; // routine: every start of a hunt, lightning bolt, coming of age and so on
    }
  }

  /** The highest score waiting, without taking anything. */
  topScore(): number {
    let top = 0;
    for (const e of this.kept) if (e.score > top) top = e.score;
    return top;
  }

  /** Everything waiting, best first, with repeats of the same thing in the same place merged into one. */
  drain(): DigestEvent[] {
    const merged = new Map<string, DigestEvent>();
    const out: DigestEvent[] = [];
    for (const e of this.kept.sort((a, b) => b.score - a.score || a.tick - b.tick)) {
      const named = e.subjects.some((s) => s.name !== null);
      if (named || e.score >= DRAMA.disaster) {
        out.push(e); // anything about a Contender, or big, is told on its own
        continue;
      }
      const key = `${e.type}|${e.regionId ?? ""}`;
      const first = merged.get(key);
      if (first) first.count++;
      else {
        merged.set(key, e);
        out.push(e);
      }
    }
    this.kept = [];
    this.dropsLanded = 0;
    this.dropsClaimed = 0;
    return out.sort((a, b) => b.score - a.score).slice(0, DRAMA.digestMaxEvents);
  }
}

export interface DigestContext {
  watching: number;
  dropsLanded: number;
  dropsClaimed: number;
  recentHeadlines: readonly string[];
  /** Census at the previous digest, to report the change. */
  previousFauna: readonly number[];
}

export function buildDigest(world: World, events: readonly DigestEvent[], context: DigestContext): Digest {
  const tick = world.meta.tick;
  const env = world.env;
  const weather: Record<string, string> = {};
  REGION_IDS.forEach((id, i) => {
    weather[id] = env.weather[i] ?? "clear";
  });
  const creatures = new Set<string>();
  const contenders: Digest["contenders"] = [];
  const fallen: Digest["fallen"] = [];
  for (const k of world.contenders) {
    const c = k.alive ? findCreature(world, k.creatureId) : undefined;
    if (c) {
      creatures.add(handleOf(c.id));
      contenders.push({
        handle: handleOf(c.id),
        name: k.name,
        species: k.speciesId,
        region: regionAt(world, c.x, c.y),
        state: mostUrgent(c),
        legacy: k.legacyPoints,
      });
    } else if (k.fellAtTick >= 0 && tick - k.fellAtTick < TIME.ticksPerHour * 2) {
      fallen.push({ name: k.name, species: k.speciesId, cause: k.cause });
    }
  }
  const digestEvents = events.map((e) => {
    for (const s of e.subjects) if (findCreature(world, Number(s.handle.slice(1)))) creatures.add(s.handle);
    return {
      type: e.type,
      region: e.regionId,
      who: e.subjects.map((s) => `${s.handle} ${s.name ?? `a ${s.speciesId ?? "creature"}`}`),
      count: e.count,
      data: e.data,
    };
  });
  return {
    now: {
      day: dayAtTick(tick),
      hour: Math.round(hourAtTick(tick) * 10) / 10,
      phase: dayPhase(hourAtTick(tick)),
      season: env.seasonEnded ? "ended" : env.floodFinale && env.floodPhase !== "none" ? "flood" : "running",
      hoursUntilFlood: Math.max(0, Math.round((world.meta.floodStartTick - tick) / TIME.ticksPerHour)),
    },
    weather,
    populations: SPECIES_IDS.map((species, i) => ({
      species,
      count: world.census.fauna[i] ?? 0,
      change: (world.census.fauna[i] ?? 0) - (context.previousFauna[i] ?? world.census.fauna[i] ?? 0),
    })),
    contenders,
    fallen,
    events: digestEvents,
    crowd: { watching: context.watching, dropsLanded: context.dropsLanded, dropsClaimed: context.dropsClaimed },
    recentHeadlines: [...context.recentHeadlines],
    focus: { creatures: [...creatures], regions: REGION_IDS },
  };
}
