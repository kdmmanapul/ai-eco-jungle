import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Executor } from "./client";
import { embeddedServer, localUrl } from "./embedded";
import { applyMigrations } from "./migrations";
import { user } from "./schema";

// Test support, imported as `@ecofight/db/testing`. It needs the `embedded-postgres` dev dependency, so it is not
// part of the package index.

export interface TestDatabase {
  /** Connection string of a migrated, empty database on this machine. */
  readonly url: string;
  /** Stops the server and deletes its files. */
  stop(): Promise<void>;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => {
        if (address !== null && typeof address === "object") resolve(address.port);
        else reject(new Error("could not find a free port"));
      });
    });
  });
}

export interface TestDatabaseOptions {
  /** Runs against the empty database before the migrations, for example to create roles a hosted database has. */
  readonly beforeMigrate?: (url: string) => Promise<void>;
}

/**
 * Starts a throwaway PostgreSQL on a free port with every migration applied. It takes several seconds, so start one per
 * test file at most (in `beforeAll`, with a generous timeout) and give each test its own users or season instead of a
 * fresh database.
 */
export async function startTestDatabase(options: TestDatabaseOptions = {}): Promise<TestDatabase> {
  const databaseDir = await mkdtemp(path.join(tmpdir(), "ecofight-pg-"));
  const port = await freePort();
  const { server, recentLog } = embeddedServer({
    databaseDir,
    port,
    persistent: false,
    // the files are thrown away, so nothing needs to survive a crash
    postgresFlags: ["-c", "fsync=off", "-c", "synchronous_commit=off", "-c", "full_page_writes=off"],
  });
  const stop = async (): Promise<void> => {
    await server.stop();
    // on Windows the stopped server can hold its files for a moment longer
    await rm(databaseDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  };
  try {
    await server.initialise();
    await server.start();
    await server.createDatabase("ecofight");
    const url = localUrl(port);
    await options.beforeMigrate?.(url);
    await applyMigrations(url);
    return { url, stop };
  } catch (error) {
    await stop().catch(() => undefined);
    throw new Error(`the test database did not start. Last output:\n${recentLog()}`, { cause: error });
  }
}

/** Inserts an account (or a guest) and returns its id. Each call makes a different user. */
export async function createTestUser(db: Executor, options: { name?: string; guest?: boolean } = {}): Promise<string> {
  const id = `test-${randomUUID()}`;
  await db.insert(user).values({
    id,
    name: options.name ?? "Test Spectator",
    email: `${id}@example.test`,
    isAnonymous: options.guest === true,
  });
  return id;
}
