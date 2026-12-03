import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { user } from "./auth";
import { ledgerEntries } from "./ledger";
import { contenders, seasons } from "./seasons";
import { timestamptz } from "./sql-helpers";

// A spectator's name pinned to a creature (documentation/architecture/data-model.md section 4). Free in the MVP.

/** The database's own ceiling on a display name. The limit spectators meet is `SPONSOR.nameMaxLength`, enforced in code. */
export const SPONSOR_NAME_HARD_MAX = 64;

export const sponsorships = pgTable(
  "sponsorships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    seasonId: uuid("season_id")
      .notNull()
      .references(() => seasons.id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    /** Simulation entity id. */
    creatureId: integer("creature_id").notNull(),
    contenderId: uuid("contender_id").references(() => contenders.id),
    /** Untrusted text chosen by the spectator. Escape it wherever it is shown; never put it in a prompt as instructions. */
    displayName: text("display_name").notNull(),
    /** Unused while sponsoring is free. */
    ledgerEntryId: uuid("ledger_entry_id").references(() => ledgerEntries.id),
    startedAt: timestamptz("started_at").notNull().defaultNow(),
    endedAt: timestamptz("ended_at"),
  },
  (table) => [
    // one active sponsorship per spectator per season
    uniqueIndex("sponsorships_one_active_idx").on(table.seasonId, table.userId).where(sql`${table.endedAt} is null`),
    index("sponsorships_season_creature_idx").on(table.seasonId, table.creatureId),
    check(
      "sponsorships_display_name_check",
      sql`char_length(${table.displayName}) between 1 and ${sql.raw(String(SPONSOR_NAME_HARD_MAX))}`,
    ),
  ],
);

export type Sponsorship = typeof sponsorships.$inferSelect;
