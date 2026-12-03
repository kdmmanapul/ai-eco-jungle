import {
  attachDropEntity,
  castVote,
  claimDaily,
  closeVote,
  countDropPurchasesSince,
  type Db,
  DbError,
  decideMarket,
  endSponsorshipsFor,
  findBallotByClientKey,
  findDropByClientKey,
  findDropByCommandSeq,
  findStakeByClientKey,
  getActiveSponsorship,
  getMarket,
  getOpenVote,
  getWallet,
  grantSignupBonus,
  grantWatchDrip,
  type LedgerEntry,
  listActiveSponsorships,
  listMarkets,
  listUserStakes,
  listVoteDays,
  lockMarket,
  type MarketView,
  markDrop,
  openMarket,
  openVote,
  placeDrop,
  placeStake,
  RateLimitedError,
  RegionCooldownError,
  refundDrop,
  setSponsorship,
  settleMarket,
  type VoteView,
  voidMarket,
} from "@ecofight/db";
import {
  type Command,
  type DirectorEventId,
  DROPS,
  dropPlaceRequest,
  dropPrice,
  ECONOMY,
  type ErrorCode,
  ITEM_IDS,
  ITEMS,
  MESSAGES,
  type OwnStake,
  PICKABLE_EVENT_IDS,
  type PickableEventId,
  predictionPlaceRequest,
  RATE_LIMITS,
  type SimEvent,
  SPONSOR,
  sponsorSetRequest,
  TIME,
  voteCastRequest,
  type WalletUpdate,
} from "@ecofight/shared";
import { findCreature } from "../narrator/digest";
import type { Director } from "../narrator/director";
import { retrying } from "../retrying";
import { type GameServer, RequestError } from "../server";
import type { WorldHost } from "../world-host";
import { checkDropTarget, dayStartTick } from "./drop-rules";
import { createMarketManager, type MarketManager, type MarketRow, marketKey } from "./markets";
import { marketMessage, voteMessage } from "./messages";
import { createVoteManager, type VoteManager, type VoteRow } from "./votes";
import { watchClock } from "./watch-time";

// Seeds in the running game (documentation/product/economy.md; documentation/claude/rules/economy.md).
// The transport checks every request first (schema, account, rate limit, live status) and, for spends, asks the
// `replay` hook whether the request's key was already used, so a retry always gets its first answer.
// This file decides what a request is worth and calls the database, whose transactions make each spend
// all-or-nothing and safe to repeat. A command reaches the simulation only after the transaction that paid for it
// has committed, and only if it can still be applied at the tick it was logged for.

export interface EconomyOptions {
  host: WorldHost;
  server: GameServer;
  db: Db;
  director(): Director;
  /** Saves a snapshot of the world now; awaited before any market pays out. */
  snapshot(kind: "pre-settlement"): Promise<void>;
  log(message: string, details: Record<string, unknown>): void;
}

export interface Economy {
  readonly markets: MarketManager;
  readonly votes: VoteManager;
  /** Feeds a tick's events to the economy. Never waits: database work is queued. */
  observe(events: readonly SimEvent[]): void;
  /** What each item costs now, in the order of ITEM_IDS. */
  dropPrices(): number[];
  /** The display name of a creature's first sponsor, if it has one. */
  sponsorOf(creatureId: number): string | null;
  /** Loads what was already true when the server started: open markets, the open vote, live sponsorships, recent prices. */
  resume(): Promise<void>;
  /**
   * The commands logged after a restored snapshot, made ready to replay: drops that were refunded (paid too late, or
   * refused by the world) are left out, and the others are matched to their rows again when the jungle reports them.
   */
  prepareReplay(commands: readonly Command[]): Promise<Command[]>;
  /**
   * Refuses stakes until the world has passed this tick. After a restore the jungle lives again through moments
   * spectators already watched, so anyone who saw them would know how a market ends.
   */
  holdStakesUntil(tick: number): void;
  /** Drops the state of a season that has ended; call before the new one starts. */
  reset(): void;
  /** Resolves when queued database work has finished (tests, shutdown). */
  idle(): Promise<void>;
  stop(): void;
}

