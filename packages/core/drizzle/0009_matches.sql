CREATE TYPE "public"."bank_tx_direction" AS ENUM('in', 'out');--> statement-breakpoint
CREATE TYPE "public"."bank_tx_match_status" AS ENUM('matched', 'unmatched', 'ignored');--> statement-breakpoint
CREATE TYPE "public"."deposit_status" AS ENUM('pending', 'paid', 'refunded', 'forfeited', 'waived');--> statement-breakpoint
CREATE TYPE "public"."fee_split_rule" AS ENUM('split_even', 'host_pays', 'guest_pays', 'loser_pays');--> statement-breakpoint
CREATE TYPE "public"."match_outcome" AS ENUM('played', 'no_show_host', 'no_show_guest');--> statement-breakpoint
CREATE TYPE "public"."match_side" AS ENUM('host', 'guest');--> statement-breakpoint
CREATE TYPE "public"."match_status" AS ENUM('draft', 'open', 'pending_deposit', 'confirmed', 'played', 'cancelled_by_host', 'cancelled_by_guest', 'no_show_host', 'no_show_guest', 'expired');--> statement-breakpoint
CREATE TYPE "public"."match_visibility" AS ENUM('public', 'unlisted');--> statement-breakpoint
CREATE TYPE "public"."pitch_type" AS ENUM('five_a_side', 'seven_a_side', 'eleven_a_side', 'futsal');--> statement-breakpoint
CREATE TYPE "public"."result_confirmed_by" AS ENUM('host', 'guest', 'auto');--> statement-breakpoint
CREATE TABLE "bank_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"provider_tx_id" text NOT NULL,
	"direction" "bank_tx_direction" NOT NULL,
	"amount" bigint NOT NULL,
	"content" text NOT NULL,
	"provider_code" text,
	"account_number" text,
	"occurred_at" timestamp with time zone NOT NULL,
	"payload_hash" text NOT NULL,
	"match_status" "bank_tx_match_status" NOT NULL,
	"reason" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_transactions_provider_tx_key" UNIQUE("club_id","provider","provider_tx_id"),
	CONSTRAINT "bank_transactions_amount_ck" CHECK ("bank_transactions"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "checkins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"match_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	"accuracy_m" real NOT NULL,
	"distance_m" integer,
	"checked_in_at" timestamp with time zone NOT NULL,
	CONSTRAINT "checkins_match_user_key" UNIQUE("match_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "deposits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"host_club_id" uuid NOT NULL,
	"guest_club_id" uuid NOT NULL,
	"payer_side" "match_side" NOT NULL,
	"payer_club_id" uuid NOT NULL,
	"payee_club_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"reference_code" text NOT NULL,
	"payee_bank_bin" text NOT NULL,
	"payee_account_number" text NOT NULL,
	"payee_account_name" text NOT NULL,
	"status" "deposit_status" DEFAULT 'pending' NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"paid_at" timestamp with time zone,
	"settled_at" timestamp with time zone,
	"reconciled_tx_id" uuid,
	"confirmed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deposits_reference_code_unique" UNIQUE("reference_code"),
	CONSTRAINT "deposits_payer_key" UNIQUE("match_id","payer_side"),
	CONSTRAINT "deposits_amount_ck" CHECK ("deposits"."amount" > 0),
	CONSTRAINT "deposits_parties_ck" CHECK (("deposits"."payer_side" = 'guest' and "deposits"."payer_club_id" = "deposits"."guest_club_id" and "deposits"."payee_club_id" = "deposits"."host_club_id")
        or ("deposits"."payer_side" = 'host' and "deposits"."payer_club_id" = "deposits"."host_club_id" and "deposits"."payee_club_id" = "deposits"."guest_club_id")),
	CONSTRAINT "deposits_paid_at_ck" CHECK (("deposits"."status" in ('paid', 'refunded', 'forfeited')) = ("deposits"."paid_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "fair_play_ratings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"host_club_id" uuid NOT NULL,
	"guest_club_id" uuid NOT NULL,
	"rater_side" "match_side" NOT NULL,
	"score" smallint NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fair_play_ratings_rater_key" UNIQUE("match_id","rater_side"),
	CONSTRAINT "fair_play_ratings_score_ck" CHECK ("fair_play_ratings"."score" between 1 and 5)
);
--> statement-breakpoint
CREATE TABLE "match_participants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"host_club_id" uuid NOT NULL,
	"guest_club_id" uuid NOT NULL,
	"side" "match_side" NOT NULL,
	"club_id" uuid NOT NULL,
	"club_name" text NOT NULL,
	"joined_by" uuid,
	"payee_bank_bin" text,
	"payee_account_number" text,
	"payee_account_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "match_participants_side_key" UNIQUE("match_id","side"),
	CONSTRAINT "match_participants_club_ck" CHECK ("match_participants"."club_id" = case when "match_participants"."side" = 'host' then "match_participants"."host_club_id" else "match_participants"."guest_club_id" end)
);
--> statement-breakpoint
CREATE TABLE "match_posts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"host_club_name" text NOT NULL,
	"created_by" uuid,
	"status" "match_status" DEFAULT 'draft' NOT NULL,
	"visibility" "match_visibility" DEFAULT 'unlisted' NOT NULL,
	"share_token" text NOT NULL,
	"venue_id" uuid,
	"venue_name" text NOT NULL,
	"venue_address" text,
	"venue_lat" double precision,
	"venue_lng" double precision,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"pitch_type" "pitch_type" NOT NULL,
	"level_min" smallint NOT NULL,
	"level_max" smallint NOT NULL,
	"fee_split" "fee_split_rule" NOT NULL,
	"pitch_fee" bigint,
	"deposit_amount" bigint DEFAULT 0 NOT NULL,
	"host_deposit" boolean DEFAULT false NOT NULL,
	"late_cancel_hours" smallint DEFAULT 24 NOT NULL,
	"note" text,
	"payee_bank_bin" text,
	"payee_account_number" text,
	"payee_account_name" text,
	"guest_club_id" uuid,
	"accepted_at" timestamp with time zone,
	"accepted_by" uuid,
	"deposit_due_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"late_cancel" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "match_posts_share_token_unique" UNIQUE("share_token"),
	CONSTRAINT "match_posts_id_parties_key" UNIQUE("id","club_id","guest_club_id"),
	CONSTRAINT "match_posts_times_ck" CHECK ("match_posts"."ends_at" > "match_posts"."starts_at"),
	CONSTRAINT "match_posts_levels_ck" CHECK ("match_posts"."level_min" between 1 and 5 and "match_posts"."level_max" between 1 and 5 and "match_posts"."level_min" <= "match_posts"."level_max"),
	CONSTRAINT "match_posts_pitch_fee_ck" CHECK ("match_posts"."pitch_fee" is null or "match_posts"."pitch_fee" > 0),
	CONSTRAINT "match_posts_deposit_ck" CHECK ("match_posts"."deposit_amount" >= 0),
	CONSTRAINT "match_posts_host_deposit_ck" CHECK (not "match_posts"."host_deposit" or "match_posts"."deposit_amount" > 0),
	CONSTRAINT "match_posts_late_cancel_ck" CHECK ("match_posts"."late_cancel_hours" between 0 and 72),
	CONSTRAINT "match_posts_payee_ck" CHECK ("match_posts"."deposit_amount" = 0 or ("match_posts"."payee_bank_bin" is not null and "match_posts"."payee_account_number" is not null and "match_posts"."payee_account_name" is not null)),
	CONSTRAINT "match_posts_location_ck" CHECK (("match_posts"."venue_lat" is null) = ("match_posts"."venue_lng" is null)),
	CONSTRAINT "match_posts_not_self_ck" CHECK ("match_posts"."guest_club_id" is null or "match_posts"."guest_club_id" <> "match_posts"."club_id"),
	CONSTRAINT "match_posts_guest_ck" CHECK (case
        when "match_posts"."status" in ('draft', 'open') then "match_posts"."guest_club_id" is null
        when "match_posts"."status" in ('pending_deposit', 'confirmed', 'played', 'no_show_host', 'no_show_guest', 'cancelled_by_guest') then "match_posts"."guest_club_id" is not null
        else true end)
);
--> statement-breakpoint
CREATE TABLE "match_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"host_club_id" uuid NOT NULL,
	"guest_club_id" uuid NOT NULL,
	"outcome" "match_outcome" NOT NULL,
	"host_score" smallint,
	"guest_score" smallint,
	"proposed_by" "match_side" NOT NULL,
	"proposed_by_user" uuid,
	"proposed_at" timestamp with time zone NOT NULL,
	"disputed" boolean DEFAULT false NOT NULL,
	"confirmed_at" timestamp with time zone,
	"confirmed_by" "result_confirmed_by",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "match_results_match_key" UNIQUE("match_id"),
	CONSTRAINT "match_results_scores_ck" CHECK (case when "match_results"."outcome" = 'played'
        then "match_results"."host_score" >= 0 and "match_results"."guest_score" >= 0
        else "match_results"."host_score" is null and "match_results"."guest_score" is null end),
	CONSTRAINT "match_results_confirmed_ck" CHECK (("match_results"."confirmed_at" is null) = ("match_results"."confirmed_by" is null))
);
--> statement-breakpoint
CREATE TABLE "payment_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"bank_bin" text NOT NULL,
	"account_number" text NOT NULL,
	"account_name" text NOT NULL,
	"sepay_key_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_accounts_club_id_unique" UNIQUE("club_id")
);
--> statement-breakpoint
CREATE TABLE "team_reputations" (
	"club_id" uuid PRIMARY KEY NOT NULL,
	"weight_total" double precision DEFAULT 0 NOT NULL,
	"weight_no_show" double precision DEFAULT 0 NOT NULL,
	"weight_late_cancel" double precision DEFAULT 0 NOT NULL,
	"decayed_at" timestamp with time zone,
	"matches" integer DEFAULT 0 NOT NULL,
	"no_shows" integer DEFAULT 0 NOT NULL,
	"late_cancels" integer DEFAULT 0 NOT NULL,
	"fair_play_sum" integer DEFAULT 0 NOT NULL,
	"fair_play_count" integer DEFAULT 0 NOT NULL,
	"rating" double precision DEFAULT 1500 NOT NULL,
	"rating_deviation" double precision DEFAULT 350 NOT NULL,
	"volatility" double precision DEFAULT 0.06 NOT NULL,
	"rated_matches" integer DEFAULT 0 NOT NULL,
	"last_rated_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD CONSTRAINT "bank_transactions_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checkins" ADD CONSTRAINT "checkins_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checkins" ADD CONSTRAINT "checkins_match_id_match_posts_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."match_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checkins" ADD CONSTRAINT "checkins_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposits" ADD CONSTRAINT "deposits_reconciled_tx_id_bank_transactions_id_fk" FOREIGN KEY ("reconciled_tx_id") REFERENCES "public"."bank_transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposits" ADD CONSTRAINT "deposits_confirmed_by_users_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposits" ADD CONSTRAINT "deposits_match_fk" FOREIGN KEY ("match_id","host_club_id","guest_club_id") REFERENCES "public"."match_posts"("id","club_id","guest_club_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fair_play_ratings" ADD CONSTRAINT "fair_play_ratings_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fair_play_ratings" ADD CONSTRAINT "fair_play_ratings_match_fk" FOREIGN KEY ("match_id","host_club_id","guest_club_id") REFERENCES "public"."match_posts"("id","club_id","guest_club_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_participants" ADD CONSTRAINT "match_participants_joined_by_users_id_fk" FOREIGN KEY ("joined_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_participants" ADD CONSTRAINT "match_participants_match_fk" FOREIGN KEY ("match_id","host_club_id","guest_club_id") REFERENCES "public"."match_posts"("id","club_id","guest_club_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_posts" ADD CONSTRAINT "match_posts_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_posts" ADD CONSTRAINT "match_posts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_posts" ADD CONSTRAINT "match_posts_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_posts" ADD CONSTRAINT "match_posts_guest_club_id_clubs_id_fk" FOREIGN KEY ("guest_club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_posts" ADD CONSTRAINT "match_posts_accepted_by_users_id_fk" FOREIGN KEY ("accepted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_results" ADD CONSTRAINT "match_results_proposed_by_user_users_id_fk" FOREIGN KEY ("proposed_by_user") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_results" ADD CONSTRAINT "match_results_match_fk" FOREIGN KEY ("match_id","host_club_id","guest_club_id") REFERENCES "public"."match_posts"("id","club_id","guest_club_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_accounts" ADD CONSTRAINT "payment_accounts_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_reputations" ADD CONSTRAINT "team_reputations_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bank_transactions_review_idx" ON "bank_transactions" USING btree ("club_id","match_status","received_at");--> statement-breakpoint
CREATE INDEX "checkins_club_match_idx" ON "checkins" USING btree ("club_id","match_id");--> statement-breakpoint
CREATE INDEX "deposits_payee_idx" ON "deposits" USING btree ("payee_club_id","status");--> statement-breakpoint
CREATE INDEX "match_participants_club_idx" ON "match_participants" USING btree ("club_id");--> statement-breakpoint
CREATE INDEX "match_posts_host_idx" ON "match_posts" USING btree ("club_id","starts_at");--> statement-breakpoint
CREATE INDEX "match_posts_guest_idx" ON "match_posts" USING btree ("guest_club_id","starts_at");--> statement-breakpoint
CREATE INDEX "match_posts_feed_idx" ON "match_posts" USING btree ("status","visibility","starts_at");