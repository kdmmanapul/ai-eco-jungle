import { SEASON } from "@ecofight/shared";
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  check,
  index,
  integer,
  pgTable,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { quotedList, timestamptz } from "./sql-helpers";

// Seasons and their Contenders (documentation/architecture/data-model.md section 5).

export const SEASON_STATUSES = ["running", "flood", "ended"] as const;
export type SeasonStatus = (typeof SEASON_STATUSES)[number];

export const seasons = pgTable(
  "seasons",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    number: integer("number").notNull(),
    status: text("status").$type<SeasonStatus>().notNull().default("running"),
    /** The seed actually used; a running season ignores later changes to `WORLD_SEED`. */
    worldSeed: text("world_seed").notNull(),
    lengthTicks: integer("length_ticks").notNull(),
    floodStartsAtTick: integer("flood_starts_at_tick").notNull(),
    simVersion: text("sim_version").notNull(),
    startedAt: timestamptz("started_at").notNull().defaultNow(),
    endedAt: timestamptz("ended_at"),
    winnerContenderId: uuid("winner_contender_id").references((): AnyPgColumn => contenders.id),
  },
  (table) => [
    unique("seasons_number_key").on(table.number),
    // Invariant 7: at most one season that has not ended. Every such row has the same indexed value, so a second one collides.
    uniqueIndex("seasons_one_active_idx").on(sql`(true)`).where(sql`${table.status} <> 'ended'`),
    check("seasons_status_check", sql`${table.status} in (${quotedList(SEASON_STATUSES)})`),
    check("seasons_number_check", sql`${table.number} >= 1`),
    check(
      "seasons_ticks_check",
      sql`${table.lengthTicks} > 0 and ${table.floodStartsAtTick} >= 0 and ${table.floodStartsAtTick} < ${table.lengthTicks}`,
    ),
  ],
);

export const CONTENDER_STATUSES = ["alive", "fallen"] as const;
export type ContenderStatus = (typeof CONTENDER_STATUSES)[number];

export const contenders = pgTable(
  "contenders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    seasonId: uuid("season_id")
      .notNull()
      .references(() => seasons.id),
    /** Place in the season's lineup, 0 to 11. Events and market options name a Contender by this. */
    contenderIndex: smallint("contender_index").notNull(),
    /** Simulation entity id. */
    creatureId: integer("creature_id").notNull(),
    speciesId: text("species_id").notNull(),
    name: text("name").notNull(),
    status: text("status").$type<ContenderStatus>().notNull().default("alive"),
    legacyPoints: integer("legacy_points").notNull().default(0),
    fellAtTick: integer("fell_at_tick"),
    cause: text("cause"),
    finalRank: integer("final_rank"),
  },
  (table) => [
    unique("contenders_season_creature_key").on(table.seasonId, table.creatureId),
    unique("contenders_season_index_key").on(table.seasonId, table.contenderIndex),
    index("contenders_legacy_points_idx").on(table.legacyPoints.desc().nullsFirst()),
    check("contenders_status_check", sql`${table.status} in (${quotedList(CONTENDER_STATUSES)})`),
    check(
      "contenders_index_check",
      sql`${table.contenderIndex} >= 0 and ${table.contenderIndex} < ${sql.raw(String(SEASON.contenders))}`,
    ),
    check("contenders_legacy_points_check", sql`${table.legacyPoints} >= 0`),
  ],
);

export type Season = typeof seasons.$inferSelect;
export type Contender = typeof contenders.$inferSelect;
