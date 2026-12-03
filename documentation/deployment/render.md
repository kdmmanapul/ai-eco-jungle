# Deploying EcoFight on Render (with the database on Supabase)

How EcoFight runs on [Render](https://render.com), with its database on [Supabase](https://supabase.com) ([ADR 0007](../architecture/adr/0007-database-on-supabase.md)): which services exist, what each needs, how deploys and shutdowns work, and how to operate it. Service names and environment variables come from [canon.md](../canon.md); every variable is described in [env-vars.md](env-vars.md); the draft Blueprint is [render.yaml.example](render.yaml.example). The system itself is described in [architecture/overview.md](../architecture/overview.md).

Render facts in this document were checked against Render's documentation on 2026-12-01. Items marked **verify at deploy time** were not confirmed or are likely to change (prices above all). The first deploy happens in Phase 2 ([roadmap.md](../product/roadmap.md)).

## 1. Services

A Render **web service** is a long-running process with a public HTTPS address; it also accepts WebSocket connections. A **Blueprint** is a `render.yaml` file at the repository root that declares all services, so the setup is reviewed and versioned like code.

| Service | Type | Plan class | Why |
|---|---|---|---|
| `ecofight-web` | Web service, Node | Smallest **paid** instance to start | Free web services spin down after 15 minutes without traffic and take about a minute to wake, which is a poor first impression and breaks the JWKS endpoint the game server depends on. Paid also allows more than the free tier's limits. |
| `ecofight-game` | Web service, Node, **exactly 1 instance** | **Paid**, never free. Start with the smallest paid instance; move up one size if tick time or memory alerts fire | A free instance spinning down would freeze the simulation. The pre-deploy command (migrations) is only available on paid instances. The simulation is single-threaded, so more CPU cores do not help; a faster or less shared core does. |
| `ecofight-db` | A Supabase project (not on Render) | **Paid** for production | The free plan pauses a project after 7 days of low activity and is for development only. A paid plan has backups and no pausing. Use a second, free project for development. |
| Render Key Value | not in the MVP | n/a | Added in Phase 5 with the Socket.IO Redis adapter when one process can no longer fan out to all spectators. |

Put the two services in one Render region and the Supabase project in the nearest Supabase region: every query crosses the internet between them, over TLS. Neither region can be changed after creation.

### Setting up the Supabase project

1. Create the project (paid plan for production). Note the Postgres major version it runs and pin `embedded-postgres` in `web-app/packages/db` to the same major, so the tests run on what production runs.
2. **Database settings:** turn on "Enforce SSL on incoming connections" and download the root certificate; it becomes `DATABASE_CA_CERT` on both services.
3. **Data API settings:** turn the Data API off. EcoFight never uses it, and with it on, Supabase serves the tables in `public` over REST. The migrations also enable row level security on every table and revoke the `anon` and `authenticated` roles, as a second lock on the same door.
4. **Connection strings** (Connect button): the **session-mode pooler** (port 5432, user `postgres.<project-ref>`) for `ecofight-game`, and the **transaction-mode pooler** (port 6543) for `ecofight-web`. Add `?sslmode=verify-full` to both. The game server must not use the transaction-mode pooler: the world lock lives in its session, and transaction mode hands sessions around.
5. Connection budget: the smallest sizes allow 60 Postgres connections and a pooler pool of 15. The game server uses up to 11, the web app up to 5.

## 2. Repository layout and build commands

The repository root is `ecofight/`; the pnpm workspace is in `web-app/`. The Blueprint does **not** set `rootDir`. Commands run from the repository root and point pnpm at the workspace with `-C web-app`, so `assets/` and the shared packages stay reachable during the build.

| | `ecofight-web` | `ecofight-game` |
|---|---|---|
| Build | `corepack enable && pnpm -C web-app install --frozen-lockfile && pnpm -C web-app --filter @ecofight/web build` | `corepack enable && pnpm -C web-app install --frozen-lockfile && pnpm -C web-app --filter @ecofight/game-server build` |
| Pre-deploy | none | `pnpm -C web-app --filter @ecofight/db migrate` |
| Start | `pnpm -C web-app --filter @ecofight/web start` | `pnpm -C web-app --filter @ecofight/game-server start` |
| Health check | `/api/health` | `/health` |

- Node is pinned by the root `.node-version` file (24). **Verify at deploy time** that the build log shows Node 24; if not, set the `NODE_VERSION` environment variable.
- Render sets `NODE_ENV=production` at runtime only, not during the build, so `pnpm install` includes the dev dependencies the build needs.
- **Verify at deploy time** that `pnpm` (enabled through Corepack during the build) is also on the path for the pre-deploy and start commands, and that the pnpm version pinned in `web-app/package.json` is the one used. If not, start with `node` directly (for example `node web-app/apps/game-server/dist/index.js`).
- `buildFilter` paths are relative to the repository root. Each service lists its own app plus the packages it imports, so a change to the game server does not redeploy the web app, and a documentation change redeploys nothing.
- Both apps must listen on `0.0.0.0` and on the port in `PORT` (Render's default is 10000).

## 3. First deploy, step by step

1. **Prerequisites.** The code is in a Git repository on a provider Render can read. Phase 2 code exists: both apps build, `/api/health` and `/health` respond, migrations exist. Have the Anthropic API key ready (optional for a first deploy: without it the narrator uses templates).
2. **Create the Blueprint.** Copy `documentation/deployment/render.yaml.example` to the repository root as `render.yaml`. Choose the region and plan values, then commit and push.
3. **Validate it.** Check the file against Render's current Blueprint specification (field names and plan identifiers change over time). Render validates the file when you create the Blueprint and reports errors before anything is created.
4. **Create the Blueprint in the Render Dashboard** (New → Blueprint, select the repository). Render lists `ecofight-web` and `ecofight-game` and asks for the values marked `sync: false`: `DATABASE_URL` and `DATABASE_CA_CERT` for each (section 1, "Setting up the Supabase project") and `ANTHROPIC_API_KEY`. Note that Render prompts for these only on initial creation.
5. **Let the first deploy run.** Both services build, the game server's pre-deploy command applies migrations, and both services start.
6. **Fix the cross-service URLs.** Each service gets an address of the form `https://<name>.onrender.com`; if the name was taken, Render adds a suffix. Compare the real addresses with the four URL variables (`BETTER_AUTH_URL`, `NEXT_PUBLIC_GAME_WS_URL`, `GAME_JWKS_URL`, `WEB_ORIGIN`) and correct them in `render.yaml`. `NEXT_PUBLIC_GAME_WS_URL` is compiled into the browser bundle at build time, so the web app must be **rebuilt**, not just restarted, after it changes.
7. **Check health.** Open `https://<web>/api/health` and `https://<game>/health`. The game server's response should report `role: "live"` and a rising tick.
8. **Check the world.** Open the site as a guest: the jungle should appear and move. In the game server logs, confirm "advisory lock acquired", "season created" (first boot) and a "snapshot saved" line every 30 seconds.
9. **Check persistence.** Trigger a manual deploy of `ecofight-game` and confirm in the logs that the old instance saved a `shutdown` snapshot and the new one resumed from that tick (section 4).
10. **Set up alerts and notifications** (section 9), then custom domains (section 8) when ready.

## 4. The deploy-overlap problem and the advisory lock

Render deploys without downtime. For a web service the sequence is:

1. Build the new version. Run the pre-deploy command.
2. Start a new instance. The old instance keeps serving.
3. When the new instance passes its health check (it has 15 minutes), route incoming traffic to it.
4. **60 seconds later**, send `SIGTERM` to the old instance.
5. If the old process is still running after the shutdown delay (30 seconds by default, `maxShutdownDelaySeconds` up to 300), send `SIGKILL`.

Between steps 2 and 5, **two game server processes are alive for over a minute**. If both ticked, there would be two diverging worlds writing snapshots and settling markets.

**Solution: a Postgres advisory lock.** An advisory lock is a named lock that Postgres holds for a database session and releases automatically when that session ends, however it ends.

- On boot, the game server opens one dedicated database connection and tries `pg_try_advisory_lock(<fixed key>)` twice per second.
- **Without the lock it is in standby:** it serves `/health` with status 200 and `role: "standby"`, accepts socket connections, answers `season:state` with `simStatus: "standby"`, rejects spends with `UNAVAILABLE`, and does not load, tick or write anything.
- **With the lock it becomes live:** it loads the newest snapshot, replays commands logged after it, and starts the tick loop.
- The health check must pass in standby. If health depended on holding the lock, the new instance would never become healthy, Render would never stop the old one, and the deploy would fail after 15 minutes.

What spectators experience during a deploy: those already connected stay on the old instance and keep watching until it shuts down, then reconnect to the new one and get a fresh snapshot, a pause of a few seconds. Those who arrive during the overlap land on the standby instance and see a waiting banner for up to about a minute. (**Verify at deploy time** that established WebSocket connections do stay on the old instance until `SIGTERM`.)

Rules that keep the lock sound:

- The lock connection keeps its session: Supabase's session-mode pooler or a direct connection, never the transaction-mode pooler, which hands the session to someone else between transactions.
- If the lock connection drops, the server pauses the tick loop immediately and behaves as standby until it holds the lock again. Before resuming from memory it checks that no newer snapshot was written by another instance; if one was, it reloads from the database.
- `numInstances` stays at 1 and autoscaling stays off. A second permanent instance would sit in standby forever while receiving half the connections.
- A possible later improvement: the standby asks the live instance to hand over as soon as it receives its first spectator connection, which shortens the waiting banner. Not needed for the MVP.

## 5. Graceful shutdown sequence

On `SIGTERM` the live game server does the following, in order. The target is under 10 seconds; `maxShutdownDelaySeconds` is set to 60 in the Blueprint for margin.

1. Mark itself as shutting down: new spend requests get `UNAVAILABLE` (clients retry with the same idempotency key against the new instance).
2. Let the current tick finish, then stop the tick loop.
3. Wait for in-flight database transactions and discard in-flight Claude calls.
4. Save a final world snapshot with kind `shutdown` and wait for the write to commit.
5. Release the advisory lock and close the lock connection. The standby instance acquires it within half a second.
6. Send `season:state` with `simStatus: "standby"` and close all sockets, so clients reconnect to the new instance.
7. Close the HTTP server and the database pool, and exit with code 0.

If the process is killed before step 4 (a crash, or a hang until `SIGKILL`), Postgres releases the lock when the connection dies and the next instance restores from the last periodic snapshot plus the command log. The standby instance, when it receives `SIGTERM`, just closes its sockets and exits.

## 6. Migrations

- Migrations are SQL files generated by Drizzle and committed with the code ([data-model.md](../architecture/data-model.md#8-migration-workflow-drizzle)).
- They run in the **`preDeployCommand` of `ecofight-game` only**: after the build, before the new version starts, on a separate instance. If the command fails, the deploy stops and the running version is untouched. Only one service runs migrations so two deploys never apply them concurrently; `web-app/packages/db/**` is in the game server's build filter, so every schema change redeploys it.
- **Every migration must work with the previous release's code.** The old game server keeps running against the new schema during the overlap, and the web app deploys independently. Add columns and tables first; remove or rename in a later release once no running code uses the old shape.
- Changes to the snapshot layout need a `schemaVersion` bump and an upgrade step in `@ecofight/sim`, or the new version cannot load the running world ([simulation.md](../architecture/simulation.md#9-snapshot-format-and-restore)).
- Never run `drizzle-kit push` or hand-written DDL against the production database.

## 7. Health checks

Render sends an HTTP GET to `healthCheckPath` every few seconds; 2xx or 3xx within 5 seconds is healthy. During a deploy the new instance must become healthy within 15 minutes. In normal operation, 15 seconds of failures removes the instance from routing and 60 seconds of failures restarts it.

| Endpoint | Returns 200 when | Returns 503 when | Body |
|---|---|---|---|
| `ecofight-web` `/api/health` | The Next.js server can answer | never deliberately | `{ status }` |
| `ecofight-game` `/health` | The process is up, in `live` or `standby` role | It is live, not paused, and the tick loop has not advanced for 10 seconds (a hung loop: let Render restart it) | `{ status, role, tick, lastSnapshotAgeSeconds, dbOk, narrator }` |

Health endpoints must **not** fail because the database or the Claude API is unreachable. A restart would not fix either, and for the game server it would throw away the in-memory world. Database state is reported in the body (`dbOk`) and alerted on separately. Health endpoints must not check the `Host` header or require auth.

## 8. Custom domains, WebSocket origin and CORS

Planned shape: the site on one hostname (for example `ecofight.example`) and the game server on a subdomain (`game.ecofight.example`).

1. Add each custom domain to its service in the Dashboard and create the DNS records Render shows. Render issues and renews TLS certificates (**verify at deploy time**).
2. Choose **one** canonical web origin (with or without `www`) and redirect the other to it. `WEB_ORIGIN` is a single exact origin.
3. Update the four URL variables together: `BETTER_AUTH_URL` and `WEB_ORIGIN` to the web origin, `GAME_JWKS_URL` to the JWKS path on the web origin, `NEXT_PUBLIC_GAME_WS_URL` to the game hostname. Then rebuild the web app and restart the game server.

How cross-origin access is controlled on the game server:

- **WebSocket connections:** browsers do not enforce CORS on WebSocket upgrades, so the server itself rejects any connection whose `Origin` header is not exactly `WEB_ORIGIN` (Socket.IO's `allowRequest` hook).
- **HTTP routes** on the game server (the few authenticated routes such as the daily claim): CORS allows only `WEB_ORIGIN`, with the methods and headers actually used.
- **No cookies cross origins.** The session cookie belongs to the web origin only. The game server authenticates with the game token sent in the Socket.IO handshake, so no cross-site cookie settings are needed.
- The `Origin` check stops other websites from embedding the game socket; it does not stop non-browser clients, which is why every message is also authenticated, validated and rate-limited.
- Use `https://` and `wss://` only. Render terminates TLS; the apps speak plain HTTP behind it.

## 9. Logs and alerts

Both apps write structured JSON logs to standard output; Render shows them per service and can forward them to an external log service (**verify at deploy time** which stream targets are available). Every log line from the game server carries the instance id, role and tick.

Turn on Render's notifications for failed deploys and unhealthy services. Beyond that, alert on these signals from the logs:

| Signal | Condition | Why it matters |
|---|---|---|
| Tick duration | p99 above 20 ms for 5 minutes, or any tick above 100 ms | The simulation is falling behind real time |
| Snapshot age | No successful snapshot for 90 seconds, or any snapshot write failure | Crash-recovery window is growing |
| Advisory lock | "lock lost", or standby for more than 3 minutes outside a deploy | The world is not ticking |
| Deploy handover | No `shutdown` snapshot logged during a deploy | The old instance was killed before saving |
| Ledger check | Any mismatch from the scheduled balance check | A ledger invariant is broken: stop spends and investigate |
| Narrator | Circuit breaker opened; refusals; `cache_read_input_tokens` at zero; daily token spend above the budget | Commentary degraded or cost rising |
| Database | Connection errors, slow queries, storage above 80% of the plan | Snapshots are the main storage consumer |
| Process | Memory above 80% of the instance, restarts, unhandled rejections | Leak or crash loop |
| Abuse | Spikes in `RATE_LIMITED` or `INVALID_PAYLOAD` per IP or user | Someone is probing the socket |

## 10. Rough monthly cost

Prices change; fill this in from [Render's pricing page](https://render.com/pricing) at deploy time. Do not treat any figure remembered from elsewhere as current.

| Item | Plan chosen | Monthly cost |
|---|---|---|
| `ecofight-web` web service | `<plan>` | `<verify>` |
| `ecofight-game` web service | `<plan>` | `<verify>` |
| `ecofight-db` Supabase plan and compute | `<plan>` | `<verify>` on Supabase's pricing page |
| `ecofight-db` storage | `<GB>` | `<verify>` |
| Workspace plan (affects recovery window, rollback history, team seats) | `<plan>` | `<verify>` |
| Outbound bandwidth beyond the included amount | world deltas to all spectators, 5 per second | `<verify>` |
| Claude API (not Render) | model and interval from env vars | see [ai-narrator.md](../architecture/ai-narrator.md#7-cost): about $26/day at defaults on `claude-opus-5-5` before caching, under $1/day on `claude-haiku-5-5` |

At the defaults, the Claude API is likely the largest line by a wide margin, and bandwidth is the one that grows with audience. Measure bytes per spectator per second in Phase 2.

## 11. Operations checklist

**Deploy.** Push to the deploy branch; watch the game server log for "shutdown snapshot saved" then "resumed at tick N" on the new instance. Avoid deploying the game server during The Flood or within minutes of a market settling.

**Roll back a bad release.**
1. In the Dashboard, open the service's Deploys page and choose Rollback on the last good deploy. Render reuses that deploy's build, so it is quick. A Dashboard rollback turns auto-deploy off; turn it back on after the fix is merged.
2. A rollback does **not** revert the database. Because migrations are backward-compatible with the previous release (section 6), rolling back one release is safe. Rolling back further needs a check of every migration in between.
3. If the bad release bumped the snapshot `schemaVersion`, the old code cannot read snapshots the new code wrote. Mark those snapshots discarded (next procedure) so the old code resumes from the last one it understands, or fix forward instead.

**Restore the world from an earlier snapshot** (for example after a simulation bug corrupted the world).
1. Suspend `ecofight-game` so nothing writes new snapshots.
2. In `world_snapshots`, find the snapshot to return to (by `tick` or `created_at`) and set `discarded_at = now()` on every later snapshot of that season. Delete or mark the `command` rows in `sim_events` after that tick if they should not be replayed.
3. Resume the service. It loads the newest snapshot that is not discarded.
4. The ledger is never rewound. Markets settled after the restored tick stay settled; drops paid for after it are refunded with compensating ledger entries. Write down what was done. An admin script for steps 2 and 4 is to be built in Phase 3; until then this is manual SQL, reviewed by a second person.

**Restart a season** (end the current one early and begin a new one).
1. Announce it. Open markets must be voided and their stakes refunded with ledger entries, never deleted.
2. Run the end-season admin action (built in Phase 4): it refunds, marks the season `ended` and writes a `season-end` snapshot.
3. Change `WORLD_SEED` if a different world is wanted, and `SEASON_LENGTH_HOURS` if needed.
4. Restart `ecofight-game`. With no running season it creates the next one from the seed.

**Restore the database** (data loss or corruption in Postgres itself). Use Supabase's backups or point-in-time recovery (Database → Backups; what is available depends on the plan). A restore to a new project gives new connection strings. Check it, point `DATABASE_URL` of both services at it, and redeploy. The recovery window depends on the workspace plan (**verify at deploy time**).

**Rotate a secret.** Change the value in the Dashboard and redeploy the affected service. Rotating `BETTER_AUTH_SECRET` signs everyone out. `ANTHROPIC_API_KEY` can be rotated at any time.

**Routine.** Weekly: check database storage and snapshot pruning, review narrator spend from the `narrations` table, check the ledger audit result. Before each season: run the harness on the planned seed.
