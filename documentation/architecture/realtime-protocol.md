# Realtime protocol

How the browser and the game server (`ecofight-game`) talk. Transport is Socket.IO with the msgpack parser. Message names are fixed by [canon.md](../canon.md#9-system-names); this document defines their payloads. The Zod schemas in `@ecofight/shared` are the executable version of the tables below, and both sides import them.

Conventions: a **tick** is one simulation step (10 per second). Tile coordinates are integers from 0 to the world size minus 1 (0–499). Creature positions are fixed-point integers in 1/256 of a tile. Seeds amounts are whole integers. Ids of catalog things (`itemId`, `speciesId`, `regionId`, event ids) are the canon ids.

## 1. Connection and auth handshake

1. The browser has a Better Auth session on the web origin (a guest session from the anonymous plugin, or a signed-in one).
2. It requests a **game token** from the web app: a JWT signed by the Better Auth JWT plugin.

| Claim | Meaning |
|---|---|
| `sub` | User id |
| `anon` | `true` for guests |
| `name` | Display name (untrusted text) |
| `iss` | The web app's URL (`BETTER_AUTH_URL`) |
| `aud` | `ecofight-game` |
| `exp` | Short lifetime (5 minutes); the token is only used to connect |

3. The client connects to `NEXT_PUBLIC_GAME_WS_URL` with `transports: ["websocket"]` and `auth: (cb) => cb({ token, protocolVersion })`. Using a function means every reconnect attempt fetches a fresh token. WebSocket-only transport avoids HTTP long-polling, which would need sticky sessions once there is more than one server process.
4. Server middleware, before the connection is accepted:
   - rejects if the `Origin` header is not exactly `WEB_ORIGIN` (browsers do not apply CORS to WebSocket upgrades, so the server must check this itself);
   - verifies the JWT signature against the keys at `GAME_JWKS_URL` (cached; refetched when an unknown key id appears), and checks `iss`, `aud` and `exp`;
   - rejects an unsupported `protocolVersion`;
   - applies the per-IP connection limit.
5. On success the socket carries `{ userId, isGuest }` for its lifetime and joins the room `user:<userId>`. Identity is never read from message bodies. The token is not re-checked after connect; the server can disconnect a user's sockets by room (for a ban), and caps connection lifetime at 12 hours.

Handshake failures arrive as `connect_error` with `message` set to `UNAUTHENTICATED`, `ORIGIN_NOT_ALLOWED`, `PROTOCOL_MISMATCH` (the client should reload the page) or `RATE_LIMITED`.

## 2. Messages

| Message | Direction | Ack | Who may send / who receives |
|---|---|---|---|
| `world:subscribe` | client → server | yes | anyone |
| `world:view` | client → server | yes | anyone |
| `creature:inspect` | client → server | yes | anyone |
| `drop:place` | client → server | yes | signed-in spectators |
| `prediction:place` | client → server | yes | signed-in spectators |
| `vote:cast` | client → server | yes | signed-in spectators |
| `sponsor:set` | client → server | yes | signed-in spectators |
| `world:snapshot` | server → client | no | the subscribing socket |
| `world:chunk` | server → client | no | the sockets watching that chunk |
| `world:overview` | server → client | no | the sockets that asked for the overview |
| `world:delta` | server → client | no | all subscribed sockets |
| `feed:event` | server → client | no | all subscribed sockets |
| `narration:line` | server → client | no | all subscribed sockets |
| `market:update` | server → client | no | all subscribed sockets |
| `wallet:update` | server → client | no | room `user:<userId>` only |
| `vote:open` | server → client | no | all subscribed sockets |
| `season:state` | server → client | no | all subscribed sockets |

Validation rule for **every** client message: parse with its Zod schema (strict types, unknown keys stripped, strings length-limited, integers range-checked, catalog ids checked against the enums). A failed parse returns `INVALID_PAYLOAD` and counts toward the rate limit. Messages larger than 4 KB are dropped by the transport. A client message without an ack callback is ignored.

### Client → server payloads

**`world:subscribe`**

| Field | Type | Rule |
|---|---|---|
| `lastTick` | integer, optional | The last tick the client applied, for diagnostics after a reconnect |

Ack: `{ ok: true, tick, seasonId }`. The server then sends `season:state`, `world:snapshot`, open markets, the active vote, recent narration, and (if signed in) `wallet:update`.

**`world:view`**: which part of the world this browser is looking at. Sent when the camera moves to new chunks, not on every frame.

| Field | Type | Rule |
|---|---|---|
| `chunks` | array of chunk indexes | At most 64. A chunk is 25 × 25 tiles; index = `chunkRow × 20 + chunkColumn`. Include a one-chunk margin around the screen |
| `overview` | boolean | `true` when zoomed out so far that the screen covers more than 64 chunks: send the overview instead |

Ack: `{ ok: true, tick }`. The server sends the full state of each newly watched chunk at once, so a spectator who pans does not wait for the next update.

**`creature:inspect`**: `{ id }`. Ack: `{ ok: true, creature }` with the creature's full record (name, action, needs as 0–100, age, kills, offspring, the ids of its mother and father, and the display name of its sponsor if it has one), or `{ ok: false, code: "not-found" }`. The browser asks again about twice a second while a creature's panel is open.

**`drop:place`**

| Field | Type | Rule |
|---|---|---|
| `idempotencyKey` | UUID string | Generated by the client once per user action; reused on retry |
| `itemId` | canon item id | Must be in the item catalog |
| `x`, `y` | integers | Where to drop it, in fixed-point units (256 per tile); any point on the map. A `rain-totem` works on the region that holds the point |
| `maxPrice` | integer > 0 | The price the spectator saw. If the current price is higher, the request fails with `PRICE_CHANGED` and nothing is charged |

**`prediction:place`**

| Field | Type | Rule |
|---|---|---|
| `idempotencyKey` | UUID string | As above |
| `marketId` | UUID string | Market must exist and be `open` |
| `optionId` | UUID string | Must belong to the market |
| `amount` | integer | At least 10; the spectator's total in this market may not exceed 1,000 |

**`vote:cast`**

| Field | Type | Rule |
|---|---|---|
| `idempotencyKey` | UUID string | As above |
| `voteId` | UUID string | Vote must be open |
| `eventId` | canon director event id | Must be one of the vote's three options |
| `boostSeeds` | integer ≥ 0, optional | Seeds spent to boost; limits in [economy.md](../product/economy.md) |

One ballot per spectator per vote. Ack: `{ ok: true, balance }` or an error.

**`sponsor:set`**

| Field | Type | Rule |
|---|---|---|
| `idempotencyKey` | UUID string | As above |
| `creatureId` | integer or `null` | A living creature (not a colony); `null` removes the sponsorship |

Ack: `{ ok: true, balance }` or an error.

### Server → client payloads

**`world:snapshot`**: everything a browser needs before it can draw, sent once after each subscribe. It is small: the ground itself is fetched separately.

| Field | Contents |
|---|---|
| `tick`, `seasonId`, `seed`, `size`, `chunkSize` | Where and when |
| `gridUrl` | Path on the game server of the season's ground: five one-byte-per-tile arrays back to back (terrain, elevation, region, plant type, flood key), 250,000 entries each, gzip-compressed and cacheable for the whole season. A tile is under The Flood when its flood key is at or below the flood level in `world:delta` (canon section 2, "Flood order") |
| `env` | Weather per region, flood level, active director events |
| `landmarks` | Type, name and position of each |
| `contenders` | Index, creature id, species, name, alive, legacy points, cause of death |

**`world:chunk`**: the complete state of one chunk, five times a second, to everyone watching it.

| Field | Contents |
|---|---|
| `tick`, `chunk` | The tick this describes and the chunk index |
| `creatures` | For each: `[id, species index, x, y, activity index, bits, contender index or -1]`. Bits: 1 mirrored, 2 young, 4 poisoned, 8 camouflaged, 16 hurt, 32 being hunted |
| `colonies` | `[id, species index, x, y, population]` |
| `items` | `[id, kind (0 drop, 1 carcass), item or species index, x, y, lands at tick, portions]` |
| `zones` | Hazards: `[id, kind (0 smoke, 1 hornets), x, y, radius in tiles, ends at tick]` |
| `flora` | Food left on each plant in the chunk, row by row. Present in the first update a browser gets for the chunk and whenever it has changed (checked once a second) |
| `events` | The simulation events that happened in this chunk since the last update, for effects, sound and slow motion |

Indexes are positions in the catalog lists of `@ecofight/shared`, whose order is fixed.

**`world:overview`**: once a second, to browsers that asked for it: `{ tick, animals }`, where `animals` is `[tile x, tile y, species index]` for every animal, flattened.

**`world:delta`**: five times a second, to everyone: `{ tick, env, contenders }`, where `contenders` is `[contender index, x, y, activity index, bits]` for each living Contender. This is the part of the world every spectator shares wherever they are looking.

**`feed:event`**: one notable simulation event for the activity feed.

| Field | Contents |
|---|---|
| `id`, `tick` | Event id and tick |
| `type` | Event type id, e.g. `hunt-success`, `creature-died`, `birth`, `drop-landed`, `drop-claimed`, `contender-fell`, `weather-changed`, `director-event`, `market-settled` |
| `regionId`, `tile` | Where it happened |
| `subjects` | The creatures involved: `{ id, speciesId, name }` |
| `data` | Type-specific values (item id, cause of death) |

The client builds the display text from `type` with its own templates; the server sends no prose here.

**`narration:line`**: one line of Old Kapok's commentary. A narration of several lines is sent as several messages a few seconds apart.

| Field | Contents |
|---|---|
| `narrationId`, `index`, `total` | Which narration this line belongs to and its position |
| `text` | The line |
| `headline`, `cameraFocus` | Present on the first line only; `cameraFocus` is `{ kind: "creature" \| "region" \| "none", id }`, where `id` is a creature id or a region's position in the catalog, and drives Director Cam |
| `source` | `claude` or `template` |

**`market:update`**: full current state of one market (sent on open, lock, settle, and at most once per second while stakes arrive).

| Field | Contents |
|---|---|
| `marketId`, `kind`, `seasonId` | `kind` is the canon market id (`survive-the-night`, ...) |
| `status` | `open`, `locked`, `settled` or `void` |
| `subject` | What the market is about: `contenderIndex` for `survive-the-night`; `speciesId` and `threshold` for `population-over-under` (the line is `threshold + 0.5`); `day` |
| `opensAtTick`, `locksAtTick` | Schedule |
| `options` | `{ optionId, key, label, poolSeeds }` per option. `key` is `yes`, `no`, `over`, `under`, or a Contender's index as text |
| `poolSeeds` | Total pool |
| `winningOptionId`, `cutSeeds` | Present once settled |

**`wallet:update`**: `{ balance, entry, daily, stakes, sponsoredCreatureId }`. `entry` is `{ id, amount, reason, refId }` for the ledger entry that caused the change (absent on the first send). `daily` says whether the daily claim can be taken now, what it would pay and which streak day it would be. `stakes` lists the spectator's own stakes in markets that are open or locked (on the first send and when one changes).

**HTTP on the game server.** `POST /wallet/claim` takes the daily claim. It carries the game token as `Authorization: Bearer <token>`, is refused for guests and for any origin but `WEB_ORIGIN`, and answers `{ ok: true, amount, balance, streakDay }` or the same error shape as a socket request. `GET /world/grid/<seasonId>` serves the ground; `GET /health` is for Render.

**`vote:open`**: `{ voteId, inGameDay, status, options: [{ eventId, tally }], closesAtTick, winnerEventId }`. Sent when the daily vote opens, re-sent (throttled) as tallies change, and sent a final time with `status: "closed"` and the winner.

**`season:state`**: `{ seasonId, number, phase, simStatus, tick, floodStartsAtTick, endsAtTick, contenders, watching, dropPrices }`. `phase` is `running`, `flood` or `ended`. `simStatus` is `live`, `standby` (this instance is waiting to take over during a deploy) or `paused` (database unreachable). `contenders` lists `{ index, creatureId, speciesId, name, alive, legacyPoints, cause }`; a Contender is referred to everywhere by its `index` (0 to 11). `watching` is how many spectators are connected. `dropPrices` is what each item costs right now, in catalog order: a preview, since the server charges the price at the moment the request arrives. Sent on subscribe, every five seconds, and at once when a price or the status changes.

A new season replaces the world: every subscribed socket is sent a fresh `world:snapshot` (with a new `seasonId` and `gridUrl`) followed by `season:state`, and rebuilds from them exactly as on first load.

## 3. Who is sent what

The world is 500 × 500 tiles, far too much to send whole, so it is sent by the chunk ([ADR 0005](adr/0005-world-size-and-view-updates.md)).

- The server keeps the authoritative world. Every second tick it builds one `world:chunk` message for each chunk that at least one spectator is watching, encodes it once, and sends the same bytes to every socket in that chunk's room. Two spectators looking at the same place are told exactly the same thing; a test holds the server to this.
- A chunk message carries **absolute values** for everything in the chunk. There is nothing to keep in step: if one is lost or late, the next replaces it.
- A creature that crosses into another chunk appears in the new chunk's list and is gone from the old one. The browser keys creatures by id, so it sees one creature moving. A creature listed in none of the chunks the browser watches is dropped after a few updates.
- Deaths arrive as events in the chunk (`creature-died` with its cause), so the browser can show what happened instead of the creature just vanishing.
- The ground travels once, over HTTP. Slow-changing detail (needs, history) is not streamed; it is fetched with `creature:inspect` when someone looks.
- If a socket's send buffer grows beyond a threshold (a slow client), the server disconnects it; on reconnect it starts clean.

## 4. Interpolation on the client

The client keeps the last few updates of each watched chunk in a buffer and renders the world as it was about **300 ms ago** (one 200 ms update interval plus a margin for network jitter). For each creature it interpolates linearly between the two buffered positions that surround the render time, at the display's frame rate. Consequences:

- Movement is smooth at 60 fps although updates arrive at 5 per second.
- If an update is late, the client holds the last known state and does not extrapolate, so creatures never overshoot and snap back.
- Discrete changes (deaths, spawns, a crate landing) are applied when the render time passes their tick, so they line up with the interpolated motion and with `feed:event`.
- Nothing is predicted locally. Spectator actions have server-side delays anyway (a drop takes 10–30 seconds to arrive), so the 300 ms view delay is not noticeable.

### Shared and local

Every spectator must see the same jungle at the same moment, so the line between what the server sends and what a browser invents is fixed:

| Shared: comes from the server, identical for everyone | Local: each browser makes its own |
|---|---|
| Terrain, elevation, the shape of the hills, landmarks and where plants stand (from the season seed and the snapshot) | Ground clutter, grass, swaying, falling leaves, butterflies, fireflies, pollen |
| Every creature's position, facing and action; births, deaths and their causes | Which walk frame is showing, dust, ripples, footprints, the tumble when something dies |
| Time of day, weather, flood level, active director events, lightning strikes | The exact colour of the light, clouds and their shadows, fog drift, rain streaks, the rainbow after rain |
| Drops, markets, Contenders, sponsor names, the feed and narration | Camera, zoom, which panels are open, sound, the detail level |
| How many are watching and their reactions (new messages, to be added to canon before Phase 2 builds them) | Where a reaction floats on the screen |

Rules that follow from this:

- Nothing in the simulation may depend on a spectator's camera, clock or frame rate. A storm strikes where the storm decides, whether or not anyone is looking.
- Local decoration must never look like shared fact. A butterfly is fine; a second jaguar is not.
- Slow motion on a big moment is local: the browser lets its view fall a little further behind the server for a second or two, then plays slightly fast until it is back to the normal 300 ms delay. The jungle itself never slows down.
- For the same reason the client has no pause, rewind or speed control. A spectator who looks away misses what happened; the feed and the records are how they catch up.
- Local decoration that drifts (clouds, gusts in the grass) is driven by the tick the browser is showing, not by its own clock, so spectators happen to see the same clouds. That is a nicety, not a guarantee: nothing may be decided from it.
- "Go to the action" is built from shared data (creature actions and `feed:event` with its tile), so every spectator is offered the same list even though each chooses where to look.

`assets/world-demo.html` follows the same split in one browser: its simulation (`assets/world-demo/sim.js`) advances in fixed ticks and never reads the camera or the clock, and the view scripts beside it (`scene.js` for 2D; `land3d.js`, `sky3d.js` and `view3d.js` for 3D) only draw.

## 5. Reconnect and resync

1. Socket.IO reconnects automatically with exponential backoff and random jitter (so a deploy does not make every client reconnect in the same instant). Each attempt gets a fresh game token.
2. After connecting, the client always emits `world:subscribe`, then `world:view` for what is on screen, and rebuilds from what arrives. There is nothing to replay: chunk updates are complete states, and this path is the same as first load.
3. Requests that were waiting for an ack when the connection dropped are sent again **with the same idempotency key**. The server returns the original result if the first attempt had succeeded.
4. While `season:state.simStatus` is `standby` or `paused`, the client shows a banner and disables spend buttons.
5. A `PROTOCOL_MISMATCH` error after a deploy means the page's JavaScript is older than the server: the client reloads.

## 6. Rate limits

Enforced per user id (per socket for guests) in the game server's memory, plus a per-IP connection limit. Exceeding a limit returns `RATE_LIMITED` with `retryAfterMs`; repeated abuse disconnects the socket.

| Message | Limit | Source |
|---|---|---|
| `drop:place` | 1 purchase per 20 real seconds per spectator; plus per-region and per-item limits | canon |
| `drop:place` requests | 3 per 10 seconds, refused ones included | starting value |
| All spend messages together (`drop:place`, `prediction:place`, `vote:cast`, `sponsor:set`) | 20 per 10 seconds, retries included, and one at a time per account: a second spend while the first is unanswered gets `RATE_LIMITED` with a short `retryAfterMs` | starting value |
| `prediction:place` | 5 per 10 seconds | starting value |
| `vote:cast` | 3 per 10 seconds | starting value |
| `sponsor:set` | 1 per 10 seconds | starting value |
| `world:subscribe` | 1 per 2 seconds | starting value |
| `world:view` | 20 per second | starting value |
| `creature:inspect` | 10 per second | starting value |
| Connections | 10 concurrent per IP | starting value |

## 7. Acknowledgements and error codes

Every client message is acknowledged with one of two shapes:

- Success: `{ ok: true, ...result }`
- Failure: `{ ok: false, code, message, retryAfterMs? }`. `message` is for logs; the UI maps `code` to its own text.

Success results: `drop:place` returns `{ dropId, price, balance }`; `prediction:place` returns `{ stakeId, balance, optionPoolSeeds, marketPoolSeeds }`.

**Idempotency key.** The client creates a UUID when the spectator confirms an action and reuses it for every retry of that action. The server stores it on the ledger entry under a unique index. A repeated key with the same payload returns the stored result without charging again; a repeated key with a different payload returns `DUPLICATE_REQUEST`. Clients wait up to 5 seconds for an ack, then retry with the same key.

| Code | Applies to | Meaning |
|---|---|---|
| `INVALID_PAYLOAD` | all | Failed schema validation |
| `GUEST_NOT_ALLOWED` | all spends | Guest sessions cannot hold or spend Seeds |
| `RATE_LIMITED` | all | Too many requests; see `retryAfterMs` |
| `UNAVAILABLE` | all | Server is in standby, paused, shutting down, or the database is unreachable. Nothing was charged; retry with the same key. Also: a stake just after a server restart, while the jungle re-lives moments already shown (see `retryAfterMs`) |
| `SEASON_NOT_RUNNING` | all spends | Between seasons |
| `INSUFFICIENT_SEEDS` | all spends | Balance lower than the amount |
| `DUPLICATE_REQUEST` | all spends | Idempotency key reused with a different payload |
| `PRICE_CHANGED` | `drop:place` | Current price exceeds `maxPrice` |
| `INVALID_TARGET` | `drop:place`, `sponsor:set` | Tile or creature is not a valid target |
| `REGION_COOLDOWN` | `drop:place` | Same item was dropped in this region within the last 30 real seconds |
| `ITEM_LIMIT_REACHED` | `drop:place` | Item-specific cap reached (`rain-totem` per region per in-game day, `hornet-nest` per in-game day) |
| `DROP_TOO_LATE` | `drop:place` | The payment went through after the drop's tick had passed, so the drop never entered the world and its price has already been refunded. Final: a retry with the same key gets the same answer; drop again with a new key |
| `MARKET_NOT_OPEN` | `prediction:place` | Market is locked, settled, void or unknown |
| `STAKE_OUT_OF_RANGE` | `prediction:place` | Below 10, or the spectator's total in this market would exceed 1,000 |
| `OPTION_CONFLICT` | `prediction:place` | The spectator already has a stake on a different option of this market |
| `VOTE_CLOSED` | `vote:cast` | Vote is not open, or the spectator already voted |
| `NOT_FOUND` | all | The thing the request names does not exist |
| `INTERNAL` | all | Unexpected error; logged with a request id |

## 8. Later scaling path

The MVP sends every delta to every spectator from one process. Two steps are planned for Phase 5, in this order, and only when measurements call for them:

1. **Send each client only the area it is viewing.** The client reports its `viewport` in `world:subscribe` (and again when the camera moves far enough). The server groups sockets by map sector and builds per-sector deltas, so a zoomed-in viewer receives a fraction of the data. The field already exists in the schema so this change does not break older clients.
2. **Fan-out processes with Render Key Value.** The single game server keeps simulating and publishes deltas through the Socket.IO Redis adapter; several stateless gateway processes hold the spectator connections and forward client requests back to the one authoritative simulator. WebSocket-only transport means no sticky sessions are needed.

The simulation itself stays on exactly one instance in both steps.
