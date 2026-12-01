import { type Command, type SimEvent, TIME } from "@ecofight/shared";
import { createWorld, step, type World } from "@ecofight/sim";

// Owns the one world and steps it on the real clock: 10 ticks a second, whatever else the process is doing.
// Everything that changes the jungle goes through `queue`, so it lands at the start of a tick like any other command.

/** A command before the host has stamped it with its sequence number and tick. */
export type NewCommand = Command extends infer C ? (C extends Command ? Omit<C, "seq" | "applyAtTick"> : never) : never;

export interface WorldHost {
  readonly world: World;
  readonly seasonId: string;
  start(): void;
  stop(): void;
  /** Applies at the start of the next tick. */
  queue(command: NewCommand): void;
  /** Called after every tick with what happened in it. */
  onTick(listener: (events: readonly SimEvent[]) => void): void;
  /** How far the jungle is behind the clock, in milliseconds. Near zero when healthy. */
  lagMs(): number;
}

export interface WorldHostOptions {
  seed: number;
  size: number;
  /** Milliseconds per tick. Tests run faster than real time. */
  tickMs?: number;
}

const MAX_TICKS_PER_PUMP = 5;

export function createWorldHost(options: WorldHostOptions): WorldHost {
  const tickMs = options.tickMs ?? 1000 / TIME.ticksPerSecond;
  const world = createWorld({ seed: options.seed, size: options.size });
  const listeners: ((events: readonly SimEvent[]) => void)[] = [];
  let waiting: Command[] = [];
  let seq = 0;
  let timer: ReturnType<typeof setInterval> | null = null;
  let last = 0;
  let owed = 0;

  function pump(): void {
    const now = performance.now();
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
    }
    // After a long stall, skip the backlog: spectators would rather see the jungle live than watch it catch up in fast-forward.
    if (owed > tickMs * 20) owed = 0;
  }

  return {
    world,
    seasonId: `season-${options.seed}`,
    start() {
      if (timer) return;
      last = performance.now();
      timer = setInterval(pump, Math.max(1, Math.floor(tickMs / 4)));
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
    queue(command) {
      // safe: NewCommand is exactly a Command without the two fields added here
      waiting.push({ ...command, seq: seq++, applyAtTick: world.meta.tick + 1 } as Command);
    },
    onTick(listener) {
      listeners.push(listener);
    },
    lagMs: () => owed,
  };
}
