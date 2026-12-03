import { LEDGER_REASONS, type LedgerReason } from "@ecofight/shared";
import { sql } from "drizzle-orm";
import { check, date, index, integer, pgTable, text, unique, uuid } from "drizzle-orm/pg-core";
import { user } from "./auth";
import { seasons } from "./seasons";
import { quotedList, timestamptz } from "./sql-helpers";

// The Seeds ledger (documentation/architecture/data-model.md section 4). This table is the balance: there is no
// balance column anywhere else. Rows are only ever inserted; a trigger added by hand in the migrations rejects
// UPDATE, DELETE and TRUNCATE.

export const ledgerEntries = pgTable(
  "ledger_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    /** Counts from 1 for each spectator, with no gaps. */
    seq: integer("seq").notNull(),
    /** Signed and never zero: positive adds Seeds, negative spends them. */
    amount: integer("amount").notNull(),
    balanceAfter: integer("balance_after").notNull(),
    reason: text("reason").$type<LedgerReason>().notNull(),
    /** What the entry relates to: `drop`, `stake`, `vote_ballot`, `day` (a UTC date, for claims and the drip). */
    refType: text("ref_type"),
    refId: text("ref_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    seasonId: uuid("season_id").references(() => seasons.id),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
  },
  (table) => [
    unique("ledger_entries_idempotency_key_key").on(table.idempotencyKey),
    unique("ledger_entries_user_seq_key").on(table.userId, table.seq),
    index("ledger_entries_user_created_idx").on(table.userId, table.createdAt.desc().nullsFirst()),
    index("ledger_entries_ref_idx").on(table.refType, table.refId),
    check("ledger_entries_seq_check", sql`${table.seq} >= 1`),
    check("ledger_entries_amount_check", sql`${table.amount} <> 0`),
    check("ledger_entries_balance_check", sql`${table.balanceAfter} >= 0`),
    check("ledger_entries_reason_check", sql`${table.reason} in (${quotedList(LEDGER_REASONS)})`),
  ],
);

/**
 * What the daily claim and the watch-time drip need to remember about a spectator. It holds no balance: the balance
 * is the ledger. Days are UTC dates.
 */
export const wallets = pgTable(
  "wallets",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => user.id),
    /** Length of the current run of daily claims; 0 before the first. */
    claimStreak: integer("claim_streak").notNull().default(0),
    lastClaimDay: date("last_claim_day", { mode: "string" }),
    /** The day `dripToday` counts for. */
    dripDay: date("drip_day", { mode: "string" }),
    /** Seeds granted by the watch-time drip on `dripDay`. */
    dripToday: integer("drip_today").notNull().default(0),
    updatedAt: timestamptz("updated_at").notNull().defaultNow(),
  },
  (table) => [
    check("wallets_claim_streak_check", sql`${table.claimStreak} >= 0`),
    check("wallets_drip_today_check", sql`${table.dripToday} >= 0`),
  ],
);

export type LedgerEntry = typeof ledgerEntries.$inferSelect;
export type WalletRow = typeof wallets.$inferSelect;
