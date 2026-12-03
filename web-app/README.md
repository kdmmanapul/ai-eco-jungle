# web-app

The EcoFight code: a pnpm workspace in TypeScript.

**Status (2026-12-03):** every package is built and tested.

- **Simulation and harness:** complete.
- **Game server:** runs the world with snapshots and crash replay, streams it, checks game tokens, and handles stakes, drops, votes, sponsoring, the daily claim and the watch reward. Old Kapok's narrator and director are wired in.
- **Database package:** holds the ledger, markets, drops, votes, seasons and snapshots.
- **Web app:** sign-in, the 3D jungle with its panels, and the public season, creature and leaderboard pages with link previews.

Nothing has been deployed yet. The roadmap's done-when checks for Phases 2 to 4 still need a deployed run; see [the roadmap](../documentation/product/roadmap.md).

Each folder has a `CLAUDE.md` describing what belongs there.

## Layout

```
web-app/
├─ apps/
│  ├─ web/            @ecofight/web          Next.js site, sign-in, public pages and the 3D spectator view
│  └─ game-server/    @ecofight/game-server  The authoritative server: simulation loop, sockets, ledger, narrator
├─ packages/
│  ├─ sim/            @ecofight/sim          The deterministic simulation engine (pure, no I/O)
│  ├─ shared/         @ecofight/shared       Catalogs, message schemas, shared types
│  └─ db/             @ecofight/db           Database schema, migrations, queries
└─ tools/
   └─ sim-harness/    @ecofight/sim-harness  Headless balance and determinism tester
```

What may import what:

| Package       | May import                 |
| ------------- | -------------------------- |
| `shared`      | nothing from the workspace |
| `sim`         | `shared`                   |
| `db`          | `shared`                   |
| `sim-harness` | `sim`, `shared`            |
| `game-server` | `sim`, `shared`, `db`      |
| `web`         | `shared`, `db` (read-only) |

How the pieces work together is in [architecture/overview.md](../documentation/architecture/overview.md). The technology choices are in [architecture/tech-stack.md](../documentation/architecture/tech-stack.md).

## Running everything on your machine

There is no Docker. The local database is a real PostgreSQL started from Node (`embedded-postgres`), with its files in `web-app/.local/pg`. Production uses Supabase ([ADR 0007](../documentation/architecture/adr/0007-database-on-supabase.md)).

1. **Install:** `pnpm -C web-app install` (Node 24, pinned in `.node-version`).
2. **Env files:** copy `apps/web/.env.example` to `apps/web/.env.local` and `apps/game-server/.env.example` to `apps/game-server/.env.local`.
   - In the web app's file, set `BETTER_AUTH_SECRET` to 32 or more random characters (the file shows a command that makes one).
   - In the game server's file, uncomment `DATABASE_URL` and `GAME_JWKS_URL`. `SEASON_LENGTH_HOURS=1` lets you watch a season end.
   - Never commit these files.
3. **Database** (first terminal; leave it running): `pnpm -C web-app --filter @ecofight/db local`. It listens on port 5433 and applies the migrations on every start.
4. **Web app** (second terminal), on port 3000: `pnpm -C web-app dev:web`.
5. **Game server** (third terminal), on port 4000: `pnpm -C web-app dev:game`. It waits for the world lock, loads or creates the season, then logs `jungle is live`.
6. **Try it:** open http://localhost:3000. Create an account on `/sign-up` to receive 500 Seeds, then stake from the Predict panel or drop an item. The public pages are `/seasons`, `/season/1`, `/creature/<season>/<creature id>` and `/leaderboard`.

Variations:

- **Watch only.** Without `DATABASE_URL` the game server runs a jungle that nobody can spend in and nothing saves. The web app is still needed for its pages.
- **Narration from Claude.** Set `ANTHROPIC_API_KEY` in the game server's file. Without it, Old Kapok speaks from templates and no API calls are made.
- **Start over.** Stop the database and delete `web-app/.local/pg` to wipe every account, season and Seed.

## Commands

Run from the repo root:

```
pnpm -C web-app typecheck
pnpm -C web-app test
pnpm -C web-app lint
pnpm -C web-app sim:harness run
```

Some tests start a throwaway PostgreSQL of their own (a few seconds each). They need no running database and leave nothing behind.
