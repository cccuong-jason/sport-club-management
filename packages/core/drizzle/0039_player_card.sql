CREATE TABLE "match_roster_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"match_id" uuid NOT NULL,
	"host_club_id" uuid NOT NULL,
	"guest_club_id" uuid NOT NULL,
	"side" text NOT NULL,
	"club_id" uuid NOT NULL,
	"user_id" uuid,
	"display_name" text,
	"attendance" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "match_roster_entries_user_key" UNIQUE("match_id","user_id"),
	CONSTRAINT "match_roster_entries_side_ck" CHECK (coalesce(side in ('host', 'guest'), false)),
	CONSTRAINT "match_roster_entries_club_ck" CHECK ("match_roster_entries"."club_id" = case when "match_roster_entries"."side" = 'host' then "match_roster_entries"."host_club_id" else "match_roster_entries"."guest_club_id" end),
	CONSTRAINT "match_roster_entries_attendance_ck" CHECK (coalesce(attendance in ('played', 'no_show', 'late_cancel'), false)),
	CONSTRAINT "match_roster_entries_display_name_ck" CHECK ("match_roster_entries"."display_name" is null or char_length("match_roster_entries"."display_name") between 1 and 40)
);
--> statement-breakpoint
CREATE TABLE "match_rosters" (
	"id" uuid PRIMARY KEY NOT NULL,
	"match_id" uuid NOT NULL,
	"host_club_id" uuid NOT NULL,
	"guest_club_id" uuid NOT NULL,
	"side" text NOT NULL,
	"club_id" uuid NOT NULL,
	"status" text DEFAULT 'submitted' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"submitted_by" uuid,
	"submitted_at" timestamp with time zone NOT NULL,
	"dispute_reason" text,
	"disputed_at" timestamp with time zone,
	"confirmed_at" timestamp with time zone,
	"confirmed_by" text,
	"confirmed_by_user" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "match_rosters_side_key" UNIQUE("match_id","side"),
	CONSTRAINT "match_rosters_side_ck" CHECK (coalesce(side in ('host', 'guest'), false)),
	CONSTRAINT "match_rosters_club_ck" CHECK ("match_rosters"."club_id" = case when "match_rosters"."side" = 'host' then "match_rosters"."host_club_id" else "match_rosters"."guest_club_id" end),
	CONSTRAINT "match_rosters_status_ck" CHECK (coalesce(status in ('submitted', 'disputed', 'confirmed'), false)),
	CONSTRAINT "match_rosters_version_ck" CHECK ("match_rosters"."version" >= 1),
	CONSTRAINT "match_rosters_dispute_ck" CHECK (("match_rosters"."status" = 'disputed') = ("match_rosters"."dispute_reason" is not null and "match_rosters"."disputed_at" is not null)),
	CONSTRAINT "match_rosters_dispute_reason_ck" CHECK (dispute_reason is null or dispute_reason in ('player_not_present', 'player_missing', 'wrong_attendance', 'other')),
	CONSTRAINT "match_rosters_confirmed_ck" CHECK (("match_rosters"."status" = 'confirmed') = ("match_rosters"."confirmed_at" is not null and "match_rosters"."confirmed_by" is not null)),
	CONSTRAINT "match_rosters_confirmed_by_ck" CHECK (confirmed_by is null or confirmed_by in ('opponent', 'auto'))
);
--> statement-breakpoint
CREATE TABLE "player_attribute_stats" (
	"user_id" uuid NOT NULL,
	"attribute" text NOT NULL,
	"mean" double precision NOT NULL,
	"weight" double precision NOT NULL,
	"ratings" integer NOT NULL,
	"raters" integer NOT NULL,
	"teams" integer NOT NULL,
	"established" boolean NOT NULL,
	"public_strength" boolean NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "player_attribute_stats_pk" PRIMARY KEY("user_id","attribute"),
	CONSTRAINT "player_attribute_stats_attribute_ck" CHECK (coalesce(attribute in ('pace', 'shooting', 'passing', 'dribbling', 'defending', 'stamina'), false)),
	CONSTRAINT "player_attribute_stats_values_ck" CHECK ("player_attribute_stats"."mean" between 1 and 5 and "player_attribute_stats"."weight" >= 0 and "player_attribute_stats"."raters" between 0 and "player_attribute_stats"."ratings" and "player_attribute_stats"."teams" between 0 and "player_attribute_stats"."ratings"),
	CONSTRAINT "player_attribute_stats_flags_ck" CHECK (not "player_attribute_stats"."public_strength" or "player_attribute_stats"."established")
);
--> statement-breakpoint
CREATE TABLE "player_conduct_reports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"match_id" uuid NOT NULL,
	"host_club_id" uuid NOT NULL,
	"guest_club_id" uuid NOT NULL,
	"reporter_club_id" uuid NOT NULL,
	"reported_club_id" uuid NOT NULL,
	"roster_entry_id" uuid NOT NULL,
	"reported_user_id" uuid,
	"reason" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"resolved_by" text,
	"resolver_id" text,
	"filed_by" uuid,
	"filed_at" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "player_conduct_reports_entry_key" UNIQUE("roster_entry_id","reporter_club_id"),
	CONSTRAINT "player_conduct_reports_parties_ck" CHECK ("player_conduct_reports"."reporter_club_id" <> "player_conduct_reports"."reported_club_id"
        and "player_conduct_reports"."reporter_club_id" in ("player_conduct_reports"."host_club_id", "player_conduct_reports"."guest_club_id")
        and "player_conduct_reports"."reported_club_id" in ("player_conduct_reports"."host_club_id", "player_conduct_reports"."guest_club_id")),
	CONSTRAINT "player_conduct_reports_reason_ck" CHECK (coalesce(reason in ('violent_conduct', 'abusive_language', 'unsporting_behaviour', 'cheating'), false)),
	CONSTRAINT "player_conduct_reports_status_ck" CHECK (coalesce(status in ('open', 'upheld', 'rejected'), false)),
	CONSTRAINT "player_conduct_reports_resolved_ck" CHECK (("player_conduct_reports"."status" = 'open') = ("player_conduct_reports"."resolved_at" is null)
        and ("player_conduct_reports"."resolved_at" is null) = ("player_conduct_reports"."resolved_by" is null)
        and ("player_conduct_reports"."status" <> 'rejected' or "player_conduct_reports"."resolved_by" = 'operator')),
	CONSTRAINT "player_conduct_reports_resolved_by_ck" CHECK (resolved_by is null or resolved_by in ('club', 'operator'))
);
--> statement-breakpoint
CREATE TABLE "player_consent_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"action" text NOT NULL,
	"terms_version" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "player_consent_events_purpose_ck" CHECK (coalesce(purpose in ('player_card'), false)),
	CONSTRAINT "player_consent_events_action_ck" CHECK (coalesce(action in ('granted', 'withdrawn'), false))
);
--> statement-breakpoint
CREATE TABLE "player_directory" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"display_name" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "player_directory_display_name_ck" CHECK (char_length("player_directory"."display_name") between 2 and 40)
);
--> statement-breakpoint
CREATE TABLE "player_profiles" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"display_name" text NOT NULL,
	"positions" text[] NOT NULL,
	"preferred_foot" text,
	"home_province" text,
	"visibility" text DEFAULT 'private' NOT NULL,
	"share_slug" text,
	"terms_version" text NOT NULL,
	"consented_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "player_profiles_share_slug_unique" UNIQUE("share_slug"),
	CONSTRAINT "player_profiles_display_name_ck" CHECK (char_length("player_profiles"."display_name") between 2 and 40),
	CONSTRAINT "player_profiles_positions_ck" CHECK (cardinality(positions) between 1 and 4 and positions <@ array['GK', 'DEF', 'MID', 'FWD']::text[]),
	CONSTRAINT "player_profiles_foot_ck" CHECK (preferred_foot is null or preferred_foot in ('left', 'right', 'both')),
	CONSTRAINT "player_profiles_province_ck" CHECK ("player_profiles"."home_province" is null or "player_profiles"."home_province" ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
	CONSTRAINT "player_profiles_visibility_ck" CHECK (coalesce(visibility in ('private', 'public'), false)),
	CONSTRAINT "player_profiles_slug_ck" CHECK ("player_profiles"."share_slug" is null or "player_profiles"."share_slug" ~ '^[a-z2-7]{13}$'),
	CONSTRAINT "player_profiles_public_slug_ck" CHECK ("player_profiles"."visibility" = 'private' or "player_profiles"."share_slug" is not null)
);
--> statement-breakpoint
CREATE TABLE "player_rating_residuals" (
	"ratee_user_id" uuid NOT NULL,
	"attribute" text NOT NULL,
	"weight" double precision NOT NULL,
	"weighted_sum" double precision NOT NULL,
	"ratings" integer NOT NULL,
	"raters" integer NOT NULL,
	"rater_club_ids" uuid[] NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "player_rating_residuals_pk" PRIMARY KEY("ratee_user_id","attribute"),
	CONSTRAINT "player_rating_residuals_attribute_ck" CHECK (coalesce(attribute in ('pace', 'shooting', 'passing', 'dribbling', 'defending', 'stamina'), false)),
	CONSTRAINT "player_rating_residuals_values_ck" CHECK ("player_rating_residuals"."weight" >= 0 and "player_rating_residuals"."raters" between 0 and "player_rating_residuals"."ratings" and "player_rating_residuals"."weighted_sum" between "player_rating_residuals"."weight" and 5 * "player_rating_residuals"."weight")
);
--> statement-breakpoint
CREATE TABLE "player_ratings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"match_id" uuid NOT NULL,
	"rater_user_id" uuid NOT NULL,
	"rater_club_id" uuid NOT NULL,
	"ratee_user_id" uuid NOT NULL,
	"ratee_club_id" uuid NOT NULL,
	"relation" text NOT NULL,
	"pace" smallint,
	"shooting" smallint,
	"passing" smallint,
	"dribbling" smallint,
	"defending" smallint,
	"stamina" smallint,
	"rater_prior_matches" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "player_ratings_key" UNIQUE("match_id","rater_user_id","ratee_user_id"),
	CONSTRAINT "player_ratings_relation_ck" CHECK (coalesce(relation in ('opponent', 'teammate'), false)),
	CONSTRAINT "player_ratings_not_self_ck" CHECK ("player_ratings"."rater_user_id" <> "player_ratings"."ratee_user_id"),
	CONSTRAINT "player_ratings_relation_clubs_ck" CHECK (("player_ratings"."relation" = 'teammate') = ("player_ratings"."rater_club_id" = "player_ratings"."ratee_club_id")),
	CONSTRAINT "player_ratings_pace_ck" CHECK (pace is null or pace between 1 and 5),
	CONSTRAINT "player_ratings_shooting_ck" CHECK (shooting is null or shooting between 1 and 5),
	CONSTRAINT "player_ratings_passing_ck" CHECK (passing is null or passing between 1 and 5),
	CONSTRAINT "player_ratings_dribbling_ck" CHECK (dribbling is null or dribbling between 1 and 5),
	CONSTRAINT "player_ratings_defending_ck" CHECK (defending is null or defending between 1 and 5),
	CONSTRAINT "player_ratings_stamina_ck" CHECK (stamina is null or stamina between 1 and 5),
	CONSTRAINT "player_ratings_any_ck" CHECK (coalesce(pace, shooting, passing, dribbling, defending, stamina) is not null),
	CONSTRAINT "player_ratings_prior_ck" CHECK ("player_ratings"."rater_prior_matches" >= 0)
);
--> statement-breakpoint
CREATE TABLE "player_reputations" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"matches_played" integer DEFAULT 0 NOT NULL,
	"no_shows" integer DEFAULT 0 NOT NULL,
	"late_cancels" integer DEFAULT 0 NOT NULL,
	"fair_play_upheld" integer DEFAULT 0 NOT NULL,
	"show_up_streak" integer DEFAULT 0 NOT NULL,
	"best_show_up_streak" integer DEFAULT 0 NOT NULL,
	"punctual_streak" integer DEFAULT 0 NOT NULL,
	"best_punctual_streak" integer DEFAULT 0 NOT NULL,
	"member_since" timestamp with time zone NOT NULL,
	"last_match_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "player_reputations_counts_ck" CHECK ("player_reputations"."matches_played" >= 0 and "player_reputations"."no_shows" >= 0 and "player_reputations"."late_cancels" >= 0 and "player_reputations"."fair_play_upheld" >= 0),
	CONSTRAINT "player_reputations_streaks_ck" CHECK ("player_reputations"."show_up_streak" between 0 and "player_reputations"."best_show_up_streak"
        and "player_reputations"."punctual_streak" between 0 and "player_reputations"."best_punctual_streak"
        and "player_reputations"."best_show_up_streak" <= "player_reputations"."matches_played"
        and "player_reputations"."best_punctual_streak" <= "player_reputations"."matches_played")
);
--> statement-breakpoint
CREATE TABLE "player_skill_matches" (
	"match_id" uuid PRIMARY KEY NOT NULL,
	"seq" uuid NOT NULL,
	"applied_at" timestamp with time zone NOT NULL,
	CONSTRAINT "player_skill_matches_seq_unique" UNIQUE("seq")
);
--> statement-breakpoint
CREATE TABLE "player_skill_ratings" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"mu" double precision NOT NULL,
	"sigma" double precision NOT NULL,
	"rated_matches" integer DEFAULT 0 NOT NULL,
	"last_rated_at" timestamp with time zone,
	"province_percentile" real,
	"band_public" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "player_skill_ratings_sigma_ck" CHECK ("player_skill_ratings"."sigma" > 0),
	CONSTRAINT "player_skill_ratings_rated_ck" CHECK ("player_skill_ratings"."rated_matches" >= 0),
	CONSTRAINT "player_skill_ratings_percentile_ck" CHECK ("player_skill_ratings"."province_percentile" is null or "player_skill_ratings"."province_percentile" between 0 and 1),
	CONSTRAINT "player_skill_ratings_band_public_ck" CHECK (not "player_skill_ratings"."band_public" or "player_skill_ratings"."province_percentile" is not null)
);
--> statement-breakpoint
CREATE TABLE "player_stats_queue" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"enqueued_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "player_stats_queue_subject_key" UNIQUE("kind","subject_id"),
	CONSTRAINT "player_stats_queue_kind_ck" CHECK (coalesce(kind in ('player', 'match', 'ratings'), false))
);
--> statement-breakpoint
ALTER TABLE "domain_events" DROP CONSTRAINT "domain_events_code_ck";--> statement-breakpoint
ALTER TABLE "job_runs" DROP CONSTRAINT "job_runs_job_ck";--> statement-breakpoint
ALTER TABLE "scheduled_jobs" DROP CONSTRAINT "scheduled_jobs_job_ck";--> statement-breakpoint
ALTER TABLE "match_roster_entries" ADD CONSTRAINT "match_roster_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_roster_entries" ADD CONSTRAINT "match_roster_entries_match_fk" FOREIGN KEY ("match_id","host_club_id","guest_club_id") REFERENCES "public"."match_posts"("id","club_id","guest_club_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_roster_entries" ADD CONSTRAINT "match_roster_entries_roster_fk" FOREIGN KEY ("match_id","side") REFERENCES "public"."match_rosters"("match_id","side") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_rosters" ADD CONSTRAINT "match_rosters_submitted_by_users_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_rosters" ADD CONSTRAINT "match_rosters_confirmed_by_user_users_id_fk" FOREIGN KEY ("confirmed_by_user") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_rosters" ADD CONSTRAINT "match_rosters_match_fk" FOREIGN KEY ("match_id","host_club_id","guest_club_id") REFERENCES "public"."match_posts"("id","club_id","guest_club_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_attribute_stats" ADD CONSTRAINT "player_attribute_stats_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_conduct_reports" ADD CONSTRAINT "player_conduct_reports_reported_user_id_users_id_fk" FOREIGN KEY ("reported_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_conduct_reports" ADD CONSTRAINT "player_conduct_reports_filed_by_users_id_fk" FOREIGN KEY ("filed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_conduct_reports" ADD CONSTRAINT "player_conduct_reports_entry_fk" FOREIGN KEY ("roster_entry_id") REFERENCES "public"."match_roster_entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_conduct_reports" ADD CONSTRAINT "player_conduct_reports_match_fk" FOREIGN KEY ("match_id","host_club_id","guest_club_id") REFERENCES "public"."match_posts"("id","club_id","guest_club_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_consent_events" ADD CONSTRAINT "player_consent_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_directory" ADD CONSTRAINT "player_directory_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_profiles" ADD CONSTRAINT "player_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_rating_residuals" ADD CONSTRAINT "player_rating_residuals_ratee_user_id_users_id_fk" FOREIGN KEY ("ratee_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_ratings" ADD CONSTRAINT "player_ratings_match_id_match_posts_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."match_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_ratings" ADD CONSTRAINT "player_ratings_rater_user_id_users_id_fk" FOREIGN KEY ("rater_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_ratings" ADD CONSTRAINT "player_ratings_rater_club_id_clubs_id_fk" FOREIGN KEY ("rater_club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_ratings" ADD CONSTRAINT "player_ratings_ratee_user_id_users_id_fk" FOREIGN KEY ("ratee_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_ratings" ADD CONSTRAINT "player_ratings_ratee_club_id_clubs_id_fk" FOREIGN KEY ("ratee_club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_reputations" ADD CONSTRAINT "player_reputations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_skill_matches" ADD CONSTRAINT "player_skill_matches_match_id_match_posts_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."match_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_skill_ratings" ADD CONSTRAINT "player_skill_ratings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "match_roster_entries_user_idx" ON "match_roster_entries" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "match_roster_entries_match_idx" ON "match_roster_entries" USING btree ("match_id","side");--> statement-breakpoint
CREATE INDEX "match_rosters_auto_confirm_idx" ON "match_rosters" USING btree ("submitted_at") WHERE "match_rosters"."status" = 'submitted';--> statement-breakpoint
CREATE INDEX "player_conduct_reports_user_idx" ON "player_conduct_reports" USING btree ("reported_user_id","status");--> statement-breakpoint
CREATE INDEX "player_conduct_reports_match_idx" ON "player_conduct_reports" USING btree ("match_id");--> statement-breakpoint
CREATE INDEX "player_consent_events_user_idx" ON "player_consent_events" USING btree ("user_id","at");--> statement-breakpoint
CREATE INDEX "player_ratings_ratee_idx" ON "player_ratings" USING btree ("ratee_user_id");--> statement-breakpoint
CREATE INDEX "player_ratings_rater_idx" ON "player_ratings" USING btree ("rater_user_id","match_id");--> statement-breakpoint
ALTER TABLE "domain_events" ADD CONSTRAINT "domain_events_code_ck" CHECK (code in ('match.accepted', 'match.deposit_paid', 'match.cancelled', 'match.expired', 'match.result_confirmed', 'match.deposit_due_soon', 'match.starting_soon', 'match.result_confirmation_due', 'venue.status_changed', 'obligation.overdue', 'settlement.obligation_overdue', 'player.rating_invite'));--> statement-breakpoint
ALTER TABLE "job_runs" ADD CONSTRAINT "job_runs_job_ck" CHECK (job in ('venue_truth_recompute', 'discovery_refresh', 'match_sweep', 'verification_tick', 'notify_dispatch', 'notify_deliver', 'notify_sweep', 'retention', 'rate_limit_cleanup', 'inquiry_agent_tick', 'social_crawl_tick', 'social_retention', 'crawl_retention', 'crawl_coverage_refresh', 'venue_geocode', 'venue_dedupe', 'osm_extract_refresh', 'player_stats_refresh'));--> statement-breakpoint
ALTER TABLE "scheduled_jobs" ADD CONSTRAINT "scheduled_jobs_job_ck" CHECK (job in ('venue_truth_recompute', 'discovery_refresh', 'match_sweep', 'verification_tick', 'notify_dispatch', 'notify_deliver', 'notify_sweep', 'retention', 'rate_limit_cleanup', 'inquiry_agent_tick', 'social_crawl_tick', 'social_retention', 'crawl_retention', 'crawl_coverage_refresh', 'venue_geocode', 'venue_dedupe', 'osm_extract_refresh', 'player_stats_refresh'));