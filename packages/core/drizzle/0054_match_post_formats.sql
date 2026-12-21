CREATE TABLE "sports" (
	"id" text PRIMARY KEY NOT NULL,
	"sort_order" smallint NOT NULL,
	"formats" text[] NOT NULL,
	"pitch_types" text[] DEFAULT '{}'::text[] NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "sports_id_ck" CHECK ("sports"."id" ~ '^[a-z][a-z0-9_]{1,31}$'),
	CONSTRAINT "sports_formats_ck" CHECK (cardinality(formats) > 0 and formats <@ array['team_match']::text[]),
	CONSTRAINT "sports_pitch_types_ck" CHECK ("sports"."pitch_types" <@ array['five_a_side', 'seven_a_side', 'eleven_a_side', 'futsal']::text[])
);
--> statement-breakpoint
-- Sports are data (ADR 0052): one row per sport, the formats it allows and the pitch sizes a
-- post must name. Every sport takes club-against-club team matches; formats for individual
-- players come with ADR 0053.
INSERT INTO "sports" ("id", "sort_order", "formats", "pitch_types") VALUES
	('football', 10, '{team_match}', '{five_a_side,seven_a_side,eleven_a_side}'),
	('futsal', 20, '{team_match}', '{futsal}'),
	('volleyball', 30, '{team_match}', '{}'),
	('basketball', 40, '{team_match}', '{}'),
	('badminton', 50, '{team_match}', '{}'),
	('pickleball', 60, '{team_match}', '{}'),
	('tennis', 70, '{team_match}', '{}'),
	('table_tennis', 80, '{team_match}', '{}');
--> statement-breakpoint
ALTER TABLE "match_posts" ALTER COLUMN "pitch_type" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "match_posts" ADD COLUMN "sport" text DEFAULT 'football' NOT NULL;--> statement-breakpoint
-- Posts made before sports existed are football; a futsal pitch was a futsal game.
UPDATE "match_posts" SET "sport" = 'futsal' WHERE "pitch_type" = 'futsal';--> statement-breakpoint
ALTER TABLE "match_posts" ADD COLUMN "format" text DEFAULT 'team_match' NOT NULL;--> statement-breakpoint
ALTER TABLE "match_posts" ADD COLUMN "gender_mix" text;--> statement-breakpoint
ALTER TABLE "match_posts" ADD COLUMN "amenities" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "match_posts" ADD CONSTRAINT "match_posts_sport_sports_id_fk" FOREIGN KEY ("sport") REFERENCES "public"."sports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "match_posts_feed_sport_idx" ON "match_posts" USING btree ("sport","format","starts_at");--> statement-breakpoint
ALTER TABLE "match_posts" ADD CONSTRAINT "match_posts_format_ck" CHECK (format in ('team_match'));--> statement-breakpoint
ALTER TABLE "match_posts" ADD CONSTRAINT "match_posts_gender_mix_ck" CHECK (gender_mix is null or gender_mix in ('men', 'women', 'mixed'));--> statement-breakpoint
ALTER TABLE "match_posts" ADD CONSTRAINT "match_posts_amenities_ck" CHECK (amenities <@ array['roof', 'parking', 'shower', 'bibs', 'water']::text[]);