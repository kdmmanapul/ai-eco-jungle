import EmbeddedPostgres from "embedded-postgres";

// There is no Docker on the development machines, so local work and the tests run a real PostgreSQL through the
// `embedded-postgres` dev dependency. Nothing here is imported by the package index.

export interface EmbeddedOptions {
  readonly databaseDir: string;
  readonly port: number;
  /** Keep the files when the server stops. */
  readonly persistent: boolean;
  /** Extra `postgres` flags, for example to trade durability for speed in tests. */
  readonly postgresFlags?: readonly string[];
}

export const LOCAL_USER = "ecofight";
export const LOCAL_PASSWORD = "ecofight";
export const LOCAL_DATABASE = "ecofight";

export interface EmbeddedServer {
  readonly server: EmbeddedPostgres;
  /** The last lines the server and `initdb` wrote, for error messages. */
  recentLog(): string;
}

export function embeddedServer(options: EmbeddedOptions): EmbeddedServer {
  const log: string[] = [];
  const keep = (message: unknown): void => {
    log.push(message instanceof Error ? message.message : String(message));
    if (log.length > 40) log.shift();
  };
  const server = new EmbeddedPostgres({
    databaseDir: options.databaseDir,
    user: LOCAL_USER,
    password: LOCAL_PASSWORD,
    port: options.port,
    persistent: options.persistent,
    // UTF-8 whatever the machine's own locale is, so names in any script are stored as they arrive
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
    postgresFlags: [...(options.postgresFlags ?? [])],
    onLog: keep,
    onError: keep,
  });
  return { server, recentLog: () => log.join("").trim() };
}

export function localUrl(port: number): string {
  return `postgresql://${LOCAL_USER}:${LOCAL_PASSWORD}@127.0.0.1:${port}/${LOCAL_DATABASE}`;
}
