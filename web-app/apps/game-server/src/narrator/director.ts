import {
  DIRECTOR_EVENT_IDS,
  DIRECTOR_RULES,
  type DirectorEventId,
  directorOutput,
  isDisaster,
  PICKABLE_EVENT_IDS,
  type PickableEventId,
  type SimEvent,
  TIME,
  voteProposalOutput,
} from "@ecofight/shared";
import type { World } from "@ecofight/sim";
import { type Breaker, createBreaker } from "./breaker";
import type { ModelClient, ModelUsage } from "./claude";
import type { Digest } from "./digest";
import { textProblem } from "./filter";
import { DIRECTOR_SCHEMA, directorTask, SYSTEM_PROMPT, VOTE_SCHEMA, voteTask } from "./prompt";

// The director (documentation/architecture/ai-narrator.md, sections 4 and 5). Claude may suggest one event from the
// fixed list; this code decides. A suggestion that breaks a pacing rule is dropped, never replaced, and the only thing
// an accepted one can do is queue an ordinary simulation command.

export type PickRefusal =
  | "not-pickable"
  | "season-over"
  | "during-flood"
  | "too-soon"
  | "disaster-too-soon"
  | "same-event-too-soon"
  | "weather-conflict";

export interface PastEvent {
  eventId: DirectorEventId;
  tick: number;
}

/** A rain totem brings six in-game hours of rain; no drought or heatwave is started against it. */
const RAIN_TOTEM_TICKS = 6 * TIME.ticksPerHour;

/**
 * Whether an event may start now. `history` is every director event the simulation has run this season, whoever asked
 * for it. Limits are counted in ticks, so they behave the same when the world was paused.
 */
export function checkPick(
  eventId: string,
  world: World,
  history: readonly PastEvent[],
  lastRainTotemTick: number,
): PickRefusal | null {
  const pickable = PICKABLE_EVENT_IDS.find((id) => id === eventId);
  if (!pickable) return "not-pickable"; // the-flood, or something that is not on the list at all
  const tick = world.meta.tick;
  if (world.env.seasonEnded) return "season-over";
  if (tick >= world.meta.floodStartTick || (world.env.floodFinale && world.env.floodPhase !== "none"))
    return "during-flood";
  let last = -Infinity;
  let lastDisaster = -Infinity;
  let lastSame = -Infinity;
  for (const past of history) {
    if (past.tick > last) last = past.tick;
    if (isDisaster(past.eventId) && past.tick > lastDisaster) lastDisaster = past.tick;
    if (past.eventId === pickable && past.tick > lastSame) lastSame = past.tick;
  }
  if (tick - last < DIRECTOR_RULES.eventGapTicks) return "too-soon";
  if (isDisaster(pickable) && tick - lastDisaster < DIRECTOR_RULES.disasterGapTicks) return "disaster-too-soon";
  if (tick - lastSame < DIRECTOR_RULES.sameEventGapTicks) return "same-event-too-soon";
  if ((pickable === "drought" || pickable === "heatwave") && tick - lastRainTotemTick < RAIN_TOTEM_TICKS)
    return "weather-conflict";
  return null;
}

/** One director decision, as stored. */
export interface DirectorRecord {
  tick: number;
  kind: "director" | "vote-proposal";
  source: "claude" | "template";
  model: string | null;
  /** The pick, or null for "none" and for vote proposals. */
  eventId: DirectorEventId | null;
  options: DirectorEventId[] | null;
  reason: string | null;
  /** False when the suggestion was refused by a rule or could not be used. */
  accepted: boolean;
  refusal: PickRefusal | "unusable" | null;
  usage: ModelUsage | null;
}

export interface DirectorOptions {
  world: World;
  model: ModelClient | null;
  intervalMs: number;
  /** The digest of this moment (from the narrator) and when a rain totem last landed. */
  digest(): Digest;
  lastRainTotemTick(): number;
  /** Queues the simulation command for an accepted event. */
  start(eventId: PickableEventId): void;
  save?(record: DirectorRecord): void;
  log?(message: string, details: Record<string, unknown>): void;
  /** Events already run this season, when resuming after a restart. */
  history?: readonly PastEvent[];
}

export interface Director {
  observe(events: readonly SimEvent[]): void;
  /** Call often. Asks Claude when a pacing check is due; never waits for the answer. */
  pump(nowMs: number): void;
  /** Starts an event chosen by someone else (the daily vote) if the rules allow. Returns why not, or null. */
  request(eventId: string): PickRefusal | null;
  /** Three events for the daily vote: from Claude when it answers usefully, otherwise three minor ones at random. */
  proposeVote(): Promise<PickableEventId[]>;
  readonly history: readonly PastEvent[];
  readonly breaker: Breaker;
  idle(): Promise<void>;
}

