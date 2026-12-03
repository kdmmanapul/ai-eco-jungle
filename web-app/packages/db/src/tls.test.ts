import pg from "pg";
import { describe, expect, it } from "vitest";
import { InvalidInputError } from "./errors";
import { clientConfig } from "./tls";

// How connections are configured for TLS. No server: these check what node-postgres is handed, and what it makes of
// it. (There is no Supabase project here to try a real handshake against.)

const CA = "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n";
const HOST = "postgresql://app:secret@db.example.test:5432/postgres";

/** What a node-postgres client will use, after it has read the connection string. */
function effectiveSsl(config: pg.ClientConfig): unknown {
  const client = new pg.Client(config);
  // safe: `connectionParameters` is node-postgres's own parsed configuration; it is read here only to inspect `ssl`
  return (client as unknown as { connectionParameters: { ssl: unknown } }).connectionParameters.ssl;
}

describe("clientConfig", () => {
  it("passes a URL without a CA to node-postgres unchanged, so it reads sslmode itself", () => {
    expect(clientConfig(`${HOST}?sslmode=verify-full`)).toEqual({ connectionString: `${HOST}?sslmode=verify-full` });
    expect(effectiveSsl(clientConfig(`${HOST}?sslmode=verify-full`))).toEqual({});
    expect(effectiveSsl(clientConfig("postgresql://ecofight:ecofight@127.0.0.1:5433/ecofight"))).toBe(false);
  });

  it("keeps a given CA and full verification, which the URL's own TLS settings would otherwise replace", () => {
    const config = clientConfig(`${HOST}?sslmode=verify-full&application_name=x`, { ca: CA });
    expect(config.connectionString).toBe(`${HOST}?application_name=x`);
    expect(config.ssl).toEqual({ ca: CA, rejectUnauthorized: true });
    expect(effectiveSsl(config)).toEqual({ ca: CA, rejectUnauthorized: true });
    expect(effectiveSsl(clientConfig(HOST, { ca: CA }))).toEqual({ ca: CA, rejectUnauthorized: true });
    expect(effectiveSsl(clientConfig(`${HOST}?sslmode=require`, { ca: CA }))).toEqual({
      ca: CA,
      rejectUnauthorized: true,
    });
  });

  it("refuses a CA together with a URL that turns TLS or verification off", () => {
    expect(() => clientConfig(`${HOST}?sslmode=disable`, { ca: CA })).toThrow(InvalidInputError);
    expect(() => clientConfig(`${HOST}?sslmode=no-verify`, { ca: CA })).toThrow(InvalidInputError);
    expect(() => clientConfig(`${HOST}?ssl=false`, { ca: CA })).toThrow(InvalidInputError);
    expect(() => clientConfig("not a url", { ca: CA })).toThrow(InvalidInputError);
  });
});
