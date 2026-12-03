import { readFileSync } from "node:fs";
import type pg from "pg";
import { InvalidInputError } from "./errors";

// How every connection of this package is configured, the pool, the world lock's session and the migrator alike.
// The hosted database (Supabase) takes TLS, and recommends verifying the server against its own CA certificate.
//
// Without a CA the connection string goes to node-postgres as it is, which reads `sslmode` (and `sslrootcert`, a path
// to a CA file) itself: `disable` is plain text, any other mode is TLS with the certificate verified. With a CA,
// node-postgres would let the URL's TLS settings replace the CA, so they are read here instead and the URL is passed
// on without them. Verification is never turned off unless the URL itself says `sslmode=no-verify`.

export interface TlsOptions {
  /** PEM text of the CA certificate the server's certificate must chain to (for Supabase, its downloadable CA). */
  readonly ca?: string | Buffer;
}

/** The URL parameters node-postgres reads for TLS. */
const URL_TLS_PARAMS = ["ssl", "sslmode", "sslrootcert", "sslcert", "sslkey", "uselibpqcompat"] as const;

/**
 * The `pg` client configuration for a connection string and an optional CA.
 * Throws `InvalidInputError` when a CA is given but the URL turns TLS or its verification off, since the two
 * contradict each other and silently dropping either would be the wrong guess.
 */
export function clientConfig(url: string, tls: TlsOptions = {}): pg.ClientConfig {
  if (tls.ca === undefined) return { connectionString: url };
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new InvalidInputError("the database URL is not a valid connection string");
  }
  const params = parsed.searchParams;
  const ssl = params.get("ssl");
  const mode = params.get("sslmode") ?? (ssl === "false" || ssl === "0" ? "disable" : null);
  if (mode === "disable") throw new InvalidInputError("a CA certificate was given but the URL says sslmode=disable");
  if (mode === "no-verify")
    throw new InvalidInputError("a CA certificate was given but the URL says sslmode=no-verify");
  const certPath = params.get("sslcert");
  const keyPath = params.get("sslkey");
  for (const name of URL_TLS_PARAMS) params.delete(name);
  return {
    connectionString: parsed.toString(),
    ssl: {
      ca: tls.ca,
      rejectUnauthorized: true,
      ...(certPath === null ? {} : { cert: readFileSync(certPath, "utf8") }),
      ...(keyPath === null ? {} : { key: readFileSync(keyPath, "utf8") }),
    },
  };
}
