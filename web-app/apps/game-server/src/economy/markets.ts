import {
  type MarketKind,
  type MarketStatus,
  type MarketSubject,
  type SimEvent,
  SPECIES,
  SPECIES_IDS,
  TIME,
} from "@ecofight/shared";
import type { World } from "@ecofight/sim";
import { retrying } from "../retrying";

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

// When prediction markets open, lock and settle (canon section 6; documentation/product/economy.md section 2).
// This file decides *when* and *which outcome*, from simulation ticks and events only: never from narration or anything
// a browser sent. The money itself moves inside the store's transactions, which are safe to repeat.

export interface MarketOptionRow {
  id: string;
  key: string;
  label: string;
  poolSeeds: number;
}

export interface MarketRow {
  id: string;
  kind: MarketKind;
  status: MarketStatus;
  subject: MarketSubject;
  opensAtTick: number;
  locksAtTick: number;
  options: MarketOptionRow[];
  poolSeeds: number;
  winningOptionId: string | null;
  cutSeeds: number | null;
  /** How it ended, once decided; it may be decided and not yet paid. */
  decision: Decision | null;
}

/** The winning option's key (null: it cannot be decided, and is voided) and the tick the answer became known. */
export interface Decision {
  winningKey: string | null;
  atTick: number;
}

export interface NewMarket {
  kind: MarketKind;
  subject: MarketSubject;
  opensAtTick: number;
  locksAtTick: number;
  options: { key: string; label: string }[];
}

/** The database side. Every call is one transaction; `settle` and `cancel` may be repeated without paying twice. */
export interface MarketStore {
  open(market: NewMarket): Promise<MarketRow>;
  lock(marketId: string, tick: number): Promise<MarketRow>;
  /** Records how the market ended, before anything is paid. The first decision stands; returns the one stored. */
  decide(marketId: string, winningKey: string | null, tick: number): Promise<Decision>;
  /** Shares the pool among stakes on `winningKey`, or returns every stake when the market cannot be decided fairly. */
  settle(marketId: string, winningKey: string, tick: number): Promise<MarketRow>;
  /** Voids the market: every stake returned in full, no cut. */
  cancel(marketId: string, tick: number): Promise<MarketRow>;
}

export interface MarketManagerOptions {
  world(): World;
  store: MarketStore;
  /** Runs before any settlement: the caller saves a snapshot, so a crash can never rewind the world to before a settled result. */
  beforeSettle(): Promise<void>;
  /** A market changed: tell every spectator. */
  changed(market: MarketRow): void;
  log?(message: string, details: Record<string, unknown>): void;
}

export interface MarketManager {
  /** Markets of this season that are open or locked, found in the database at start-up. */
  resume(
    markets: readonly MarketRow[],
    everOpened: readonly { kind: MarketKind; opensAtTick: number; subject: MarketSubject }[],
  ): void;
  /** Opens what should be open right now and is not (the season-long markets at the start of a season). */
  ensure(): void;
  /** Call after every tick with what happened in it. Never waits: the database work is queued. */
  observe(events: readonly SimEvent[]): void;
  /** The markets spectators can see: open, locked, and the ones settled in the last few minutes. */
  list(): MarketRow[];
  /** Replaces what is known of one market (its pools changed because stakes arrived). */
  update(row: MarketRow): void;
  /** Resolves when every queued database job has finished. */
  idle(): Promise<void>;
  /** Forgets everything: a new season has started. */
  reset(): void;
}

/** Ticks from the start of a season (08:00) to its first dawn (05:00 the next morning). */
const FIRST_DAWN_TICK = ((24 + TIME.dawnHour - TIME.startHour) % 24) * TIME.ticksPerHour;
const DAWN_TO_DUSK = (TIME.duskHour - TIME.dawnHour) * TIME.ticksPerHour;
const DAWN_TO_MIDDAY = (12 - TIME.dawnHour) * TIME.ticksPerHour;
const NEXT_TO_FALL_OPEN_TICKS = 2 * TIME.ticksPerHour;
/** A settled market stays on screen this long, so spectators see how it ended. */
const SHOW_SETTLED_TICKS = 5 * 60 * TIME.ticksPerSecond;

/** The animals a population market may be about: everything that is counted one by one. */
const COUNTED_SPECIES = SPECIES_IDS.filter((id) => SPECIES[id].group !== "colony");

export const isDawn = (tick: number): boolean =>
  tick >= FIRST_DAWN_TICK && (tick - FIRST_DAWN_TICK) % TIME.ticksPerDay === 0;

