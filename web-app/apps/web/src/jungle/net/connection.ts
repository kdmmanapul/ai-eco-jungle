import {
  type CreatureDetail,
  creatureDetail,
  HANDSHAKE_ERRORS,
  type HandshakeAuth,
  type HandshakeError,
  MAX_VIEW_CHUNKS,
  MESSAGES,
  PROTOCOL_VERSION,
  type ViewRequest,
  WORLD,
  type WorldSnapshot,
} from "@ecofight/shared";
import { io } from "socket.io-client";
import * as msgpackParser from "socket.io-msgpack-parser";
import { z } from "zod";
import { fetchGround } from "./ground";
import type { WorldStore } from "./world-store";

// The one place that talks to the game server (documentation/architecture/realtime-protocol.md, sections 1, 2 and 5).
// Reconnecting is the same path as first load: subscribe, say what is on screen, rebuild from what arrives.

/**
 * Supplies the game token for the handshake. It is asked again on every connection attempt, because a token only
 * lives a few minutes. Sign-in plugs in here; until then everyone is a guest.
 */
export type TokenProvider = () => Promise<string>;
export const guestToken: TokenProvider = async () => "guest";

export type InspectResult = { kind: "found"; creature: CreatureDetail } | { kind: "gone" } | { kind: "no-answer" };
/** The acknowledgement of a request, unread; or "no-answer" when none came in time (or the socket was down). */
export type RequestResult = { kind: "reply"; reply: unknown } | { kind: "no-answer" };

export interface JungleConnection {
  /** Tells the server which chunks are on screen. Safe to call often: it only sends when the set changed. */
  setView(chunks: readonly number[], overview: boolean): void;
  /** A creature's full record. "gone" when the server no longer has it; "no-answer" when nothing came back in time. */
  inspect(creatureId: number): Promise<InspectResult>;
  /**
   * Sends one request and waits up to `timeoutMs` for its acknowledgement. Nothing is sent while the socket is known to
   * be down; the caller retries with the same payload. (A request sent just as the connection is lost may still go out on
   * reconnect within its own wait, which is harmless: it carries the same idempotency key.)
   */
  request(message: string, payload: unknown, timeoutMs: number): Promise<RequestResult>;
  /** The game server's HTTP address. */
  readonly url: string;
  /** The token provider this connection uses, for the HTTP requests that need the same identity. */
  readonly token: TokenProvider;
  close(): void;
}

export interface ConnectionOptions {
  /** The game server's address (`NEXT_PUBLIC_GAME_WS_URL`). */
  url: string;
  token?: TokenProvider;
}

const ACK_TIMEOUT_MS = 5000;
const VIEW_EVERY_MS = 250;
const RELOAD_KEY = "ecofight-reloaded-at";

const okAck = z.object({ ok: z.literal(true) });
const inspectAck = z.object({ ok: z.literal(true), creature: creatureDetail });
const notOkAck = z.object({ ok: z.literal(false) });

function isHandshakeError(message: string): message is HandshakeError {
  return (HANDSHAKE_ERRORS as readonly string[]).includes(message);
}

/** The page's code is older than the server: load the new one. Guarded so a server that keeps refusing cannot make the page reload in a loop. */
function reloadOnce(): void {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
    if (Date.now() - last < 60_000) return;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    return; // no storage (a private window): better an old page with a message than a loop
  }
  location.reload();
}

