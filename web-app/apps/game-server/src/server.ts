import { gzipSync } from "node:zlib";
import {
  type FeedEvent,
  inspectRequest,
  MESSAGES,
  type SeasonState,
  type SimEvent,
  subscribeRequest,
  TIME,
  viewRequest,
  WORLD,
  type WorldSnapshot,
} from "@ecofight/shared";
import Fastify, { type FastifyInstance } from "fastify";
import { Server } from "socket.io";
import * as msgpackParser from "socket.io-msgpack-parser";
import {
  buildChunkNow,
  buildChunkUpdates,
  buildDelta,
  buildOverview,
  chunkCount,
  contenderStates,
  creatureDetail,
  envState,
  gridBytes,
} from "./chunks";
import type { WorldHost } from "./world-host";

// HTTP and sockets around the world host (documentation/architecture/realtime-protocol.md).
// Not here yet, because they need the database and accounts of Phase 3: the single-instance lock, snapshots on shutdown,
// the game token in the handshake, and every message that spends Seeds. Until then every connection is a guest who can only watch.

export interface GameServer {
  readonly app: FastifyInstance;
  readonly io: Server;
  /** The port actually bound (useful when 0 was asked for). */
  listen(port: number): Promise<number>;
  close(): Promise<void>;
}

const OVERVIEW_ROOM = "overview";
const room = (chunk: number) => `c:${chunk}`;

/** Events worth telling every spectator about, wherever they are looking. */
const FEED_TYPES: ReadonlySet<SimEvent["type"]> = new Set([
  "contender-fell",
  "weather-changed",
  "director-event",
  "flood-started",
  "flood-ended",
  "season-ended",
  "migration",
  "drop-landed",
  "drop-claimed",
]);

