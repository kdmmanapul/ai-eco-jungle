# Tech stack

Every technology choice for EcoFight, why it was made, and the main alternative that was rejected. The structure these pieces form is described in [overview.md](overview.md).

**Versions.** This document names major versions only where the choice depends on one (Node 24). Exact versions of every dependency are pinned at scaffold time in Phase 1 (see [roadmap.md](../product/roadmap.md)) through `pnpm-lock.yaml`, and installs in CI and on Render use `--frozen-lockfile`. Do not copy version numbers from memory into `package.json`; install the current release and let the lockfile record it.

## 1. The framework decision: Next.js plus a game server

The decision that matters most is not Next.js versus Vite. It is that the simulation must run in **one always-on, authoritative Node process** that streams the world over WebSockets. Next.js route handlers cannot hold WebSockets, and a Vite app is only static files, so neither can host the world. A separate game server is needed either way.

With that settled, the comparison for the website itself:

| | Next.js (App Router) | Vite + React SPA |
|---|---|---|
| Public pages that search engines index (seasons, creature profiles, leaderboards) | Yes: server-side rendering is built in | No: needs an extra prerender step |
| Link previews when sharing ("Kira the Jaguar survived day 12!") | Yes: `next/og` generates share images | No: needs a separate service |
| Auth, pages that read the database, API routes | Built in | Must be built on the game server |
| Dev speed, simplicity, bundle size | Heavier, more conventions | Better: very fast, minimal |
| Live canvas (WebGL) | Works as a client-only component | Better: natural fit |
| Render hosting | Web service (`next start`) on a paid instance that never sleeps | Static site (free CDN) |

**Decision: Next.js.** EcoFight is a spectator and social product: shareable creature and season pages and search visibility drive growth, and Next.js does those well. Its weak spots (WebSockets, long-running loops) are covered by the game server. Vite would be the better pick only for a pure game client with no public pages. Recorded in [ADR 0001](adr/0001-nextjs-plus-game-server.md).

## 2. Language, runtime and workspace

| Choice | Why | Main alternative rejected |
|---|---|---|
| **TypeScript everywhere** | One language for browser, server, simulation and tools means the simulation's types, the catalogs and the message schemas are shared without translation. Strict mode is on in every package. | A Rust or Go simulation core: faster, but the world is about 1,000 entities at 10 ticks per second, which TypeScript handles with a large margin (see [simulation.md](simulation.md#10-performance-budget)), and a second language would split the codebase. |
| **Node 24 (LTS)**, pinned by a root `.node-version` file | Long-term-support release; Render reads `.node-version`. The local machine had Node 23, which is end-of-life: upgrade locally. | Bun or Deno: fewer guarantees with the libraries below and with Render's native Node runtime. |
| **pnpm workspaces** under `web-app/` | Strict dependency isolation (a package cannot import something it did not declare), fast installs, and `--filter` to build one app. Enabled with `corepack enable`. | npm workspaces: looser hoisting hides missing dependencies. Turborepo or Nx on top: not needed for six packages; add later if build times hurt. |

## 3. Web app (`@ecofight/web`)

| Choice | Why | Main alternative rejected |
|---|---|---|
| **Next.js (App Router) + React** | See section 1. Server components do the read-only database queries for public pages. | Vite SPA (table above). |
| **Tailwind CSS** | Utility classes keep styling next to markup and make the canon palette available as theme tokens (`canopy-900`, `amber-400`, ...). | CSS Modules: fine, but slower to iterate and harder to keep consistent with the palette. |
| **Three.js** | A 3D WebGL renderer that draws thousands of the same model in one call (instancing), with real light, shadow and a camera that can turn and tilt. Loaded as a client-only component with `next/dynamic` and `ssr: false`, because it needs a browser graphics context. Chosen after comparing 2D and 3D prototypes ([ADR 0006](adr/0006-full-3d-with-threejs.md)). | PixiJS (2D): the first choice (ADR 0004), dropped because a fixed camera hides the action and depth has to be faked. A game engine such as Babylon.js or PlayCanvas: more than the client needs. |
| **Better Auth** with the **anonymous** plugin and the **JWT/JWKS** plugin | Runs inside the Next.js app with its tables in our own Postgres, so there is no external auth vendor. The anonymous plugin gives guests a session so they can watch; the JWT plugin signs the game token and publishes public keys the game server uses to verify it. | Auth.js (NextAuth): no built-in anonymous users or JWKS issuing. A hosted provider (Clerk, Auth0): monthly cost and user data outside our database. |

## 4. Game server (`@ecofight/game-server`)

| Choice | Why | Main alternative rejected |
|---|---|---|
| **Fastify** | Small, fast HTTP layer for `/health` and a few authenticated routes, with structured JSON logging (pino) built in. | Express: slower, no built-in schema validation or logging. A bare `http` server: would re-implement routing and logging. |
| **Socket.IO** | Gives reconnection, acknowledgements (request/response over the socket, used for `drop:place` and `prediction:place`), rooms (per-user wallet updates) and a Redis adapter for the later scaling step. | Raw `ws`: lighter, but we would rebuild all four features. Colyseus: a game-room framework that wants to own state synchronisation, which conflicts with our own snapshot/delta design. |
| **msgpack parser** for Socket.IO | Binary encoding makes world deltas noticeably smaller than JSON and carries typed arrays without base64. | Default JSON parser: larger messages 5 times per second to every spectator. Protobuf: smaller still, but needs a schema compiler and a second source of truth next to Zod. |
| **Exactly one instance + Postgres advisory lock** | One process owning the world removes distributed-state problems entirely. The lock makes "exactly one" a guarantee, including during Render's deploy overlap. | Multiple simulation nodes with shared state: far more complex than the MVP needs. |

