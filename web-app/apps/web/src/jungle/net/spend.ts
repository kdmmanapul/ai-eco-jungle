import {
  type AckError,
  ackError,
  balanceResult,
  claimResult,
  type DirectorEventId,
  dropPlaceRequest,
  dropPlaceResult,
  type ErrorCode,
  type ItemId,
  MESSAGES,
  predictionPlaceRequest,
  predictionPlaceResult,
  sponsorSetRequest,
  voteCastRequest,
  WORLD,
} from "@ecofight/shared";
import type { z } from "zod";
import type { JungleConnection } from "./connection";
import { plainName } from "./feed-text";
import type { PendingSpend, SpendKind, WorldStore } from "./world-store";

// Everything that spends Seeds (realtime-protocol.md, sections 2, 5 and 7). Each confirmed action gets one idempotency key,
// made here, and every retry of it carries the same key, so the server can never charge it twice. While a request waits
// for its answer it shows as pending; the balance itself only ever changes from `wallet:update`. On an error code the
// pending entry goes away (which restores what the panel showed before) and the reason is shown in plain words.
//
// A request is never abandoned while the page is open: until it is answered it stays pending and is sent again, with the
// same key, and no new spend of the same kind can start. An answer that may only mean "the server is busy" (rate limited,
// unavailable, an internal error) is retried the same way. An error that comes back on a retry is reported as an
// unknown outcome, because the first send may have gone through without its answer reaching this page.

/** How long to wait for an acknowledgement before sending the same request again. */
const ACK_WAIT_MS = 5000;
/** After this long without a final answer the spectator is told it is still being sent. */
const SLOW_NOTICE_MS = 30_000;
/** How long the pending entry waits for the `wallet:update` that follows a successful spend. */
const WALLET_WAIT_MS = 4000;
/** Answers that say nothing about the spend itself: send the same request again. */
const RETRY_CODES: ReadonlySet<ErrorCode> = new Set(["RATE_LIMITED", "UNAVAILABLE", "INTERNAL"]);

