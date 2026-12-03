import { type SQL, sql } from "drizzle-orm";
import { customType, timestamp } from "drizzle-orm/pg-core";

/**
 * A quoted list for a check constraint (`status in ('open', 'locked')`). The values are constants from this package
 * or from the catalogs, never user input, and a value with a quote in it is refused outright.
 */
export function quotedList(values: readonly string[]): SQL {
  for (const value of values) {
    if (!/^[a-z0-9-]+$/.test(value)) throw new Error(`not a plain id: ${value}`);
  }
  return sql.raw(values.map((value) => `'${value}'`).join(", "));
}

/** Every time in the game tables is a `timestamptz` (data-model.md section 1). */
export const timestamptz = (name: string) => timestamp(name, { withTimezone: true });

/** Raw bytes. node-postgres hands back a Buffer; it is returned as a plain Uint8Array view of the same memory. */
export const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => "bytea",
  toDriver: (value) => Buffer.from(value.buffer, value.byteOffset, value.byteLength),
  fromDriver: (value) => new Uint8Array(value.buffer, value.byteOffset, value.byteLength),
});
