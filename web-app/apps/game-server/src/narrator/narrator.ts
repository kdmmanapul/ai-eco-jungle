import { randomUUID } from "node:crypto";
import {
  type DirectorEventId,
  DRAMA,
  ITEM_IDS,
  NARRATION_TEMPLATES,
  type NarrationLine,
  narrationOutput,
  REGION_IDS,
  REGIONS,
  type SimEvent,
} from "@ecofight/shared";
import type { World } from "@ecofight/sim";
import { type Breaker, createBreaker } from "./breaker";
import type { ModelClient, ModelUsage } from "./claude";
import { buildDigest, type Digest, type DigestEvent, EventLog } from "./digest";
import { checkNarration } from "./filter";
import { NARRATION_SCHEMA, narrationTask, SYSTEM_PROMPT } from "./prompt";

// Old Kapok's commentary (documentation/architecture/ai-narrator.md). Every interval the recent events become a digest;
// Claude turns it into a few lines, or a template does when Claude is off, slow, refuses, or says something unusable.

/** One finished narration, as stored and as sent. */
export interface Narration {
  id: string;
  tick: number;
  source: "claude" | "template";
  model: string | null;
  headline: string;
  lines: string[];
  /** A creature id or a region index, ready for the wire. */
  cameraFocus: { kind: "creature" | "region" | "none"; id: number };
  /** False when Claude's answer was thrown away and a template was used in its place. */
  accepted: boolean;
  usage: ModelUsage | null;
}

export interface NarratorOptions {
  world: World;
  /** Null when there is no API key: templates only, no calls. */
  model: ModelClient | null;
  intervalMs: number;
  watching(): number;
  /** Sends one line to every spectator. */
  emit(line: NarrationLine): void;
  /** Stores a narration. Failures are the caller's to log; they never stop the commentary. */
  save?(narration: Narration): void;
  log?(message: string, details: Record<string, unknown>): void;
  /** Seconds between the lines of one narration. */
  lineGapMs?: number;
}

export interface Narrator {
  /** Call after every tick with what happened in it. */
  observe(events: readonly SimEvent[]): void;
  /** Call often (once a second is plenty). Starts a narration when one is due; never waits for it. */
  pump(nowMs: number): void;
  /** The lines of the last few narrations, for a spectator who has just arrived. */
  recent(): NarrationLine[];
  /** The digest and events of this moment without consuming them, for the director. */
  peek(): Digest;
  readonly eventLog: EventLog;
  readonly breaker: Breaker;
  /** Resolves when the narration in flight, if any, has finished. For tests and shutdown. */
  idle(): Promise<void>;
}

const pick = <T>(list: readonly T[], avoid: ReadonlySet<T>): T | undefined => {
  const fresh = list.filter((item) => !avoid.has(item));
  const from = fresh.length > 0 ? fresh : list;
  return from[Math.floor(Math.random() * from.length)];
};

const itemNames = new Set<string>(ITEM_IDS);
const words = (id: string): string => id.replace(/-/g, " ");

/** Fills a template's slots from an event. Unknown slots become plain words rather than braces. */
export function fillTemplate(template: string, event: DigestEvent | null): string {
  const first = event?.subjects[0];
  const second = event?.subjects[1];
  const name = (s: typeof first): string => s?.name ?? (s?.speciesId ? `a ${words(s.speciesId)}` : "something");
  const data = event?.data ?? {};
  const values: Record<string, string> = {
    name: name(first),
    other: name(second),
    region: event?.regionId ? REGIONS[event.regionId].name : "the jungle",
    item: typeof data.item === "string" && itemNames.has(data.item) ? words(data.item) : "gift",
    cause:
      typeof data.cause === "string"
        ? words(data.cause)
        : typeof data.weather === "string"
          ? data.weather
          : "the jungle's doing",
    species: typeof data.species === "string" ? `${words(data.species)}s` : "animals",
    event: typeof data.event === "string" ? words(data.event) : "change",
  };
  return template.replace(/\{(\w+)\}/g, (_, slot: string) => values[slot] ?? "something");
}

