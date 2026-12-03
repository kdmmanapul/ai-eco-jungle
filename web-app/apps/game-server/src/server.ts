import { gzipSync } from "node:zlib";
import {
  type AckError,
  type ErrorCode,
  type FeedEvent,
  type HandshakeError,
  handshakeAuth,
  ITEM_IDS,
  ITEMS,
  inspectRequest,
  MESSAGES,
  PROTOCOL_VERSION,
  RATE_LIMITS,
  type SeasonState,
  type SimEvent,
  subscribeRequest,
  TIME,
  viewRequest,
  WORLD,
  type WorldSnapshot,
} from "@ecofight/shared";
import Fastify, { type FastifyInstance } from "fastify";
import { type DefaultEventsMap, Server, type Socket } from "socket.io";
import * as msgpackParser from "socket.io-msgpack-parser";
import type { z } from "zod";
import { guestVerifier, type Identity, type TokenVerifier } from "./auth";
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
import { findCreature } from "./narrator/digest";
import { createRateLimiter, type Limit, type RateLimiter } from "./rate-limit";
import type { WorldHost } from "./world-host";

// HTTP and sockets around the world host (documentation/architecture/realtime-protocol.md).
// A socket is let in only from the web app's origin, with a valid game token and the current protocol version.
// This file is the transport: it streams the world and checks every request at the door. What a request *does*
// (a drop, a stake, a vote) is registered by the feature that owns it, through `handle`.

/** A request refused for a reason the spectator should hear about. Anything else that is thrown becomes INTERNAL. */
export class RequestError extends Error {
  readonly code: ErrorCode;
  readonly retryAfterMs: number | undefined;
  constructor(code: ErrorCode, message: string, retryAfterMs?: number) {
    super(message);
    this.name = "RequestError";
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

/** What a socket carries for its whole life, set when it connects. */
interface SocketData {
  identity: Identity;
  ip: string;
  /** The last time this socket asked for anything: what "an active spectator" means for the watch-time drip. */
  activeAt: number;
  subscribed: boolean;
}
export type GameSocket = Socket<DefaultEventsMap, DefaultEventsMap, DefaultEventsMap, SocketData>;

export interface HandlerOptions<T = unknown> {
  limit?: Limit;
  /** True for anything that spends or stakes: guests are refused, and so is everyone while the world is not live. */
  account?: boolean;
  /**
   * For spends: the stored answer when this request's idempotency key was already used, or null when it is new.
   * Asked before the rate limit and the live check, so a retry of a spend that went through always gets its original
   * answer and is never refused or charged again.
   */
  replay?: (data: T, who: Identity) => Promise<Record<string, unknown> | null>;
}

export interface GameServerOptions {
  /** The one browser origin allowed to connect, compared exactly with the `Origin` header. */
  webOrigin: string;
  logger?: boolean;
  /** Who a game token belongs to. Left out, every connection is a guest (local work without the web app). */
  verifyToken?: TokenVerifier;
  /** The number of the season being run, for `season:state`. */
  seasonNumber?: () => number;
  /** What each item costs right now, in the order of ITEM_IDS. Left out, the base prices. */
  dropPrices?: () => number[];
  /** More names for a creature's record (who sponsors it). */
  sponsorOf?: (creatureId: number) => string | null;
}

export interface GameServer {
  readonly app: FastifyInstance;
  /** The one browser origin allowed in. */
  readonly webOrigin: string;
  readonly io: Server<DefaultEventsMap, DefaultEventsMap, DefaultEventsMap, SocketData>;
  readonly limiter: RateLimiter;
  /** The port actually bound (useful when 0 was asked for). */
  listen(port: number): Promise<number>;
  close(): Promise<void>;
  /**
   * Registers what answers a client message. The payload is parsed with `schema` before the handler sees it; the
   * handler returns the fields of the success reply, or throws `RequestError`.
   */
  handle<T>(
    message: string,
    schema: z.ZodType<T>,
    options: HandlerOptions<T>,
    handler: (data: T, who: Identity, socket: GameSocket) => Promise<Record<string, unknown>> | Record<string, unknown>,
  ): void;
  /** Called for a socket each time it has subscribed, after the snapshot was sent: send it whatever else it should start with. */
  onSubscribe(listener: (socket: GameSocket, who: Identity) => void): void;
  /** Sends to every socket of one spectator. */
  toUser(userId: string, message: string, payload: unknown): void;
  /** Sends to everyone who has subscribed. */
  broadcast(message: string, payload: unknown): void;
  /** Sends `season:state` to everyone now (a price or a status changed). */
  announceSeason(): void;
  /** Checks a bearer game token on an HTTP route. Returns who it is, or null. */
  whoIs(authorization: string | undefined): Promise<Identity | null>;
  /** How many sockets are connected. */
  watching(): number;
  /** Every connected socket of signed-in spectators, for the watch-time drip. */
  sockets(): Iterable<GameSocket>;
  /** Resolves once every spend in progress has been answered (shutdown waits for it before the last snapshot). */
  spendsSettled(): Promise<void>;
}

/** When a spend arrives while the same account's last one is still being answered, try again after this long. */
const SPEND_BUSY_RETRY_MS = 300;
const OVERVIEW_ROOM = "overview";
const SUBSCRIBED_ROOM = "subscribed";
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
  "species-extinct",
]);