/** Names a market within its season. The store refuses to open the same key twice, which makes a replay after a restart harmless. */
export const marketKey = (m: { kind: MarketKind; opensAtTick: number; subject: MarketSubject }): string =>
  `${m.kind}:${m.kind === "season-winner" ? 0 : m.opensAtTick}:${m.subject.contenderIndex ?? ""}:${m.subject.speciesId ?? ""}`;
const slot = marketKey;

export function createMarketManager(options: MarketManagerOptions): MarketManager {
  const { store } = options;
  const markets = new Map<string, MarketRow>();
  /** When each finished market stops being listed. */
  const finishedAt = new Map<string, number>();
  /** Every market ever opened this season, by what it is about and when, so a restart never opens one twice. */
  const opened = new Set<string>();
  let jobs: Promise<void> = Promise.resolve();

  /** Database work happens one job at a time, in the order it was decided, and a failed job does not stop the next. */
  function enqueue(what: string, job: () => Promise<void>): void {
    jobs = jobs.then(job).catch((error: unknown) => {
      options.log?.(`market job failed: ${what}`, { error: errorText(error) });
    });
  }

  function store_(row: MarketRow): void {
    markets.set(row.id, row);
    if (row.status === "settled" || row.status === "void") finishedAt.set(row.id, options.world().meta.tick);
    options.changed(row);
  }

  function open(market: NewMarket): void {
    const key = slot(market);
    if (opened.has(key)) return;
    opened.add(key);
    enqueue(`open ${key}`, async () => store_(await store.open(market)));
  }

  /** Bumped by `reset`, so payouts still being retried from the last season stop. */
  let generation = 0;

  /**
   * Records the decision, saves the world, then pays. The first try runs in turn with the other jobs; if it fails it is
   * retried on the side until it goes through, since every step is safe to repeat. A restart that finds the decision
   * stored pays from it, so a market is never decided twice.
   */
  async function pay(marketId: string, decide: () => Promise<Decision>): Promise<void> {
    const attempt = async (): Promise<void> => {
      const decision = await decide();
      await options.beforeSettle();
      store_(
        decision.winningKey === null
          ? await store.cancel(marketId, decision.atTick)
          : await store.settle(marketId, decision.winningKey, decision.atTick),
      );
    };
    try {
      await attempt();
    } catch (error) {
      const era = generation;
      options.log?.("market payout failed; retrying", { marketId, error: errorText(error) });
      void retrying(attempt, {
        startAfterMs: 2000,
        firstDelayMs: 2000,
        stopped: () => era !== generation,
        onError: (e, n) => options.log?.("market payout failed again", { marketId, attempt: n, error: errorText(e) }),
      });
    }
  }

  /** `winningKey` null means the market cannot be decided and is voided. */
  function finish(market: MarketRow, winningKey: string | null, tick: number): void {
    if (market.status === "settled" || market.status === "void") return;
    // marked at once, so the same market is not finished twice by two events in neighbouring ticks
    markets.set(market.id, { ...market, status: winningKey === null ? "void" : "settled" });
    enqueue(`finish ${market.id}`, () => pay(market.id, () => store.decide(market.id, winningKey, tick)));
  }

  const living = (world: World): number[] => world.contenders.flatMap((k, index) => (k.alive ? [index] : []));
  const active = (kind: MarketKind): MarketRow[] =>
    [...markets.values()].filter((m) => m.kind === kind && (m.status === "open" || m.status === "locked"));

  function openNextToFall(world: World, tick: number): void {
    const alive = living(world);
    if (alive.length < 2 || world.env.seasonEnded) return; // with one left there is nobody to fall next
    open({
      kind: "next-to-fall",
      subject: {},
      opensAtTick: tick,
      locksAtTick: tick + NEXT_TO_FALL_OPEN_TICKS,
      options: alive.map((index) => ({
        key: String(index),
        label: world.contenders[index]?.name ?? `Contender ${index + 1}`,
      })),
    });
  }

  function atDawn(world: World, tick: number): void {
    // yesterday's markets are decided by how things stand this morning
    for (const m of active("survive-the-night")) {
      if (m.opensAtTick >= tick) continue;
      const k = world.contenders[m.subject.contenderIndex ?? -1];
      finish(m, k ? (k.alive ? "yes" : "no") : null, tick);
    }
    for (const m of active("population-over-under")) {
      if (m.opensAtTick >= tick) continue;
      const index = SPECIES_IDS.findIndex((id) => id === m.subject.speciesId);
      const count = world.census.fauna[index];
      finish(
        m,
        count === undefined || m.subject.threshold === undefined
          ? null
          : count > m.subject.threshold
            ? "over"
            : "under",
        tick,
      );
    }
    if (world.env.seasonEnded || tick + TIME.ticksPerDay > world.meta.seasonTicks) return; // no market that could not finish
    const day = Math.floor(tick / TIME.ticksPerDay) + 1;
    for (const index of living(world)) {
      open({
        kind: "survive-the-night",
        subject: { contenderIndex: index, day },
        opensAtTick: tick,
        locksAtTick: tick + DAWN_TO_DUSK,
        options: [
          { key: "yes", label: "Survives" },
          { key: "no", label: "Falls" },
        ],
      });
    }
    // one species a day, taking turns; the line is a half number, so the answer is always over or under
    const speciesId = COUNTED_SPECIES[day % COUNTED_SPECIES.length];
    const count = world.census.fauna[SPECIES_IDS.findIndex((id) => id === speciesId)];
    if (speciesId !== undefined && count !== undefined) {
      open({
        kind: "population-over-under",
        subject: { speciesId, threshold: count, day },
        opensAtTick: tick,
        locksAtTick: tick + DAWN_TO_MIDDAY,
        options: [
          { key: "over", label: `Over ${count}.5` },
          { key: "under", label: `Under ${count}.5` },
        ],
      });
    }
  }

  return {
    resume(rows, everOpened) {
      for (const row of rows) {
        const decision = row.decision;
        if (decision === null) {
          markets.set(row.id, row);
          continue;
        }
        // decided before the restart but not yet paid: paid as decided, never decided again by later events
        markets.set(row.id, { ...row, status: decision.winningKey === null ? "void" : "settled" });
        enqueue(`finish ${row.id}`, () => pay(row.id, async () => decision));
      }
      for (const m of everOpened) opened.add(slot(m));
    },
    ensure() {
      const world = options.world();
      const tick = world.meta.tick;
      if (world.env.seasonEnded) return;
      const midpoint = Math.floor(world.meta.seasonTicks / 2);
      if (tick < midpoint) {
        open({
          kind: "season-winner",
          subject: {},
          opensAtTick: tick,
          locksAtTick: midpoint,
          options: world.contenders.map((k, index) => ({ key: String(index), label: k.name })),
        });
      }
      if (active("next-to-fall").length === 0 && ![...opened].some((key) => key.startsWith("next-to-fall:")))
        openNextToFall(world, tick);
    },
    observe(events) {
      const world = options.world();
      const tick = world.meta.tick;
      // two falls in one tick leave no single answer to "who falls next": that market is void, every stake returned
      const falls = events.filter((e) => e.type === "contender-fell").length;
      for (const e of events) {
        if (e.type === "contender-fell") {
          for (const m of active("next-to-fall")) finish(m, falls > 1 ? null : String(e.contenderIndex), tick);
          for (const m of active("survive-the-night")) {
            if (m.subject.contenderIndex !== e.contenderIndex) continue;
            // dead before the lock: nobody had the chance to judge the night, so it is void; after it, the answer is known early
            finish(m, m.status === "open" ? null : "no", tick);
          }
          openNextToFall(world, tick);
        } else if (e.type === "season-ended") {
          for (const m of [...markets.values()]) {
            if (m.status !== "open" && m.status !== "locked") continue;
            const winner = e.winnerContenderIndex;
            finish(m, m.kind === "season-winner" && winner !== null ? String(winner) : null, tick);
          }
        }
      }
      if (isDawn(tick)) atDawn(world, tick);
      for (const m of markets.values()) {
        if (m.status !== "open" || m.locksAtTick > tick) continue;
        markets.set(m.id, { ...m, status: "locked" });
        enqueue(`lock ${m.id}`, async () => {
          const row = await store.lock(m.id, tick);
          // a market finished while its lock was waiting keeps its final state
          const now = markets.get(m.id);
          if (now && (now.status === "settled" || now.status === "void")) return;
          store_(row);
        });
      }
      if (tick % TIME.ticksPerHour === 0) {
        for (const [id, at] of finishedAt) {
          if (tick - at < SHOW_SETTLED_TICKS) continue;
          finishedAt.delete(id);
          markets.delete(id);
        }
      }
    },
    list: () => [...markets.values()],
    update(row) {
      const known = markets.get(row.id);
      // a stake's refresh must not undo a lock or a settlement that happened meanwhile
      if (!known || known.status === row.status || row.status !== "open") markets.set(row.id, row);
    },
    idle: () => jobs,
    reset() {
      generation++;
      markets.clear();
      finishedAt.clear();
      opened.clear();
    },
  };
}
