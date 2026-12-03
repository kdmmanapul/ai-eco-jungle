import pg from "pg";
import { WORLD_LOCK_KEY } from "./keys";
import { clientConfig, type TlsOptions } from "./tls";

// The single-simulator lock (render.md section 4; overview.md section 5). The game server that ticks the world holds
// one session-level advisory lock on its own connection, outside the pool, for as long as it runs. Postgres releases
// it when that session ends, so a crashed process never holds it, and a process that loses its connection must
// assume another may have taken over: it is told through `onLost` and has to stop ticking at once.

export interface WorldLockOptions extends TlsOptions {
  /**
   * Called once each time a held lock is lost because the session ended or stopped answering. Pause the world, then
   * call `tryAcquire` again to take it back.
   */
  readonly onLost?: (error: Error) => void;
  /** How often the held session is checked, in milliseconds. 0 turns the check off. Default 5,000. */
  readonly heartbeatMs?: number;
}

export interface WorldLock {
  /** Takes the lock if no other session holds it. Resolves true when this process holds it (also if it already did). */
  tryAcquire(): Promise<boolean>;
  /** Gives the lock back and closes the session. Safe to call when it is not held. */
  release(): Promise<void>;
  /** Whether this process believes it holds the lock now. */
  readonly held: boolean;
}

/**
 * The world lock for the database at `url`. Nothing connects until `tryAcquire` is called. TLS is configured as for
 * `connect` (the URL's `sslmode`, and `ca` to verify against a specific CA). It needs a real session: a direct
 * connection or a session-mode pooler, never a transaction-mode pooler, which would hand the lock to other clients.
 *
 * Guarantees: at most one session in the database holds the lock; the session is a dedicated `pg.Client`, never a
 * pooled connection; if the session errors, ends or fails a heartbeat while held, `held` becomes false, the client is
 * dropped and `onLost` is called once.
 */
export function acquireWorldLock(url: string, options: WorldLockOptions = {}): WorldLock {
  const heartbeatMs = options.heartbeatMs ?? 5_000;
  let client: pg.Client | null = null;
  let held = false;
  let timer: NodeJS.Timeout | null = null;

  const stopHeartbeat = (): void => {
    if (timer !== null) clearInterval(timer);
    timer = null;
  };

  /** Forgets a session that can no longer be trusted. Reports the loss if the lock was held on it. */
  const drop = (lost: pg.Client, error: Error): void => {
    if (client !== lost) return;
    client = null;
    stopHeartbeat();
    lost.removeAllListeners("error");
    lost.on("error", () => undefined); // a dead client may still emit; it must not crash the process
    void lost.end().catch(() => undefined);
    if (held) {
      held = false;
      options.onLost?.(error);
    }
  };

  const connect = async (): Promise<pg.Client> => {
    const fresh = new pg.Client({
      ...clientConfig(url, options),
      keepAlive: true,
      application_name: "ecofight-world-lock",
    });
    fresh.on("error", (error) => drop(fresh, error));
    fresh.on("end", () => drop(fresh, new Error("the world lock's database session ended")));
    await fresh.connect();
    client = fresh;
    return fresh;
  };

  const startHeartbeat = (session: pg.Client): void => {
    if (heartbeatMs <= 0) return;
    stopHeartbeat();
    timer = setInterval(() => {
      session.query("select 1").catch((error: unknown) => {
        drop(session, error instanceof Error ? error : new Error(String(error)));
      });
    }, heartbeatMs);
    timer.unref();
  };

  return {
    get held() {
      return held;
    },
    async tryAcquire() {
      if (held) return true;
      const session = client ?? (await connect());
      try {
        const result = await session.query<{ locked: boolean }>("select pg_try_advisory_lock($1::bigint) as locked", [
          WORLD_LOCK_KEY.toString(),
        ]);
        held = result.rows[0]?.locked === true;
      } catch (error) {
        drop(session, error instanceof Error ? error : new Error(String(error)));
        throw error;
      }
      if (held) startHeartbeat(session);
      return held;
    },
    async release() {
      const session = client;
      stopHeartbeat();
      if (session === null) {
        held = false;
        return;
      }
      client = null;
      try {
        // Ending the session releases the lock too; unlocking first makes the hand-over immediate.
        if (held) await session.query("select pg_advisory_unlock($1::bigint)", [WORLD_LOCK_KEY.toString()]);
      } finally {
        held = false;
        session.removeAllListeners("end");
        await session.end().catch(() => undefined);
      }
    },
  };
}
