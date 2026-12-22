ALTER TYPE "public"."observation_field" ADD VALUE 'sport';--> statement-breakpoint
CREATE TABLE "crawl_api_usage" (
	"provider" text NOT NULL,
	"scope" text NOT NULL,
	"requests" integer DEFAULT 0 NOT NULL,
	"cost_micros" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crawl_api_usage_pk" PRIMARY KEY("provider","scope"),
	CONSTRAINT "crawl_api_usage_provider_ck" CHECK ("crawl_api_usage"."provider" ~ '^[a-z][a-z0-9_]{1,40}$'),
	CONSTRAINT "crawl_api_usage_scope_ck" CHECK ("crawl_api_usage"."scope" ~ '^(day:[0-9]{4}-[0-9]{2}-[0-9]{2}|run:[0-9a-f-]{36})$'),
	CONSTRAINT "crawl_api_usage_counts_ck" CHECK ("crawl_api_usage"."requests" >= 0 and "crawl_api_usage"."cost_micros" >= 0)
);
--> statement-breakpoint
CREATE TABLE "coverage_sport_stats" (
	"province_id" text NOT NULL,
	"sport" text NOT NULL,
	"venues" integer NOT NULL,
	"publishable" integer NOT NULL,
	"with_price" integer NOT NULL,
	"with_courts" integer NOT NULL,
	"with_surface" integer NOT NULL,
	"with_cover" integer NOT NULL,
	"with_contact" integer NOT NULL,
	"refreshed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "coverage_sport_stats_pk" PRIMARY KEY("province_id","sport"),
	CONSTRAINT "coverage_sport_stats_province_ck" CHECK (province_id ~ '^([a-z0-9][a-z0-9-]{0,63}|\*)$'),
	CONSTRAINT "coverage_sport_stats_sport_ck" CHECK (sport in ('football', 'futsal', 'volleyball', 'basketball', 'badminton', 'pickleball', 'tennis', 'table_tennis')),
	CONSTRAINT "coverage_sport_stats_counts_ck" CHECK ("coverage_sport_stats"."venues" > 0 and "coverage_sport_stats"."publishable" between 0 and "coverage_sport_stats"."venues"
        and "coverage_sport_stats"."with_price" between 0 and "coverage_sport_stats"."venues" and "coverage_sport_stats"."with_courts" between 0 and "coverage_sport_stats"."venues"
        and "coverage_sport_stats"."with_surface" between 0 and "coverage_sport_stats"."venues" and "coverage_sport_stats"."with_cover" between 0 and "coverage_sport_stats"."venues"
        and "coverage_sport_stats"."with_contact" between 0 and "coverage_sport_stats"."venues")
);
--> statement-breakpoint
ALTER TABLE "crawl_sources" DROP CONSTRAINT "crawl_sources_adapter_chk";--> statement-breakpoint
ALTER TABLE "venue_field_verdicts" DROP CONSTRAINT "venue_field_verdicts_field_ck";--> statement-breakpoint
ALTER TABLE "venue_search" ADD COLUMN "sports" text[] DEFAULT '{football}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "venue_search" ADD COLUMN "price_from_sport" text;--> statement-breakpoint
ALTER TABLE "venue_search_prices" ADD COLUMN "sport" text DEFAULT 'football' NOT NULL;--> statement-breakpoint
ALTER TABLE "venue_search" ADD CONSTRAINT "venue_search_sports_ck" CHECK (cardinality("venue_search"."sports") > 0
        and "venue_search"."sports" <@ array['football', 'futsal', 'volleyball', 'basketball', 'badminton', 'pickleball', 'tennis', 'table_tennis']::text[]);--> statement-breakpoint
ALTER TABLE "venue_search" ADD CONSTRAINT "venue_search_price_sport_ck" CHECK ("venue_search"."price_from_sport" is null or ("venue_search"."price_from_vnd" is not null
        and "venue_search"."price_from_sport" in ('football', 'futsal', 'volleyball', 'basketball', 'badminton', 'pickleball', 'tennis', 'table_tennis')));--> statement-breakpoint
ALTER TABLE "venue_search_prices" ADD CONSTRAINT "venue_search_prices_sport_ck" CHECK ("venue_search_prices"."sport" in ('football', 'futsal', 'volleyball', 'basketball', 'badminton', 'pickleball', 'tennis', 'table_tennis'));--> statement-breakpoint
ALTER TABLE "crawl_sources" ADD CONSTRAINT "crawl_sources_adapter_chk" CHECK (adapter in ('osm','google_places','web_page','web_search','directory','osm_extract','commoncrawl','exa','stub'));--> statement-breakpoint
ALTER TABLE "venue_field_verdicts" ADD CONSTRAINT "venue_field_verdicts_field_ck" CHECK (field in ('existence', 'status', 'name', 'location', 'phone', 'pitch_types', 'price', 'opening_hours', 'sport'));