export function connectJungle(store: WorldStore, options: ConnectionOptions): JungleConnection {
  const token = options.token ?? guestToken;
  let closed = false;
  let wanted: ViewRequest = { chunks: [], overview: false };
  let wantedKey = "";
  let sentKey: string | null = null;
  let viewTimer: ReturnType<typeof setTimeout> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let lastViewAt = 0;
  let subscribed = false;
  let groundFor: AbortController | null = null;

  const socket = io(options.url, {
    transports: ["websocket"],
    parser: msgpackParser,
    // a function, so every attempt (including each reconnect) gets a fresh token
    auth: (send) => {
      token().then(
        (value) => send({ token: value, protocolVersion: PROTOCOL_VERSION } satisfies HandshakeAuth),
        () => send({ token: "", protocolVersion: PROTOCOL_VERSION } satisfies HandshakeAuth),
      );
    },
    reconnectionDelay: 1000,
    reconnectionDelayMax: 15_000,
    randomizationFactor: 0.5, // spread out, so a deploy does not bring everyone back in the same instant
  });

  function sendView(): void {
    viewTimer = null;
    if (closed || !socket.connected || !subscribed || sentKey === wantedKey) return;
    const key = wantedKey;
    lastViewAt = performance.now();
    sentKey = key;
    socket.timeout(ACK_TIMEOUT_MS).emit(MESSAGES.view, wanted, (failed: Error | null, reply: unknown) => {
      // not acknowledged: forget that it was sent, so the next change (or the retry below) sends it again
      if ((failed || !okAck.safeParse(reply).success) && sentKey === key) {
        sentKey = null;
        scheduleView(1000);
      }
    });
  }

  function scheduleView(delay: number): void {
    if (viewTimer !== null || closed) return;
    viewTimer = setTimeout(sendView, delay);
  }

  function subscribe(): void {
    if (closed || !socket.connected) return;
    socket.timeout(ACK_TIMEOUT_MS).emit(MESSAGES.subscribe, {}, (failed: Error | null, reply: unknown) => {
      if (closed) return;
      if (failed || !okAck.safeParse(reply).success) {
        // stay inside the server's limit of one subscribe per two seconds
        retryTimer = setTimeout(subscribe, 2500);
        return;
      }
      subscribed = true;
      sentKey = null;
      sendView();
    });
  }

  async function loadGround(snap: WorldSnapshot): Promise<void> {
    groundFor?.abort();
    const mine = new AbortController();
    groundFor = mine;
    const landmarks = snap.landmarks.map((m) => ({
      type: m.type,
      name: m.name,
      x: m.x / WORLD.unitsPerTile,
      y: m.y / WORLD.unitsPerTile,
    }));
    for (let attempt = 0; !mine.signal.aborted; attempt++) {
      try {
        const ground = await fetchGround(options.url, snap.gridUrl, snap.size, snap.seed, landmarks, mine.signal);
        if (!mine.signal.aborted) store.setGround(ground, snap);
        return;
      } catch (error) {
        if (mine.signal.aborted) return;
        console.warn("The ground could not be fetched; trying again.", error);
        store.ui.set("loading", "The jungle's ground is slow to arrive. Still trying…");
        await new Promise((resolve) => setTimeout(resolve, Math.min(15_000, 1500 * 2 ** attempt)));
      }
    }
  }

  socket.on("connect", () => {
    store.connectionChanged("live");
    subscribed = false;
    subscribe();
  });
  socket.on("disconnect", () => {
    subscribed = false;
    if (!closed) store.connectionChanged("reconnecting");
  });
  socket.on("connect_error", (error: Error) => {
    if (closed) return;
    if (!isHandshakeError(error.message)) {
      // the server could not be reached; Socket.IO keeps trying by itself with a growing, jittered delay
      store.connectionChanged("reconnecting");
      return;
    }
    switch (error.message) {
      case "PROTOCOL_MISMATCH":
        store.connectionChanged("refused", error.message);
        reloadOnce();
        break;
      case "ORIGIN_NOT_ALLOWED":
        store.connectionChanged("refused", error.message);
        break;
      case "UNAUTHENTICATED":
      case "RATE_LIMITED":
        // a refused handshake is not retried by Socket.IO, so ask again here with a fresh token
        store.connectionChanged("reconnecting", error.message);
        retryTimer = setTimeout(() => !closed && socket.connect(), 5000 + Math.random() * 5000);
        break;
      default: {
        const unhandled: never = error.message;
        void unhandled;
      }
    }
  });

  socket.on(MESSAGES.snapshot, (raw: unknown) => {
    const fresh = store.applySnapshot(raw);
    if (fresh) void loadGround(fresh);
  });
  socket.on(MESSAGES.season, (raw: unknown) => store.applySeason(raw));
  socket.on(MESSAGES.chunk, (raw: unknown) => store.applyChunk(raw));
  socket.on(MESSAGES.overview, (raw: unknown) => store.applyOverview(raw));
  socket.on(MESSAGES.delta, (raw: unknown) => store.applyDelta(raw));
  socket.on(MESSAGES.feed, (raw: unknown) => store.applyFeed(raw));
  socket.on(MESSAGES.narration, (raw: unknown) => store.applyNarration(raw));
  socket.on(MESSAGES.market, (raw: unknown) => store.applyMarket(raw));
  socket.on(MESSAGES.wallet, (raw: unknown) => store.applyWallet(raw));
  socket.on(MESSAGES.vote, (raw: unknown) => store.applyVote(raw));

  return {
    url: options.url,
    token,
    request(message, payload, timeoutMs) {
      return new Promise((resolve) => {
        if (closed || !socket.connected) {
          resolve({ kind: "no-answer" });
          return;
        }
        socket.timeout(timeoutMs).emit(message, payload, (failed: Error | null, reply: unknown) => {
          resolve(failed ? { kind: "no-answer" } : { kind: "reply", reply });
        });
      });
    },
    setView(chunks, overview) {
      const list = chunks.length > MAX_VIEW_CHUNKS ? chunks.slice(0, MAX_VIEW_CHUNKS) : [...chunks];
      const key = `${overview ? "o" : "c"}:${list.join(",")}`;
      if (key === wantedKey) return;
      wanted = { chunks: list, overview };
      wantedKey = key;
      store.watching(list, overview);
      // not on every frame of a pan: at most a few times a second
      scheduleView(Math.max(0, VIEW_EVERY_MS - (performance.now() - lastViewAt)));
    },
    inspect(creatureId) {
      return new Promise((resolve) => {
        if (closed || !socket.connected) {
          resolve({ kind: "no-answer" });
          return;
        }
        socket
          .timeout(ACK_TIMEOUT_MS)
          .emit(MESSAGES.inspect, { id: creatureId }, (failed: Error | null, reply: unknown) => {
            if (failed) return resolve({ kind: "no-answer" });
            const found = inspectAck.safeParse(reply);
            if (found.success) return resolve({ kind: "found", creature: found.data.creature });
            // the server answers `ok: false` when the creature no longer exists; anything else is a reply this build cannot read
            resolve(notOkAck.safeParse(reply).success ? { kind: "gone" } : { kind: "no-answer" });
          });
      });
    },
    close() {
      closed = true;
      if (viewTimer !== null) clearTimeout(viewTimer);
      if (retryTimer !== null) clearTimeout(retryTimer);
      groundFor?.abort();
      socket.removeAllListeners();
      socket.disconnect();
    },
  };
}
