import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startTestDatabase, type TestDatabase } from "./testing";

// Migration 0002 against a server set up like Supabase: the `anon` and `authenticated` roles exist before the tables,
// and default privileges hand them every new table in `public` (data-model.md section 6, invariant 9).

let database: TestDatabase;
let admin: pg.Client;

async function run(url: string, statements: readonly string[]): Promise<void> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    for (const statement of statements) await client.query(statement);
  } finally {
    await client.end();
  }
}

beforeAll(async () => {
  database = await startTestDatabase({
    beforeMigrate: (url) =>
      run(url, [
        "create role anon nologin",
        "create role authenticated nologin",
        "grant usage on schema public to anon, authenticated",
        "alter default privileges in schema public grant all on tables to anon, authenticated",
        "alter default privileges in schema public grant all on sequences to anon, authenticated",
      ]),
  });
  admin = new pg.Client({ connectionString: database.url });
  await admin.connect();
}, 120_000);

afterAll(async () => {
  await admin?.end();
  await database?.stop();
}, 60_000);

const publicTables = async (): Promise<{ name: string; rls: boolean }[]> =>
  (
    await admin.query<{ name: string; rls: boolean }>(
      `select c.relname as name, c.relrowsecurity as rls from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind in ('r', 'p') order by c.relname`,
    )
  ).rows;

describe("the Data API lockdown", () => {
  it("has row level security on every table in public, the Better Auth tables included", async () => {
    const tables = await publicTables();
    expect(tables.map((t) => t.name)).toEqual(
      expect.arrayContaining(["user", "session", "account", "verification", "jwks", "ledger_entries", "wallets"]),
    );
    expect(tables.filter((t) => !t.rls).map((t) => t.name)).toEqual([]);
  });

  it("leaves anon and authenticated no privilege on any table or sequence of public", async () => {
    const granted = await admin.query(
      `select table_name, grantee, privilege_type from information_schema.role_table_grants
       where table_schema = 'public' and grantee in ('anon', 'authenticated')`,
    );
    expect(granted.rows).toEqual([]);
    const sequences = await admin.query(
      `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'S'
         and (has_sequence_privilege('anon', c.oid, 'USAGE') or has_sequence_privilege('authenticated', c.oid, 'USAGE'))`,
    );
    expect(sequences.rows).toEqual([]);
  });

  it("refuses anon even a read of the accounts and signing keys", async () => {
    for (const table of ['"user"', "account", "jwks", "ledger_entries"]) {
      await admin.query("begin");
      try {
        await admin.query("set local role anon");
        await expect(admin.query(`select * from ${table} limit 1`)).rejects.toThrow(/permission denied/);
      } finally {
        await admin.query("rollback");
      }
    }
  });

  it("shows anon no rows even if a grant comes back, because RLS has no policies", async () => {
    await admin.query("begin");
    try {
      await admin.query(`insert into "user" (id, name, email) values ('rls-probe', 'Probe', 'probe@example.test')`);
      await admin.query(`grant select on "user" to anon`);
      await admin.query("set local role anon");
      const { rows } = await admin.query<{ n: string }>(`select count(*) as n from "user"`);
      expect(rows[0]?.n).toBe("0");
    } finally {
      await admin.query("rollback");
    }
  });

  it("no longer hands a new table to anon through default privileges", async () => {
    await admin.query("create table public.later_table (id integer)");
    try {
      const { rows } = await admin.query<{ allowed: boolean }>(
        "select has_table_privilege('anon', 'public.later_table', 'SELECT') as allowed",
      );
      expect(rows[0]?.allowed).toBe(false);
    } finally {
      await admin.query("drop table public.later_table");
    }
  });

  it("keeps the append-only trigger on the ledger, enabled", async () => {
    const { rows } = await admin.query<{ name: string; enabled: string }>(
      `select tgname as name, tgenabled as enabled from pg_trigger
       where tgrelid = 'public.ledger_entries'::regclass and not tgisinternal order by tgname`,
    );
    expect(rows).toEqual([
      { name: "ledger_entries_append_only", enabled: "O" },
      { name: "ledger_entries_no_truncate", enabled: "O" },
    ]);
  });
});
