# Architecture overview

EcoFight is a live jungle ecosystem that runs by itself on a server and is watched in a browser. This document shows the parts, who is responsible for what, and how three typical requests travel through the system. Names, ids and numbers come from [canon.md](../canon.md); if this document and canon disagree, canon wins.

Related documents: [tech-stack.md](tech-stack.md), [simulation.md](simulation.md), [realtime-protocol.md](realtime-protocol.md), [data-model.md](data-model.md), [ai-narrator.md](ai-narrator.md), [deployment/render.md](../deployment/render.md). Product rules are in [product/game-design.md](../product/game-design.md) and [product/economy.md](../product/economy.md).

## 1. System diagram

```
                         ┌──────────────────────────────────────────────┐
                         │ ecofight-web  (Next.js, Render web service)  │
   Browser ───HTTPS────▶ │  pages, auth (Better Auth), share images     │
     │                   │  read-only queries for public pages          │
     │                   │  issues the signed game token (JWT)          │
     │                   │  publishes public keys (JWKS)                │
     │                   └───────────────┬──────────────────────────────┘
     │                                   │ SQL (reads; auth tables read/write)
     │                                   ▼
     │                   ┌──────────────────────────────────────────────┐
     │                   │ ecofight-db  (Postgres on Supabase, Drizzle) │
     │                   └──────────────────────────────────────────────┘
     │                                   ▲
     │                                   │ SQL (ledger, markets, drops, snapshots, ...)
     │                                   │ + one session holding the advisory lock
     │                   ┌───────────────┴──────────────────────────────┐
     └──WSS (Socket.IO ─▶│ ecofight-game  (Node + Fastify + Socket.IO)  │
        + msgpack)       │  EXACTLY ONE live instance                   │
                         │  tick loop (packages/sim), drops, markets,   │
                         │  Seeds ledger, narrator + director           │──HTTPS──▶ Claude API
                         │  snapshot every 30 s and on SIGTERM          │
                         │  fetches JWKS from ecofight-web ─────────────│──HTTPS──▶ ecofight-web
                         └──────────────────────────────────────────────┘

   Later (Phase 5): Render Key Value + the Socket.IO Redis adapter for fan-out to many spectators.
```

The one decision everything else follows from: **the simulation runs in a single, always-on, authoritative Node process.** Next.js cannot hold WebSockets or a long-running loop, so the world lives in a separate game server. See [ADR 0001](adr/0001-nextjs-plus-game-server.md).

## 2. Responsibilities

### Services

| Service | Workspace package | Path | Responsible for | Not responsible for |
|---|---|---|---|---|
| `ecofight-web` | `@ecofight/web` | `web-app/apps/web` | Pages (App Router), sign-in and guest sessions (Better Auth), issuing the game token, the JWKS endpoint, server-rendered public pages (seasons, creature profiles, leaderboards), share images, the Three.js canvas as a client-only component | Any game rule, any Seeds change, any write to game tables |
| `ecofight-game` | `@ecofight/game-server` | `web-app/apps/game-server` | The tick loop, applying drops and director events, opening/locking/settling prediction markets, the Seeds ledger, votes, sponsorships, narrator and director calls, world snapshots, streaming the world to browsers | Rendering pages, sign-in flows |
| `ecofight-db` | n/a | n/a | Durable state: accounts, ledger, seasons, markets, drops, snapshots, narrations. A Supabase project ([ADR 0007](adr/0007-database-on-supabase.md)) | n/a |

### Packages

| Package | Path | Responsible for | Hard rules |
|---|---|---|---|
| `@ecofight/sim` | `web-app/packages/sim` | The deterministic simulation engine: world generation, the tick pipeline, snapshot and restore | No I/O, no `Math.random`, no wall-clock time. Same seed + same inputs = same world. See [simulation.md](simulation.md). |
| `@ecofight/shared` | `web-app/packages/shared` | Catalogs (species, items, director events, regions), Zod schemas for every Socket.IO message, protocol types, constants from canon | No runtime dependencies beyond Zod. Imported by both apps and by `sim`. |
| `@ecofight/db` | `web-app/packages/db` | Drizzle schema and migrations, typed query helpers | The only place table definitions live. See [data-model.md](data-model.md). |
| `@ecofight/sim-harness` | `web-app/tools/sim-harness` | Headless CLI that fast-forwards seasons across seeds and writes a balance report | Uses `@ecofight/sim` only; no database, no network. |

