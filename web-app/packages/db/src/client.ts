import type { ExtractTablesWithRelations } from "drizzle-orm";
import { drizzle, type NodePgDatabase, type NodePgQueryResultHKT } from "drizzle-orm/node-postgres";
import type { PgDatabase, PgTransaction } from "drizzle-orm/pg-core";
import pg from "pg";
import * as schema from "./schema";
import { clientConfig, type TlsOptions } from "./tls";

type Schema = typeof schema;

export type Db = NodePgDatabase<Schema>;
/** A transaction opened with `db.transaction`. */
export type Tx = PgTransaction<NodePgQueryResultHKT, Schema, ExtractTablesWithRelations<Schema>>;
/** Either of the two: what the operations in this package accept, so they can be composed inside a caller's transaction. */
export type Executor = PgDatabase<NodePgQueryResultHKT, Schema, ExtractTablesWithRelations<Schema>>;

export interface DbHandle {
  readonly db: Db;
  readonly pool: pg.Pool;
  close(): Promise<void>;
}

export interface ConnectOptions extends TlsOptions {
  /** Most connections the pool opens. Small by default: both apps are single processes. */
  readonly max?: number;
  /**
   * Server-side limits set on each new connection, so a request stuck behind a lock gives up instead of holding a pooled
   * connection while everything else waits. Only for a session that stays put (a direct connection or a session-mode
   * pooler): on a transaction-mode pooler a session setting would leak to whoever gets that connection next.
   */
  readonly sessionTimeouts?: {
    readonly statementMs: number;
    readonly lockMs: number;
    readonly idleInTransactionMs: number;
  };
}

/** How long a query waits for a free pooled connection before it fails. */
const ACQUIRE_TIMEOUT_MS = 5_000;

/**
 * Opens a pool of connections. TLS follows the URL's `sslmode` as node-postgres reads it; pass `ca` (PEM text) to
 * verify the server against a specific CA, as Supabase recommends. See `tls.ts`.
 *
 * The operations in this package rely on the default READ COMMITTED isolation and on transaction-scoped advisory
 * locks, which also work through a transaction-mode pooler; the world lock and the migrator need a session (a direct
 * connection or a session-mode pooler).
 */
export function connect(url: string, options: ConnectOptions = {}): DbHandle {
  const pool = new pg.Pool({
    ...clientConfig(url, options),
    max: options.max ?? 10,
    connectionTimeoutMillis: ACQUIRE_TIMEOUT_MS,
  });
  const timeouts = options.sessionTimeouts;
  if (timeouts) {
    // runs before anything else on the new connection: a client sends its queries in order
    pool.on("connect", (client) => {
      client
        .query(
          `SET statement_timeout = ${Math.floor(timeouts.statementMs)}; SET lock_timeout = ${Math.floor(timeouts.lockMs)}; ` +
            `SET idle_in_transaction_session_timeout = ${Math.floor(timeouts.idleInTransactionMs)}`,
        )
        .catch(() => {}); // a broken connection fails its next real query, which reports it; nothing to add here
    });
  }
  const db = drizzle(pool, { schema });
  return { db, pool, close: () => pool.end() };
}
