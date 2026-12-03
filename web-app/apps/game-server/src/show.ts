import { MESSAGES, type NarrationLine, type PickableEventId } from "@ecofight/shared";
import type { ModelClient } from "./narrator/claude";
import { createDirector, type Director, type DirectorRecord } from "./narrator/director";
import { createNarrator, type Narration, type Narrator } from "./narrator/narrator";
import type { GameServer } from "./server";
import type { WorldHost } from "./world-host";

// Old Kapok wired to the running jungle: the narrator hears every tick's events and speaks to everyone; the director
// may queue an event from the fixed list. Neither can do anything else, and neither ever makes a tick wait.

export interface ShowOptions {
  host: WorldHost;
  server: GameServer;
  /** Null when there is no API key: template commentary only. */
  model: ModelClient | null;
  narratorIntervalMs: number;
  directorIntervalMs: number;
  saveNarration?(narration: Narration, seasonId: string): void;
  saveDirector?(record: DirectorRecord, seasonId: string): void;
  log?(message: string, details: Record<string, unknown>): void;
}

export interface Show {
  readonly narrator: Narrator;
  readonly director: Director;
  stop(): void;
}

export function createShow(options: ShowOptions): Show {
  const { host, server } = options;
  let narrator = build();
  let director = buildDirector();

  function build(): Narrator {
    return createNarrator({
      world: host.world,
      model: options.model,
      intervalMs: options.narratorIntervalMs,
      watching: () => server.watching(),
      emit: (line: NarrationLine) => server.broadcast(MESSAGES.narration, line),
      ...(options.saveNarration ? { save: (n: Narration) => options.saveNarration?.(n, host.seasonId) } : {}),
      ...(options.log ? { log: options.log } : {}),
    });
  }
  function buildDirector(): Director {
    return createDirector({
      world: host.world,
      model: options.model,
      intervalMs: options.directorIntervalMs,
      digest: () => narrator.peek(),
      lastRainTotemTick: () => narrator.eventLog.lastRainTotemTick,
      start: (eventId: PickableEventId) => {
        host.queue({ type: "director-event", eventId });
      },
      ...(options.saveDirector ? { save: (r: DirectorRecord) => options.saveDirector?.(r, host.seasonId) } : {}),
      ...(options.log ? { log: options.log } : {}),
    });
  }

  host.onTick((events) => {
    narrator.observe(events);
    director.observe(events);
  });
  // a new season is a new world: start both again with nothing remembered
  host.onReplace(() => {
    narrator = build();
    director = buildDirector();
  });
  server.onSubscribe((socket) => {
    for (const line of narrator.recent()) socket.emit(MESSAGES.narration, line); // a late arrival hears the last few lines
  });
  const timer = setInterval(() => {
    if (host.status !== "live") return;
    const now = Date.now();
    narrator.pump(now);
    director.pump(now);
  }, 1000);
  timer.unref();

  return {
    get narrator() {
      return narrator;
    },
    get director() {
      return director;
    },
    stop: () => clearInterval(timer),
  };
}