Dependency direction: `shared` ← `sim` ← `game-server`; `shared` ← `web`; `db` ← `web`, `game-server`; `sim` ← `sim-harness`. `sim` never imports `db`, and `web` never imports `sim`.

## 3. Trust boundary

**The browser is never trusted. The game server is the authority.**

- The browser sends *requests* ("place this drop", "stake 50 Seeds on this option"). It never sends results, positions, balances or prices that the server then believes.
- Every incoming Socket.IO message is parsed with its Zod schema from `@ecofight/shared` before any other code sees it. Unknown fields are stripped; a failed parse returns `INVALID_PAYLOAD`.
- Identity comes only from the game token verified at connection time (signature checked against the web app's JWKS). A `userId` field inside a message body is never read.
- Prices, cooldowns, limits, market status and balances are recomputed on the server for every request. What the client displayed is irrelevant, except for `maxPrice`, which protects the *spectator* from a price rise between click and arrival.
- Every Seeds spend carries a client-generated idempotency key, so a retry after a dropped connection cannot charge twice.
- The web app has no code path that writes game tables. Public pages are read-only queries. All Seeds changes go through the game server, which makes it the single writer of the ledger.
- Text chosen by spectators (display names, creature names) is untrusted data everywhere: escaped in HTML, and never placed in a Claude prompt as instructions. See [ai-narrator.md](ai-narrator.md#8-safety-rules).
- Claude is also outside the trust boundary. Its output is validated against a schema, and the director can only pick from the fixed canon event list; the server enforces the limits.

## 4. Walkthroughs

### (a) A guest opens the site and sees the live jungle

1. The browser requests `/` from `ecofight-web`. Next.js server-renders the page shell (header, season summary read from Postgres, feed placeholders). No session is created during server rendering, so crawlers do not create database rows.
2. The page hydrates. The canvas component is loaded with `next/dynamic` and `ssr: false`, because Three.js needs the browser's WebGL/WebGPU context.
3. The client has no session, so it calls Better Auth's anonymous sign-in. This creates a guest user (flagged anonymous) and a session cookie on the web origin.
4. The client asks the web app for a **game token**: a short-lived JWT signed with the web app's private key, with claims for the user id and whether the user is a guest.
5. The client opens a Socket.IO connection (WebSocket transport, msgpack parser) to `NEXT_PUBLIC_GAME_WS_URL`, passing the token in the handshake `auth` field.
6. The game server checks the `Origin` header against `WEB_ORIGIN`, verifies the token signature against the keys from `GAME_JWKS_URL` (cached in memory), and attaches `{ userId, isGuest }` to the socket.
7. The client emits `world:subscribe`. The server replies with `season:state`, then one `world:snapshot` (the full world), then the currently open `market:update` messages, the active `vote:open` if any, and the last few `narration:line` messages.
8. From then on the server sends `world:delta` 5 times per second, plus `feed:event` and `narration:line` as they happen. The client renders about 300 ms in the past and interpolates between deltas, so motion is smooth at 60 frames per second.
9. The guest can watch, pan, zoom and click creatures. `drop:place`, `prediction:place`, `vote:cast` and `sponsor:set` are rejected with `GUEST_NOT_ALLOWED`; the UI offers sign-up instead.

### (b) A signed-in spectator places a drop and a creature claims it

1. The spectator selects `first-aid-kit` and clicks a tile. The client shows the current price, which it knows from the world stream.
2. The client emits `drop:place` with `{ idempotencyKey, itemId, tile, maxPrice }` and waits for the acknowledgement.
3. The game server validates the payload with Zod, then checks in order: signed-in (not guest), per-spectator rate limit (1 drop per 20 real seconds), season is running, tile is a valid target, per-region cooldown for that item (30 real seconds), item-specific caps (`rain-totem`, `hornet-nest`), current price ≤ `maxPrice`, balance ≥ price.
4. In **one database transaction** it inserts a negative `ledger_entries` row (unique idempotency key), a `drops` row with status `pending`, and a command row in `sim_events`. If the idempotency key already exists, it returns the stored result of the first attempt instead.
5. After the commit it queues a `place-drop` command for the next tick boundary, acknowledges `{ ok: true, dropId, price, balance }`, and sends `wallet:update` to all of that spectator's sockets.
6. At the next tick the simulation applies the command: it draws the delivery delay (10–30 real seconds) from its seeded PRNG and creates an incoming `drop-crate`. Every spectator sees the crate descending in `world:delta`.
7. When the crate lands, the simulation emits `drop-landed`. Creatures that perceive the item score it in their utility AI like any other food or resource. The first creature to reach it claims it: the simulation applies the effect (+60 health, poison cured) and emits `drop-claimed`.
8. The game server receives those events from the tick, updates the `drops` row (`landed`, then `claimed`, with the claiming creature), broadcasts `feed:event`, and adds the event to the narrator's digest. If the claimer was not the creature the spectator hoped to help, that is the intended drama.

### (c) A prediction market opens, locks and settles

Example: `survive-the-night` for a Contender (opens at dawn, locks at dusk, settles at the next dawn).

1. At dawn the simulation emits a `day-phase-changed` event. The game server's market manager creates a `markets` row (`status = open`) with two `market_options` rows, and broadcasts `market:update`.
2. A spectator emits `prediction:place` with `{ idempotencyKey, marketId, optionId, amount }`.
3. The server validates: signed-in, market is `open`, amount within canon limits (minimum 10, at most 1,000 per spectator per market), balance sufficient. In one transaction it inserts the negative ledger entry and the `stakes` row and increases the pool totals. It acknowledges, sends `wallet:update` to the spectator, and broadcasts a throttled `market:update` with the new pool sizes.
4. At dusk the server sets `status = locked` and broadcasts `market:update`. Later `prediction:place` requests for this market fail with `MARKET_NOT_OPEN`.
5. At the next dawn (or earlier, if the Contender dies) the outcome is known. The server first forces a world snapshot, so a crash can never rewind the world to before a settled result.
6. Settlement runs in one transaction: 5% of the pool is removed from the economy (the prediction cut), the rest is split among stakes on the winning option in proportion to stake size (integer division, rounding down; the remainder is added to the cut). Each winner gets a positive ledger entry with a deterministic idempotency key (`settle:<stakeId>`), so re-running settlement after a crash is harmless. The market becomes `settled`.
7. The server broadcasts the final `market:update`, sends `wallet:update` to each winner who is connected, and emits a `feed:event`.

Edge cases (nobody staked on the winning option, a market with a single staker) are product rules defined in [economy.md](../product/economy.md); the mechanism above stays the same.

## 5. Failure story

| Failure | What happens | What spectators see | Data loss |
|---|---|---|---|
| **Game server crash or restart** | Render restarts the process. On boot it takes the advisory lock, loads the latest snapshot of the active season, replays the commands logged after that snapshot (the simulation is deterministic, so this reproduces the same world), and resumes ticking. | Sockets drop and reconnect automatically; the world freezes for a few seconds, then a fresh `world:snapshot` arrives. | Ledger, stakes and drops: none (committed before acknowledgement). World: at most the simulation time since the last logged command, under 30 s. |
| **Deploy overlap** | Render starts the new instance and routes new connections to it before the old one gets SIGTERM. The new instance cannot get the advisory lock, so it waits in *standby* and does not tick. On SIGTERM the old instance stops ticking, saves a final snapshot, releases the lock and closes its sockets. The new one takes the lock and resumes. | Existing viewers keep watching the old instance until it shuts down, then reconnect (a pause of a few seconds). Viewers who arrive during the overlap see "the jungle is waking up" until the handover. | None. Two simulations never run at once. Details in [render.md](../deployment/render.md#4-the-deploy-overlap-problem-and-the-advisory-lock). |
| **Database down** | The lock session is lost, so the game server cannot prove it is the only simulator: it pauses the tick loop, keeps the world in memory, and retries. Spends are rejected with `UNAVAILABLE`. When Postgres returns it re-takes the lock, confirms no other instance wrote a newer snapshot, and resumes from memory. | The world freezes with a "paused" banner. Public pages that read the database show an error state; sign-in fails. | None, as long as the process stays alive. If it also restarts, see the first row. |
| **Claude API down or refusing** | Narrator and director calls run outside the tick loop with a timeout. After repeated failures a circuit breaker opens and the server uses template commentary. The director simply makes no picks; scheduled events (The Flood) do not depend on Claude. | Commentary becomes plainer. The simulation, drops and predictions are unaffected. | None. |
| **Web app down** | The game server keeps simulating. Connected spectators keep watching. New visitors cannot load the page or get a token. JWKS keys are cached in the game server, so reconnects with a still-valid token work. | Existing viewers: nothing. New viewers: site unavailable. | None. |

Two design rules make this table short:

1. **Economic writes are committed before they take effect in the world.** A drop is paid for and logged before the simulation hears about it; a market result is snapshotted before it is settled.
2. **The world is disposable up to the last snapshot; the ledger never is.** Snapshots are frequent and cheap. The ledger is append-only and is the only source of balances.
