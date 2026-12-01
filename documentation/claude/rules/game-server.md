# Game server rules (`apps/game-server`)

The game server is the only authority on what is true: the world, the wallets, the markets. The browser sends requests; the server decides. Full design: `documentation/architecture/overview.md` and `realtime-protocol.md`.

## Trust nothing from the client

- Parse every incoming message with its Zod schema from `packages/shared`. Reject on failure with an error code; never coerce.
- The client names *what* it wants (item id, tile, market option, stake). The server works out everything else: the price, whether the tile is valid, whether the market is open, who the user is (from the verified token, never from the payload).
- Guests can watch. Any message that spends or stakes Seeds requires a signed-in account.
- Apply the canon rate limits per user and per region on the server.

## One simulation, ever

Exactly one process may tick the world. Render starts a new instance before stopping the old one during a deploy, so:

- Take the Postgres advisory lock before the first tick. Without the lock, serve health checks and wait; do not tick and do not accept spends.
- On `SIGTERM`: stop accepting spends, finish the current tick, write a final snapshot, release the lock, close sockets, exit.
- On boot: load the latest snapshot and continue from its tick.

## The tick loop

- Fixed timestep (10 ticks per second) driven by an accumulator. If the process falls behind, run a bounded number of catch-up ticks and drop the rest; never spiral.
- Nothing inside a tick awaits. Database writes, snapshots and Claude calls are queued and run between ticks.
- The loop is the only caller of the simulation's tick function. Player actions become commands queued for the next tick.

## Spending Seeds

Every spend (a drop, a stake, a vote boost) is one database transaction that:

1. Looks up the request's idempotency key. If it exists, return the stored result and stop.
2. Checks the balance with the wallet row locked.
3. Writes the ledger row and the record of what was bought.

Only after the transaction commits does the command enter the simulation queue. Rules for the ledger itself are in `economy.md`.

## Sockets

- Verify the game token in the connection handshake. Reject expired or malformed tokens.
- World updates go to rooms. Anything about one user (wallet, their stakes) goes only to that user's sockets.
- Every request that changes something gets an acknowledgement: success with the result, or a stable error code.
- Send only what the client needs to draw. Hidden values that would spoil predictions (the random seed, future director events) never leave the server.

## The narrator is optional

A Claude outage, a slow response or a refusal must never delay a tick or block a spend. Narration runs off the tick loop with a timeout and falls back to templates. Rules: `ai-narrator.md`.

## Logging

Structured JSON logs. Include the tick number and season id. Never log tokens, keys, or email addresses.