export function createGameServer(host: WorldHost, options: { webOrigin: string; logger?: boolean }): GameServer {
  const world = host.world;
  const chunks = chunkCount(world.meta.size);
  const app = Fastify({ logger: options.logger ?? false });
  const io = new Server(app.server, { parser: msgpackParser, cors: { origin: options.webOrigin }, serveClient: false });

  // The ground never changes during a season, so it is compressed once and served as a cacheable file.
  const grid = gzipSync(gridBytes(world));
  const gridPath = `/world/grid/${host.seasonId}`;

  const watchers = new Map<number, number>(); // chunk -> how many sockets are watching it
  const floraSent = new Map<number, number[]>();
  let pending: SimEvent[] = [];
  let feedId = 0;

  function retain(chunk: number): void {
    watchers.set(chunk, (watchers.get(chunk) ?? 0) + 1);
  }
  function release(chunk: number): void {
    const n = (watchers.get(chunk) ?? 1) - 1;
    if (n > 0) watchers.set(chunk, n);
    else {
      watchers.delete(chunk);
      floraSent.delete(chunk);
    }
  }

  function seasonState(): SeasonState {
    const env = world.env;
    return {
      seasonId: host.seasonId,
      number: 1,
      phase: env.seasonEnded ? "ended" : env.floodPhase !== "none" && env.floodFinale ? "flood" : "running",
      simStatus: "live",
      tick: world.meta.tick,
      floodStartsAtTick: world.meta.floodStartTick,
      endsAtTick: world.meta.seasonTicks,
      contenders: contenderStates(world),
      watching: io.engine.clientsCount,
    };
  }

  function snapshot(): WorldSnapshot {
    return {
      tick: world.meta.tick,
      seasonId: host.seasonId,
      seed: world.meta.seed,
      size: world.meta.size,
      chunkSize: WORLD.chunkSize,
      gridUrl: gridPath,
      env: envState(world),
      landmarks: world.landmarks.map((m) => ({ type: m.type, name: m.name, x: m.x, y: m.y })),
      contenders: contenderStates(world),
    };
  }

  function isFeedEvent(e: SimEvent, contenderIds: ReadonlySet<number>): boolean {
    if (FEED_TYPES.has(e.type)) return true;
    switch (e.type) {
      case "hunt-success":
      case "hunt-wounded":
      case "hunt-missed":
      case "hunt-repelled":
      case "hunt-started":
        return contenderIds.has(e.hunterId) || contenderIds.has(e.preyId);
      case "birth":
        return contenderIds.has(e.parentId);
      case "fight-ended":
        return contenderIds.has(e.winnerId) || contenderIds.has(e.loserId);
      default:
        return false;
    }
  }

  host.onTick((events) => {
    if (events.length) pending.push(...events);
    const tick = world.meta.tick;
    if (tick % TIME.networkEveryTicks !== 0) return;
    const events5 = pending;
    pending = [];
    // one update per watched chunk, encoded once and sent to everyone in that chunk's room
    const updates = buildChunkUpdates(
      world,
      new Set(watchers.keys()),
      events5,
      floraSent,
      tick % TIME.ticksPerSecond === 0,
    );
    for (const update of updates) io.to(room(update.chunk)).emit(MESSAGES.chunk, update);
    io.emit(MESSAGES.delta, buildDelta(world));
    if (events5.length) {
      const contenderIds = new Set<number>(world.contenders.map((c) => c.creatureId));
      for (const e of events5) {
        if (!isFeedEvent(e, contenderIds)) continue;
        const message: FeedEvent = { id: feedId++, tick: e.tick, event: { ...e } };
        io.emit(MESSAGES.feed, message);
      }
    }
    if (tick % TIME.ticksPerSecond === 0) io.to(OVERVIEW_ROOM).emit(MESSAGES.overview, buildOverview(world));
    if (tick % (TIME.ticksPerSecond * 5) === 0) io.emit(MESSAGES.season, seasonState());
  });

  io.on("connection", (socket) => {
    const mine = new Set<number>();
    type Ack = (reply: unknown) => void;
    const reply = (ack: unknown, value: unknown) => {
      if (typeof ack === "function") (ack as Ack)(value); // safe: Socket.IO passes the acknowledgement callback as the last argument
    };

    socket.on(MESSAGES.subscribe, (raw: unknown, ack: unknown) => {
      if (!subscribeRequest.safeParse(raw ?? {}).success) return reply(ack, { ok: false, code: "bad-request" });
      socket.emit(MESSAGES.snapshot, snapshot());
      socket.emit(MESSAGES.season, seasonState());
      reply(ack, { ok: true, tick: world.meta.tick, seasonId: host.seasonId });
    });

    socket.on(MESSAGES.view, (raw: unknown, ack: unknown) => {
      const parsed = viewRequest.safeParse(raw);
      if (!parsed.success) return reply(ack, { ok: false, code: "bad-request" });
      const next = new Set(parsed.data.chunks.filter((c) => c < chunks));
      for (const chunk of mine) {
        if (next.has(chunk)) continue;
        mine.delete(chunk);
        socket.leave(room(chunk));
        release(chunk);
      }
      for (const chunk of next) {
        if (mine.has(chunk)) continue;
        mine.add(chunk);
        socket.join(room(chunk));
        retain(chunk);
        socket.emit(MESSAGES.chunk, buildChunkNow(world, chunk, floraSent)); // do not make a newcomer wait for the next update
      }
      if (parsed.data.overview) socket.join(OVERVIEW_ROOM);
      else socket.leave(OVERVIEW_ROOM);
      reply(ack, { ok: true, tick: world.meta.tick });
    });

    socket.on(MESSAGES.inspect, (raw: unknown, ack: unknown) => {
      const parsed = inspectRequest.safeParse(raw);
      if (!parsed.success) return reply(ack, { ok: false, code: "bad-request" });
      const creature = world.creatures.find((c) => c.id === parsed.data.id);
      reply(ack, creature ? { ok: true, creature: creatureDetail(creature) } : { ok: false, code: "not-found" });
    });

    socket.on("disconnect", () => {
      for (const chunk of mine) release(chunk);
      mine.clear();
    });
  });

  app.get("/health", async () => ({
    status: "ok",
    tick: world.meta.tick,
    seasonId: host.seasonId,
    lagMs: Math.round(host.lagMs()),
    watching: io.engine.clientsCount,
  }));

  app.get(gridPath, async (_request, response) => {
    return response
      .header("content-type", "application/octet-stream")
      .header("content-encoding", "gzip")
      .header("cache-control", "public, max-age=31536000, immutable")
      .header("access-control-allow-origin", options.webOrigin)
      .send(grid);
  });

  return {
    app,
    io,
    async listen(port) {
      await app.listen({ port, host: "0.0.0.0" });
      const address = app.server.address();
      return typeof address === "object" && address ? address.port : port;
    },
    async close() {
      await io.close();
      await app.close();
    },
  };
}
