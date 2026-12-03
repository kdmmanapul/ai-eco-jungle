import { guestVerifier, jwksVerifier } from "./auth";
import { readEnv, seedFromText } from "./env";
import { runLive } from "./live";
import { anthropicClient } from "./narrator/claude";
import { createGameServer } from "./server";
import { createShow } from "./show";
import { createWorldHost } from "./world-host";

// Starts the one jungle and serves it. Run with `pnpm -C web-app dev:game`.
// With DATABASE_URL it is the real thing (live.ts). Without it (local work only) it runs watch-only: a world in memory,
// nothing saved, and nobody can hold Seeds.
const env = readEnv();
if (env.DATABASE_URL) {
  await runLive({ ...env, DATABASE_URL: env.DATABASE_URL });
} else {
  watchOnly();
}

function watchOnly(): void {
  const host = createWorldHost({ seed: seedFromText(`${env.WORLD_SEED}#1`), size: env.WORLD_SIZE });
  const server = createGameServer(host, {
    webOrigin: env.WEB_ORIGIN,
    logger: env.NODE_ENV !== "test",
    verifyToken: env.GAME_JWKS_URL
      ? jwksVerifier({ jwksUrl: env.GAME_JWKS_URL, issuer: env.WEB_ORIGIN })
      : guestVerifier(),
  });
  const log = (message: string, details: Record<string, unknown>) =>
    server.app.log.info({ ...details, tick: host.world.meta.tick, seasonId: host.seasonId }, message);
  const show = createShow({
    host,
    server,
    model: env.ANTHROPIC_API_KEY ? anthropicClient({ apiKey: env.ANTHROPIC_API_KEY, model: env.NARRATOR_MODEL }) : null,
    narratorIntervalMs: env.NARRATOR_INTERVAL_SECONDS * 1000,
    directorIntervalMs: env.DIRECTOR_INTERVAL_SECONDS * 1000,
    log,
  });

  server.listen(env.PORT).then((port) => {
    host.start();
    log("jungle is live", {
      port,
      size: host.world.meta.size,
      creatures: host.world.creatures.length,
      narrator: env.ANTHROPIC_API_KEY ? env.NARRATOR_MODEL : "templates",
      accounts: env.GAME_JWKS_URL ? "on" : "off (everyone is a guest)",
      database: "off (watch-only)",
    });
  });

  let stopping = false;
  async function shutdown(signal: string): Promise<void> {
    if (stopping) return;
    stopping = true;
    log("stopping", { signal });
    host.stop(); // the tick in progress has already finished: stepping is synchronous
    show.stop();
    await server.close();
    process.exit(0);
  }
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}