/** A paid drop is applied this many ticks after it is judged, leaving time for the transaction that charges for it. */
const DROP_MARGIN_TICKS = 5;
const MS_PER_TICK = 1000 / TIME.ticksPerSecond;
/** Purchases in this window set an item's price (canon section 5: ten real minutes). */
const DEMAND_WINDOW_MS = DROPS.demandWindowTicks * MS_PER_TICK;
/** How often the watch reward looks at who is active. */
const DRIP_CHECK_MS = 60_000;

/** The database's reasons for refusing, as the protocol names them. Anything else is a bug and becomes INTERNAL. */
const DB_TO_PROTOCOL: Partial<Record<string, ErrorCode>> = {
  INSUFFICIENT_SEEDS: "INSUFFICIENT_SEEDS",
  DUPLICATE_REQUEST: "DUPLICATE_REQUEST",
  GUEST_NOT_ALLOWED: "GUEST_NOT_ALLOWED",
  MARKET_NOT_OPEN: "MARKET_NOT_OPEN",
  STAKE_OUT_OF_RANGE: "STAKE_OUT_OF_RANGE",
  OPTION_CONFLICT: "OPTION_CONFLICT",
  VOTE_CLOSED: "VOTE_CLOSED",
  NOT_FOUND: "NOT_FOUND",
  INVALID_INPUT: "INVALID_PAYLOAD",
  SEASON_NOT_RUNNING: "SEASON_NOT_RUNNING",
  PRICE_CHANGED: "PRICE_CHANGED",
  REGION_COOLDOWN: "REGION_COOLDOWN",
  ITEM_LIMIT_REACHED: "ITEM_LIMIT_REACHED",
  RATE_LIMITED: "RATE_LIMITED",
};

/** Runs a database call and turns its typed refusals into the protocol's. */
async function guard<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof DbError) {
      const code = DB_TO_PROTOCOL[error.code];
      const retryAfterMs =
        error instanceof RateLimitedError || error instanceof RegionCooldownError
          ? Math.ceil(error.retryAfterTicks * MS_PER_TICK)
          : undefined;
      if (code) throw new RequestError(code, error.message, retryAfterMs);
    }
    throw error;
  }
}

const isPickable = (id: DirectorEventId): id is PickableEventId =>
  (PICKABLE_EVENT_IDS as readonly DirectorEventId[]).includes(id);

function toMarketRow(view: MarketView): MarketRow {
  return {
    id: view.id,
    kind: view.kind,
    status: view.status,
    subject: view.subject,
    opensAtTick: view.opensAtTick,
    locksAtTick: view.locksAtTick,
    options: view.options.map((o) => ({ id: o.id, key: o.key, label: o.label, poolSeeds: o.poolTotal })),
    poolSeeds: view.poolTotal,
    winningOptionId: view.winningOptionId,
    cutSeeds: view.cutAmount,
    decision: view.decidedAtTick === null ? null : { winningKey: view.decidedOptionKey, atTick: view.decidedAtTick },
  };
}

function toVoteRow(view: VoteView): VoteRow {
  return {
    id: view.id,
    inGameDay: view.inGameDay,
    status: view.status,
    // the database refuses to open a vote on anything but pickable events; the filter only narrows the type
    options: view.options.flatMap((o) => (isPickable(o.eventId) ? [{ eventId: o.eventId, tally: o.tally }] : [])),
    closesAtTick: view.closesAtTick,
    winnerEventId: view.winnerEventId !== null && isPickable(view.winnerEventId) ? view.winnerEventId : null,
  };
}

