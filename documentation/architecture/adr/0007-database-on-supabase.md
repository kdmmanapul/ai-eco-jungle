# ADR 0007: the database runs on Supabase

- **Date:** 2026-12-03
- **Status:** Accepted. Replaces the "Render Postgres" choice in [tech-stack.md](../tech-stack.md) section 6; the two services stay on Render.

## Context

The plan was a Render Postgres database next to the two Render web services. The owner chose Supabase for the database instead, and no Docker anywhere: the machine used for development cannot run it, and the team does not want it in the workflow.

## Decision

The production database is a **Supabase project** (managed PostgreSQL). Only its Postgres is used: no Supabase client libraries, Auth, Realtime, Storage or Data API.

- **Same code.** The app still talks plain Postgres through Drizzle and node-postgres (`@ecofight/db`). Accounts stay on Better Auth, with its tables in the same database; the game server still verifies Better Auth's game tokens ([ADR 0001](0001-nextjs-plus-game-server.md)). Moving the database again later is a connection-string change.
- **Connections.** Supabase offers a direct connection (IPv6 unless the IPv4 add-on is bought), a shared pooler in **session mode** (port 5432, IPv4) and in **transaction mode** (port 6543, IPv4). Session-level features, including the advisory lock that keeps a second game server from ticking the world, survive only on a direct or session-mode connection. So:
  - `ecofight-game` uses the **session-mode pooler** (or the direct connection where the network has IPv6). Its lock connection and its pool both use it.
  - `ecofight-web` uses the **transaction-mode pooler**: it only runs short queries, and keeps its pool small.
  - Migrations run from the game server's pre-deploy step over its session-mode connection.
- **TLS, verified.** SSL enforcement is turned on in the project, and both apps verify the server against Supabase's root certificate, passed in `DATABASE_CA_CERT`. (Node's driver treats `sslmode=require` as "verify", and Supabase's certificate is not in Node's default trust store, so without the CA the connection fails rather than going unverified.)
- **Nothing exposed by the Data API.** Supabase exposes tables in the `public` schema to its `anon` and `authenticated` roles through an automatic REST API. EcoFight does not use it, so: the Data API is turned off in the project settings, and a migration also enables row level security with no policies on every table and revokes those roles' privileges, so that a later settings change cannot expose the ledger, password hashes or signing keys. A test checks that every table has row level security on.
- **Two projects.** One Supabase project for production and one for development and previews. Tests never use either: they start a throwaway PostgreSQL on the developer's machine (`embedded-postgres`, no Docker), and so does `pnpm -C web-app --filter @ecofight/db local` for offline work.

## Consequences

- The database leaves Render's private network: the services reach it over the internet, through TLS. Pick the Supabase region closest to the Render region; every query pays the distance.
- Connection budget: on the smallest compute sizes Supabase allows 60 Postgres connections and a pool of 15 per user and database in the shared pooler. The game server uses at most 11 (a pool of 10 and the lock), the web app at most 5. Keep well inside the limits; Supabase's own services use some.
- The free plan pauses a project after 7 days of low activity and suits development only. Production needs a paid plan (backups, no pausing, and more than the free plan's 500 MB recommended size, which world snapshots would outgrow).
- Point-in-time recovery, backups and storage alerts move from Render's dashboard to Supabase's.
- The production Postgres major version is Supabase's; the local test server should be the same major version. Check it when the project is created and pin `embedded-postgres` to match.
- The `ecofight-db` Render resource and every `fromDatabase` reference leave the Blueprint; `DATABASE_URL` and `DATABASE_CA_CERT` become secrets entered in the Render dashboard.
