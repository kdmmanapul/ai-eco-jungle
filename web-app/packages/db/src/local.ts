import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { embeddedServer, LOCAL_DATABASE, localUrl } from "./embedded";
import { pgErrorCode } from "./errors";
import { applyMigrations } from "./migrations";

// `pnpm -C web-app --filter @ecofight/db local`: the development database.
// A PostgreSQL that keeps its files in web-app/.local/pg (ignored by git), listens on port 5433, is migrated on every
// start, and runs until Ctrl+C.

const PORT = 5433;
const PG_DUPLICATE_DATABASE = "42P04";
const databaseDir = fileURLToPath(new URL("../../../.local/pg", import.meta.url));
const url = localUrl(PORT);

const { server, recentLog } = embeddedServer({ databaseDir, port: PORT, persistent: true });

try {
  if (!existsSync(path.join(databaseDir, "PG_VERSION"))) {
    await mkdir(databaseDir, { recursive: true });
    console.log(`Creating a new database cluster in ${databaseDir}`);
    await server.initialise();
  }
  await server.start();
} catch (error) {
  console.error(`PostgreSQL did not start on port ${PORT}. Is another copy of this script already running?`);
  const output = recentLog();
  if (output !== "") console.error(output);
  if (error instanceof Error) console.error(error.message);
  process.exit(1);
}

try {
  await server.createDatabase(LOCAL_DATABASE);
} catch (error) {
  // it is there from an earlier run
  if (pgErrorCode(error) !== PG_DUPLICATE_DATABASE) throw error;
}
await applyMigrations(url);

console.log("");
console.log("The local database is up and migrated.");
console.log(`  DATABASE_URL=${url}`);
console.log("Press Ctrl+C to stop it.");

let stopping = false;
async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  console.log("Stopping the local database...");
  try {
    // On Windows the library stops the server by ending its process, which PostgreSQL treats as a crash and recovers
    // from on the next start. A checkpoint first means there is nothing left to recover.
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    await client.query("checkpoint");
    await client.end();
  } catch {
    // stopping matters more than the checkpoint
  }
  await server.stop();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
