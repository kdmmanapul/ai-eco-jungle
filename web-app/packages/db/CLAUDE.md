# packages/db (`@ecofight/db`)

The Drizzle schema, migrations and query helpers for Postgres. Imports only `@ecofight/shared`.

- Design: `documentation/architecture/data-model.md`. Keep it in step with the schema.
- Every schema change is a committed migration. Do not edit a migration that has been applied anywhere; add a new one.
- Migrations must be safe while the previous version of the app is still running: add columns and tables first, remove later.
- The web app uses this package for read-only queries. Writes to game data belong to the game server.
- Never point a migration or push command at a non-local database without the owner's go-ahead.

@../../../documentation/claude/rules/economy.md
