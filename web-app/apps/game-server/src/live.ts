import { hostname } from "node:os";
import {
  acquireWorldLock,
  commandsAfter,
  connect,
  createSeason,
  endSeason,
  eventRecord,
  getActiveSeason,
  lastLoggedEventTick,
  listSeasons,
  loadLatestSnapshot,
  logCommand,
  logEvents,
  pruneSnapshots,
  type Season,
  type SnapshotKind,
  saveNarration,
  saveSnapshot,
  startSeasonFlood,
  upsertContenders,
} from "@ecofight/db";
import { type SimEvent, TIME } from "@ecofight/shared";
import { createWorld, hashWorld, SIM_VERSION, type World } from "@ecofight/sim";
import Fastify from "fastify";
import { guestVerifier, jwksVerifier } from "./auth";
import { createEconomy, type Economy } from "./economy/service";
import { type Env, seedFromText } from "./env";
import { anthropicClient } from "./narrator/claude";
import { retrying } from "./retrying";
import { createGameServer, type GameServer } from "./server";
import { createShow, type Show } from "./show";
import { decodeWorld, encodeWorld } from "./snapshot-codec";
import { createWorldHost, type WorldHost } from "./world-host";

// The game server with its database (documentation/architecture/overview.md section 5; render.md section 4):
//   standby  until it holds the world lock, serving only the health check, so a deploy never runs two worlds;
//   live     loads the newest snapshot of the running season, replays the commands logged after it, and ticks;
//            saves a snapshot every 30 seconds, before any market pays out, at season end and on shutdown;
//   paused   if the database goes away, since it can no longer prove it is the only one; it resumes when it can.