/** What each error code means to a spectator. Wording rule: predict, stake, pool, share, Seeds. */
export function reasonText(code: ErrorCode, retryAfterMs?: number): string {
  switch (code) {
    case "INVALID_PAYLOAD":
      return "The jungle could not read that request. Nothing was charged.";
    case "GUEST_NOT_ALLOWED":
      return "Create an account to use Seeds.";
    case "RATE_LIMITED":
      return retryAfterMs
        ? `Too quick. Try again in ${Math.max(1, Math.ceil(retryAfterMs / 1000))} seconds.`
        : "Too quick. Try again in a moment.";
    case "UNAVAILABLE":
      return "The jungle is not taking Seeds right now. Nothing was charged; try again shortly.";
    case "SEASON_NOT_RUNNING":
      return "The season is between rounds. Nothing was charged.";
    case "INSUFFICIENT_SEEDS":
      return "You do not have enough Seeds for that.";
    case "DUPLICATE_REQUEST":
      return "That request was already sent with different details.";
    case "PRICE_CHANGED":
      return "The price went up before it arrived. Nothing was charged; check the new price.";
    case "INVALID_TARGET":
      return "That cannot be the target. Pick another spot or creature.";
    case "REGION_COOLDOWN":
      return "That item was just dropped in this region. Try again in half a minute.";
    case "ITEM_LIMIT_REACHED":
      return "That item has reached its limit for today.";
    case "DROP_TOO_LATE":
      return "The jungle moved on before your payment went through. Your Seeds are back; drop again.";
    case "MARKET_NOT_OPEN":
      return "This prediction is no longer open.";
    case "STAKE_OUT_OF_RANGE":
      return "Stakes run from 10 to 1,000 Seeds in each prediction.";
    case "OPTION_CONFLICT":
      return "You already have a stake on another option of this prediction.";
    case "VOTE_CLOSED":
      return "The vote has closed, or you have already voted.";
    case "NOT_FOUND":
      return "That is no longer there.";
    case "INTERNAL":
      return "Something went wrong on our side. Try again.";
    default: {
      const unknown: never = code;
      return unknown;
    }
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Final<T> =
  | { kind: "done"; value: T | null }
  | { kind: "refused"; error: AckError; afterRetry: boolean }
  | { kind: "unreadable" };

/**
 * Sends until there is a final answer: the same payload (and so the same key) every time. `slow` is called once if that
 * takes long. Only a closed page stops it.
 */
async function sendUntilSettled<T>(
  connection: JungleConnection,
  message: string,
  payload: unknown,
  success: z.ZodType<T>,
  slow: () => void,
): Promise<Final<T>> {
  const began = performance.now();
  let told = false;
  for (let attempt = 0; ; attempt++) {
    const started = performance.now();
    const result = await connection.request(message, payload, ACK_WAIT_MS);
    let wait = ACK_WAIT_MS - (performance.now() - started);
    if (result.kind === "reply") {
      const ok = success.safeParse(result.reply);
      if (ok.success) return { kind: "done", value: ok.data };
      const failed = ackError.safeParse(result.reply);
      if (failed.success) {
        if (!RETRY_CODES.has(failed.data.code) || (failed.data.code === "RATE_LIMITED" && attempt === 0))
          return { kind: "refused", error: failed.data, afterRetry: attempt > 0 };
        wait = Math.max(ACK_WAIT_MS, failed.data.retryAfterMs ?? 0);
      } else if (typeof result.reply === "object" && result.reply !== null && "ok" in result.reply) {
        // an answer that says it worked, in a shape this build does not know: it worked
        if (result.reply.ok === true) return { kind: "done", value: null };
        return { kind: "unreadable" };
      } else return { kind: "unreadable" };
    }
    if (!told && performance.now() - began > SLOW_NOTICE_MS) {
      told = true;
      slow();
    }
    if (wait > 0) await sleep(wait);
  }
}

export class Spender {
  constructor(
    private readonly store: WorldStore,
    private readonly connection: JungleConnection,
  ) {}

  private async run<T>(
    kind: SpendKind,
    pending: PendingSpend,
    message: string,
    payload: unknown,
    success: z.ZodType<T>,
    done: (value: T | null) => string,
    walletFollows = true,
  ): Promise<boolean> {
    this.store.addPending(pending);
    try {
      const final = await sendUntilSettled(this.connection, message, payload, success, () =>
        this.store.notify(
          kind,
          "Still waiting for the jungle to answer. It is being sent again as the same request, so it cannot be charged twice.",
          "bad",
        ),
      );
      switch (final.kind) {
        case "done":
          this.store.notify(kind, done(final.value), "good");
          // keep showing it as pending until the balance that includes it arrives
          if (walletFollows) await this.store.nextWallet(WALLET_WAIT_MS);
          return true;
        case "refused":
          this.store.notify(
            kind,
            final.afterRetry
              ? `${reasonText(final.error.code, final.error.retryAfterMs)} It was sent more than once, so check your Seeds: the first try may have gone through.`
              : reasonText(final.error.code, final.error.retryAfterMs),
            "bad",
          );
          return false;
        case "unreadable":
          this.store.notify(kind, "The jungle sent an answer this page cannot read. Check your Seeds.", "bad");
          return false;
        default: {
          const unknown: never = final;
          return unknown;
        }
      }
    } finally {
      this.store.removePending(pending.key);
    }
  }

  /** Drops an item at a point (in tiles). `price` is the price the spectator was shown: the server charges no more. */
  drop(itemId: ItemId, x: number, y: number, price: number): Promise<boolean> {
    const payload = dropPlaceRequest.parse({
      idempotencyKey: crypto.randomUUID(),
      itemId,
      x: Math.max(0, Math.round(x * WORLD.unitsPerTile)),
      y: Math.max(0, Math.round(y * WORLD.unitsPerTile)),
      maxPrice: price,
    });
    return this.run(
      "drop",
      { key: payload.idempotencyKey, kind: "drop", amount: price, itemId, x, y },
      MESSAGES.dropPlace,
      payload,
      dropPlaceResult,
      (r) => `The ${plainName(itemId)} is on its way down (${r?.price ?? price} Seeds).`,
    );
  }

  stake(marketId: string, optionId: string, amount: number): Promise<boolean> {
    const payload = predictionPlaceRequest.parse({ idempotencyKey: crypto.randomUUID(), marketId, optionId, amount });
    return this.run(
      "stake",
      { key: payload.idempotencyKey, kind: "stake", amount, marketId, optionId },
      MESSAGES.predictionPlace,
      payload,
      predictionPlaceResult,
      () => `Staked ${amount} Seeds. The pool is updated.`,
    );
  }

  vote(voteId: string, eventId: DirectorEventId, boostSeeds: number): Promise<boolean> {
    const payload = voteCastRequest.parse({
      idempotencyKey: crypto.randomUUID(),
      voteId,
      eventId,
      ...(boostSeeds > 0 ? { boostSeeds } : {}),
    });
    return this.run(
      "vote",
      { key: payload.idempotencyKey, kind: "vote", amount: boostSeeds, voteId, eventId },
      MESSAGES.voteCast,
      payload,
      balanceResult,
      () => (boostSeeds > 0 ? `Vote cast, boosted with ${boostSeeds} Seeds.` : "Vote cast."),
      // a free ballot moves no Seeds, so no wallet update follows it
      boostSeeds > 0,
    );
  }

  /** Sponsors a creature, or ends the sponsorship with null. Sponsoring is free. */
  sponsor(creatureId: number | null): Promise<boolean> {
    const payload = sponsorSetRequest.parse({ idempotencyKey: crypto.randomUUID(), creatureId });
    return this.run(
      "sponsor",
      { key: payload.idempotencyKey, kind: "sponsor", amount: 0, creatureId },
      MESSAGES.sponsorSet,
      payload,
      balanceResult,
      () => (creatureId === null ? "Sponsorship ended." : "You are its sponsor now. Your name shows on its panel."),
    );
  }

  /**
   * Takes today's daily claim (HTTP on the game server, with the game token). It is not retried by itself: the server
   * pays a claim once a day, so trying again is safe and is left to the spectator.
   */
  async claim(amount: number): Promise<boolean> {
    const key = crypto.randomUUID();
    this.store.addPending({ key, kind: "claim", amount: -amount });
    try {
      let reply: unknown;
      try {
        const token = await this.connection.token();
        const response = await fetch(new URL("/wallet/claim", this.connection.url), {
          method: "POST",
          headers: { authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(10_000),
        });
        reply = await response.json();
      } catch {
        this.store.notify("claim", "The jungle did not answer. Check your Seeds, then try again.", "bad");
        return false;
      }
      const claimed = claimResult.safeParse(reply);
      if (claimed.success) {
        this.store.notify(
          "claim",
          `Claimed ${claimed.data.amount} Seeds. Day ${claimed.data.streakDay} of your streak.`,
          "good",
        );
        await this.store.nextWallet(WALLET_WAIT_MS);
        return true;
      }
      const failed = ackError.safeParse(reply);
      this.store.notify(
        "claim",
        failed.success ? reasonText(failed.data.code, failed.data.retryAfterMs) : "The claim did not go through.",
        "bad",
      );
      return false;
    } finally {
      this.store.removePending(key);
    }
  }
}
