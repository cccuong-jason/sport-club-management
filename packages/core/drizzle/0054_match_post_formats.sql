CREATE TABLE "sports" (
	"id" text PRIMARY KEY NOT NULL,
	"sort_order" smallint NOT NULL,
	"formats" text[] NOT NULL,
	"pitch_types" text[] DEFAULT '{}'::text[] NOT NULL,
	"positions" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "sports_id_ck" CHECK ("sports"."id" ~ '^[a-z][a-z0-9_]{1,31}$'),
	CONSTRAINT "sports_formats_ck" CHECK (cardinality(formats) > 0 and formats <@ array['team_match', 'singles', 'doubles', 'open_session', 'fill_in']::text[]),
	CONSTRAINT "sports_pitch_types_ck" CHECK ("sports"."pitch_types" <@ array['five_a_side', 'seven_a_side', 'eleven_a_side', 'futsal']::text[])
);
--> statement-breakpoint
-- Sports are data (ADR 0052): one row per sport, the formats it allows, the pitch sizes a
-- post must name and whether a fill-in post may name field positions.
INSERT INTO "sports" ("id", "sort_order", "formats", "pitch_types", "positions") VALUES
	('football', 10, '{team_match,fill_in}', '{five_a_side,seven_a_side,eleven_a_side}', true),
	('futsal', 20, '{team_match,fill_in}', '{futsal}', true),
	('volleyball', 30, '{team_match,open_session,fill_in}', '{}', false),
	('basketball', 40, '{team_match,open_session,fill_in}', '{}', false),
	('badminton', 50, '{singles,doubles,open_session,fill_in}', '{}', false),
	('pickleball', 60, '{singles,doubles,open_session,fill_in}', '{}', false),
	('tennis', 70, '{singles,doubles,open_session,fill_in}', '{}', false),
	('table_tennis', 80, '{singles,doubles,open_session,fill_in}', '{}', false);
--> statement-breakpoint
ALTER TABLE "match_posts" ALTER COLUMN "pitch_type" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "match_posts" ADD COLUMN "sport" text DEFAULT 'football' NOT NULL;--> statement-breakpoint
-- Posts made before sports existed are football; a futsal pitch was a futsal game.
UPDATE "match_posts" SET "sport" = 'futsal' WHERE "pitch_type" = 'futsal';--> statement-breakpoint
ALTER TABLE "match_posts" ADD COLUMN "format" text DEFAULT 'team_match' NOT NULL;--> statement-breakpoint
ALTER TABLE "match_posts" ADD COLUMN "capacity" smallint;--> statement-breakpoint
ALTER TABLE "match_posts" ADD COLUMN "slots_filled" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "match_posts" ADD COLUMN "waitlist" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "match_posts" ADD COLUMN "needed_positions" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "match_posts" ADD COLUMN "gender_mix" text;--> statement-breakpoint
ALTER TABLE "match_posts" ADD COLUMN "price_per_person" bigint;--> statement-breakpoint
ALTER TABLE "match_posts" ADD COLUMN "amenities" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "match_posts" ADD CONSTRAINT "match_posts_sport_sports_id_fk" FOREIGN KEY ("sport") REFERENCES "public"."sports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "match_posts_feed_sport_idx" ON "match_posts" USING btree ("sport","format","starts_at");--> statement-breakpoint
ALTER TABLE "match_posts" ADD CONSTRAINT "match_posts_format_ck" CHECK (format in ('team_match', 'singles', 'doubles', 'open_session', 'fill_in'));--> statement-breakpoint
ALTER TABLE "match_posts" ADD CONSTRAINT "match_posts_capacity_ck" CHECK (case "match_posts"."format"
        when 'team_match' then "match_posts"."capacity" is null and "match_posts"."slots_filled" = 0 and not "match_posts"."waitlist"
          and "match_posts"."price_per_person" is null
        when 'singles' then coalesce("match_posts"."capacity" = 2, false)
        when 'doubles' then coalesce("match_posts"."capacity" = 4, false)
        else coalesce("match_posts"."capacity" between 1 and 40, false) end);--> statement-breakpoint
ALTER TABLE "match_posts" ADD CONSTRAINT "match_posts_slots_ck" CHECK ("match_posts"."slots_filled" >= 0 and "match_posts"."slots_filled" <= coalesce("match_posts"."capacity", 0));--> statement-breakpoint
ALTER TABLE "match_posts" ADD CONSTRAINT "match_posts_per_person_ck" CHECK ("match_posts"."format" = 'team_match' or ("match_posts"."deposit_amount" = 0 and "match_posts"."fee_split" = 'host_pays'));--> statement-breakpoint
ALTER TABLE "match_posts" ADD CONSTRAINT "match_posts_price_per_person_ck" CHECK ("match_posts"."price_per_person" is null or "match_posts"."price_per_person" > 0);--> statement-breakpoint
ALTER TABLE "match_posts" ADD CONSTRAINT "match_posts_positions_ck" CHECK (needed_positions <@ array['gk', 'df', 'mf', 'fw']::text[] and (format = 'fill_in' or cardinality(needed_positions) = 0));--> statement-breakpoint
ALTER TABLE "match_posts" ADD CONSTRAINT "match_posts_gender_mix_ck" CHECK (gender_mix is null or gender_mix in ('men', 'women', 'mixed'));--> statement-breakpoint
ALTER TABLE "match_posts" ADD CONSTRAINT "match_posts_amenities_ck" CHECK (amenities <@ array['roof', 'parking', 'shower', 'bibs', 'water']::text[]);