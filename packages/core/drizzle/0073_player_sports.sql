CREATE TABLE "player_sport_positions" (
	"user_id" uuid NOT NULL,
	"sport" text NOT NULL,
	"positions" text[] NOT NULL,
	"shared" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "player_sport_positions_user_id_sport_pk" PRIMARY KEY("user_id","sport"),
	CONSTRAINT "player_sport_positions_count_ck" CHECK (cardinality("player_sport_positions"."positions") between 1 and 5),
	CONSTRAINT "player_sport_positions_codes_ck" CHECK ((sport = 'football' and positions <@ array['GK', 'DEF', 'MID', 'FWD']::text[]) or (sport = 'futsal' and positions <@ array['GK', 'DEF', 'MID', 'FWD']::text[]) or (sport = 'basketball' and positions <@ array['guard', 'forward', 'center']::text[]) or (sport = 'volleyball' and positions <@ array['outside_hitter', 'middle_blocker', 'opposite', 'setter', 'libero']::text[]) or (sport = 'badminton' and positions <@ array['singles', 'doubles', 'mixed_doubles']::text[]) or (sport = 'tennis' and positions <@ array['singles', 'doubles', 'mixed_doubles']::text[]) or (sport = 'pickleball' and positions <@ array['singles', 'doubles', 'mixed_doubles']::text[]) or (sport = 'table_tennis' and positions <@ array['singles', 'doubles', 'mixed_doubles']::text[]))
);
--> statement-breakpoint
CREATE TABLE "player_sport_reputations" (
	"user_id" uuid NOT NULL,
	"sport" text NOT NULL,
	"matches_played" integer DEFAULT 0 NOT NULL,
	"no_shows" integer DEFAULT 0 NOT NULL,
	"late_cancels" integer DEFAULT 0 NOT NULL,
	"fair_play_upheld" integer DEFAULT 0 NOT NULL,
	"show_up_streak" integer DEFAULT 0 NOT NULL,
	"best_show_up_streak" integer DEFAULT 0 NOT NULL,
	"punctual_streak" integer DEFAULT 0 NOT NULL,
	"best_punctual_streak" integer DEFAULT 0 NOT NULL,
	"last_match_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "player_sport_reputations_user_id_sport_pk" PRIMARY KEY("user_id","sport"),
	CONSTRAINT "player_sport_reputations_counts_ck" CHECK ("player_sport_reputations"."matches_played" >= 0 and "player_sport_reputations"."no_shows" >= 0 and "player_sport_reputations"."late_cancels" >= 0 and "player_sport_reputations"."fair_play_upheld" >= 0),
	CONSTRAINT "player_sport_reputations_streaks_ck" CHECK ("player_sport_reputations"."show_up_streak" between 0 and "player_sport_reputations"."best_show_up_streak"
        and "player_sport_reputations"."punctual_streak" between 0 and "player_sport_reputations"."best_punctual_streak"
        and "player_sport_reputations"."best_show_up_streak" <= "player_sport_reputations"."matches_played"
        and "player_sport_reputations"."best_punctual_streak" <= "player_sport_reputations"."matches_played")
);
--> statement-breakpoint
ALTER TABLE "player_profiles" DROP CONSTRAINT "player_profiles_positions_ck";--> statement-breakpoint
ALTER TABLE "player_sport_positions" ADD CONSTRAINT "player_sport_positions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_sport_reputations" ADD CONSTRAINT "player_sport_reputations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_profiles" ADD CONSTRAINT "player_profiles_positions_ck" CHECK (cardinality(positions) between 0 and 4 and positions <@ array['GK', 'DEF', 'MID', 'FWD']::text[]);