/** Events kept in `sim_events` for the creature and season pages; routine ones (every meal, every step of a flood) are not. */
const STORED_EVENTS: ReadonlySet<SimEvent["type"]> = new Set([
  "birth",
  "creature-died",
  "hunt-success",
  "fight-ended",
  "drop-landed",
  "drop-claimed",
  "contender-fell",
  "came-of-age",
  "migration",
  "newcomers-arrived",
  "species-extinct",
  "weather-changed",
  "director-event",
  "flood-started",
  "flood-ended",
  "season-ended",
  "command-rejected",
]);
/** A new season starts this long after the last one ends, so spectators see the winner crowned. */
const BETWEEN_SEASONS_MS = 60_000;
const SNAPSHOT_EVERY_MS = 30_000;
/** How far past its newest snapshot a world could have run before a crash, if snapshots were being written. */
const UNSAVED_TICKS = Math.ceil((SNAPSHOT_EVERY_MS / 1000) * TIME.ticksPerSecond * 1.5);

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export async function runLive(env: Env & { DATABASE_URL: string }): Promise<void> {
  const ca = env.DATABASE_CA_CERT ? { ca: env.DATABASE_CA_CERT } : {};
  // a session-mode connection (ADR 0007), so session settings stay with it
  const handle = connect(env.DATABASE_URL, {
    ...ca,
    sessionTimeouts: { statementMs: 15_000, lockMs: 3_000, idleInTransactionMs: 30_000 },
  });
  const { db } = handle;
  const seasonTicks = Math.round(env.SEASON_LENGTH_HOURS * 60 * 60 * TIME.ticksPerSecond);
  /** Written with every snapshot, so the logs can tell which process saved what during a deploy. */
  const instanceId = `${hostname()}:${process.pid}`;

  // ---------- standby: wait for the lock, answering health checks ----------
  let lockLost: (() => void) | null = null;
  const lock = acquireWorldLock(env.DATABASE_URL, { ...ca, onLost: () => lockLost?.() });
  const standby = Fastify({ logger: env.NODE_ENV !== "test" });
  standby.get("/health", async () => ({ status: "ok", role: "standby" }));
  await standby.listen({ port: env.PORT, host: "0.0.0.0" });
  standby.log.info({ port: env.PORT }, "standby: waiting for the world lock");
  while (!(await lock.tryAcquire().catch(() => false))) await new Promise((done) => setTimeout(done, 500));
  standby.log.info("world lock acquired");
  await standby.close();

  // ---------- the season and its world ----------
  async function newSeason(): Promise<{ season: Season; world: World }> {
    // safe to read then write: only the holder of the world lock creates seasons
    const running = await getActiveSeason(db);
    if (running) {
      // made by an earlier try whose answer was lost: carry on with it, rebuilt from its seed
      const world = createWorld({
        seed: seedFromText(running.worldSeed),
        size: env.WORLD_SIZE,
        seasonTicks: running.lengthTicks,
      });
      return { season: running, world };
    }
    const [latest] = await listSeasons(db, { limit: 1 });
    const worldSeed = `${env.WORLD_SEED}#${(latest?.number ?? 0) + 1}`;
    const world = createWorld({ seed: seedFromText(worldSeed), size: env.WORLD_SIZE, seasonTicks });
    const season = await createSeason(db, {
      worldSeed,
      lengthTicks: world.meta.seasonTicks,
      floodStartsAtTick: world.meta.floodStartTick,
      simVersion: SIM_VERSION,
    });
    return { season, world };
  }

  let season = await getActiveSeason(db);
  let world: World;
  let fresh = false;
  if (season) {
    const stored = await loadLatestSnapshot(db, season.id);
    // a season with no snapshot yet is rebuilt from its seed, which gives the same world it started with
    world = stored
      ? await decodeWorld(stored.state)
      : createWorld({ seed: seedFromText(season.worldSeed), size: env.WORLD_SIZE, seasonTicks: season.lengthTicks });
  } else {
    const created = await newSeason();
    season = created.season;
    world = created.world;
    fresh = true;
  }
  let seasonNumber = season.number;
  const restoredAtTick = world.meta.tick;
  const replay = await commandsAfter(db, season.id, restoredAtTick);

  // ---------- the running pieces ----------
  const host: WorldHost = createWorldHost({ world, seasonId: season.id, nextSeq: (replay.lastSeq ?? -1) + 1 });
  let economy: Economy | null = null;
  const server: GameServer = createGameServer(host, {
    webOrigin: env.WEB_ORIGIN,
    logger: env.NODE_ENV !== "test",
    verifyToken: env.GAME_JWKS_URL
      ? jwksVerifier({ jwksUrl: env.GAME_JWKS_URL, issuer: env.WEB_ORIGIN })
      : guestVerifier(),
    seasonNumber: () => seasonNumber,
    dropPrices: () => economy?.dropPrices() ?? [],
    sponsorOf: (creatureId) => economy?.sponsorOf(creatureId) ?? null,
  });
  const log = (message: string, details: Record<string, unknown> = {}) =>
    server.app.log.info({ ...details, tick: host.world.meta.tick, seasonId: host.seasonId }, message);

  // Commands that cost nothing (director events, sponsor flags) are logged as they are queued, stamped with the tick
  // they run at, so a replay after a crash runs them again. Paid ones are logged by the transaction that charges.
  let commandLog: Promise<void> = Promise.resolve();
  host.onQueued((command, seasonId) => {
    commandLog = commandLog
      .then(() => logCommand(db, { seasonId, command }))
      .then(() => {})
      .catch((error: unknown) => log("logging a command failed", { seq: command.seq, error: errorText(error) }));
  });

  // snapshots are written one at a time; a second request while one is being written waits for it
  let writing: Promise<void> = Promise.resolve();
  function snapshot(kind: SnapshotKind): Promise<void> {
    const current = host.world;
    const seasonId = host.seasonId;
    const tick = current.meta.tick;
    const checksum = String(hashWorld(current));
    const contenders = current.contenders.map((k, index) => ({
      index,
      creatureId: k.creatureId,
      speciesId: k.speciesId,
      name: k.name,
      status: k.alive ? ("alive" as const) : ("fallen" as const),
      legacyPoints: k.legacyPoints,
      fellAtTick: k.fellAtTick >= 0 ? k.fellAtTick : null,
      cause: k.cause,
    }));
    // the world is copied here, synchronously, so ticks that run while the write is in flight do not leak into it
    const encoding = encodeWorld(current);
    const job = writing.then(async () => {
      const state = await encoding;
      await saveSnapshot(db, {
        seasonId,
        tick,
        kind,
        state,
        checksum,
        simVersion: SIM_VERSION,
        schemaVersion: current.meta.schemaVersion,
        instanceId,
      });
      await upsertContenders(db, seasonId, contenders);
      if (kind === "periodic") await pruneSnapshots(db, seasonId);
    });
    writing = job.catch((error: unknown) => log("snapshot failed", { kind, error: errorText(error) }));
    return job;
  }

  const show: Show = createShow({
    host,
    server,
    model: env.ANTHROPIC_API_KEY ? anthropicClient({ apiKey: env.ANTHROPIC_API_KEY, model: env.NARRATOR_MODEL }) : null,
    narratorIntervalMs: env.NARRATOR_INTERVAL_SECONDS * 1000,
    directorIntervalMs: env.DIRECTOR_INTERVAL_SECONDS * 1000,
    saveNarration: (n, seasonId) => {
      saveNarration(db, {
        seasonId,
        tick: n.tick,
        kind: "narration",
        source: n.source,
        model: n.model,
        headline: n.headline,
        lines: n.lines,
        cameraFocus: n.cameraFocus,
        accepted: n.accepted,
        inputTokens: n.usage?.inputTokens ?? null,
        outputTokens: n.usage?.outputTokens ?? null,
        cacheReadTokens: n.usage?.cacheReadTokens ?? null,
      }).catch((error: unknown) => log("saving a narration failed", { error: errorText(error) }));
    },
    saveDirector: (r, seasonId) => {
      saveNarration(db, {
        seasonId,
        tick: r.tick,
        kind: r.kind,
        source: r.source,
        model: r.model,
        directorEventId: r.eventId,
        // a vote proposal's three events are kept as its lines
        lines: r.options,
        reason: r.refusal ? `${r.reason ?? ""} [refused: ${r.refusal}]`.trim() : r.reason,
        accepted: r.accepted,
        inputTokens: r.usage?.inputTokens ?? null,
        outputTokens: r.usage?.outputTokens ?? null,
        cacheReadTokens: r.usage?.cacheReadTokens ?? null,
      }).catch((error: unknown) => log("saving a director pick failed", { error: errorText(error) }));
    },
    log,
  });
  economy = createEconomy({ host, server, db, director: () => show.director, snapshot: (kind) => snapshot(kind), log });
  await economy.resume(); // before the replay, so a market the replay decides is known and settled

  /** A change of season is under way (`endOfSeason`); the process is shutting down. Declared before any tick can run. */
  let ending = false;
  let stopping = false;

  // ---------- every tick: the economy hears what happened, and notable events are stored ----------
  // After a restore, events up to the last one stored before the crash are already in the database.
  const alreadyStored = fresh ? null : await lastLoggedEventTick(db, season.id);
  let toStore: SimEvent[] = [];
  host.onTick((events) => {
    economy?.observe(events);
    for (const e of events) {
      if (STORED_EVENTS.has(e.type) && (alreadyStored === null || e.tick > alreadyStored)) toStore.push(e);
      if (e.type === "flood-started") {
        const seasonId = host.seasonId;
        startSeasonFlood(db, seasonId).catch((error: unknown) =>
          log("marking the flood failed", { error: errorText(error) }),
        );
      }
      if (e.type === "season-ended") void endOfSeason(e.winnerContenderIndex);
    }
  });
  function flushEvents(): Promise<unknown> {
    if (toStore.length === 0) return Promise.resolve();
    const batch = toStore;
    const seasonId = host.seasonId;
    toStore = [];
    return logEvents(
      db,
      seasonId,
      batch.map((e) => eventRecord(e)),
    );
  }
  const storeTimer = setInterval(() => {
    flushEvents().catch((error: unknown) => log("storing events failed", { error: errorText(error) }));
  }, 1000);
  storeTimer.unref();

  // ---------- catch up: replay what was logged after the snapshot, then run ----------
  const commands = await economy.prepareReplay(replay.commands);
  const lastTick = commands.reduce((m, c) => Math.max(m, c.applyAtTick), restoredAtTick);
  // A command handed over a few ticks before the snapshot but not yet due is saved in it; only the others go in again.
  const alreadyQueued = new Set(host.world.pendingCommands.map((c) => c.seq));
  for (const command of commands) if (!alreadyQueued.has(command.seq)) host.submit(command);
  if (lastTick > restoredAtTick) {
    log("replaying commands after the snapshot", { commands: commands.length, ticks: lastTick - restoredAtTick });
    host.advance(lastTick - restoredAtTick);
  }
  if (!fresh) {
    // the jungle is about to live again through moments some spectators already watched: no stakes until it is past them
    const holdUntil = Math.max(alreadyStored ?? 0, lastTick, restoredAtTick + UNSAVED_TICKS);
    economy.holdStakesUntil(holdUntil);
    log("stakes held after the restore", { untilTick: holdUntil });
  }
  economy.markets.ensure();
  if (fresh) await snapshot("season-start");

  // the replay above may already have ended the season; if the restored snapshot was taken after the end, its event
  // will not come again, so the change of season is started here
  if (host.world.env.seasonEnded) void endOfSeason(host.world.env.winner);

  // ---------- the season ends: crown the winner, rest a minute, start the next ----------
  async function endOfSeason(winnerIndex: number | null): Promise<void> {
    if (ending) return;
    ending = true;
    const endingSeasonId = host.seasonId;
    // every step is safe to repeat (endSeason is keyed by the season, newSeason picks up a season it already made), so
    // a failure is retried from the top until the next season is running
    await retrying(
      async () => {
        if (host.seasonId !== endingSeasonId) return; // done by an earlier try
        await economy?.idle(); // the season-winner market settles first; endSeason voids whatever is still open
        await snapshot("season-end");
        await flushEvents();
        await endSeason(db, {
          seasonId: endingSeasonId,
          atTick: host.world.meta.tick,
          winnerContenderIndex: winnerIndex,
        });
        log("season ended", { winnerIndex });
        await new Promise((done) => setTimeout(done, BETWEEN_SEASONS_MS));
        await commandLog;
        const next = await newSeason();
        economy?.reset();
        seasonNumber = next.season.number;
        host.replace(next.world, next.season.id);
        economy?.markets.ensure();
        log("season started", { number: next.season.number, seed: next.season.worldSeed });
        // not fatal: a periodic snapshot follows within half a minute, and a restart rebuilds the season from its seed
        await snapshot("season-start").catch(() => {});
      },
      {
        firstDelayMs: 5000,
        stopped: () => stopping,
        onError: (error, attempt) => log("changing seasons failed; retrying", { attempt, error: errorText(error) }),
      },
    );
    ending = false;
  }

  // ---------- the database goes away: pause until the lock is ours again ----------
  lockLost = () => {
    if (stopping) return;
    log("lost the world lock: pausing");
    host.setStatus("paused");
    server.announceSeason();
    const retry = setInterval(async () => {
      const ours = await lock.tryAcquire().catch(() => false);
      if (!ours) return;
      clearInterval(retry);
      // if another instance ran the world meanwhile, its snapshot is newer than ours: start again from it
      const newest = await loadLatestSnapshot(db, host.seasonId).catch(() => null);
      if (newest && newest.tick > host.world.meta.tick) {
        log("another instance moved the world on; restarting to load its snapshot");
        process.exit(1);
      }
      host.setStatus("live");
      server.announceSeason();
      log("world lock regained: live again");
    }, 2000);
  };

  const port = await server.listen(env.PORT);
  host.start();
  const snapshotTimer = setInterval(() => void snapshot("periodic").catch(() => {}), SNAPSHOT_EVERY_MS);
  snapshotTimer.unref();
  log("jungle is live", {
    port,
    season: seasonNumber,
    size: host.world.meta.size,
    creatures: host.world.creatures.length,
    narrator: env.ANTHROPIC_API_KEY ? env.NARRATOR_MODEL : "templates",
    accounts: env.GAME_JWKS_URL ? "on" : "off (everyone is a guest)",
  });

  // ---------- shutdown: stop, save, let go of the lock ----------
  async function shutdown(signal: string): Promise<void> {
    if (stopping) return;
    stopping = true;
    log("stopping", { signal });
    host.setStatus("standby"); // no more ticks and no more spends from here on
    host.stop();
    show.stop();
    economy?.stop();
    clearInterval(snapshotTimer);
    clearInterval(storeTimer);
    try {
      // A spend already past its checks may still commit. Its command is logged for a tick after the last snapshot, so
      // the next instance replays it, provided that instance reads the log after the commit: hence before the lock goes.
      await server.spendsSettled();
      await economy?.idle();
      await commandLog;
      await flushEvents();
      await snapshot("shutdown");
      log("final snapshot saved");
    } catch (error) {
      log("final snapshot failed", { error: errorText(error) });
    }
    await lock.release().catch(() => {});
    await server.close();
    await handle.close();
    process.exit(0);
  }
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}
