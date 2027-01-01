CREATE TABLE "external_games" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text NOT NULL,
	"source_name" text NOT NULL,
	"source_url" text NOT NULL,
	"sport" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"venue_name" text,
	"ward" text,
	"district" text,
	"province" text,
	"province_id" text,
	"level" text,
	"price_min_vnd" bigint,
	"price_max_vnd" bigint,
	"free_places" integer,
	"venue_id" uuid,
	"read_at" timestamp with time zone NOT NULL,
	CONSTRAINT "external_games_source_url_key" UNIQUE("source_url"),
	CONSTRAINT "external_games_source_ck" CHECK (source ~ '^[a-z][a-z0-9_]{1,40}$'),
	CONSTRAINT "external_games_url_ck" CHECK (source_url ~ '^https://' and length(source_url) <= 300),
	CONSTRAINT "external_games_sport_ck" CHECK (sport in ('football', 'futsal', 'volleyball', 'basketball', 'badminton', 'pickleball', 'tennis', 'table_tennis')),
	CONSTRAINT "external_games_time_ck" CHECK ("external_games"."starts_at" < "external_games"."ends_at"),
	CONSTRAINT "external_games_province_ck" CHECK (province_id ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
	CONSTRAINT "external_games_price_ck" CHECK (("external_games"."price_min_vnd" is null) = ("external_games"."price_max_vnd" is null) and ("external_games"."price_min_vnd" is null or "external_games"."price_min_vnd" between 0 and "external_games"."price_max_vnd")),
	CONSTRAINT "external_games_free_ck" CHECK ("external_games"."free_places" >= 0)
);
--> statement-breakpoint
ALTER TABLE "job_runs" DROP CONSTRAINT "job_runs_job_ck";--> statement-breakpoint
ALTER TABLE "scheduled_jobs" DROP CONSTRAINT "scheduled_jobs_job_ck";--> statement-breakpoint
ALTER TABLE "external_games" ADD CONSTRAINT "external_games_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "external_games_start_idx" ON "external_games" USING btree ("starts_at","id");--> statement-breakpoint
CREATE INDEX "external_games_ends_idx" ON "external_games" USING btree ("ends_at");--> statement-breakpoint
CREATE INDEX "external_games_venue_idx" ON "external_games" USING btree ("venue_id");--> statement-breakpoint
ALTER TABLE "job_runs" ADD CONSTRAINT "job_runs_job_ck" CHECK (job in ('venue_truth_recompute', 'discovery_refresh', 'match_sweep', 'verification_tick', 'notify_dispatch', 'notify_deliver', 'notify_sweep', 'retention', 'rate_limit_cleanup', 'inquiry_agent_tick', 'social_crawl_tick', 'social_retention', 'crawl_retention', 'crawl_coverage_refresh', 'venue_geocode', 'venue_dedupe', 'osm_extract_refresh', 'overture_refresh', 'player_stats_refresh', 'seo_pages_refresh', 'seo_revalidate', 'area_outlines_refresh', 'crawl_run_requests', 'crawl_verification_judge', 'source_accuracy_refresh', 'game_sweep', 'external_games_refresh'));--> statement-breakpoint
ALTER TABLE "scheduled_jobs" ADD CONSTRAINT "scheduled_jobs_job_ck" CHECK (job in ('venue_truth_recompute', 'discovery_refresh', 'match_sweep', 'verification_tick', 'notify_dispatch', 'notify_deliver', 'notify_sweep', 'retention', 'rate_limit_cleanup', 'inquiry_agent_tick', 'social_crawl_tick', 'social_retention', 'crawl_retention', 'crawl_coverage_refresh', 'venue_geocode', 'venue_dedupe', 'osm_extract_refresh', 'overture_refresh', 'player_stats_refresh', 'seo_pages_refresh', 'seo_revalidate', 'area_outlines_refresh', 'crawl_run_requests', 'crawl_verification_judge', 'source_accuracy_refresh', 'game_sweep', 'external_games_refresh'));