CREATE TABLE "club_blocks" (
	"club_id" uuid NOT NULL,
	"blocked_club_id" uuid NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "club_blocks_pk" PRIMARY KEY("club_id","blocked_club_id"),
	CONSTRAINT "club_blocks_not_self_ck" CHECK ("club_blocks"."club_id" <> "club_blocks"."blocked_club_id")
);
--> statement-breakpoint
CREATE TABLE "club_discovery_profiles" (
	"club_id" uuid PRIMARY KEY NOT NULL,
	"discoverable" boolean DEFAULT false NOT NULL,
	"home_location" geography(Point,4326) NOT NULL,
	"area_label" text,
	"pitch_types" text[] DEFAULT '{}'::text[] NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "club_discovery_profiles_pitch_types_ck" CHECK ("club_discovery_profiles"."pitch_types" <@ array['five_a_side', 'seven_a_side', 'eleven_a_side', 'futsal']::text[]),
	CONSTRAINT "club_discovery_profiles_area_ck" CHECK ("club_discovery_profiles"."area_label" is null or char_length("club_discovery_profiles"."area_label") between 1 and 120)
);
--> statement-breakpoint
CREATE TABLE "venue_search" (
	"venue_id" uuid PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"name_search" text NOT NULL,
	"location" geography(Point,4326) NOT NULL,
	"status" text NOT NULL,
	"confidence" real NOT NULL,
	"completeness" real NOT NULL,
	"pitch_types" text[] DEFAULT '{}'::text[] NOT NULL,
	"open_hours" int4multirange,
	"price_from_vnd" bigint,
	"price_from_unit" text,
	"price_from_pitch_type" text,
	"last_verified_at" timestamp with time zone,
	"fresh_at" timestamp with time zone,
	"source_updated_at" timestamp with time zone NOT NULL,
	"refreshed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "venue_search_status_ck" CHECK ("venue_search"."status" in ('verified', 'multi_source', 'unverified', 'possibly_closed', 'owner_claimed')),
	CONSTRAINT "venue_search_confidence_ck" CHECK ("venue_search"."confidence" >= 0 and "venue_search"."confidence" <= 1),
	CONSTRAINT "venue_search_completeness_ck" CHECK ("venue_search"."completeness" >= 0 and "venue_search"."completeness" <= 1),
	CONSTRAINT "venue_search_pitch_types_ck" CHECK ("venue_search"."pitch_types" <@ array['5', '7', '11', 'other']::text[]),
	CONSTRAINT "venue_search_price_ck" CHECK (("venue_search"."price_from_vnd" is null and "venue_search"."price_from_unit" is null and "venue_search"."price_from_pitch_type" is null)
        or ("venue_search"."price_from_vnd" >= 0 and "venue_search"."price_from_unit" in ('hour', 'match')
            and "venue_search"."price_from_pitch_type" in ('5', '7', '11', 'other')))
);
--> statement-breakpoint
CREATE TABLE "venue_search_prices" (
	"venue_id" uuid NOT NULL,
	"fact_key" text NOT NULL,
	"pitch_type" text NOT NULL,
	"week_minutes" int4multirange NOT NULL,
	"amount_vnd" bigint NOT NULL,
	"unit" text NOT NULL,
	CONSTRAINT "venue_search_prices_pk" PRIMARY KEY("venue_id","fact_key"),
	CONSTRAINT "venue_search_prices_pitch_ck" CHECK ("venue_search_prices"."pitch_type" in ('5', '7', '11', 'other')),
	CONSTRAINT "venue_search_prices_amount_ck" CHECK ("venue_search_prices"."amount_vnd" >= 0),
	CONSTRAINT "venue_search_prices_unit_ck" CHECK ("venue_search_prices"."unit" in ('hour', 'match'))
);
--> statement-breakpoint
ALTER TABLE "club_blocks" ADD CONSTRAINT "club_blocks_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_blocks" ADD CONSTRAINT "club_blocks_blocked_club_id_clubs_id_fk" FOREIGN KEY ("blocked_club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_blocks" ADD CONSTRAINT "club_blocks_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_discovery_profiles" ADD CONSTRAINT "club_discovery_profiles_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_discovery_profiles" ADD CONSTRAINT "club_discovery_profiles_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_search" ADD CONSTRAINT "venue_search_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_search_prices" ADD CONSTRAINT "venue_search_prices_venue_id_venue_search_venue_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venue_search"("venue_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "club_blocks_blocked_idx" ON "club_blocks" USING btree ("blocked_club_id");--> statement-breakpoint
CREATE INDEX "club_discovery_profiles_home_gist" ON "club_discovery_profiles" USING gist ("home_location") WHERE "club_discovery_profiles"."discoverable";--> statement-breakpoint
CREATE INDEX "venue_search_location_gist" ON "venue_search" USING gist ("location");--> statement-breakpoint
CREATE INDEX "venue_search_name_trgm" ON "venue_search" USING gin ("name_search" gin_trgm_ops);