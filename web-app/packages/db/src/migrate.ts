import { applyMigrations, describeTarget } from "./migrations";

// `pnpm -C web-app --filter @ecofight/db migrate`: applies the migrations to DATABASE_URL.
// Locally that is the database started by the `local` script. When deployed it runs in the game server's pre-deploy
// command. For a hosted database the URL carries its TLS settings the way node-postgres reads them, for example
// `?sslmode=verify-full&sslrootcert=/path/to/ca.crt` to verify against the provider's CA. It needs a session (a direct
// connection or a session-mode pooler), because it holds an advisory lock while it works.

const url = process.env.DATABASE_URL;
if (url === undefined || url.trim() === "") {
  console.error(
    "DATABASE_URL is not set. For local work, start the database with the `local` script and use the address it prints.",
  );
  process.exit(1);
}

let target: string;
try {
  target = describeTarget(url);
} catch {
  console.error(
    "DATABASE_URL is not a valid connection string (expected postgresql://user:password@host:port/database).",
  );
  process.exit(1);
}

console.log(`Applying migrations to ${target}`);
await applyMigrations(url);
console.log("Migrations are up to date.");
