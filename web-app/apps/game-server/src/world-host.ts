import { type Command, type SimEvent, TIME } from "@ecofight/shared";
import { createWorld, step, type World } from "@ecofight/sim";

// Owns the one world and steps it on the real clock: 10 ticks a second, whatever else the process is doing.
// Everything that changes the jungle goes through `queue` or `submit`, so it lands at the start of a tick like any other command.
// Nothing in a tick waits for anything: database writes, snapshots and Claude calls all happen between ticks.

/** A command before the host has stamped it with its sequence number and tick. */
export type NewCommand = Command extends infer C ? (C extends Command ? Omit<C, "seq" | "applyAtTick"> : never) : never;

/**
 * `live`: ticking. `standby`: another instance holds the world (a deploy in progress); this one waits and does not tick.
 * `paused`: the database is unreachable, so this instance can no longer prove it is the only one, and stops until it can.
 */
export type SimStatus = "live" | "standby" | "paused";

export interface WorldHost {
  /** The world being run now. It is replaced when a new season starts, so read it each time rather than keeping it. */
  readonly world: World;
  readonly seasonId: string;
  readonly status: SimStatus;
  start(): void;
  stop(): void;
  /** Stops or resumes ticking without touching the timer. The clock does not owe the ticks missed while stopped. */
  setStatus(status: SimStatus): void;
  /**
   * Stamps a command for the next tick and hands it to the simulation at once. Returns it as stamped. For commands that
   * cost nothing (director events, sponsor flags); a paid one goes through `stamp`, the database, then `submit`.
   */
  queue(command: NewCommand): Command;
  /** Called with every command `queue` stamps, so it can be logged for replay after a restart. */
  onQueued(listener: (command: Command, seasonId: string) => void): void;
  /**
   * Gives a command its sequence number and tick without handing it over yet, so it can be written to the database first.
   * `marginTicks` leaves time for that write. A command submitted after its tick has passed is applied at once.
   */
  stamp(command: NewCommand, marginTicks?: number): Command;
  submit(command: Command): void;
  /** Called after every tick with what happened in it. */
  onTick(listener: (events: readonly SimEvent[]) => void): void;
  /** Called after the world has been swapped for another (a new season). */
  onReplace(listener: () => void): void;
  replace(world: World, seasonId: string): void;
  /**
   * Runs ticks at once, without the clock, calling the tick listeners as usual. Only for catching up at start-up, before
   * `start`: a restored world replays the commands that were paid for after its snapshot.
   */
  advance(ticks: number): void;
  /** How far the jungle is behind the clock, in milliseconds. Near zero when healthy. */
  lagMs(): number;
  /** The next command sequence number, to continue from after a restart. */
  readonly nextSeq: number;
}

export type WorldHostOptions = {
  /** Milliseconds per tick. Tests run faster than real time. */
  tickMs?: number;
  /** Where command numbering continues from, when resuming a season. */
  nextSeq?: number;
} & ({ seed: number; size: number } | { world: World; seasonId: string });

const MAX_TICKS_PER_PUMP = 5;

export function createWorldHost(options: WorldHostOptions): WorldHost {
  const tickMs = options.tickMs ?? 1000 / TIME.ticksPerSecond;
  let world = "world" in options ? options.world : createWorld({ seed: options.seed, size: options.size });
  let seasonId = "world" in options ? options.seasonId : `season-${options.seed}`;
  const listeners: ((events: readonly SimEvent[]) => void)[] = [];
  const replaceListeners: (() => void)[] = [];
  const queuedListeners: ((command: Command, seasonId: string) => void)[] = [];
  let waiting: Command[] = [];
  let seq = options.nextSeq ?? 0;
  let timer: ReturnType<typeof setInterval> | null = null;
  let last = 0;
  let owed = 0;
  let status: SimStatus = "live";

  function pump(): void {
    const now = performance.now();
    if (status !== "live") {
      last = now; // time spent stopped is not made up afterwards
      owed = 0;
      return;
    }
    owed += now - last;
    last = now;
    let ran = 0;
    while (owed >= tickMs && ran < MAX_TICKS_PER_PUMP) {
      const commands = waiting;
      waiting = [];
      const events = step(world, commands);
      owed -= tickMs;
      ran++;
      for (const listener of listeners) listener(events);
      if (status !== "live") break; // a listener stopped the world (the season ended, the lock was lost)
    }
    // After a long stall, skip the backlog: spectators would rather see the jungle live than watch it catch up in fast-forward.
    if (owed > tickMs * 20) owed = 0;
  }

  const stamp = (command: NewCommand, marginTicks = 1): Command =>
    // safe: NewCommand is exactly a Command without the two fields added here
    ({ ...command, seq: seq++, applyAtTick: world.meta.tick + Math.max(1, marginTicks) }) as Command;

  return {
    get world() {
      return world;
    },
    get seasonId() {
      return seasonId;
    },
    get status() {
      return status;
    },
    get nextSeq() {
      return seq;
    },
    start() {
      if (timer) return;
      last = performance.now();
      timer = setInterval(pump, Math.max(1, Math.floor(tickMs / 4)));
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
    setStatus(next) {
      status = next;
    },
    queue(command) {
      const stamped = stamp(command);
      waiting.push(stamped);
      for (const listener of queuedListeners) listener(stamped, seasonId);
      return stamped;
    },
    onQueued(listener) {
      queuedListeners.push(listener);
    },
    stamp,
    submit(command) {
      waiting.push(command);
    },
    onTick(listener) {
      listeners.push(listener);
    },
    onReplace(listener) {
      replaceListeners.push(listener);
    },
    replace(next, nextSeasonId) {
      world = next;
      seasonId = nextSeasonId;
      waiting = [];
      seq = 0;
      owed = 0;
      for (const listener of replaceListeners) listener();
    },
    lagMs: () => owed,
    advance(ticks) {
      if (timer) throw new Error("advance is for start-up only, before the clock runs");
      for (let n = 0; n < ticks; n++) {
        const commands = waiting;
        waiting = [];
        const events = step(world, commands);
        for (const listener of listeners) listener(events);
      }
    },
  };
}
