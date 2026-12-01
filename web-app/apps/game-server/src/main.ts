import { readEnv, seedFromText } from "./env";
import { createGameServer } from "./server";
import { createWorldHost } from "./world-host";

// Starts the one jungle and serves it. Run with `pnpm -C web-app dev:game`.
const env = readEnv();
const host = createWorldHost({ seed: seedFromText(env.WORLD_SEED), size: env.WORLD_SIZE });
const server = createGameServer(host, { webOrigin: env.WEB_ORIGIN, logger: env.NODE_ENV !== "test" });

const port = await server.listen(env.PORT);
host.start();
server.app.log.info(
  { port, seasonId: host.seasonId, size: host.world.meta.size, creatures: host.world.creatures.length },
  "jungle is live",
);

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  server.app.log.info({ signal, tick: host.world.meta.tick }, "stopping");
  host.stop(); // the tick in progress has already finished: stepping is synchronous
  await server.close();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
