CREATE TABLE "player_card_looks" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"design" text DEFAULT 'home_ground' NOT NULL,
	"hue" smallint,
	"depth" smallint,
	"photo_key" text,
	"photo_cutout" boolean DEFAULT false NOT NULL,
	"photo_x" real DEFAULT 0.5 NOT NULL,
	"photo_y" real DEFAULT 0.5 NOT NULL,
	"photo_zoom" real DEFAULT 1 NOT NULL,
	"photo_width" smallint,
	"photo_height" smallint,
	"photo_at" timestamp with time zone,
	"photo_state" text DEFAULT 'shown' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "player_card_looks_photo_key_unique" UNIQUE("photo_key"),
	CONSTRAINT "player_card_looks_design_ck" CHECK (design in ('home_ground', 'floodlights', 'afternoon_sun', 'rainy_season', 'around_town', 'hundred')),
	CONSTRAINT "player_card_looks_colour_ck" CHECK (("player_card_looks"."hue" is null) = ("player_card_looks"."depth" is null) and coalesce("player_card_looks"."hue" between 0 and 359 and "player_card_looks"."depth" between 26 and 88, true)),
	CONSTRAINT "player_card_looks_photo_ck" CHECK (("player_card_looks"."photo_key" is null) = ("player_card_looks"."photo_at" is null)
        and ("player_card_looks"."photo_key" is null) = ("player_card_looks"."photo_width" is null)
        and ("player_card_looks"."photo_key" is null) = ("player_card_looks"."photo_height" is null)),
	CONSTRAINT "player_card_looks_position_ck" CHECK ("player_card_looks"."photo_x" between 0 and 1 and "player_card_looks"."photo_y" between 0 and 1 and "player_card_looks"."photo_zoom" between 1 and 6),
	CONSTRAINT "player_card_looks_state_ck" CHECK ("player_card_looks"."photo_state" in ('shown', 'reported', 'cleared'))
);
--> statement-breakpoint
CREATE TABLE "player_design_progress" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"counts" jsonb NOT NULL,
	"earned" text[] NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "player_photo_deletions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"photo_key" text NOT NULL,
	"due_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "player_photo_reports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"photo_key" text NOT NULL,
	"reporter_user_id" uuid,
	"reason" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"reported_at" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolver_id" text,
	CONSTRAINT "player_photo_reports_once_key" UNIQUE("photo_key","reporter_user_id"),
	CONSTRAINT "player_photo_reports_reason_ck" CHECK (reason in ('not_the_player', 'offensive', 'against_my_will', 'other')),
	CONSTRAINT "player_photo_reports_status_ck" CHECK ("player_photo_reports"."status" in ('open', 'kept', 'removed')),
	CONSTRAINT "player_photo_reports_resolved_ck" CHECK (("player_photo_reports"."status" = 'open') = ("player_photo_reports"."resolved_at" is null))
);
--> statement-breakpoint
CREATE TABLE "player_strength_picks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"game_id" uuid,
	"match_id" uuid,
	"sport" text NOT NULL,
	"rater_user_id" uuid NOT NULL,
	"ratee_user_id" uuid NOT NULL,
	"skills" text[] NOT NULL,
	"closes_at" timestamp with time zone NOT NULL,
	"revealed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "player_strength_picks_game_key" UNIQUE("game_id","rater_user_id","ratee_user_id"),
	CONSTRAINT "player_strength_picks_match_key" UNIQUE("match_id","rater_user_id","ratee_user_id"),
	CONSTRAINT "player_strength_picks_source_ck" CHECK (("player_strength_picks"."source" = 'game' and "player_strength_picks"."game_id" is not null and "player_strength_picks"."match_id" is null)
        or ("player_strength_picks"."source" = 'match' and "player_strength_picks"."match_id" is not null and "player_strength_picks"."game_id" is null)),
	CONSTRAINT "player_strength_picks_not_self_ck" CHECK ("player_strength_picks"."rater_user_id" <> "player_strength_picks"."ratee_user_id"),
	CONSTRAINT "player_strength_picks_count_ck" CHECK (cardinality("player_strength_picks"."skills") between 1 and 2 and "player_strength_picks"."skills"[1] is distinct from "player_strength_picks"."skills"[2]),
	CONSTRAINT "player_strength_picks_skills_ck" CHECK ((sport = 'football' and skills <@ array['finishing', 'pace', 'passing', 'dribbling', 'stamina', 'defending']::text[]) or (sport = 'futsal' and skills <@ array['ball_control', 'tight_space', 'passing', 'finishing', 'stamina', 'defending']::text[]) or (sport = 'basketball' and skills <@ array['long_shot', 'ball_handling', 'passing', 'jumping', 'stamina', 'defending']::text[]) or (sport = 'volleyball' and skills <@ array['attack', 'jumping', 'block', 'reception', 'stamina', 'serve']::text[]) or (sport = 'badminton' and skills <@ array['smash', 'movement', 'net_drop', 'reflexes', 'stamina', 'serve']::text[]) or (sport = 'tennis' and skills <@ array['serve', 'forehand', 'backhand', 'movement', 'stamina', 'net_play']::text[]) or (sport = 'pickleball' and skills <@ array['volley', 'dink', 'movement', 'serve', 'reflexes', 'smash']::text[]) or (sport = 'table_tennis' and skills <@ array['topspin', 'serve', 'reflexes', 'spin', 'movement', 'block']::text[]))
);
--> statement-breakpoint
CREATE TABLE "player_strength_residuals" (
	"user_id" uuid NOT NULL,
	"sport" text NOT NULL,
	"raters" integer NOT NULL,
	"counts" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "player_strength_residuals_pk" PRIMARY KEY("user_id","sport"),
	CONSTRAINT "player_strength_residuals_raters_ck" CHECK ("player_strength_residuals"."raters" >= 0),
	CONSTRAINT "player_strength_residuals_sport_ck" CHECK (sport in ('football', 'futsal', 'basketball', 'volleyball', 'badminton', 'tennis', 'pickleball', 'table_tennis'))
);
--> statement-breakpoint
CREATE TABLE "player_strengths" (
	"user_id" uuid NOT NULL,
	"sport" text NOT NULL,
	"raters" integer NOT NULL,
	"counts" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "player_strengths_pk" PRIMARY KEY("user_id","sport"),
	CONSTRAINT "player_strengths_raters_ck" CHECK ("player_strengths"."raters" >= 0),
	CONSTRAINT "player_strengths_sport_ck" CHECK (sport in ('football', 'futsal', 'basketball', 'volleyball', 'badminton', 'tennis', 'pickleball', 'table_tennis'))
);
--> statement-breakpoint
ALTER TABLE "player_card_looks" ADD CONSTRAINT "player_card_looks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_design_progress" ADD CONSTRAINT "player_design_progress_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_photo_reports" ADD CONSTRAINT "player_photo_reports_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_photo_reports" ADD CONSTRAINT "player_photo_reports_reporter_user_id_users_id_fk" FOREIGN KEY ("reporter_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_strength_picks" ADD CONSTRAINT "player_strength_picks_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_strength_picks" ADD CONSTRAINT "player_strength_picks_match_id_match_posts_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."match_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_strength_picks" ADD CONSTRAINT "player_strength_picks_rater_user_id_users_id_fk" FOREIGN KEY ("rater_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_strength_picks" ADD CONSTRAINT "player_strength_picks_ratee_user_id_users_id_fk" FOREIGN KEY ("ratee_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_strength_residuals" ADD CONSTRAINT "player_strength_residuals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_strengths" ADD CONSTRAINT "player_strengths_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "player_photo_reports_open_idx" ON "player_photo_reports" USING btree ("reported_at") WHERE "player_photo_reports"."status" = 'open';--> statement-breakpoint
CREATE INDEX "player_strength_picks_ratee_idx" ON "player_strength_picks" USING btree ("ratee_user_id","sport");--> statement-breakpoint
CREATE INDEX "player_strength_picks_rater_idx" ON "player_strength_picks" USING btree ("rater_user_id");--> statement-breakpoint
CREATE INDEX "player_strength_picks_waiting_idx" ON "player_strength_picks" USING btree ("closes_at") WHERE "player_strength_picks"."revealed_at" is null;