## 5. Simulation and shared code

| Choice | Why | Main alternative rejected |
|---|---|---|
| **A pure, deterministic engine in `@ecofight/sim`** | Determinism allows headless balance testing, exact crash recovery (snapshot + replayed commands) and reproducible bug reports. Purity (no I/O) keeps it usable in the server, the harness and tests. | Simulation code mixed into the game server: cannot be fast-forwarded or tested without sockets and a database. |
| **Utility AI** for creature decisions | Each action gets a score from the creature's needs and surroundings; the highest wins. Easy to tune with numbers, easy to explain in a creature's stat panel. | Behaviour trees: more structure than eight actions need. An LLM per creature: far too slow and expensive, and not deterministic. See [ADR 0003](adr/0003-hybrid-ai-rule-sim-plus-claude-narrator.md). |
| **Zod** in `@ecofight/shared` | One schema per Socket.IO message gives both the runtime validation the trust boundary requires and the static TypeScript type, from one definition. | Hand-written type guards: drift from the types. JSON Schema + Ajv: types must be generated in a separate step. |

## 6. Data

| Choice | Why | Main alternative rejected |
|---|---|---|
| **Postgres on Supabase** | Transactions for the ledger, unique constraints for idempotency keys, advisory locks for the single-instance guarantee, `jsonb` for flexible event payloads. One database for both apps. Hosted by Supabase (only its Postgres: no Supabase Auth, Realtime or Data API), chosen by the owner over Render Postgres ([ADR 0007](adr/0007-database-on-supabase.md)). Tests and offline work use a throwaway local PostgreSQL from `embedded-postgres`, with no Docker. | Render Postgres: the first plan, private network to the services. SQLite on a disk: one writer only and no managed backups. MongoDB: weaker fit for ledger invariants. |
| **Drizzle ORM** in `@ecofight/db` | Schema written in TypeScript, SQL-like queries with full types, plain SQL migration files that are reviewed and committed. Light enough to use from both apps. | Prisma: heavier runtime and a separate schema language. Raw SQL only: no shared types. |
| **Render Key Value + Socket.IO Redis adapter: later** | Needed only when one game server process cannot fan out to all spectators (Phase 5). Not part of the MVP. | Adding it now: cost and moving parts without a measured need. |

## 7. AI

| Choice | Why | Main alternative rejected |
|---|---|---|
| **`@anthropic-ai/sdk`**, model from the `NARRATOR_MODEL` env var (default `claude-opus-5-5`) | Claude writes the narration and picks pacing events; the model is a one-line configuration change so the owner controls the quality/cost trade-off. Structured outputs give validated JSON; prompt caching cuts input cost. See [ai-narrator.md](ai-narrator.md). | Template-only commentary: free but repetitive; kept as the fallback. An agent framework: unnecessary for two single-shot calls. |

## 8. Tooling

| Choice | Why | Main alternative rejected |
|---|---|---|
| **Vitest** | Fast TypeScript-native test runner; the same runner for every package. Determinism tests (same seed twice, snapshot/restore round trip) live in `@ecofight/sim`. | Jest: slower and needs transform configuration for ESM TypeScript. |
| **Biome** | One fast tool for linting and formatting, one config file at the workspace root. | ESLint + Prettier: two tools, more configuration, slower. Revisit only if a needed lint rule is missing. |
| **`@ecofight/sim-harness`** | A headless CLI that runs whole seasons across many seeds and fails when balance drifts; used by people, by Claude Code and by CI before any rule change is merged. | Tuning by watching the live world: slow and not repeatable. |

## 9. Hosting

| Choice | Why | Main alternative rejected |
|---|---|---|
| **Render**: two web services and one Postgres, defined in a Blueprint (`render.yaml`) | Supports long-lived WebSocket connections on ordinary web services, managed Postgres, zero-downtime deploys, health checks and pre-deploy commands, all described in one file in the repository. See [render.md](../deployment/render.md). | Vercel for the web app: excellent for Next.js, but the game server cannot run there, so we would operate two platforms. A single VPS: cheapest, but we would manage TLS, deploys, backups and restarts ourselves. |

## 10. Things deliberately not in the stack

- **No state-management library** (Redux, Zustand) until a concrete need appears. The canvas keeps its own world mirror outside React; React only renders panels fed by small subscriptions.
- **No GraphQL or tRPC.** The web app reads the database in server components; the game talks over Socket.IO with Zod-validated messages.
- **No message queue or background-job service.** The game server's timers and tick-driven schedule cover the MVP.
- **No payment provider.** There is no real money in the MVP; see [ADR 0002](adr/0002-no-real-money-mvp.md).
