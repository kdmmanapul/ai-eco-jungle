import { type DirectorEventId, VOTE, voteCastRequest } from "@ecofight/shared";
import { sql } from "drizzle-orm";
import { check, index, integer, jsonb, pgTable, text, unique, uuid } from "drizzle-orm/pg-core";
import { user } from "./auth";
import { ledgerEntries } from "./ledger";
import { seasons } from "./seasons";
import { quotedList, timestamptz } from "./sql-helpers";

// The daily vote on the next director event (documentation/architecture/data-model.md section 4).

/**
 * `votes.options`: the director events proposed for the day. Built from the schema the protocol uses for a ballot's
 * choice, so the list of event ids exists once.
 */
export const voteOptionsSchema = voteCastRequest.shape.eventId.array().length(VOTE.options);
export type VoteOptions = ReturnType<typeof voteOptionsSchema.parse>;

export const VOTE_STATUSES = ["open", "closed"] as const;
export type VoteStatus = (typeof VOTE_STATUSES)[number];

export const votes = pgTable(
  "votes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    seasonId: uuid("season_id")
      .notNull()
      .references(() => seasons.id),
    inGameDay: integer("in_game_day").notNull(),
    options: jsonb("options").$type<VoteOptions>().notNull(),
    status: text("status").$type<VoteStatus>().notNull().default("open"),
    opensAtTick: integer("opens_at_tick").notNull(),
    closesAtTick: integer("closes_at_tick").notNull(),
    winningEventId: text("winning_event_id").$type<DirectorEventId>(),
  },
  (table) => [
    unique("votes_season_day_key").on(table.seasonId, table.inGameDay),
    check("votes_status_check", sql`${table.status} in (${quotedList(VOTE_STATUSES)})`),
    check("votes_ticks_check", sql`${table.closesAtTick} >= ${table.opensAtTick}`),
  ],
);

export const voteBallots = pgTable(
  "vote_ballots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    voteId: uuid("vote_id")
      .notNull()
      .references(() => votes.id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    eventId: text("event_id").$type<DirectorEventId>().notNull(),
    boostSeeds: integer("boost_seeds").notNull().default(0),
    /** The debit for the boost; absent on a free ballot. */
    ledgerEntryId: uuid("ledger_entry_id").references(() => ledgerEntries.id),
    /**
     * `u:<userId>:<clientKey>`, the same key a boost's debit carries. A free ballot writes no ledger row, so the key is
     * kept here to tell a retry of the same ballot from a second, different one.
     */
    idempotencyKey: text("idempotency_key").notNull(),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
  },
  (table) => [
    // one ballot per spectator per vote
    unique("vote_ballots_vote_user_key").on(table.voteId, table.userId),
    unique("vote_ballots_idempotency_key_key").on(table.idempotencyKey),
    index("vote_ballots_user_idx").on(table.userId),
    check("vote_ballots_boost_check", sql`${table.boostSeeds} >= 0`),
    // a boost always has its debit, and a free ballot never has one
    check("vote_ballots_boost_entry_check", sql`(${table.boostSeeds} > 0) = (${table.ledgerEntryId} is not null)`),
  ],
);

export type VoteRow = typeof votes.$inferSelect;
export type VoteBallot = typeof voteBallots.$inferSelect;