export function createDirector(options: DirectorOptions): Director {
  const { world } = options;
  const history: PastEvent[] = [...(options.history ?? [])];
  const breaker = createBreaker({ onOpen: () => options.log?.("director circuit breaker opened", {}) });
  let lastAt = 0;
  let inFlight: Promise<void> | null = null;
  /** An accepted pick is counted at once, so a second one cannot slip in before the simulation reports the first. */
  let pendingUntilTick = -1;

  const record = (r: Partial<DirectorRecord> & Pick<DirectorRecord, "kind" | "accepted">): void =>
    options.save?.({
      tick: world.meta.tick,
      source: "claude",
      model: null,
      eventId: null,
      options: null,
      reason: null,
      refusal: null,
      usage: null,
      ...r,
    });

  function request(eventId: string): PickRefusal | null {
    if (world.meta.tick <= pendingUntilTick) return "too-soon";
    const refusal = checkPick(eventId, world, history, options.lastRainTotemTick());
    if (refusal) return refusal;
    const pickable = PICKABLE_EVENT_IDS.find((id) => id === eventId);
    if (!pickable) return "not-pickable";
    pendingUntilTick = world.meta.tick + 2;
    history.push({ eventId: pickable, tick: world.meta.tick });
    options.start(pickable);
    return null;
  }

  async function direct(model: ModelClient, nowMs: number): Promise<void> {
    const tick = world.meta.tick;
    const minutesSince = (t: number): number =>
      Number.isFinite(t) ? Math.round((tick - t) / TIME.ticksPerSecond / 60) : 9999;
    const lastEvent = history.reduce((m, p) => Math.max(m, p.tick), -Infinity);
    const lastDisaster = history.reduce((m, p) => (isDisaster(p.eventId) ? Math.max(m, p.tick) : m), -Infinity);
    try {
      const reply = await model({
        system: SYSTEM_PROMPT,
        task: directorTask(options.digest(), {
          minutesSinceLastEvent: minutesSince(lastEvent),
          minutesSinceLastDisaster: minutesSince(lastDisaster),
          recentEvents: history.slice(-5).map((p) => p.eventId),
        }),
        schema: DIRECTOR_SCHEMA,
        maxTokens: 512,
      });
      options.log?.("director call", { model: reply.model, ...reply.usage });
      const parsed = directorOutput.safeParse(reply.json);
      if (!parsed.success || textProblem(parsed.data.reason)) {
        breaker.failure(nowMs);
        record({ kind: "director", accepted: false, refusal: "unusable", model: reply.model, usage: reply.usage });
        return;
      }
      breaker.success();
      const { event, reason } = parsed.data;
      if (event === "none") {
        record({ kind: "director", accepted: true, reason, model: reply.model, usage: reply.usage });
        return;
      }
      const refusal = request(event);
      if (refusal) options.log?.("director pick refused", { event, refusal });
      record({
        kind: "director",
        accepted: refusal === null,
        refusal,
        eventId: event,
        reason,
        model: reply.model,
        usage: reply.usage,
      });
    } catch (error) {
      breaker.failure(nowMs);
      options.log?.("director call failed", { error: error instanceof Error ? error.message : String(error) });
    }
  }

  function randomMinor(): PickableEventId[] {
    const minor = PICKABLE_EVENT_IDS.filter((id) => !isDisaster(id));
    const out: PickableEventId[] = [];
    while (out.length < 3 && minor.length > 0) {
      const [one] = minor.splice(Math.floor(Math.random() * minor.length), 1);
      if (one) out.push(one);
    }
    return out;
  }

  return {
    history,
    breaker,
    observe(events) {
      for (const e of events) {
        if (e.type !== "director-event") continue;
        // the simulation is the record of what ran; a pick queued a moment ago is replaced by the real entry
        const pending = history.findIndex((p) => p.eventId === e.eventId && e.tick - p.tick <= 3 && e.tick >= p.tick);
        if (pending >= 0) history.splice(pending, 1);
        if (DIRECTOR_EVENT_IDS.includes(e.eventId)) history.push({ eventId: e.eventId, tick: e.tick });
      }
    },
    pump(nowMs) {
      const model = options.model;
      if (!model || inFlight || nowMs - lastAt < options.intervalMs) return; // the template director never picks
      lastAt = nowMs;
      if (!breaker.allow(nowMs)) return;
      inFlight = direct(model, nowMs).finally(() => {
        inFlight = null;
      });
    },
    request,
    async proposeVote() {
      const model = options.model;
      if (model && breaker.allow(Date.now())) {
        try {
          const reply = await model({
            system: SYSTEM_PROMPT,
            task: voteTask(options.digest()),
            schema: VOTE_SCHEMA,
            maxTokens: 512,
          });
          const parsed = voteProposalOutput.safeParse(reply.json);
          const picks = parsed.success ? parsed.data.options : [];
          const usable =
            new Set(picks).size === 3 &&
            picks.filter(isDisaster).length <= 1 &&
            parsed.success &&
            !textProblem(parsed.data.reason);
          if (usable) {
            breaker.success();
            record({
              kind: "vote-proposal",
              accepted: true,
              options: picks,
              reason: parsed.success ? parsed.data.reason : null,
              model: reply.model,
              usage: reply.usage,
            });
            return picks;
          }
          breaker.failure(Date.now());
          record({
            kind: "vote-proposal",
            accepted: false,
            refusal: "unusable",
            model: reply.model,
            usage: reply.usage,
          });
        } catch (error) {
          breaker.failure(Date.now());
          options.log?.("vote proposal failed", { error: error instanceof Error ? error.message : String(error) });
        }
      }
      const picks = randomMinor();
      record({ kind: "vote-proposal", accepted: true, source: "template", options: picks });
      return picks;
    },
    idle: () => inFlight ?? Promise.resolve(),
  };
}