export function createGameServer(host: WorldHost, options: GameServerOptions): GameServer {
  const app = Fastify({ logger: options.logger ?? false });
  const io = new Server<DefaultEventsMap, DefaultEventsMap, DefaultEventsMap, SocketData>(app.server, {
    parser: msgpackParser,
    cors: { origin: options.webOrigin },
    serveClient: false,
    transports: ["websocket"], // no long-polling: it would need sticky sessions once there is more than one process
    maxHttpBufferSize: 4096, // no client message is anywhere near this big
  });
  const verifyToken = options.verifyToken ?? guestVerifier();
  const limiter = createRateLimiter();
  const perIp = new Map<string, number>();
  /** The spend each account has in progress, by rate-limit key: at most one at a time. */
  const spending = new Map<string, Promise<void>>();
  const sweeper = setInterval(() => limiter.sweep(), 60_000);
  sweeper.unref();

  interface Handler {
    message: string;
    schema: z.ZodType<unknown>;
    options: HandlerOptions<unknown>;
    run(data: unknown, who: Identity, socket: GameSocket): Promise<Record<string, unknown>> | Record<string, unknown>;
  }
  const handlers: Handler[] = [];
  const subscribeListeners: ((socket: GameSocket, who: Identity) => void)[] = [];

  // The ground never changes during a season, so it is compressed once per season and served as a cacheable file.
  let grid = gzipSync(gridBytes(host.world));
  const gridPath = (seasonId: string) => `/world/grid/${seasonId}`;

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
    const world = host.world;
    const env = world.env;
    return {
      seasonId: host.seasonId,
      number: options.seasonNumber?.() ?? 1,
      phase: env.seasonEnded ? "ended" : env.floodPhase !== "none" && env.floodFinale ? "flood" : "running",
      simStatus: host.status,
      tick: world.meta.tick,
      floodStartsAtTick: world.meta.floodStartTick,
      endsAtTick: world.meta.seasonTicks,
      contenders: contenderStates(world),
      watching: io.engine.clientsCount,
      dropPrices: options.dropPrices?.() ?? ITEM_IDS.map((id) => ITEMS[id].price),
    };
  }

  function snapshot(): WorldSnapshot {
    const world = host.world;
    return {
      tick: world.meta.tick,
      seasonId: host.seasonId,
      seed: world.meta.seed,
      size: world.meta.size,
      chunkSize: WORLD.chunkSize,
      gridUrl: gridPath(host.seasonId),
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

  // Before a socket is accepted. Browsers do not apply CORS to WebSocket upgrades, so the origin is checked here.
  io.use(async (socket, next) => {
    const refuse = (code: HandshakeError) => next(new Error(code));
    if (socket.handshake.headers.origin !== options.webOrigin) return refuse("ORIGIN_NOT_ALLOWED");
    const auth = handshakeAuth.safeParse(socket.handshake.auth);
    if (!auth.success) return refuse("UNAUTHENTICATED");
    if (auth.data.protocolVersion !== PROTOCOL_VERSION) return refuse("PROTOCOL_MISMATCH");
    // behind Render's proxy the caller's address is the first entry of x-forwarded-for
    const forwarded = socket.handshake.headers["x-forwarded-for"];
    const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(",")[0]?.trim();
    const ip = first || socket.handshake.address;
    if ((perIp.get(ip) ?? 0) >= RATE_LIMITS.connectionsPerIp) return refuse("RATE_LIMITED");
    const identity = await verifyToken(auth.data.token);
    if (!identity) return refuse("UNAUTHENTICATED");
    perIp.set(ip, (perIp.get(ip) ?? 0) + 1); // counted only once nothing can refuse it any more
    socket.data.identity = identity;
    socket.data.ip = ip;
    socket.data.activeAt = Date.now();
    socket.data.subscribed = false;
    next();
  });

  host.onTick((events) => {
    const world = host.world;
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
    io.to(SUBSCRIBED_ROOM).emit(MESSAGES.delta, buildDelta(world));
    if (events5.length) {
      const contenderIds = new Set<number>(world.contenders.map((c) => c.creatureId));
      for (const e of events5) {
        if (!isFeedEvent(e, contenderIds)) continue;
        const message: FeedEvent = { id: feedId++, tick: e.tick, event: { ...e } };
        io.to(SUBSCRIBED_ROOM).emit(MESSAGES.feed, message);
      }
    }
    if (tick % TIME.ticksPerSecond === 0) io.to(OVERVIEW_ROOM).emit(MESSAGES.overview, buildOverview(world));
    if (tick % (TIME.ticksPerSecond * 5) === 0) io.to(SUBSCRIBED_ROOM).emit(MESSAGES.season, seasonState());
  });

  // A new season: a new ground and a new cast. Everyone watching is sent the new snapshot and starts again from it.
  host.onReplace(() => {
    grid = gzipSync(gridBytes(host.world));
    floraSent.clear();
    pending = [];
    io.to(SUBSCRIBED_ROOM).emit(MESSAGES.snapshot, snapshot());
    io.to(SUBSCRIBED_ROOM).emit(MESSAGES.season, seasonState());
  });

  io.on("connection", (socket) => {
    const { identity, ip } = socket.data;
    const mine = new Set<number>();
    // Guests are limited per socket, accounts per user, so opening more tabs does not buy more requests.
    const limitKey = identity.isGuest ? `s:${socket.id}` : `u:${identity.userId}`;
    void socket.join(`user:${identity.userId}`);
    const expiry = setTimeout(() => socket.disconnect(true), RATE_LIMITS.connectionMaxMs);
    expiry.unref();

    type Ack = (reply: unknown) => void;
    const reply = (ack: unknown, value: unknown) => {
      if (typeof ack === "function") (ack as Ack)(value); // safe: Socket.IO passes the acknowledgement callback as the last argument
    };
    const fail = (ack: unknown, code: ErrorCode, message: string, retryAfterMs?: number) => {
      const error: AckError = { ok: false, code, message, ...(retryAfterMs === undefined ? {} : { retryAfterMs }) };
      reply(ack, error);
    };
    /** True when the request may go ahead; otherwise it has already been answered with RATE_LIMITED. */
    const allowed = (name: string, limit: Limit, ack: unknown): boolean => {
      const waitMs = limiter.take(`${name}:${limitKey}`, limit);
      if (waitMs === 0) return true;
      fail(ack, "RATE_LIMITED", "too many requests", waitMs);
      return false;
    };

    socket.on(MESSAGES.subscribe, (raw: unknown, ack: unknown) => {
      if (!subscribeRequest.safeParse(raw ?? {}).success) return fail(ack, "INVALID_PAYLOAD", "bad world:subscribe");
      if (!allowed("subscribe", RATE_LIMITS.subscribe, ack)) return;
      socket.data.subscribed = true;
      void socket.join(SUBSCRIBED_ROOM);
      socket.emit(MESSAGES.snapshot, snapshot());
      socket.emit(MESSAGES.season, seasonState());
      reply(ack, { ok: true, tick: host.world.meta.tick, seasonId: host.seasonId });
      for (const listener of subscribeListeners) listener(socket, identity);
    });

    socket.on(MESSAGES.view, (raw: unknown, ack: unknown) => {
      const parsed = viewRequest.safeParse(raw);
      if (!parsed.success) return fail(ack, "INVALID_PAYLOAD", "bad world:view");
      if (!allowed("view", RATE_LIMITS.view, ack)) return;
      socket.data.activeAt = Date.now();
      const world = host.world;
      const chunks = chunkCount(world.meta.size);
      const next = new Set(parsed.data.chunks.filter((c) => c < chunks));
      for (const chunk of mine) {
        if (next.has(chunk)) continue;
        mine.delete(chunk);
        void socket.leave(room(chunk));
        release(chunk);
      }
      for (const chunk of next) {
        if (mine.has(chunk)) continue;
        mine.add(chunk);
        void socket.join(room(chunk));
        retain(chunk);
        socket.emit(MESSAGES.chunk, buildChunkNow(world, chunk, floraSent)); // do not make a newcomer wait for the next update
      }
      if (parsed.data.overview) void socket.join(OVERVIEW_ROOM);
      else void socket.leave(OVERVIEW_ROOM);
      reply(ack, { ok: true, tick: world.meta.tick });
    });

    socket.on(MESSAGES.inspect, (raw: unknown, ack: unknown) => {
      const parsed = inspectRequest.safeParse(raw);
      if (!parsed.success) return fail(ack, "INVALID_PAYLOAD", "bad creature:inspect");
      if (!allowed("inspect", RATE_LIMITS.inspect, ack)) return;
      socket.data.activeAt = Date.now();
      const creature = findCreature(host.world, parsed.data.id);
      if (!creature) return reply(ack, { ok: false, code: "not-found" });
      const sponsor = options.sponsorOf?.(creature.id) ?? null;
      reply(ack, {
        ok: true,
        creature: {
          ...creatureDetail(creature),
          motherId: creature.motherId >= 0 ? creature.motherId : null,
          fatherId: creature.fatherId >= 0 ? creature.fatherId : null,
          sponsor,
        },
      });
    });

    for (const handler of handlers) {
      socket.on(handler.message, (raw: unknown, ack: unknown) => {
        if (typeof ack !== "function") return; // a request nobody waits for is ignored
        const parsed = handler.schema.safeParse(raw);
        if (!parsed.success) return fail(ack, "INVALID_PAYLOAD", `bad ${handler.message}`);
        if (handler.options.account && identity.isGuest)
          return fail(ack, "GUEST_NOT_ALLOWED", "an account is needed for this");
        socket.data.activeAt = Date.now();
        // Before any database work: spends one at a time per account, and a cap on how many (retries included), so one
        // account cannot fill the connection pool and make everyone else's payments late.
        if (handler.options.account) {
          if (spending.has(limitKey)) return fail(ack, "RATE_LIMITED", "one spend at a time", SPEND_BUSY_RETRY_MS);
          if (!allowed("spend", RATE_LIMITS.spendRequests, ack)) return;
        }
        const replay = handler.options.replay;
        const job = Promise.resolve()
          .then(() => (replay ? replay(parsed.data, identity) : null))
          .then((stored) => {
            if (stored) return stored; // a retry of something already done: its first answer, whatever else has changed
            const waitMs = handler.options.limit
              ? limiter.take(`${handler.message}:${limitKey}`, handler.options.limit)
              : 0;
            if (waitMs > 0) throw new RequestError("RATE_LIMITED", "too many requests", waitMs);
            if (handler.options.account && host.status !== "live")
              throw new RequestError("UNAVAILABLE", "the jungle is not live right now");
            return handler.run(parsed.data, identity, socket);
          })
          .then((result) => reply(ack, { ok: true, ...result }))
          .catch((error: unknown) => {
            if (error instanceof RequestError) return fail(ack, error.code, error.message, error.retryAfterMs);
            app.log.error({ err: error, message: handler.message, tick: host.world.meta.tick }, "request failed");
            fail(ack, "INTERNAL", "something went wrong");
          })
          .finally(() => {
            if (handler.options.account) spending.delete(limitKey);
          });
        if (handler.options.account) spending.set(limitKey, job);
      });
    }

    socket.on("disconnect", () => {
      clearTimeout(expiry);
      for (const chunk of mine) release(chunk);
      mine.clear();
      const left = (perIp.get(ip) ?? 1) - 1;
      if (left > 0) perIp.set(ip, left);
      else perIp.delete(ip);
    });
  });

  app.get("/health", async () => ({
    status: "ok",
    role: host.status,
    tick: host.world.meta.tick,
    seasonId: host.seasonId,
    lagMs: Math.round(host.lagMs()),
    watching: io.engine.clientsCount,
  }));

  app.get<{ Params: { seasonId: string } }>("/world/grid/:seasonId", async (request, response) => {
    if (request.params.seasonId !== host.seasonId) return response.code(404).send({ error: "no such season" });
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
    limiter,
    webOrigin: options.webOrigin,
    async listen(port) {
      await app.listen({ port, host: "0.0.0.0" });
      const address = app.server.address();
      return typeof address === "object" && address ? address.port : port;
    },
    async close() {
      clearInterval(sweeper);
      await io.close();
      await app.close();
    },
    handle(message, schema, handlerOptions, handler) {
      handlers.push({
        message,
        schema,
        // safe: `replay`, like `run`, is only ever called with the output of `schema`
        options: handlerOptions as HandlerOptions<unknown>,
        // safe: `run` is only ever called with the output of `schema`, which is what `handler` takes
        run: handler as Handler["run"],
      });
    },
    onSubscribe(listener) {
      subscribeListeners.push(listener);
    },
    toUser(userId, message, payload) {
      io.to(`user:${userId}`).emit(message, payload);
    },
    broadcast(message, payload) {
      io.to(SUBSCRIBED_ROOM).emit(message, payload);
    },
    announceSeason() {
      io.to(SUBSCRIBED_ROOM).emit(MESSAGES.season, seasonState());
    },
    async whoIs(authorization) {
      const token = authorization?.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
      return token ? verifyToken(token) : null;
    },
    watching: () => io.engine.clientsCount,
    async spendsSettled() {
      await Promise.all(spending.values());
    },
    sockets: () => io.sockets.sockets.values(),
  };
}
