# Environment variables

Every environment variable EcoFight uses, as listed in [canon.md](../canon.md#9-system-names). "web" is `@ecofight/web` (Render service `ecofight-web`); "game" is `@ecofight/game-server` (Render service `ecofight-game`).

Adding a variable means: add it to canon, to this table, to the app's `.env.example`, to the app's startup validation, and to [render.yaml.example](render.yaml.example), in the same change.

## 1. Reference

Example values are illustrations. None is a real secret, and real secrets must never appear in this repository.

| Variable | Service | Required | Default | Example | Purpose and notes |
|---|---|---|---|---|---|
| `DATABASE_URL` | both | Yes (the game server starts without it outside production, watch-only: nothing is saved and nobody can hold Seeds) | none | `postgresql://ecofight:ecofight@localhost:5433/ecofight` | Postgres connection string. The game server's must keep its session: a direct connection or Supabase's **session-mode** pooler (port 5432), never the transaction-mode pooler (port 6543), because the advisory lock lives in the session. The web app may use the transaction-mode pooler. See [ADR 0007](../architecture/adr/0007-database-on-supabase.md). |
| `DATABASE_CA_CERT` | both | Yes when the database is Supabase | none | `-----BEGIN CERTIFICATE-----\n...` | The database's root certificate in PEM form (Supabase: Database settings, "Download certificate"), so the TLS connection is verified. Node's driver treats `sslmode=require` as "verify", and Supabase's certificate is not in Node's trust store, so without this the connection fails. Not needed for the local database. |
| `NEXT_PUBLIC_GAME_WS_URL` | web | Yes | `http://localhost:4000` | `http://localhost:4000` locally; `https://game.ecofight.example` in production | Public address of the game server that the browser's Socket.IO client connects to. The `NEXT_PUBLIC_` prefix means Next.js compiles it into the browser bundle **at build time**: changing it needs a rebuild. It is public by nature; never put a secret in a `NEXT_PUBLIC_` variable. |
| `BETTER_AUTH_SECRET` | web | Yes | none | `<32+ random bytes, base64>` | Signs and encrypts Better Auth sessions and stored keys. Changing it signs everyone out. |
| `BETTER_AUTH_URL` | web | Yes | none | `http://localhost:3000` locally; `https://ecofight.example` in production | The web app's own public origin. Used for auth callbacks and as the issuer (`iss`) of game tokens. No trailing slash. |
| `GAME_JWKS_URL` | game | Yes in production (without it, outside production, every connection is a guest) | none | `http://localhost:3000/api/auth/jwks` | Where the game server fetches the web app's public keys (JWKS) to verify game tokens. The path is provided by the Better Auth JWT plugin; confirm it at scaffold time. Keys are cached in memory. |
| `WEB_ORIGIN` | game | Yes | none | `http://localhost:3000` locally; `https://ecofight.example` in production | The single browser origin allowed to open sockets and call the game server's HTTP routes. Compared exactly with the request's `Origin` header: scheme, host and port, no trailing slash. Normally equal to `BETTER_AUTH_URL`. |
| `ANTHROPIC_API_KEY` | game | Optional | none | `sk-ant-...` (placeholder) | Claude API key for the narrator and director. If unset, the game server runs on template commentary only and makes no API calls, which is the normal local setup. Required in production for Old Kapok to speak. |
| `NARRATOR_MODEL` | game | Optional | `claude-opus-5-5` | `claude-haiku-5-5` | Model used for narrator and director calls. Switching for cost is the owner's decision; see [ai-narrator.md](../architecture/ai-narrator.md#7-cost). |
| `NARRATOR_INTERVAL_SECONDS` | game | Optional | `60` | `45` | Seconds between narrator calls. Cost is inversely proportional to it. |
| `DIRECTOR_INTERVAL_SECONDS` | game | Optional | `300` | `300` | Seconds between director pacing checks. |
| `WORLD_SEED` | game | Yes | none | `season-one` | Seed for the season's world generation. Any non-empty string; the engine hashes it into its PRNG state. Read only when a new season is created; the seed actually used is stored in `seasons.world_seed`, and a running season ignores later changes. |
| `WORLD_SIZE` | game | No | `500` | `120` | Tiles per side. Leave unset in production. A smaller world starts faster for local work. |
| `SEASON_LENGTH_HOURS` | game | Optional | `120` | `72` | Season length in real hours of simulation time (canon allows 72–168, that is 3–7 days; outside production anything from half an hour is accepted, to watch a whole season end to end). Read only when a new season is created. The Flood is always the final 6 hours. |
| `PORT` | both | Optional | `3000` (web) and `4000` (game) locally; set by Render in production (10000) | `4000` | Port the HTTP server listens on. Both apps bind `0.0.0.0`. Do not set it in the Blueprint. |
| `NODE_ENV` | both | Optional | `development` locally; Render sets `production` at runtime | `production` | Standard Node setting. Not set during Render builds, so dev dependencies are installed for the build. Do not set it in the Blueprint. |

Both apps validate their variables with a Zod schema at startup and exit with a clear message naming any that are missing or malformed. A game server that starts without `DATABASE_URL`, `GAME_JWKS_URL`, `WEB_ORIGIN` or `WORLD_SEED` is a bug in that validation.

## 2. How the URL variables fit together

Four variables describe two addresses and must be changed together:

| Address | Variables that contain it |
|---|---|
| Web origin (where the site is served) | `BETTER_AUTH_URL` (web), `WEB_ORIGIN` (game), the host part of `GAME_JWKS_URL` (game) |
| Game server address | `NEXT_PUBLIC_GAME_WS_URL` (web) |

Typical symptoms when they disagree:

| Symptom | Likely cause |
|---|---|
| Socket fails with `ORIGIN_NOT_ALLOWED` | `WEB_ORIGIN` differs from the address in the browser's address bar (`www`, port, `http` versus `https`, trailing slash) |
| Socket fails with `UNAUTHENTICATED` | `GAME_JWKS_URL` points at the wrong host, or the token's issuer does not match `BETTER_AUTH_URL` |
| Browser connects to an old or local game address in production | `NEXT_PUBLIC_GAME_WS_URL` was changed without rebuilding the web app |

## 3. Where values are set

### Locally

Each app reads its own file, which is **not committed**:

| File | Contains |
|---|---|
| `web-app/apps/web/.env.local` | `DATABASE_URL`, `NEXT_PUBLIC_GAME_WS_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` |
| `web-app/apps/game-server/.env.local` | `DATABASE_URL`, `GAME_JWKS_URL`, `WEB_ORIGIN`, `WORLD_SEED`, and optionally `ANTHROPIC_API_KEY`, `NARRATOR_MODEL`, `NARRATOR_INTERVAL_SECONDS`, `DIRECTOR_INTERVAL_SECONDS`, `SEASON_LENGTH_HOURS`, `PORT` |

- `.env*` files are listed in `.gitignore`. Each app has a committed `.env.example` with the variable names and safe placeholder values (created at scaffold time in Phase 1); copy it to `.env.local` and fill it in.
- Next.js loads `.env.local` by itself. The game server loads its file through its dev script (decided at scaffold time).
- **The local database.** `pnpm -C web-app --filter @ecofight/db local` starts a real PostgreSQL on port 5433 (user, password and database all `ecofight`), applies the migrations and stays up until Ctrl+C. It needs no Docker: the server binaries come from the `embedded-postgres` dev dependency and the data lives in `web-app/.local/pg`.
- Drizzle commands in `@ecofight/db` read `DATABASE_URL` from the environment of the shell that runs them. Point it at a local database. The `guard-bash` hook blocks push and migrate commands aimed at a non-local database.
- Claude Code is denied read access to `.env*` files by the project settings, so secrets do not enter AI context. Do not paste secret values into chats, issues or commit messages.

A minimal local setup needs no Claude key: leave `ANTHROPIC_API_KEY` unset and the narrator uses templates.

### On Render

Values are declared in the Blueprint (`render.yaml`) or entered in the Dashboard:

| Variable | How it is set on Render |
|---|---|
| `DATABASE_URL` | `sync: false`: entered in the Dashboard. The game server gets the Supabase **session-mode pooler** string (port 5432, user `postgres.<project-ref>`), the web app the **transaction-mode pooler** string (port 6543). Both end in `?sslmode=verify-full`. |
| `DATABASE_CA_CERT` | `sync: false` on both services: the certificate text, pasted in. |
| `BETTER_AUTH_SECRET` | `generateValue: true`: Render creates a random value once and keeps it. |
| `ANTHROPIC_API_KEY` | `sync: false`: entered in the Dashboard when the Blueprint is first created (Render prompts only then); afterwards edit it in the service's Environment page. |
| `BETTER_AUTH_URL`, `NEXT_PUBLIC_GAME_WS_URL`, `GAME_JWKS_URL`, `WEB_ORIGIN` | Plain `value` entries in the Blueprint; corrected after the first deploy and again when custom domains are added ([render.md](render.md#8-custom-domains-websocket-origin-and-cors)). |
| `NARRATOR_MODEL`, `NARRATOR_INTERVAL_SECONDS`, `DIRECTOR_INTERVAL_SECONDS`, `WORLD_SEED`, `SEASON_LENGTH_HOURS` | Plain `value` entries in the Blueprint, so changes are reviewed in Git. |
| `PORT`, `NODE_ENV` | Provided by Render. Not declared. |

A changed value takes effect only after the service is redeployed (for the game server this is a normal graceful handover). Keep non-secret values in the Blueprint and secrets only in the Dashboard, so there is one place to look for each. **Verify at deploy time** how a Blueprint sync treats a value that was also edited in the Dashboard.
