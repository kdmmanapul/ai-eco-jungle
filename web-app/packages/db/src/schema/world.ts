import { commandSchema, type DirectorEventId, feedEvent, narrationLine, type RegionId } from "@ecofight/shared";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { seasons } from "./seasons";
import { bytea, quotedList, timestamptz } from "./sql-helpers";

// The world's durable record: snapshots, the command and event log, and what Old Kapok said
// (documentation/architecture/data-model.md section 5).

export const SNAPSHOT_KINDS = [
  "periodic",
  "shutdown",
  "pre-settlement",
  "season-start",
  "season-end",
  "manual",
] as const;
export type SnapshotKind = (typeof SNAPSHOT_KINDS)[number];

export const worldSnapshots = pgTable(
  "world_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    seasonId: uuid("season_id")
      .notNull()
      .references(() => seasons.id),
    /** The tick the snapshot describes. */
    tick: integer("tick").notNull(),
    kind: text("kind").$type<SnapshotKind>().notNull(),
    /** Layout version of the state (simulation.md section 9). */
    schemaVersion: integer("schema_version").notNull(),
    /** Rules version that produced it. */
    simVersion: text("sim_version").notNull(),
    /** The world, msgpack-encoded and compressed by the game server. Opaque here. */
    state: bytea("state").notNull(),
    /** `hashWorld` of the state. */
    checksum: text("checksum").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    /** Which game server process wrote it. */
    instanceId: text("instance_id").notNull(),
    /** Set by an operator to make restore skip this row. */
    discardedAt: timestamptz("discarded_at"),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
  },
  (table) => [
    index("world_snapshots_season_tick_idx").on(table.seasonId, table.tick.desc().nullsFirst()),
    check("world_snapshots_kind_check", sql`${table.kind} in (${quotedList(SNAPSHOT_KINDS)})`),
    check("world_snapshots_tick_check", sql`${table.tick} >= 0`),
  ],
);

/** `sim_events.payload` of a command row: the command exactly as the engine takes it. */
export const commandPayloadSchema = commandSchema;
/**
 * `sim_events.payload` of an event row: the simulation's event, unchanged, which is also what `feed:event` carries.
 * The simulation's events have no schema of their own, so this checks only that it is an object.
 */
export const eventPayloadSchema = feedEvent.shape.event;
export type EventPayload = ReturnType<typeof eventPayloadSchema.parse>;

export const SIM_EVENT_KINDS = ["command", "event"] as const;
export type SimEventKind = (typeof SIM_EVENT_KINDS)[number];

export const simEvents = pgTable(
  "sim_events",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    seasonId: uuid("season_id")
      .notNull()
      .references(() => seasons.id),
    /** For a command: the tick it is applied at. */
    tick: integer("tick").notNull(),
    kind: text("kind").$type<SimEventKind>().notNull(),
    /** `place-drop`, `director-event`, `creature-died`, `drop-claimed`, ... */
    type: text("type").notNull(),
    /** The command's sequence number; null for an event. */
    seq: integer("seq"),
    regionId: text("region_id").$type<RegionId>(),
    /** Entities involved, for creature pages. */
    creatureIds: integer("creature_ids").array().notNull().default(sql`'{}'::integer[]`),
    /** Drama score used by the narrator's digest. */
    drama: smallint("drama"),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
  },
  (table) => [
    index("sim_events_season_tick_idx").on(table.seasonId, table.tick),
    index("sim_events_season_kind_tick_idx").on(table.seasonId, table.kind, table.tick),
    index("sim_events_creature_ids_idx").using("gin", table.creatureIds),
    // commands replay in seq order, so a season never has two with the same number
    uniqueIndex("sim_events_command_seq_idx").on(table.seasonId, table.seq).where(sql`${table.kind} = 'command'`),
    check("sim_events_kind_check", sql`${table.kind} in (${quotedList(SIM_EVENT_KINDS)})`),
    check("sim_events_seq_check", sql`(${table.kind} = 'command') = (${table.seq} is not null)`),
  ],
);

/** `narrations.lines`: each line is held to the length `narration:line` allows. */
export const narrationLinesSchema = narrationLine.shape.text.array();
export type NarrationLines = ReturnType<typeof narrationLinesSchema.parse>;
/** `narrations.camera_focus`: where Director cam should look, as `narration:line` sends it. */
export const cameraFocusSchema = narrationLine.shape.cameraFocus.unwrap();
export type CameraFocus = ReturnType<typeof cameraFocusSchema.parse>;

export const NARRATION_KINDS = ["narration", "director", "vote-proposal"] as const;
export type NarrationKind = (typeof NARRATION_KINDS)[number];
export const NARRATION_SOURCES = ["claude", "template"] as const;
export type NarrationSource = (typeof NARRATION_SOURCES)[number];

export const narrations = pgTable(
  "narrations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    seasonId: uuid("season_id")
      .notNull()
      .references(() => seasons.id),
    /** The tick at which the digest was taken. */
    tick: integer("tick").notNull(),
    kind: text("kind").$type<NarrationKind>().notNull(),
    source: text("source").$type<NarrationSource>().notNull(),
    /** The model that answered, which may differ from `NARRATOR_MODEL` after a fallback. */
    model: text("model"),
    headline: text("headline"),
    lines: jsonb("lines").$type<NarrationLines>(),
    cameraFocus: jsonb("camera_focus").$type<CameraFocus>(),
    /** The director's pick. */
    directorEventId: text("director_event_id").$type<DirectorEventId>(),
    /** The director's one-line reason. */
    reason: text("reason"),
    /** False when the server's validation rejected the output. */
    accepted: boolean("accepted").notNull().default(true),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    cacheReadTokens: integer("cache_read_tokens"),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
  },
  (table) => [
    index("narrations_season_tick_idx").on(table.seasonId, table.tick.desc().nullsFirst()),
    check("narrations_kind_check", sql`${table.kind} in (${quotedList(NARRATION_KINDS)})`),
    check("narrations_source_check", sql`${table.source} in (${quotedList(NARRATION_SOURCES)})`),
  ],
);

export type WorldSnapshot = typeof worldSnapshots.$inferSelect;
export type SimEventRow = typeof simEvents.$inferSelect;
export type Narration = typeof narrations.$inferSelect;
