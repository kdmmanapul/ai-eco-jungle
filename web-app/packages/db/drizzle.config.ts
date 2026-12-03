import { defineConfig } from "drizzle-kit";

// Only `drizzle-kit generate` is used: it compares the schema files with the last snapshot in `drizzle/meta` and writes
// the next SQL file, without touching a database. Migrations are applied by `src/migrate.ts`, so no connection is
// configured here and `drizzle-kit push` has nothing to push to (documentation/architecture/data-model.md section 8).
// biome-ignore lint/style/noDefaultExport: drizzle-kit reads its configuration from the default export
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema/index.ts",
  out: "./drizzle",
});