export function createNarrator(options: NarratorOptions): Narrator {
  const { world } = options;
  const eventLog = new EventLog();
  const breaker = createBreaker({
    onOpen: () => options.log?.("narrator circuit breaker opened; using templates", {}),
  });
  const lineGapMs = options.lineGapMs ?? 4000;
  const headlines: string[] = [];
  const usedTemplates = new Set<string>();
  const history: Narration[] = [];
  let previousFauna = [...world.census.fauna];
  let lastAt = 0;
  let inFlight: Promise<void> | null = null;
  let quietRuns = 0;

  function context() {
    return {
      watching: options.watching(),
      dropsLanded: eventLog.dropsLanded,
      dropsClaimed: eventLog.dropsClaimed,
      recentHeadlines: headlines,
      previousFauna,
    };
  }

  function fromTemplate(events: readonly DigestEvent[], accepted: boolean): Narration {
    const top = events.find((e) => NARRATION_TEMPLATES[e.type]) ?? null;
    const templates = NARRATION_TEMPLATES[top?.type ?? "quiet"] ?? NARRATION_TEMPLATES.quiet ?? [];
    const template = pick(templates, usedTemplates) ?? "The jungle goes on.";
    usedTemplates.add(template);
    if (usedTemplates.size > 12) usedTemplates.delete(usedTemplates.values().next().value ?? template);
    const line = fillTemplate(template, top);
    const subject = top?.subjects[0];
    const creatureId = subject ? Number(subject.handle.slice(1)) : Number.NaN;
    const regionIndex = top?.regionId ? REGION_IDS.indexOf(top.regionId) : -1;
    return {
      id: randomUUID(),
      tick: world.meta.tick,
      source: "template",
      model: null,
      headline: line.length > 80 ? `${line.slice(0, 77)}...` : line,
      lines: [line],
      cameraFocus: Number.isInteger(creatureId)
        ? { kind: "creature", id: creatureId }
        : regionIndex >= 0
          ? { kind: "region", id: regionIndex }
          : { kind: "none", id: 0 },
      accepted,
      usage: null,
    };
  }

  async function fromClaude(
    model: ModelClient,
    digest: Digest,
    events: readonly DigestEvent[],
    nowMs: number,
  ): Promise<Narration> {
    try {
      const reply = await model({
        system: SYSTEM_PROMPT,
        task: narrationTask(digest),
        schema: NARRATION_SCHEMA,
        maxTokens: 1024,
      });
      options.log?.("narrator call", { model: reply.model, ...reply.usage });
      const parsed = narrationOutput.safeParse(reply.json);
      const checked = parsed.success
        ? checkNarration(parsed.data, digest)
        : { ok: false as const, reason: "did not match the schema" };
      if (!checked.ok) {
        breaker.failure(nowMs);
        options.log?.("narration rejected", { reason: checked.reason });
        return { ...fromTemplate(events, false), usage: reply.usage, model: reply.model };
      }
      breaker.success();
      const { kind, id } = checked.output.cameraFocus;
      const regionIndex = kind === "region" ? REGION_IDS.findIndex((r) => r === id) : -1;
      return {
        id: randomUUID(),
        tick: world.meta.tick,
        source: "claude",
        model: reply.model,
        headline: checked.output.headline,
        lines: checked.output.lines,
        cameraFocus:
          kind === "creature" && id !== null
            ? { kind: "creature", id: Number(id.slice(1)) }
            : regionIndex >= 0
              ? { kind: "region", id: regionIndex }
              : { kind: "none", id: 0 },
        accepted: true,
        usage: reply.usage,
      };
    } catch (error) {
      breaker.failure(nowMs);
      options.log?.("narrator call failed", { error: error instanceof Error ? error.message : String(error) });
      return fromTemplate(events, false);
    }
  }

  function release(narration: Narration): void {
    history.push(narration);
    if (history.length > 3) history.shift();
    headlines.push(narration.headline);
    if (headlines.length > 5) headlines.shift();
    options.save?.(narration);
    narration.lines.forEach((text, index) => {
      const timer = setTimeout(() => options.emit(toLine(narration, index, text)), index * lineGapMs);
      timer.unref();
    });
  }

  function toLine(narration: Narration, index: number, text: string): NarrationLine {
    return {
      narrationId: narration.id,
      index,
      total: narration.lines.length,
      text,
      source: narration.source,
      ...(index === 0 ? { headline: narration.headline, cameraFocus: narration.cameraFocus } : {}),
    };
  }

  return {
    eventLog,
    breaker,
    observe(events) {
      eventLog.add(world, events);
    },
    pump(nowMs) {
      if (inFlight || nowMs - lastAt < options.intervalMs) return;
      lastAt = nowMs;
      // Nobody watching: say nothing and spend nothing, but still clear the backlog so the next viewer hears fresh news.
      if (options.watching() === 0) {
        eventLog.drain();
        previousFauna = [...world.census.fauna];
        return;
      }
      const quiet = eventLog.topScore() < DRAMA.quietBelow;
      // a quiet minute needs no commentary; a long silence gets one template line so the feed does not look dead
      if (quiet && ++quietRuns < 5) return;
      quietRuns = 0;
      const digestContext = context();
      const events = eventLog.drain();
      const digest = buildDigest(world, events, digestContext);
      previousFauna = [...world.census.fauna];
      const model = options.model;
      if (!model || quiet || !breaker.allow(nowMs)) {
        release(fromTemplate(events, true));
        return;
      }
      inFlight = fromClaude(model, digest, events, nowMs)
        .then(release)
        .finally(() => {
          inFlight = null;
        });
    },
    recent() {
      return history.flatMap((n) => n.lines.map((text, index) => toLine(n, index, text)));
    },
    peek() {
      return buildDigest(world, [], context());
    },
    idle: () => inFlight ?? Promise.resolve(),
  };
}

/** For the feed and the director's reason line: a director event's id as words. */
export const eventWords = (id: DirectorEventId): string => words(id);
