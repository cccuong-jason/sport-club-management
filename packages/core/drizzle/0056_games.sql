CREATE TABLE "game_bank_transactions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organiser_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"provider_tx_id" text NOT NULL,
	"direction" text NOT NULL,
	"amount" bigint NOT NULL,
	"content" text NOT NULL,
	"provider_code" text,
	"account_number" text,
	"occurred_at" timestamp with time zone NOT NULL,
	"payload_hash" text NOT NULL,
	"match_status" text NOT NULL,
	"reason" text,
	"place_id" uuid,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "game_bank_transactions_provider_tx_key" UNIQUE("organiser_id","provider","provider_tx_id"),
	CONSTRAINT "game_bank_transactions_direction_ck" CHECK ("game_bank_transactions"."direction" in ('in', 'out')),
	CONSTRAINT "game_bank_transactions_status_ck" CHECK (match_status in ('matched', 'unmatched', 'ignored')),
	CONSTRAINT "game_bank_transactions_amount_ck" CHECK ("game_bank_transactions"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "game_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"game_id" uuid NOT NULL,
	"organiser_id" uuid NOT NULL,
	"place_id" uuid,
	"kind" text NOT NULL,
	"actor" text NOT NULL,
	"actor_user_id" uuid,
	"player_name" text,
	"late" boolean DEFAULT false NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "game_events_kind_ck" CHECK (kind in ('created', 'joined', 'requested', 'accepted', 'declined', 'waitlisted', 'moved_up', 'confirmed', 'lapsed', 'left', 'removed', 'paid', 'unpaid', 'no_show', 'changed', 'locked', 'unlocked', 'cancelled', 'played')),
	CONSTRAINT "game_events_actor_ck" CHECK (actor in ('organiser', 'player', 'system'))
);
--> statement-breakpoint
CREATE TABLE "game_places" (
	"id" uuid PRIMARY KEY NOT NULL,
	"game_id" uuid NOT NULL,
	"organiser_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"display_name" text NOT NULL,
	"state" text NOT NULL,
	"slot" text DEFAULT '*' NOT NULL,
	"queued_at" timestamp with time zone NOT NULL,
	"offer_expires_at" timestamp with time zone,
	"confirmed_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"late" boolean DEFAULT false NOT NULL,
	"is_organiser" boolean DEFAULT false NOT NULL,
	"amount_due" bigint DEFAULT 0 NOT NULL,
	"payment_ref" text,
	"paid_at" timestamp with time zone,
	"paid_by" text,
	"reminded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "game_places_payment_ref_unique" UNIQUE("payment_ref"),
	CONSTRAINT "game_places_state_ck" CHECK (state in ('requested', 'confirmed', 'waitlisted', 'offered', 'left', 'removed', 'declined', 'lapsed', 'no_show')),
	CONSTRAINT "game_places_paid_by_ck" CHECK (paid_by is null or paid_by in ('organiser', 'sepay')),
	CONSTRAINT "game_places_offer_ck" CHECK (("game_places"."state" = 'offered') = ("game_places"."offer_expires_at" is not null)),
	CONSTRAINT "game_places_paid_ck" CHECK (("game_places"."paid_at" is null) = ("game_places"."paid_by" is null)),
	CONSTRAINT "game_places_amount_ck" CHECK ("game_places"."amount_due" >= 0),
	CONSTRAINT "game_places_slot_ck" CHECK ("game_places"."slot" ~ '^(\*|[a-z0-9]{1,8})$')
);
--> statement-breakpoint
CREATE TABLE "games" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organiser_id" uuid NOT NULL,
	"organiser_name" text NOT NULL,
	"club_id" uuid,
	"club_name" text,
	"status" text DEFAULT 'open' NOT NULL,
	"visibility" text DEFAULT 'public' NOT NULL,
	"share_token" text NOT NULL,
	"venue_id" uuid,
	"venue_name" text NOT NULL,
	"venue_address" text,
	"venue_lat" double precision,
	"venue_lng" double precision,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"sport" text NOT NULL,
	"format" text NOT NULL,
	"level_min" smallint NOT NULL,
	"level_max" smallint NOT NULL,
	"gender_mix" text,
	"amenities" text[] DEFAULT '{}'::text[] NOT NULL,
	"capacity" smallint NOT NULL,
	"slots" jsonb NOT NULL,
	"price_per_person" bigint DEFAULT 0 NOT NULL,
	"join_mode" text DEFAULT 'instant' NOT NULL,
	"leave_cutoff_hours" smallint DEFAULT 24 NOT NULL,
	"note" text,
	"payee_bank_bin" text,
	"payee_account_number" text,
	"payee_account_name" text,
	"confirmed_count" smallint DEFAULT 0 NOT NULL,
	"offered_count" smallint DEFAULT 0 NOT NULL,
	"waitlist_count" smallint DEFAULT 0 NOT NULL,
	"request_count" smallint DEFAULT 0 NOT NULL,
	"slot_taken" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"member_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"cancel_note" text,
	"locked_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"played_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "games_share_token_unique" UNIQUE("share_token"),
	CONSTRAINT "games_id_organiser_key" UNIQUE("id","organiser_id"),
	CONSTRAINT "games_status_ck" CHECK (status in ('open', 'locked', 'played', 'cancelled')),
	CONSTRAINT "games_visibility_ck" CHECK (visibility in ('public', 'unlisted')),
	CONSTRAINT "games_format_ck" CHECK (format in ('singles', 'doubles', 'open_session', 'fill_in')),
	CONSTRAINT "games_join_mode_ck" CHECK (join_mode in ('instant', 'request')),
	CONSTRAINT "games_gender_mix_ck" CHECK (gender_mix is null or gender_mix in ('men', 'women', 'mixed')),
	CONSTRAINT "games_amenities_ck" CHECK (amenities <@ array['roof', 'parking', 'shower', 'bibs', 'water']::text[]),
	CONSTRAINT "games_times_ck" CHECK ("games"."ends_at" > "games"."starts_at"),
	CONSTRAINT "games_level_ck" CHECK ("games"."level_min" between 1 and 5 and "games"."level_max" between "games"."level_min" and 5),
	CONSTRAINT "games_capacity_ck" CHECK ("games"."capacity" between 2 and 40),
	CONSTRAINT "games_cutoff_ck" CHECK ("games"."leave_cutoff_hours" between 0 and 72),
	CONSTRAINT "games_price_ck" CHECK ("games"."price_per_person" >= 0),
	CONSTRAINT "games_payee_ck" CHECK ("games"."price_per_person" = 0 or ("games"."payee_bank_bin" is not null and "games"."payee_account_number" is not null and "games"."payee_account_name" is not null)),
	CONSTRAINT "games_counts_ck" CHECK ("games"."confirmed_count" >= 0 and "games"."offered_count" >= 0 and "games"."waitlist_count" >= 0 and "games"."request_count" >= 0 and "games"."confirmed_count" + "games"."offered_count" <= "games"."capacity")
);
--> statement-breakpoint
CREATE TABLE "organiser_payment_accounts" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"bank_bin" text NOT NULL,
	"account_number" text NOT NULL,
	"account_name" text NOT NULL,
	"sepay_key_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sports" DROP CONSTRAINT "sports_formats_ck";--> statement-breakpoint
