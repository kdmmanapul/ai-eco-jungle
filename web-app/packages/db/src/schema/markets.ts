import { ECONOMY, MARKET_STATUSES, type MarketKind, type MarketStatus, marketSubject } from "@ecofight/shared";
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "./auth";
import { ledgerEntries } from "./ledger";
import { seasons } from "./seasons";
import { quotedList, timestamptz } from "./sql-helpers";

// Prediction markets (documentation/architecture/data-model.md section 4). Parimutuel: every stake on a market goes
// into one pool, and the totals here are kept in step with the stakes inside each stake's transaction.

/**
 * `markets.subject`, as it is stored and as it is parsed when read back. It is the same shape the server sends in
 * `market:update`, so the schema is the protocol's rather than a second copy.
 */
export const marketSubjectSchema = marketSubject;
export type MarketSubject = ReturnType<typeof marketSubjectSchema.parse>;

export const markets = pgTable(
  "markets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    seasonId: uuid("season_id")
      .notNull()
      .references(() => seasons.id),
    /** Canon market id; checked against the catalog in code, not by the database. */
    kind: text("kind").$type<MarketKind>().notNull(),
    /** Names this market within its season (for example `survive-the-night:d12:c3`), so opening it twice finds the first. */
    key: text("key").notNull(),
    subject: jsonb("subject").$type<MarketSubject>().notNull(),
    status: text("status").$type<MarketStatus>().notNull().default("open"),
    opensAtTick: integer("opens_at_tick").notNull(),
    locksAtTick: integer("locks_at_tick").notNull(),
    settledAtTick: integer("settled_at_tick"),
    openedAt: timestamptz("opened_at").notNull().defaultNow(),
    lockedAt: timestamptz("locked_at"),
    settledAt: timestamptz("settled_at"),
    /** Sum of the stakes. */
    poolTotal: integer("pool_total").notNull().default(0),
    /** Seeds removed from the economy at settlement: the prediction cut plus what rounding left over. 0 for a void market. */
    cutAmount: integer("cut_amount"),
    winningOptionId: uuid("winning_option_id").references((): AnyPgColumn => marketOptions.id),
    /** Why a void market was voided: `one-sided`, `no-stake-on-winner`, or the reason the game server gave. */
    voidReason: text("void_reason"),
    /**
     * The tick the outcome became known, written before anything is paid. Set means decided: a restart pays from this
     * record instead of deciding again from later events. Never changed once set.
     */
    decidedAtTick: integer("decided_at_tick"),
    /** The winning option's key, or null with `decidedAtTick` set when the market could not be decided (it is voided). */
    decidedOptionKey: text("decided_option_key"),
  },
  (table) => [
    unique("markets_season_key_key").on(table.seasonId, table.key),
    index("markets_season_status_idx").on(table.seasonId, table.status),
    index("markets_season_kind_idx").on(table.seasonId, table.kind),
    check("markets_status_check", sql`${table.status} in (${quotedList(MARKET_STATUSES)})`),
    check("markets_ticks_check", sql`${table.locksAtTick} >= ${table.opensAtTick}`),
    check("markets_pool_total_check", sql`${table.poolTotal} >= 0`),
    check("markets_cut_amount_check", sql`${table.cutAmount} is null or ${table.cutAmount} >= 0`),
  ],
);

export const marketOptions = pgTable(
  "market_options",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    marketId: uuid("market_id")
      .notNull()
      .references(() => markets.id),
    /** Stable within the market: `yes`, `no`, `over`, `under`, or a Contender index as text. */
    key: text("key").notNull(),
    label: text("label").notNull(),
    /** Sum of the stakes on this option. */
    poolTotal: integer("pool_total").notNull().default(0),
    sortOrder: integer("sort_order").notNull(),
  },
  (table) => [
    unique("market_options_market_key_key").on(table.marketId, table.key),
    // The target of the stakes foreign key below, which ties a stake's option to the stake's own market.
    unique("market_options_id_market_key").on(table.id, table.marketId),
    check("market_options_pool_total_check", sql`${table.poolTotal} >= 0`),
  ],
);

export const STAKE_STATUSES = ["active", "won", "lost", "refunded"] as const;
export type StakeStatus = (typeof STAKE_STATUSES)[number];

export const stakes = pgTable(
  "stakes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    marketId: uuid("market_id")
      .notNull()
      .references(() => markets.id),
    optionId: uuid("option_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    amount: integer("amount").notNull(),
    /** The debit that paid for it. */
    ledgerEntryId: uuid("ledger_entry_id")
      .notNull()
      .references(() => ledgerEntries.id),
    status: text("status").$type<StakeStatus>().notNull().default("active"),
    /**
     * The world's tick when the stake was accepted. A stake placed at or after the tick its market's outcome became
     * known is refunded at settlement instead of sharing in the pool.
     */
    placedAtTick: integer("placed_at_tick").notNull(),
    /** Seeds credited when the market closed: the share for `won`, the stake itself for `refunded`, 0 for `lost`. */
    awardedAmount: integer("awarded_amount"),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "stakes_option_in_market_fk",
      columns: [table.optionId, table.marketId],
      foreignColumns: [marketOptions.id, marketOptions.marketId],
    }),
    unique("stakes_ledger_entry_key").on(table.ledgerEntryId),
    index("stakes_market_option_idx").on(table.marketId, table.optionId),
    index("stakes_user_created_idx").on(table.userId, table.createdAt.desc().nullsFirst()),
    index("stakes_market_user_idx").on(table.marketId, table.userId),
    check("stakes_amount_check", sql`${table.amount} >= ${sql.raw(String(ECONOMY.stakeMin))}`),
    check("stakes_status_check", sql`${table.status} in (${quotedList(STAKE_STATUSES)})`),
    check("stakes_awarded_amount_check", sql`${table.awardedAmount} is null or ${table.awardedAmount} >= 0`),
  ],
);

export type MarketRow = typeof markets.$inferSelect;
export type MarketOption = typeof marketOptions.$inferSelect;
export type Stake = typeof stakes.$inferSelect;
