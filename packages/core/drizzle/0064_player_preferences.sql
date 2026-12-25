CREATE TABLE "player_preferences" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"sports" text[] DEFAULT '{}'::text[] NOT NULL,
	"suit_level" smallint,
	"onboarding" text,
	"onboarded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "player_preferences_sports_ck" CHECK (cardinality("player_preferences"."sports") <= 12),
	CONSTRAINT "player_preferences_suit_level_ck" CHECK ("player_preferences"."suit_level" is null or "player_preferences"."suit_level" between 1 and 4),
	CONSTRAINT "player_preferences_onboarding_ck" CHECK (onboarding is null or onboarding in ('finished', 'skipped')),
	CONSTRAINT "player_preferences_onboarded_at_ck" CHECK (("player_preferences"."onboarding" is null) = ("player_preferences"."onboarded_at" is null))
);
--> statement-breakpoint
ALTER TABLE "player_preferences" ADD CONSTRAINT "player_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;