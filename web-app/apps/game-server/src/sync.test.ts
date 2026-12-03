import type { ChunkUpdate, WorldDelta, WorldSnapshot } from "@ecofight/shared";
import { MESSAGES, PROTOCOL_VERSION } from "@ecofight/shared";
import { io as connect, type Socket } from "socket.io-client";
import * as msgpackParser from "socket.io-msgpack-parser";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GRID_LAYERS } from "./chunks";
import { createGameServer, type GameServer } from "./server";
import { createWorldHost, type WorldHost } from "./world-host";

// The promise of the game: every spectator sees the same jungle at the same moment.
// Two browsers (here, two socket clients) watch the same chunks of one running server and must be told exactly the same thing.

let host: WorldHost;
let server: GameServer;
let port = 0;
const ORIGIN = "http://localhost:3000";

beforeAll(async () => {
  host = createWorldHost({ seed: 11, size: 100, tickMs: 10 });
  server = createGameServer(host, { webOrigin: ORIGIN });
  port = await server.listen(0);
  host.start();
});

afterAll(async () => {
  host.stop();
  await server.close();
});

interface Spectator {
  socket: Socket;
  snapshot: WorldSnapshot | null;
  /** "tick:chunk" -> the update, as JSON text so two can be compared exactly */
  chunks: Map<string, string>;
  deltas: Map<number, string>;
}

function spectate(options: { origin?: string; protocolVersion?: number } = {}): Promise<Spectator> {
  return new Promise((resolve, reject) => {
    const socket = connect(`http://127.0.0.1:${port}`, {
      parser: msgpackParser,
      transports: ["websocket"],
      forceNew: true,
      extraHeaders: { origin: options.origin ?? ORIGIN },
      auth: { token: "guest", protocolVersion: options.protocolVersion ?? PROTOCOL_VERSION },
    });
    const me: Spectator = { socket, snapshot: null, chunks: new Map(), deltas: new Map() };
    socket.on(MESSAGES.snapshot, (s: WorldSnapshot) => {
      me.snapshot = s;
    });
    socket.on(MESSAGES.chunk, (u: ChunkUpdate) => {
      const { flora: _flora, ...rest } = u; // a newcomer's first update carries the plants; the creatures are what must match
      me.chunks.set(`${u.tick}:${u.chunk}`, JSON.stringify(rest));
    });
    socket.on(MESSAGES.delta, (d: WorldDelta) => me.deltas.set(d.tick, JSON.stringify(d)));
    socket.on("connect_error", reject);
    socket.on("connect", () => {
      socket.emit(MESSAGES.subscribe, {}, () =>
        socket.emit(MESSAGES.view, { chunks: [0, 1, 4, 5], overview: false }, () => resolve(me)),
      );
    });
  });
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

describe("two spectators of one jungle", () => {
  it("are sent the same world", async () => {
    const a = await spectate();
    await wait(150); // the second one arrives late, as real spectators do
    const b = await spectate();
    await wait(1200);
    a.socket.close();
    b.socket.close();

    expect(a.snapshot?.seed).toBe(11);
    expect(b.snapshot?.size).toBe(100);

    let shared = 0;
    let withCreatures = 0;
    for (const [key, text] of b.chunks) {
      const other = a.chunks.get(key);
      if (other === undefined) continue; // sent before b joined, or b's private first update
      shared++;
      expect(other).toBe(text);
      if (text.includes('"creatures":[[')) withCreatures++;
    }
    expect(shared).toBeGreaterThan(40);
    expect(withCreatures).toBeGreaterThan(0);

    let sharedDeltas = 0;
    for (const [tick, text] of b.deltas) {
      const other = a.deltas.get(tick);
      if (other === undefined) continue;
      sharedDeltas++;
      expect(other).toBe(text);
    }
    expect(sharedDeltas).toBeGreaterThan(20);
  });

  it("rejects a malformed view request and keeps serving", async () => {
    const s = await spectate();
    const reply = await new Promise((resolve) => s.socket.emit(MESSAGES.view, { chunks: "all" }, resolve));
    expect(reply).toMatchObject({ ok: false, code: "INVALID_PAYLOAD" });
    const ok = await new Promise((resolve) => s.socket.emit(MESSAGES.inspect, { id: 999_999_999 }, resolve));
    expect(ok).toEqual({ ok: false, code: "not-found" });
    s.socket.close();
  });

  it("refuses a socket from another origin or with an old protocol version", async () => {
    await expect(spectate({ origin: "http://evil.example" })).rejects.toMatchObject({ message: "ORIGIN_NOT_ALLOWED" });
    await expect(spectate({ protocolVersion: PROTOCOL_VERSION - 1 })).rejects.toMatchObject({
      message: "PROTOCOL_MISMATCH",
    });
  });

  it("limits how often one spectator may ask", async () => {
    const s = await spectate();
    const ask = () => new Promise((resolve) => s.socket.emit(MESSAGES.subscribe, {}, resolve));
    const second = await ask(); // the first was sent when the socket connected
    expect(second).toMatchObject({ ok: false, code: "RATE_LIMITED" });
    s.socket.close();
  });

  it("serves the ground and its health over HTTP", async () => {
    const health = await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.json());
    expect(health).toMatchObject({ status: "ok" });
    const grid = await fetch(`http://127.0.0.1:${port}/world/grid/${host.seasonId}`).then((r) => r.arrayBuffer());
    expect(grid.byteLength).toBe(100 * 100 * GRID_LAYERS); // fetch has already undone the gzip
  });
});
