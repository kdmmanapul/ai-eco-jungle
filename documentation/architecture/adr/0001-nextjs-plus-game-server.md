# ADR 0001: Next.js web app plus a separate game server

- **Date:** 2026-12-01
- **Status:** Accepted

## Context

EcoFight has two very different workloads:

1. A **world that never stops**: a simulation ticking 10 times per second, streamed to every spectator over WebSockets, that must keep running when nobody is making requests.
2. A **website**: sign-in, public pages that search engines and link previews can read (seasons, creature profiles, leaderboards), share images.

The project owner leaned toward Next.js. Next.js route handlers cannot hold WebSocket connections or a long-running loop, and a Vite single-page app is only static files. Whichever front-end framework is chosen, something else has to host the world.

## Decision

Build two deployable apps in one pnpm workspace under `web-app/`:

- `apps/web` (`@ecofight/web`, Render service `ecofight-web`): Next.js with the App Router. It serves pages, runs Better Auth, performs read-only database queries for public pages, generates share images, and issues a short-lived signed game token.
- `apps/game-server` (`@ecofight/game-server`, Render service `ecofight-game`): Node with Fastify and Socket.IO. **Exactly one instance.** It owns the tick loop, drops, prediction markets, the Seeds ledger, the narrator and director, and world snapshots. It verifies game tokens against the web app's public keys (JWKS), so the two services share no secret.

Shared code lives in `packages/sim`, `packages/shared` and `packages/db`. A Postgres advisory lock guarantees that only one game server simulates, including during Render's deploy overlap.

## Consequences

- The web app can be redeployed, scaled or even be down without stopping the jungle.
- Public pages get server-side rendering and share images without extra infrastructure.
- Two services to deploy and monitor, and two origins: the game server must check the browser's `Origin` and the client needs the game server's address (`NEXT_PUBLIC_GAME_WS_URL`) at build time.
- The game server is a single point of failure and a vertical-scaling limit. Both are accepted for the MVP: snapshots every 30 seconds bound the loss, and fan-out through Render Key Value is the planned later step ([realtime-protocol.md](../realtime-protocol.md#8-later-scaling-path)).
- All writes to game data go through one process, which keeps the ledger simple and safe.
- The PixiJS canvas must be a client-only component (`next/dynamic`, `ssr: false`).

## Alternatives considered

- **Vite + React SPA plus the same game server.** Faster builds and a natural fit for a canvas, hosted free as a static site. Rejected because public, indexable, shareable pages are central to how a spectator product grows, and they would need a separate prerender step and a separate share-image service. Auth and database-backed pages would move onto the game server, mixing website concerns into the process that must stay lean.
- **A custom Next.js server with Socket.IO attached.** One service instead of two. Rejected: it ties website deploys to simulation restarts, loses Next.js optimisations that assume the standard server, and makes the "exactly one instance" rule apply to the website too.
- **Serverless functions plus a managed realtime service.** Rejected: the simulation is a stateful loop, which is the one thing serverless platforms do not run.

The full comparison table is in [tech-stack.md](../tech-stack.md#1-the-framework-decision-nextjs-plus-a-game-server).
