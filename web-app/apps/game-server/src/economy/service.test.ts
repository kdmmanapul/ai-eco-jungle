import { randomUUID } from "node:crypto";
import {
  checkLedger,
  connect,
  createSeason,
  type DbHandle,
  getDrop,
  getWallet,
  listMarkets,
  type Season,
} from "@ecofight/db";
import { createTestUser, startTestDatabase, type TestDatabase } from "@ecofight/db/testing";
import { ECONOMY, ITEMS, MESSAGES, PROTOCOL_VERSION, type WalletUpdate } from "@ecofight/shared";
import { createWorld, SIM_VERSION } from "@ecofight/sim";
import { io as connectSocket, type Socket } from "socket.io-client";
import * as msgpackParser from "socket.io-msgpack-parser";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Identity } from "../auth";
import { createGameServer, type GameServer } from "../server";
import { createShow, type Show } from "../show";
import { createWorldHost, type WorldHost } from "../world-host";
import { createEconomy, type Economy } from "./service";

// The economy as a spectator meets it: real sockets, a real game server, a real (throwaway) PostgreSQL.
// The world does not run on the clock here; the test steps it, so every tick is where the test expects it.

const ORIGIN = "http://localhost:3000";
const TILE = 256;
const middle = 30 * TILE + TILE / 2;

let database: TestDatabase;
let handle: DbHandle;
let season: Season;
let host: WorldHost;
let server: GameServer;
let show: Show;
let economy: Economy;
let port = 0;
const names = new Map<string, string>();

beforeAll(async () => {
  database = await startTestDatabase();
  handle = connect(database.url);
  const world = createWorld({ seed: 4, size: 60 });
  season = await createSeason(handle.db, {
    worldSeed: "economy-test",
    lengthTicks: world.meta.seasonTicks,
    floodStartsAtTick: world.meta.floodStartTick,
    simVersion: SIM_VERSION,
  });
  host = createWorldHost({ world, seasonId: season.id });
  // "user:<id>" is that account; anything else is a guest
  const verifyToken = async (token: string): Promise<Identity> =>
    token.startsWith("user:")
      ? { userId: token.slice(5), isGuest: false, name: names.get(token.slice(5)) ?? null }
      : { userId: `guest-${randomUUID()}`, isGuest: true, name: null };
  server = createGameServer(host, {
    webOrigin: ORIGIN,
    verifyToken,
    dropPrices: () => economy.dropPrices(),
    sponsorOf: (id) => economy.sponsorOf(id),
  });
  show = createShow({ host, server, model: null, narratorIntervalMs: 600_000, directorIntervalMs: 600_000 });
  economy = createEconomy({
    host,
    server,
    db: handle.db,
    director: () => show.director,
    snapshot: async () => {},
    log: () => {},
  });
  host.onTick((events) => economy.observe(events));
  await economy.resume();
  economy.markets.ensure();
  await economy.idle();
  port = await server.listen(0);
}, 120_000);

afterAll(async () => {
  show?.stop();
  economy?.stop();
  await server?.close();
  await handle?.close();
  await database?.stop();
});

interface Spectator {
  socket: Socket;
  wallets: WalletUpdate[];
  ask(message: string, body: unknown): Promise<Record<string, unknown>>;
  close(): void;
}

async function join(token: string): Promise<Spectator> {
  const socket = connectSocket(`http://127.0.0.1:${port}`, {
    parser: msgpackParser,
    transports: ["websocket"],
    forceNew: true,
    extraHeaders: { origin: ORIGIN },
    auth: { token, protocolVersion: PROTOCOL_VERSION },
  });
  const wallets: WalletUpdate[] = [];
  socket.on(MESSAGES.wallet, (w: WalletUpdate) => wallets.push(w));
  await new Promise<void>((resolve, reject) => {
    socket.on("connect_error", reject);
    // one subscribe per account every two seconds: a quick reconnect waits and asks again, as the browser does
    const subscribe = () =>
      socket.emit(MESSAGES.subscribe, {}, (reply: { ok: boolean; retryAfterMs?: number }) => {
        if (reply.ok) resolve();
        else setTimeout(subscribe, (reply.retryAfterMs ?? 2000) + 50);
      });
    socket.on("connect", subscribe);
  });
  return {
    socket,
    wallets,
    ask: (message, body) => new Promise((resolve) => socket.emit(message, body, resolve)),
    close: () => socket.close(),
  };
}