const entryOf = (entry: LedgerEntry) => ({
  id: entry.id,
  amount: entry.amount,
  reason: entry.reason,
  refId: entry.refId,
});

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function createEconomy(options: EconomyOptions): Economy {
  const { host, server, db, log } = options;
  const seasonId = () => host.seasonId;

  /** Database work that follows a tick happens one job at a time, in order; a failed job is logged and does not stop the next. */
  let jobs: Promise<void> = Promise.resolve();
  const enqueue = (what: string, job: () => Promise<unknown>): void => {
    jobs = jobs
      .then(job)
      .then(() => {})
      .catch((error: unknown) => log(`economy job failed: ${what}`, { error: errorText(error) }));
  };

  // ---------- wallets ----------
  async function walletMessage(
    userId: string,
    extra: Partial<WalletUpdate> = {},
    withStakes = false,
  ): Promise<WalletUpdate> {
    const wallet = await getWallet(db, userId);
    const message: WalletUpdate = { balance: wallet.balance, daily: wallet.daily, ...extra };
    if (withStakes) {
      const stakes = await listUserStakes(db, { userId, seasonId: seasonId(), unsettledOnly: true });
      message.stakes = stakes.map(
        (s): OwnStake => ({
          stakeId: s.id,
          marketId: s.marketId,
          optionId: s.optionId,
          amount: s.amount,
          status: s.status,
          awardedAmount: s.awardedAmount,
        }),
      );
    }
    return message;
  }
  /** Tells every socket of one spectator their balance after a change. A failure is logged; the next update corrects it. */
  function sendWallet(userId: string, extra: Partial<WalletUpdate> = {}, withStakes = false): void {
    walletMessage(userId, extra, withStakes)
      .then((message) => server.toUser(userId, MESSAGES.wallet, message))
      .catch((error: unknown) => log("wallet update failed", { error: errorText(error) }));
  }

  // ---------- markets ----------
  const markets = createMarketManager({
    world: () => host.world,
    store: {
      async open(m) {
        const { market } = await openMarket(db, {
          seasonId: seasonId(),
          kind: m.kind,
          key: marketKey(m),
          subject: m.subject,
          opensAtTick: m.opensAtTick,
          locksAtTick: m.locksAtTick,
          options: m.options,
        });
        return toMarketRow(market);
      },
      async lock(marketId) {
        const { market } = await lockMarket(db, marketId);
        return toMarketRow(market);
      },
      async decide(marketId, winningKey, tick) {
        const { decision } = await decideMarket(db, { marketId, winningOptionKey: winningKey, atTick: tick });
        return { winningKey: decision.winningOptionKey, atTick: decision.atTick };
      },
      async settle(marketId, winningKey, tick) {
        const result = await settleMarket(db, { marketId, winningOptionKey: winningKey, atTick: tick });
        for (const credit of result.credits) sendWallet(credit.userId, { entry: entryOf(credit.entry) }, true);
        if (!result.repeat) log("market closed", { marketId, outcome: result.outcome, cut: result.cut });
        return toMarketRow(result.market);
      },
      async cancel(marketId, tick) {
        const result = await voidMarket(db, { marketId, reason: "undecidable", atTick: tick });
        for (const credit of result.credits) sendWallet(credit.userId, { entry: entryOf(credit.entry) }, true);
        return toMarketRow(result.market);
      },
    },
    beforeSettle: () => options.snapshot("pre-settlement"),
    changed: (row) => server.broadcast(MESSAGES.market, marketMessage(row, seasonId())),
    log,
  });

  /** Pools change with every stake; spectators are told at most once a second per market. */
  const refreshing = new Set<string>();
  function refreshMarket(marketId: string): void {
    if (refreshing.has(marketId)) return;
    refreshing.add(marketId);
    const timer = setTimeout(() => {
      refreshing.delete(marketId);
      getMarket(db, marketId)
        .then((view) => {
          if (!view) return;
          const row = toMarketRow(view);
          markets.update(row);
          server.broadcast(MESSAGES.market, marketMessage(row, seasonId()));
        })
        .catch((error: unknown) => log("market refresh failed", { error: errorText(error) }));
    }, 1000);
    timer.unref();
  }

  let stakesHeldUntil = -1;
  server.handle(
    MESSAGES.predictionPlace,
    predictionPlaceRequest,
    {
      limit: RATE_LIMITS.predictionPlace,
      account: true,
      async replay(request, who) {
        const earlier = await findStakeByClientKey(db, who.userId, request.idempotencyKey);
        if (!earlier) return null;
        const { stake } = earlier;
        if (
          stake.marketId !== request.marketId ||
          stake.optionId !== request.optionId ||
          stake.amount !== request.amount
        )
          throw new RequestError("DUPLICATE_REQUEST", "that key was used for another stake");
        return {
          stakeId: stake.id,
          balance: earlier.balance,
          optionPoolSeeds: earlier.optionPoolTotal,
          marketPoolSeeds: earlier.marketPoolTotal,
        };
      },
    },
    async (request, who) => {
      const tick = host.world.meta.tick;
      if (tick <= stakesHeldUntil)
        throw new RequestError(
          "UNAVAILABLE",
          "the jungle is catching up after a restart; predictions reopen in a moment",
          Math.ceil((stakesHeldUntil - tick + 1) * MS_PER_TICK),
        );
      const result = await guard(() =>
        placeStake(db, {
          userId: who.userId,
          marketId: request.marketId,
          optionId: request.optionId,
          amount: request.amount,
          clientKey: request.idempotencyKey,
          atTick: tick,
        }),
      );
      if (!result.repeat) {
        refreshMarket(request.marketId);
        sendWallet(who.userId, { entry: entryOf(result.entry) }, true);
      }
      return {
        stakeId: result.stake.id,
        balance: result.balance,
        optionPoolSeeds: result.optionPoolTotal,
        marketPoolSeeds: result.marketPoolTotal,
      };
    },
  );

  // ---------- drops ----------
  /** Purchases per item in the last ten real minutes, refreshed after each drop and every half minute as old ones age out. */
  let recent: number[] = ITEM_IDS.map(() => 0);
  const priceOf = (index: number): number => {
    const itemId = ITEM_IDS[index];
    return itemId === undefined ? 0 : dropPrice(ITEMS[itemId].price, recent[index] ?? 0);
  };
  async function refreshPrices(): Promise<void> {
    const since = new Date(Date.now() - DEMAND_WINDOW_MS);
    const season = seasonId();
    recent = await Promise.all(
      ITEM_IDS.map((itemId) => countDropPurchasesSince(db, { seasonId: season, itemId, since })),
    );
    server.announceSeason();
  }
  const priceTimer = setInterval(() => {
    if (host.status === "live") refreshPrices().catch(() => {});
  }, 30_000);
  priceTimer.unref();
  /** After a refusal because the price rose: one refresh a second at most, however many refusals arrive. */
  let refreshDue = false;
  function refreshPricesSoon(): void {
    if (refreshDue) return;
    refreshDue = true;
    setTimeout(() => {
      refreshPrices()
        .catch(() => {})
        .finally(() => {
          refreshDue = false;
        });
    }, 1000).unref();
  }

  /** A drop waiting for the simulation to report its entity: "tick:x:y:item" -> drop id. */
  const awaitingEntity = new Map<string, string>();
  const entityKey = (tick: number, x: number, y: number, itemId: string) => `${tick}:${x}:${y}:${itemId}`;
  const TOO_LATE = "the jungle moved on before the payment went through; the Seeds are back";
  /** Drops paid too late whose refund has not gone through yet, and the retries doing it. */
  const owedRefund = new Set<string>();
  const lateRefunds = new Set<Promise<void>>();

  server.handle(
    MESSAGES.dropPlace,
    dropPlaceRequest,
    {
      limit: RATE_LIMITS.dropPlace,
      account: true,
      async replay(request, who) {
        const earlier = await findDropByClientKey(db, who.userId, request.idempotencyKey);
        if (!earlier) return null;
        const { drop } = earlier;
        if (drop.itemId !== request.itemId || drop.x !== request.x || drop.y !== request.y)
          throw new RequestError("DUPLICATE_REQUEST", "that key was used for another drop");
        if (drop.status === "refunded" || owedRefund.has(drop.id)) throw new RequestError("DROP_TOO_LATE", TOO_LATE);
        return { dropId: drop.id, price: drop.price, balance: earlier.balance };
      },
    },
    async (request, who) => {
      const world = host.world;
      const season = host.seasonId;
      const target = checkDropTarget(world, request);
      if (!target.ok) throw new RequestError(target.code, target.message);
      const tick = world.meta.tick;
      const index = ITEM_IDS.indexOf(request.itemId);
      const stamped = host.stamp(
        { type: "place-drop", itemId: request.itemId, x: request.x, y: request.y },
        DROP_MARGIN_TICKS,
      );
      if (stamped.type !== "place-drop") throw new Error("stamped the wrong kind of command");
      let result: Awaited<ReturnType<typeof placeDrop>>;
      try {
        result = await guard(() =>
          placeDrop(db, {
            seasonId: season,
            userId: who.userId,
            clientKey: request.idempotencyKey,
            regionId: target.regionId,
            // the preview; with `rules` the database counts demand again inside the transaction and charges that
            price: priceOf(index),
            command: stamped,
            rules: {
              atTick: tick,
              dayStartTick: dayStartTick(tick),
              demandSince: new Date(Date.now() - DEMAND_WINDOW_MS),
              maxPrice: request.maxPrice,
            },
          }),
        );
      } catch (error) {
        // the price rose: show spectators the new one
        if (error instanceof RequestError && error.code === "PRICE_CHANGED") refreshPricesSoon();
        throw error;
      }
      if (result.repeat) return { dropId: result.drop.id, price: result.drop.price, balance: result.balance };

      const { command } = result;
      if (host.seasonId !== season || host.world.meta.tick >= command.applyAtTick) {
        // Paid, but the tick it was logged for has passed (or the season is over). Applying it now would put it in the
        // jungle at a different tick than a replay would, so it never enters the world and the Seeds go back. The refund
        // is keyed, so it is retried until it goes through; until then a retry of the request hears the same answer.
        const dropId = result.drop.id;
        owedRefund.add(dropId);
        const refunding = retrying(
          () => refundDrop(db, { dropId, atTick: command.applyAtTick, commandSeq: command.seq }),
          {
            onError: (error, attempt) =>
              log("refunding a late drop failed", { dropId, attempt, error: errorText(error) }),
          },
        ).then((refund) => {
          owedRefund.delete(dropId);
          if (refund) sendWallet(who.userId, { entry: entryOf(refund.entry) });
        });
        lateRefunds.add(refunding);
        void refunding.finally(() => lateRefunds.delete(refunding));
        log("drop paid too late for its tick: refunding", { dropId, applyAtTick: command.applyAtTick });
        throw new RequestError("DROP_TOO_LATE", TOO_LATE);
      }
      awaitingEntity.set(entityKey(command.applyAtTick, command.x, command.y, command.itemId), result.drop.id);
      host.submit(command); // paid for and logged: now the jungle hears of it
      recent[index] = (recent[index] ?? 0) + 1;
      server.announceSeason();
      sendWallet(who.userId, { entry: entryOf(result.entry) });
      return { dropId: result.drop.id, price: result.drop.price, balance: result.balance };
    },
  );

  // ---------- the daily vote ----------
  const votes = createVoteManager({
    world: () => host.world,
    store: {
      async open(v) {
        const { vote } = await openVote(db, { seasonId: seasonId(), ...v });
        return toVoteRow(vote);
      },
      async close(voteId, winner) {
        const { vote } = await closeVote(db, voteId, winner);
        return toVoteRow(vote);
      },
    },
    propose: () => options.director().proposeVote(),
    start: (eventId) => options.director().request(eventId),
    changed: (row) => server.broadcast(MESSAGES.vote, voteMessage(row)),
    log,
  });

  server.handle(
    MESSAGES.voteCast,
    voteCastRequest,
    {
      limit: RATE_LIMITS.voteCast,
      account: true,
      async replay(request, who) {
        const earlier = await findBallotByClientKey(db, who.userId, request.idempotencyKey);
        if (!earlier) return null;
        const { ballot } = earlier;
        if (
          ballot.voteId !== request.voteId ||
          ballot.eventId !== request.eventId ||
          ballot.boostSeeds !== (request.boostSeeds ?? 0)
        )
          throw new RequestError("DUPLICATE_REQUEST", "that key was used for another ballot");
        return { balance: earlier.balance };
      },
    },
    async (request, who) => {
      const open = votes.current();
      if (!open || open.id !== request.voteId || open.status !== "open")
        throw new RequestError("VOTE_CLOSED", "that vote is not open");
      const eventId = request.eventId;
      if (!isPickable(eventId) || !open.options.some((o) => o.eventId === eventId))
        throw new RequestError("INVALID_PAYLOAD", "not one of today's options");
      const result = await guard(() =>
        castVote(db, {
          voteId: request.voteId,
          userId: who.userId,
          eventId,
          boostSeeds: request.boostSeeds ?? 0,
          clientKey: request.idempotencyKey,
          atTick: host.world.meta.tick,
        }),
      );
      if (!result.repeat) {
        votes.counted(request.voteId, eventId, result.weight);
        if (result.entry) sendWallet(who.userId, { entry: entryOf(result.entry) });
      }
      return { balance: result.balance };
    },
  );

  // ---------- sponsoring ----------
  /** creature id -> its sponsors (user id -> display name), oldest first. Names are untrusted text. */
  const sponsors = new Map<number, Map<string, string>>();
  const addSponsor = (creatureId: number, userId: string, name: string): void => {
    const names = sponsors.get(creatureId) ?? new Map<string, string>();
    names.set(userId, name);
    sponsors.set(creatureId, names);
  };
  /** Takes one sponsor off a creature; returns true when it has none left. */
  const removeSponsor = (creatureId: number, userId: string): boolean => {
    const names = sponsors.get(creatureId);
    names?.delete(userId);
    if (names && names.size > 0) return false;
    sponsors.delete(creatureId);
    return true;
  };

  server.handle(
    MESSAGES.sponsorSet,
    sponsorSetRequest,
    { limit: RATE_LIMITS.sponsorSet, account: true },
    async (request, who) => {
      if (request.creatureId !== null) {
        const creature = findCreature(host.world, request.creatureId);
        const isColony = creature === undefined && host.world.colonies.some((c) => c.id === request.creatureId);
        if (!creature || isColony) throw new RequestError("INVALID_TARGET", "only a living animal can be sponsored");
      }
      const name =
        (who.name ?? "A spectator")
          .replace(/[^\p{L}\p{N} ]/gu, "")
          .trim()
          .slice(0, SPONSOR.nameMaxLength) || "A spectator";
      const result = await guard(() =>
        setSponsorship(db, {
          seasonId: seasonId(),
          userId: who.userId,
          creatureId: request.creatureId,
          displayName: name,
        }),
      );
      if (result.ended !== null) {
        const endedId = result.ended.creatureId;
        if (removeSponsor(endedId, who.userId) && findCreature(host.world, endedId))
          host.queue({ type: "set-contender-sponsor-flag", creatureId: endedId, sponsored: false });
      }
      if (request.creatureId !== null && result.changed) {
        addSponsor(request.creatureId, who.userId, name);
        host.queue({ type: "set-contender-sponsor-flag", creatureId: request.creatureId, sponsored: true });
      }
      sendWallet(who.userId, { sponsoredCreatureId: request.creatureId });
      return { balance: (await getWallet(db, who.userId)).balance };
    },
  );

  // ---------- the daily claim (HTTP) and the watch-time drip ----------
  server.app.post("/wallet/claim", async (request, reply) => {
    const fail = (status: number, code: ErrorCode, message: string) =>
      reply.code(status).send({ ok: false, code, message });
    reply.header("access-control-allow-origin", server.webOrigin).header("vary", "origin");
    if (request.headers.origin !== server.webOrigin) return fail(403, "INVALID_PAYLOAD", "origin not allowed");
    const who = await server.whoIs(request.headers.authorization);
    if (!who) return fail(401, "INVALID_PAYLOAD", "a game token is needed");
    if (who.isGuest) return fail(403, "GUEST_NOT_ALLOWED", "an account is needed for this");
    if (server.limiter.take(`claim:${who.userId}`, { count: 3, perMs: 10_000 }) > 0)
      return fail(429, "RATE_LIMITED", "too many requests");
    try {
      const result = await claimDaily(db, who.userId);
      if (!result.repeat) sendWallet(who.userId, { entry: entryOf(result.entry) });
      return { ok: true, amount: result.amount, balance: result.balance, streakDay: result.streakDay };
    } catch (error) {
      const code = error instanceof DbError ? DB_TO_PROTOCOL[error.code] : undefined;
      if (code) return fail(400, code, errorText(error));
      log("daily claim failed", { error: errorText(error) });
      return fail(500, "INTERNAL", "something went wrong");
    }
  });
  server.app.options("/wallet/claim", async (_request, reply) =>
    reply
      .header("access-control-allow-origin", server.webOrigin)
      .header("access-control-allow-methods", "POST")
      .header("access-control-allow-headers", "authorization, content-type")
      .header("access-control-max-age", "600")
      .code(204)
      .send(),
  );

  /**
   * 5 Seeds per 5 active minutes (canon section 6). Checked every minute. "Active" is a signed-in spectator with a
   * subscribed socket who asked for anything (moved the view, inspected, spent) within the last five minutes; tabs count
   * once per account. The watch clock adds up the time they stay active from check to check and pays once per full
   * five minutes of it, so dropping in briefly earns nothing. The database adds the daily cap.
   */
  const watching = watchClock({
    blockMs: ECONOMY.watchDripEverySeconds * 1000,
    maxGapMs: DRIP_CHECK_MS * 1.5,
    forgetAfterMs: 60 * 60_000,
  });
  const dripTimer = setInterval(() => {
    const now = Date.now();
    const users = new Set<string>();
    if (host.status === "live") {
      for (const socket of server.sockets()) {
        const { identity, subscribed, activeAt } = socket.data;
        if (!identity.isGuest && subscribed && now - activeAt < ECONOMY.watchDripEverySeconds * 1000)
          users.add(identity.userId);
      }
    }
    // while the world is paused nobody is watching it: an empty check breaks everyone's run
    for (const userId of watching.check(now, users)) {
      enqueue(`drip ${userId}`, async () => {
        const result = await grantWatchDrip(db, userId, new Date(now));
        if (result.granted && !result.repeat) sendWallet(userId, { entry: entryOf(result.entry) });
      });
    }
  }, DRIP_CHECK_MS);
  dripTimer.unref();

  // ---------- what a spectator starts with ----------
  server.onSubscribe((socket, who) => {
    for (const row of markets.list()) socket.emit(MESSAGES.market, marketMessage(row, seasonId()));
    const vote = votes.current();
    if (vote) socket.emit(MESSAGES.vote, voteMessage(vote));
    if (who.isGuest) return;
    (async () => {
      const bonus = await grantSignupBonus(db, who.userId); // once per account for ever; a repeat writes nothing
      const sponsorship = await getActiveSponsorship(db, { seasonId: seasonId(), userId: who.userId });
      const message = await walletMessage(
        who.userId,
        {
          sponsoredCreatureId: sponsorship?.creatureId ?? null,
          ...(bonus.repeat ? {} : { entry: entryOf(bonus.entry) }),
        },
        true,
      );
      socket.emit(MESSAGES.wallet, message);
    })().catch((error: unknown) => log("first wallet update failed", { error: errorText(error) }));
  });

  // ---------- what the jungle did ----------
  function observe(events: readonly SimEvent[]): void {
    markets.observe(events);
    votes.observe();
    for (const e of events) {
      switch (e.type) {
        case "drop-incoming": {
          const key = entityKey(e.tick, e.x, e.y, e.itemId);
          const dropId = awaitingEntity.get(key);
          if (dropId) {
            awaitingEntity.delete(key);
            enqueue(`attach drop ${dropId}`, () => attachDropEntity(db, dropId, e.itemEntityId));
          }
          break;
        }
        case "drop-landed": {
          const season = seasonId();
          enqueue("drop landed", () =>
            markDrop(db, { seasonId: season, itemEntityId: e.itemEntityId, status: "landed", atTick: e.tick }),
          );
          break;
        }
        case "drop-claimed": {
          const season = seasonId();
          enqueue("drop claimed", () =>
            markDrop(db, {
              seasonId: season,
              itemEntityId: e.itemEntityId,
              status: "claimed",
              atTick: e.tick,
              claimedByCreatureId: e.creatureId,
            }),
          );
          break;
        }
        case "drop-expired": {
          const season = seasonId();
          enqueue("drop expired", () =>
            markDrop(db, { seasonId: season, itemEntityId: e.itemEntityId, status: "expired", atTick: e.tick }),
          );
          break;
        }
        case "command-rejected": {
          // a paid drop the jungle could not take: the Seeds go back, with a new ledger row
          const season = seasonId();
          enqueue(`command ${e.seq} rejected`, async () => {
            const drop = await findDropByCommandSeq(db, season, e.seq);
            if (!drop) return; // not a drop: a director event or a sponsor flag, which cost nothing
            const refund = await refundDrop(db, { dropId: drop.id, atTick: e.tick, commandSeq: e.seq });
            if (!refund.repeat) sendWallet(drop.userId, { entry: entryOf(refund.entry) });
            log("drop refunded", { dropId: drop.id, reason: e.reason });
          });
          break;
        }
        case "contender-fell":
        case "creature-died": {
          const creatureId = e.creatureId;
          if (!sponsors.has(creatureId)) break;
          sponsors.delete(creatureId);
          const season = seasonId();
          enqueue(`sponsorships of ${creatureId} end`, async () => {
            const ended = await endSponsorshipsFor(db, { seasonId: season, creatureId });
            for (const s of ended) sendWallet(s.userId, { sponsoredCreatureId: null });
          });
          break;
        }
        default:
          break;
      }
    }
  }

  return {
    markets,
    votes,
    observe,
    dropPrices: () => ITEM_IDS.map((_, i) => priceOf(i)),
    sponsorOf: (creatureId) => {
      const names = sponsors.get(creatureId);
      return names ? (names.values().next().value ?? null) : null;
    },
    async resume() {
      const id = seasonId();
      const [all, vote, days, sponsorships] = await Promise.all([
        listMarkets(db, { seasonId: id }),
        getOpenVote(db, id),
        listVoteDays(db, id),
        listActiveSponsorships(db, id),
      ]);
      markets.resume(
        all.filter((m) => m.status === "open" || m.status === "locked").map(toMarketRow),
        all.map((m) => ({ kind: m.kind, opensAtTick: m.opensAtTick, subject: m.subject })),
      );
      votes.resume(vote ? toVoteRow(vote) : null, days);
      for (const s of sponsorships) addSponsor(s.creatureId, s.userId, s.displayName);
      await refreshPrices();
    },
    async prepareReplay(commands) {
      const ready: Command[] = [];
      for (const command of commands) {
        if (command.type !== "place-drop") {
          ready.push(command);
          continue;
        }
        const drop = await findDropByCommandSeq(db, seasonId(), command.seq);
        // a refunded drop never entered the world (and a rejected one changed nothing in it): leave it out
        if (drop?.status === "refunded") continue;
        if (drop && drop.itemEntityId === null)
          awaitingEntity.set(entityKey(command.applyAtTick, command.x, command.y, command.itemId), drop.id);
        ready.push(command);
      }
      return ready;
    },
    holdStakesUntil(tick) {
      stakesHeldUntil = tick;
    },
    reset() {
      markets.reset();
      votes.reset();
      sponsors.clear();
      awaitingEntity.clear();
      stakesHeldUntil = -1;
      recent = ITEM_IDS.map(() => 0);
    },
    async idle() {
      await Promise.all(lateRefunds);
      await jobs;
      await markets.idle();
      await votes.idle();
    },
    stop() {
      clearInterval(priceTimer);
      clearInterval(dripTimer);
    },
  };
}
