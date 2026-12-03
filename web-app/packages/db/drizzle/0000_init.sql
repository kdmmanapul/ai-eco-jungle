CREATE TABLE "account" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp,
	"refresh_token_expires_at" timestamp,
	"scope" text,
	"password" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "jwks" (
	"id" text PRIMARY KEY NOT NULL,
	"public_key" text NOT NULL,
	"private_key" text NOT NULL,
	"created_at" timestamp NOT NULL,
	"expires_at" timestamp,
	"alg" text,
	"crv" text
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	CONSTRAINT "session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"is_anonymous" boolean DEFAULT false,
	CONSTRAINT "user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "drops" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"season_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"item_id" text NOT NULL,
	"region_id" text NOT NULL,
	"x" integer NOT NULL,
	"y" integer NOT NULL,
	"price" integer NOT NULL,
	"ledger_entry_id" uuid NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"command_seq" integer NOT NULL,
	"item_entity_id" integer,
	"placed_at_tick" integer NOT NULL,
	"landed_at_tick" integer,
	"resolved_at_tick" integer,
	"claimed_by_creature_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "drops_ledger_entry_key" UNIQUE("ledger_entry_id"),
	CONSTRAINT "drops_season_command_key" UNIQUE("season_id","command_seq"),
	CONSTRAINT "drops_status_check" CHECK ("drops"."status" in ('pending', 'landed', 'claimed', 'expired', 'refunded')),
	CONSTRAINT "drops_price_check" CHECK ("drops"."price" > 0),
	CONSTRAINT "drops_point_check" CHECK ("drops"."x" >= 0 and "drops"."y" >= 0)
);
--> statement-breakpoint
CREATE TABLE "ledger_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"seq" integer NOT NULL,
	"amount" integer NOT NULL,
	"balance_after" integer NOT NULL,
	"reason" text NOT NULL,
	"ref_type" text,
	"ref_id" text,
	"idempotency_key" text NOT NULL,
	"season_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_entries_idempotency_key_key" UNIQUE("idempotency_key"),
	CONSTRAINT "ledger_entries_user_seq_key" UNIQUE("user_id","seq"),
	CONSTRAINT "ledger_entries_seq_check" CHECK ("ledger_entries"."seq" >= 1),
	CONSTRAINT "ledger_entries_amount_check" CHECK ("ledger_entries"."amount" <> 0),
	CONSTRAINT "ledger_entries_balance_check" CHECK ("ledger_entries"."balance_after" >= 0),
	CONSTRAINT "ledger_entries_reason_check" CHECK ("ledger_entries"."reason" in ('signup-bonus', 'daily-claim', 'watch-drip', 'drop', 'drop-refund', 'stake', 'stake-award', 'stake-refund', 'vote-boost', 'sponsorship', 'admin-adjust'))
);
--> statement-breakpoint
CREATE TABLE "wallets" (
	"user_id" text PRIMARY KEY NOT NULL,
	"claim_streak" integer DEFAULT 0 NOT NULL,
	"last_claim_day" date,
	"drip_day" date,
	"drip_today" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wallets_claim_streak_check" CHECK ("wallets"."claim_streak" >= 0),
	CONSTRAINT "wallets_drip_today_check" CHECK ("wallets"."drip_today" >= 0)
);
--> statement-breakpoint
CREATE TABLE "market_options" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"market_id" uuid NOT NULL,
	"key" text NOT NULL,
	"label" text NOT NULL,
	"pool_total" integer DEFAULT 0 NOT NULL,
	"sort_order" integer NOT NULL,
	CONSTRAINT "market_options_market_key_key" UNIQUE("market_id","key"),
	CONSTRAINT "market_options_id_market_key" UNIQUE("id","market_id"),
	CONSTRAINT "market_options_pool_total_check" CHECK ("market_options"."pool_total" >= 0)
);
--> statement-breakpoint
CREATE TABLE "markets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"season_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"subject" jsonb NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"opens_at_tick" integer NOT NULL,
	"locks_at_tick" integer NOT NULL,
	"settled_at_tick" integer,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_at" timestamp with time zone,
	"settled_at" timestamp with time zone,
	"pool_total" integer DEFAULT 0 NOT NULL,
	"cut_amount" integer,
	"winning_option_id" uuid,
	"void_reason" text,
	CONSTRAINT "markets_season_key_key" UNIQUE("season_id","key"),
	CONSTRAINT "markets_status_check" CHECK ("markets"."status" in ('open', 'locked', 'settled', 'void')),
	CONSTRAINT "markets_ticks_check" CHECK ("markets"."locks_at_tick" >= "markets"."opens_at_tick"),
	CONSTRAINT "markets_pool_total_check" CHECK ("markets"."pool_total" >= 0),
	CONSTRAINT "markets_cut_amount_check" CHECK ("markets"."cut_amount" is null or "markets"."cut_amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "stakes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"market_id" uuid NOT NULL,
	"option_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"amount" integer NOT NULL,
	"ledger_entry_id" uuid NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"placed_at_tick" integer NOT NULL,
	"awarded_amount" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stakes_ledger_entry_key" UNIQUE("ledger_entry_id"),
	CONSTRAINT "stakes_amount_check" CHECK ("stakes"."amount" >= 10),
	CONSTRAINT "stakes_status_check" CHECK ("stakes"."status" in ('active', 'won', 'lost', 'refunded')),
	CONSTRAINT "stakes_awarded_amount_check" CHECK ("stakes"."awarded_amount" is null or "stakes"."awarded_amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "contenders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"season_id" uuid NOT NULL,
	"contender_index" smallint NOT NULL,
	"creature_id" integer NOT NULL,
	"species_id" text NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'alive' NOT NULL,
	"legacy_points" integer DEFAULT 0 NOT NULL,
	"fell_at_tick" integer,
	"cause" text,
	"final_rank" integer,
	CONSTRAINT "contenders_season_creature_key" UNIQUE("season_id","creature_id"),
	CONSTRAINT "contenders_season_index_key" UNIQUE("season_id","contender_index"),
	CONSTRAINT "contenders_status_check" CHECK ("contenders"."status" in ('alive', 'fallen')),
	CONSTRAINT "contenders_index_check" CHECK ("contenders"."contender_index" >= 0 and "contenders"."contender_index" < 12),
	CONSTRAINT "contenders_legacy_points_check" CHECK ("contenders"."legacy_points" >= 0)
);
--> statement-breakpoint
CREATE TABLE "seasons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" integer NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"world_seed" text NOT NULL,
	"length_ticks" integer NOT NULL,
	"flood_starts_at_tick" integer NOT NULL,
	"sim_version" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"winner_contender_id" uuid,
	CONSTRAINT "seasons_number_key" UNIQUE("number"),
	CONSTRAINT "seasons_status_check" CHECK ("seasons"."status" in ('running', 'flood', 'ended')),
	CONSTRAINT "seasons_number_check" CHECK ("seasons"."number" >= 1),
	CONSTRAINT "seasons_ticks_check" CHECK ("seasons"."length_ticks" > 0 and "seasons"."flood_starts_at_tick" >= 0 and "seasons"."flood_starts_at_tick" < "seasons"."length_ticks")
);
--> statement-breakpoint
CREATE TABLE "sponsorships" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"season_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"creature_id" integer NOT NULL,
	"contender_id" uuid,
	"display_name" text NOT NULL,
	"ledger_entry_id" uuid,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "sponsorships_display_name_check" CHECK (char_length("sponsorships"."display_name") between 1 and 64)
);
--> statement-breakpoint
CREATE TABLE "vote_ballots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vote_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"event_id" text NOT NULL,
	"boost_seeds" integer DEFAULT 0 NOT NULL,
	"ledger_entry_id" uuid,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vote_ballots_vote_user_key" UNIQUE("vote_id","user_id"),
	CONSTRAINT "vote_ballots_idempotency_key_key" UNIQUE("idempotency_key"),
	CONSTRAINT "vote_ballots_boost_check" CHECK ("vote_ballots"."boost_seeds" >= 0),
	CONSTRAINT "vote_ballots_boost_entry_check" CHECK (("vote_ballots"."boost_seeds" > 0) = ("vote_ballots"."ledger_entry_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "votes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"season_id" uuid NOT NULL,
	"in_game_day" integer NOT NULL,
	"options" jsonb NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"opens_at_tick" integer NOT NULL,
	"closes_at_tick" integer NOT NULL,
	"winning_event_id" text,
	CONSTRAINT "votes_season_day_key" UNIQUE("season_id","in_game_day"),
	CONSTRAINT "votes_status_check" CHECK ("votes"."status" in ('open', 'closed')),
	CONSTRAINT "votes_ticks_check" CHECK ("votes"."closes_at_tick" >= "votes"."opens_at_tick")
);
--> statement-breakpoint
CREATE TABLE "narrations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"season_id" uuid NOT NULL,
	"tick" integer NOT NULL,
	"kind" text NOT NULL,
	"source" text NOT NULL,
	"model" text,
	"headline" text,
	"lines" jsonb,
	"camera_focus" jsonb,
	"director_event_id" text,
	"reason" text,
	"accepted" boolean DEFAULT true NOT NULL,
	"input_tokens" integer,
	"output_tokens" integer,
	"cache_read_tokens" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "narrations_kind_check" CHECK ("narrations"."kind" in ('narration', 'director', 'vote-proposal')),
	CONSTRAINT "narrations_source_check" CHECK ("narrations"."source" in ('claude', 'template'))
);
--> statement-breakpoint
CREATE TABLE "sim_events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "sim_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"season_id" uuid NOT NULL,
	"tick" integer NOT NULL,
	"kind" text NOT NULL,
	"type" text NOT NULL,
	"seq" integer,
	"region_id" text,
	"creature_ids" integer[] DEFAULT '{}'::integer[] NOT NULL,
	"drama" smallint,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sim_events_kind_check" CHECK ("sim_events"."kind" in ('command', 'event')),
	CONSTRAINT "sim_events_seq_check" CHECK (("sim_events"."kind" = 'command') = ("sim_events"."seq" is not null))
);
--> statement-breakpoint
CREATE TABLE "world_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"season_id" uuid NOT NULL,
	"tick" integer NOT NULL,
	"kind" text NOT NULL,
	"schema_version" integer NOT NULL,
	"sim_version" text NOT NULL,
	"state" "bytea" NOT NULL,
	"checksum" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"instance_id" text NOT NULL,
	"discarded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "world_snapshots_kind_check" CHECK ("world_snapshots"."kind" in ('periodic', 'shutdown', 'pre-settlement', 'season-start', 'season-end', 'manual')),
	CONSTRAINT "world_snapshots_tick_check" CHECK ("world_snapshots"."tick" >= 0)
);
--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drops" ADD CONSTRAINT "drops_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drops" ADD CONSTRAINT "drops_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drops" ADD CONSTRAINT "drops_ledger_entry_id_ledger_entries_id_fk" FOREIGN KEY ("ledger_entry_id") REFERENCES "public"."ledger_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallets" ADD CONSTRAINT "wallets_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_options" ADD CONSTRAINT "market_options_market_id_markets_id_fk" FOREIGN KEY ("market_id") REFERENCES "public"."markets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "markets" ADD CONSTRAINT "markets_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "markets" ADD CONSTRAINT "markets_winning_option_id_market_options_id_fk" FOREIGN KEY ("winning_option_id") REFERENCES "public"."market_options"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stakes" ADD CONSTRAINT "stakes_market_id_markets_id_fk" FOREIGN KEY ("market_id") REFERENCES "public"."markets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stakes" ADD CONSTRAINT "stakes_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stakes" ADD CONSTRAINT "stakes_ledger_entry_id_ledger_entries_id_fk" FOREIGN KEY ("ledger_entry_id") REFERENCES "public"."ledger_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stakes" ADD CONSTRAINT "stakes_option_in_market_fk" FOREIGN KEY ("option_id","market_id") REFERENCES "public"."market_options"("id","market_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contenders" ADD CONSTRAINT "contenders_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seasons" ADD CONSTRAINT "seasons_winner_contender_id_contenders_id_fk" FOREIGN KEY ("winner_contender_id") REFERENCES "public"."contenders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sponsorships" ADD CONSTRAINT "sponsorships_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sponsorships" ADD CONSTRAINT "sponsorships_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sponsorships" ADD CONSTRAINT "sponsorships_contender_id_contenders_id_fk" FOREIGN KEY ("contender_id") REFERENCES "public"."contenders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sponsorships" ADD CONSTRAINT "sponsorships_ledger_entry_id_ledger_entries_id_fk" FOREIGN KEY ("ledger_entry_id") REFERENCES "public"."ledger_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_ballots" ADD CONSTRAINT "vote_ballots_vote_id_votes_id_fk" FOREIGN KEY ("vote_id") REFERENCES "public"."votes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_ballots" ADD CONSTRAINT "vote_ballots_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_ballots" ADD CONSTRAINT "vote_ballots_ledger_entry_id_ledger_entries_id_fk" FOREIGN KEY ("ledger_entry_id") REFERENCES "public"."ledger_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "votes" ADD CONSTRAINT "votes_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "narrations" ADD CONSTRAINT "narrations_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sim_events" ADD CONSTRAINT "sim_events_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "world_snapshots" ADD CONSTRAINT "world_snapshots_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_userId_idx" ON "account" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "session_userId_idx" ON "session" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "verification_identifier_idx" ON "verification" USING btree ("identifier");--> statement-breakpoint
CREATE INDEX "drops_season_item_created_idx" ON "drops" USING btree ("season_id","item_id","created_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "drops_season_item_tick_idx" ON "drops" USING btree ("season_id","item_id","placed_at_tick" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "drops_season_region_item_tick_idx" ON "drops" USING btree ("season_id","region_id","item_id","placed_at_tick" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "drops_user_created_idx" ON "drops" USING btree ("user_id","created_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE UNIQUE INDEX "drops_season_item_entity_idx" ON "drops" USING btree ("season_id","item_entity_id") WHERE "drops"."item_entity_id" is not null;--> statement-breakpoint
CREATE INDEX "ledger_entries_user_created_idx" ON "ledger_entries" USING btree ("user_id","created_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "ledger_entries_ref_idx" ON "ledger_entries" USING btree ("ref_type","ref_id");--> statement-breakpoint
CREATE INDEX "markets_season_status_idx" ON "markets" USING btree ("season_id","status");--> statement-breakpoint
CREATE INDEX "markets_season_kind_idx" ON "markets" USING btree ("season_id","kind");--> statement-breakpoint
CREATE INDEX "stakes_market_option_idx" ON "stakes" USING btree ("market_id","option_id");--> statement-breakpoint
CREATE INDEX "stakes_user_created_idx" ON "stakes" USING btree ("user_id","created_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "stakes_market_user_idx" ON "stakes" USING btree ("market_id","user_id");--> statement-breakpoint
CREATE INDEX "contenders_legacy_points_idx" ON "contenders" USING btree ("legacy_points" DESC NULLS FIRST);--> statement-breakpoint
CREATE UNIQUE INDEX "seasons_one_active_idx" ON "seasons" USING btree ((true)) WHERE "seasons"."status" <> 'ended';--> statement-breakpoint
CREATE UNIQUE INDEX "sponsorships_one_active_idx" ON "sponsorships" USING btree ("season_id","user_id") WHERE "sponsorships"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "sponsorships_season_creature_idx" ON "sponsorships" USING btree ("season_id","creature_id");--> statement-breakpoint
CREATE INDEX "vote_ballots_user_idx" ON "vote_ballots" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "narrations_season_tick_idx" ON "narrations" USING btree ("season_id","tick" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "sim_events_season_tick_idx" ON "sim_events" USING btree ("season_id","tick");--> statement-breakpoint
CREATE INDEX "sim_events_season_kind_tick_idx" ON "sim_events" USING btree ("season_id","kind","tick");--> statement-breakpoint
CREATE INDEX "sim_events_creature_ids_idx" ON "sim_events" USING gin ("creature_ids");--> statement-breakpoint
CREATE UNIQUE INDEX "sim_events_command_seq_idx" ON "sim_events" USING btree ("season_id","seq") WHERE "sim_events"."kind" = 'command';--> statement-breakpoint
CREATE INDEX "world_snapshots_season_tick_idx" ON "world_snapshots" USING btree ("season_id","tick" DESC NULLS FIRST);