async function account(name: string): Promise<{ id: string; token: string }> {
  const id = await createTestUser(handle.db, { name });
  names.set(id, name);
  return { id, token: `user:${id}` };
}

const until = async (check: () => boolean | Promise<boolean>, ms = 5000): Promise<void> => {
  const start = Date.now();
  while (!(await check())) {
    if (Date.now() - start > ms) throw new Error("timed out waiting");
    await new Promise((done) => setTimeout(done, 20));
  }
};

/** Steps the world, then waits for the database work its events started. */
async function run(ticks: number): Promise<void> {
  host.advance(ticks);
  await economy.idle();
}

describe("Seeds in the running game", () => {
  it("gives a new account its welcome Seeds once, however often it connects", async () => {
    const { id, token } = await account("Ana");
    const first = await join(token);
    await until(() => first.wallets.length > 0);
    expect(first.wallets[0]).toMatchObject({ balance: ECONOMY.signupBonus, entry: { reason: "signup-bonus" } });
    first.close();
    const again = await join(token);
    await until(() => again.wallets.length > 0);
    expect(again.wallets[0]?.balance).toBe(ECONOMY.signupBonus);
    expect(again.wallets[0]?.entry).toBeUndefined();
    again.close();
    expect((await getWallet(handle.db, id)).balance).toBe(ECONOMY.signupBonus);
  });

  it("refuses a guest's stake", async () => {
    const guest = await join("guest");
    const [market] = await listMarkets(handle.db, { seasonId: season.id, statuses: ["open"] });
    const reply = await guest.ask(MESSAGES.predictionPlace, {
      idempotencyKey: randomUUID(),
      marketId: market?.id,
      optionId: market?.options[0]?.id,
      amount: 50,
    });
    expect(reply).toMatchObject({ ok: false, code: "GUEST_NOT_ALLOWED" });
    guest.close();
  });

  it("charges a stake once, even when it is retried faster than the rate limit allows", async () => {
    const { id, token } = await account("Bo");
    const me = await join(token);
    const [market] = await listMarkets(handle.db, { seasonId: season.id, statuses: ["open"] });
    expect(market).toBeDefined();
    const request = {
      idempotencyKey: randomUUID(),
      marketId: market?.id,
      optionId: market?.options[0]?.id,
      amount: 50,
    };
    const replies = [];
    for (let i = 0; i < 8; i++) replies.push(await me.ask(MESSAGES.predictionPlace, request));
    for (const reply of replies) expect(reply).toMatchObject({ ok: true, balance: ECONOMY.signupBonus - 50 });
    expect(new Set(replies.map((r) => r.stakeId)).size).toBe(1);
    expect((await getWallet(handle.db, id)).balance).toBe(ECONOMY.signupBonus - 50);

    const sameKeyOtherAmount = await me.ask(MESSAGES.predictionPlace, { ...request, amount: 60 });
    expect(sameKeyOtherAmount).toMatchObject({ ok: false, code: "DUPLICATE_REQUEST" });
    me.close();
  });

  it("holds stakes after a restore until the jungle is past what spectators already saw", async () => {
    const { token } = await account("Cy");
    const me = await join(token);
    const [market] = await listMarkets(handle.db, { seasonId: season.id, statuses: ["open"] });
    economy.holdStakesUntil(host.world.meta.tick + 50);
    const held = await me.ask(MESSAGES.predictionPlace, {
      idempotencyKey: randomUUID(),
      marketId: market?.id,
      optionId: market?.options[0]?.id,
      amount: 20,
    });
    expect(held).toMatchObject({ ok: false, code: "UNAVAILABLE" });
    expect(held.retryAfterMs).toBeGreaterThan(0);
    await run(51);
    const open = await me.ask(MESSAGES.predictionPlace, {
      idempotencyKey: randomUUID(),
      marketId: market?.id,
      optionId: market?.options[0]?.id,
      amount: 20,
    });
    expect(open).toMatchObject({ ok: true });
    me.close();
  });

  it("charges a drop before the jungle hears of it, links it to its item, and answers a retry with the first result", async () => {
    const { id, token } = await account("Di");
    const me = await join(token);
    const base = ITEMS["fruit-crate"].price;
    const request = { idempotencyKey: randomUUID(), itemId: "fruit-crate", x: middle, y: middle, maxPrice: base * 3 };
    const reply = await me.ask(MESSAGES.dropPlace, request);
    expect(reply).toMatchObject({ ok: true, price: base, balance: ECONOMY.signupBonus - base });

    await run(10); // the command's tick, and the drop's `drop-incoming` event
    const drop = await getDrop(handle.db, String(reply.dropId));
    expect(drop?.itemEntityId).not.toBeNull();

    const retry = await me.ask(MESSAGES.dropPlace, request);
    expect(retry).toEqual(reply);
    expect((await getWallet(handle.db, id)).balance).toBe(ECONOMY.signupBonus - base);

    // a second drop straight after the first is refused by the spectator's cooldown, with how long to wait
    const tooSoon = await me.ask(MESSAGES.dropPlace, {
      ...request,
      idempotencyKey: randomUUID(),
      itemId: "water-canteen",
      maxPrice: 10_000,
    });
    expect(tooSoon).toMatchObject({ ok: false, code: "RATE_LIMITED" });
    expect(tooSoon.retryAfterMs).toBeGreaterThan(0);
    me.close();
  });

  it("refuses, before charging, a drop aimed where the jungle would not take it", async () => {
    const { id, token } = await account("Ed");
    const me = await join(token);
    await until(() => me.wallets.length > 0); // the welcome Seeds
    const base = ITEMS["first-aid-kit"].price;
    // inside the first tile, but too close to the edge for the jungle
    const reply = await me.ask(MESSAGES.dropPlace, {
      idempotencyKey: randomUUID(),
      itemId: "first-aid-kit",
      x: 10,
      y: middle,
      maxPrice: base * 3,
    });
    expect(reply).toMatchObject({ ok: false, code: "INVALID_TARGET" });
    expect((await getWallet(handle.db, id)).balance).toBe(ECONOMY.signupBonus);
    me.close();
  });

  it("refunds a paid drop the jungle rejects, and leaves it out of a replay", async () => {
    const { id, token } = await account("Flo");
    const me = await join(token);
    const base = ITEMS["first-aid-kit"].price;
    const x = middle + 4 * TILE;
    const reply = await me.ask(MESSAGES.dropPlace, {
      idempotencyKey: randomUUID(),
      itemId: "first-aid-kit",
      x,
      y: middle,
      maxPrice: base * 3,
    });
    expect(reply).toMatchObject({ ok: true });
    const paid = await getDrop(handle.db, String(reply.dropId));
    // Nothing the server accepts is rejected by today's engine, so its rejection is reported here by hand. The command is
    // still queued; this test does not step the world again.
    economy.observe([
      { type: "command-rejected", tick: host.world.meta.tick, seq: paid?.commandSeq ?? -1, reason: "out-of-bounds" },
    ]);
    await economy.idle();
    await until(async () => (await getDrop(handle.db, String(reply.dropId)))?.status === "refunded");
    expect((await getWallet(handle.db, id)).balance).toBe(ECONOMY.signupBonus);
    await until(() => me.wallets.some((w) => w.entry?.reason === "drop-refund"));

    const command = {
      type: "place-drop" as const,
      seq: paid?.commandSeq ?? -1,
      applyAtTick: paid?.placedAtTick ?? 0,
      itemId: "first-aid-kit" as const,
      x,
      y: middle,
    };
    expect(await economy.prepareReplay([command])).toEqual([]);
    me.close();
  });

  it("answers one spend at a time per account, so a flood cannot reach the database", async () => {
    const { id, token } = await account("Gus");
    const me = await join(token);
    const base = ITEMS["water-canteen"].price;
    const ask = (y: number) =>
      me.ask(MESSAGES.dropPlace, {
        idempotencyKey: randomUUID(),
        itemId: "water-canteen",
        x: middle,
        y,
        maxPrice: base * 3,
      });
    const replies = await Promise.all([ask(middle - 6 * TILE), ask(middle - 7 * TILE), ask(middle - 8 * TILE)]);
    expect(replies.filter((r) => r.ok === true).length).toBe(1);
    const busy = replies.filter((r) => r.ok === false);
    expect(busy.length).toBe(2);
    for (const r of busy) expect(r).toMatchObject({ code: "RATE_LIMITED", message: "one spend at a time" });
    expect((await getWallet(handle.db, id)).balance).toBe(ECONOMY.signupBonus - base);
    me.close();
  });

  it("leaves the ledger consistent with every balance", async () => {
    expect(await checkLedger(handle.db)).toEqual([]);
  });
});
