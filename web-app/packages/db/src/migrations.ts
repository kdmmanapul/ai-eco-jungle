import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { MIGRATION_LOCK_KEY } from "./keys";
import { clientConfig, type TlsOptions } from "./tls";

// Applies the SQL files in `drizzle/` (documentation/architecture/data-model.md section 8). Not exported from the
// package index: the apps never migrate at run time. The scripts `migrate` and `local` and the test helper use it.

export const MIGRATIONS_FOLDER = fileURLToPath(new URL("../drizzle", import.meta.url));

/** Where a connection string points, without its password, for log lines. */
export function describeTarget(url: string): string {
  const parsed = new URL(url);
  return `${parsed.hostname}:${parsed.port || "5432"}${parsed.pathname}`;
}

/**
 * Brings the database at `url` up to the newest migration. Safe to run when there is nothing to apply, and safe to run
 * from two places at once: the second waits on an advisory lock that the session holds until it ends (so it needs a
 * session: a direct connection or a session-mode pooler). TLS is configured as for `connect`.
 */
export async function applyMigrations(url: string, tls: TlsOptions = {}): Promise<void> {
  const client = new pg.Client(clientConfig(url, tls));
  await client.connect();
  try {
    await client.query("select pg_advisory_lock($1::bigint)", [MIGRATION_LOCK_KEY.toString()]);
    await migrate(drizzle(client), { migrationsFolder: MIGRATIONS_FOLDER });
  } finally {
    await client.end();
  }
}