ALTER TABLE "domain_events" DROP CONSTRAINT "domain_events_code_ck";--> statement-breakpoint
ALTER TABLE "domain_events" DROP CONSTRAINT "domain_events_subject_type_ck";--> statement-breakpoint
ALTER TABLE "job_runs" DROP CONSTRAINT "job_runs_job_ck";--> statement-breakpoint
ALTER TABLE "scheduled_jobs" DROP CONSTRAINT "scheduled_jobs_job_ck";--> statement-breakpoint
ALTER TABLE "notifications" ALTER COLUMN "club_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ALTER COLUMN "club_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "game_bank_transactions" ADD CONSTRAINT "game_bank_transactions_organiser_id_users_id_fk" FOREIGN KEY ("organiser_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_events" ADD CONSTRAINT "game_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_events" ADD CONSTRAINT "game_events_game_fk" FOREIGN KEY ("game_id","organiser_id") REFERENCES "public"."games"("id","organiser_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_places" ADD CONSTRAINT "game_places_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_places" ADD CONSTRAINT "game_places_game_fk" FOREIGN KEY ("game_id","organiser_id") REFERENCES "public"."games"("id","organiser_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_organiser_id_users_id_fk" FOREIGN KEY ("organiser_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_sport_sports_id_fk" FOREIGN KEY ("sport") REFERENCES "public"."sports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organiser_payment_accounts" ADD CONSTRAINT "organiser_payment_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_events_game_idx" ON "game_events" USING btree ("game_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "game_places_live_key" ON "game_places" USING btree ("game_id","user_id") WHERE state in ('requested', 'confirmed', 'waitlisted', 'offered');--> statement-breakpoint
CREATE INDEX "game_places_line_idx" ON "game_places" USING btree ("game_id","state","slot","queued_at");--> statement-breakpoint
CREATE INDEX "game_places_user_idx" ON "game_places" USING btree ("user_id","state");--> statement-breakpoint
CREATE INDEX "game_places_offer_idx" ON "game_places" USING btree ("offer_expires_at") WHERE "game_places"."state" = 'offered';--> statement-breakpoint
CREATE INDEX "games_organiser_idx" ON "games" USING btree ("organiser_id","starts_at");--> statement-breakpoint
CREATE INDEX "games_club_idx" ON "games" USING btree ("club_id","starts_at") WHERE "games"."club_id" is not null;--> statement-breakpoint
CREATE INDEX "games_feed_idx" ON "games" USING btree ("sport","format","starts_at") WHERE "games"."status" = 'open' and "games"."visibility" = 'public';--> statement-breakpoint
CREATE INDEX "games_sweep_idx" ON "games" USING btree ("ends_at") WHERE "games"."status" in ('open', 'locked');--> statement-breakpoint
CREATE INDEX "games_members_idx" ON "games" USING gin ("member_ids");--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_user_dedupe_idx" ON "notifications" USING btree ("recipient_id","dedupe_key") WHERE "notifications"."club_id" is null and "notifications"."dedupe_key" is not null;--> statement-breakpoint
ALTER TABLE "sports" ADD CONSTRAINT "sports_formats_ck" CHECK (cardinality(formats) > 0 and formats <@ array['team_match', 'singles', 'doubles', 'open_session', 'fill_in']::text[]);--> statement-breakpoint
ALTER TABLE "domain_events" ADD CONSTRAINT "domain_events_code_ck" CHECK (code in ('match.accepted', 'match.deposit_paid', 'match.cancelled', 'match.expired', 'match.result_confirmed', 'match.deposit_due_soon', 'match.starting_soon', 'match.result_confirmation_due', 'venue.status_changed', 'obligation.overdue', 'settlement.obligation_overdue', 'player.rating_invite', 'match.result_dispute_decided', 'match.result_dispute_appealed', 'match.voided', 'venue.page_changed', 'venue.merged', 'game.joined', 'game.request_accepted', 'game.waitlist_moved_up', 'game.removed', 'game.changed', 'game.cancelled', 'game.payment_reminder'));--> statement-breakpoint
ALTER TABLE "domain_events" ADD CONSTRAINT "domain_events_subject_type_ck" CHECK ("domain_events"."subject_type" in ('match', 'venue', 'obligation', 'game'));--> statement-breakpoint
ALTER TABLE "job_runs" ADD CONSTRAINT "job_runs_job_ck" CHECK (job in ('venue_truth_recompute', 'discovery_refresh', 'match_sweep', 'verification_tick', 'notify_dispatch', 'notify_deliver', 'notify_sweep', 'retention', 'rate_limit_cleanup', 'inquiry_agent_tick', 'social_crawl_tick', 'social_retention', 'crawl_retention', 'crawl_coverage_refresh', 'venue_geocode', 'venue_dedupe', 'osm_extract_refresh', 'player_stats_refresh', 'seo_pages_refresh', 'seo_revalidate', 'crawl_run_requests', 'crawl_verification_judge', 'source_accuracy_refresh', 'game_sweep'));--> statement-breakpoint
ALTER TABLE "scheduled_jobs" ADD CONSTRAINT "scheduled_jobs_job_ck" CHECK (job in ('venue_truth_recompute', 'discovery_refresh', 'match_sweep', 'verification_tick', 'notify_dispatch', 'notify_deliver', 'notify_sweep', 'retention', 'rate_limit_cleanup', 'inquiry_agent_tick', 'social_crawl_tick', 'social_retention', 'crawl_retention', 'crawl_coverage_refresh', 'venue_geocode', 'venue_dedupe', 'osm_extract_refresh', 'player_stats_refresh', 'seo_pages_refresh', 'seo_revalidate', 'crawl_run_requests', 'crawl_verification_judge', 'source_accuracy_refresh', 'game_sweep'));--> statement-breakpoint
-- Games individual players join (ADR 0053): every sport takes open sessions and fill-ins.
-- Singles and doubles (fixed sides) are added to the racket sports with step 2.
UPDATE "sports" SET "formats" = '{team_match,open_session,fill_in}';
