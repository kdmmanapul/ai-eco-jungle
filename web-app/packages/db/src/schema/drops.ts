import type { ItemId, RegionId } from "@ecofight/shared";
import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { user } from "./auth";
import { ledgerEntries } from "./ledger";
import { seasons } from "./seasons";
import { quotedList, timestamptz } from "./sql-helpers";

// Items spectators pay to drop into the jungle (documentation/architecture/data-model.md section 4).

export const DROP_STATUSES = ["pending", "landed", "claimed", "expired", "refunded"] as const;
export type DropStatus = (typeof DROP_STATUSES)[number];

export const drops = pgTable(
  "drops",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    seasonId: uuid("season_id")
      .notNull()
      .references(() => seasons.id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    itemId: text("item_id").$type<ItemId>().notNull(),
    /** The region that holds the target point. A rain totem works on this region. */
    regionId: text("region_id").$type<RegionId>().notNull(),
    /** The target point in fixed-point units, 256 to a tile (canon section 2). */
    x: integer("x").notNull(),
    y: integer("y").notNull(),
    /** Seeds charged, after demand pricing. */
    price: integer("price").notNull(),
    ledgerEntryId: uuid("ledger_entry_id")
      .notNull()
      .references(() => ledgerEntries.id),
    status: text("status").$type<DropStatus>().notNull().default("pending"),
    /** `seq` of the `place-drop` command logged in `sim_events` in the same transaction. */
    commandSeq: integer("command_seq").notNull(),
    /** The simulation's id for the item, known once the command has been applied. */
    itemEntityId: integer("item_entity_id"),
    placedAtTick: integer("placed_at_tick").notNull(),
    landedAtTick: integer("landed_at_tick"),
    resolvedAtTick: integer("resolved_at_tick"),
    claimedByCreatureId: integer("claimed_by_creature_id"),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
  },
  (table) => [
    unique("drops_ledger_entry_key").on(table.ledgerEntryId),
    unique("drops_season_command_key").on(table.seasonId, table.commandSeq),
    // demand pricing: purchases of an item in the last ten real minutes
    index("drops_season_item_created_idx").on(table.seasonId, table.itemId, table.createdAt.desc().nullsFirst()),
    // the per-day item caps, counted in ticks
    index("drops_season_item_tick_idx").on(table.seasonId, table.itemId, table.placedAtTick.desc().nullsFirst()),
    // the per-region cooldown and the rain totem's one per region per day
    index("drops_season_region_item_tick_idx").on(
      table.seasonId,
      table.regionId,
      table.itemId,
      table.placedAtTick.desc().nullsFirst(),
    ),
    index("drops_user_created_idx").on(table.userId, table.createdAt.desc().nullsFirst()),
    // the simulation never reuses an entity id within a season, so one item entity is one drop
    uniqueIndex("drops_season_item_entity_idx")
      .on(table.seasonId, table.itemEntityId)
      .where(sql`${table.itemEntityId} is not null`),
    check("drops_status_check", sql`${table.status} in (${quotedList(DROP_STATUSES)})`),
    check("drops_price_check", sql`${table.price} > 0`),
    check("drops_point_check", sql`${table.x} >= 0 and ${table.y} >= 0`),
  ],
);

export type Drop = typeof drops.$inferSelect;
