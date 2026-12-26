CREATE TABLE "map_areas" (
	"code" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"province_id" text NOT NULL,
	"name" text NOT NULL,
	"version" text NOT NULL,
	"outline" geometry(MultiPolygon,4326),
	"around" geometry(MultiLineString,4326),
	"neighbours" text[] DEFAULT '{}'::text[] NOT NULL,
	"min_lat" double precision,
	"min_lng" double precision,
	"max_lat" double precision,
	"max_lng" double precision,
	"mark" jsonb,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "map_areas_code_ck" CHECK (coalesce((kind = 'province' and code ~ '^[0-9]{2}$' and name = '') or (kind <> 'province' and code ~ '^[0-9]{5}$' and length(name) between 1 and 200), false)),
	CONSTRAINT "map_areas_kind_ck" CHECK (kind in ('province', 'ward', 'commune', 'special_zone')),
	CONSTRAINT "map_areas_province_ck" CHECK (province_id ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
	CONSTRAINT "map_areas_outline_ck" CHECK (num_nulls("map_areas"."outline", "map_areas"."min_lat", "map_areas"."min_lng", "map_areas"."max_lat", "map_areas"."max_lng", "map_areas"."mark") in (0, 6))
);
--> statement-breakpoint
ALTER TABLE "job_runs" DROP CONSTRAINT "job_runs_job_ck";--> statement-breakpoint
ALTER TABLE "scheduled_jobs" DROP CONSTRAINT "scheduled_jobs_job_ck";--> statement-breakpoint
CREATE INDEX "map_areas_province_idx" ON "map_areas" USING btree ("province_id","kind");--> statement-breakpoint
CREATE INDEX "map_areas_outline_gix" ON "map_areas" USING gist ("outline");--> statement-breakpoint
ALTER TABLE "job_runs" ADD CONSTRAINT "job_runs_job_ck" CHECK (job in ('venue_truth_recompute', 'discovery_refresh', 'match_sweep', 'verification_tick', 'notify_dispatch', 'notify_deliver', 'notify_sweep', 'retention', 'rate_limit_cleanup', 'inquiry_agent_tick', 'social_crawl_tick', 'social_retention', 'crawl_retention', 'crawl_coverage_refresh', 'venue_geocode', 'venue_dedupe', 'osm_extract_refresh', 'player_stats_refresh', 'seo_pages_refresh', 'seo_revalidate', 'area_outlines_refresh', 'crawl_run_requests', 'crawl_verification_judge', 'source_accuracy_refresh', 'game_sweep'));--> statement-breakpoint
ALTER TABLE "scheduled_jobs" ADD CONSTRAINT "scheduled_jobs_job_ck" CHECK (job in ('venue_truth_recompute', 'discovery_refresh', 'match_sweep', 'verification_tick', 'notify_dispatch', 'notify_deliver', 'notify_sweep', 'retention', 'rate_limit_cleanup', 'inquiry_agent_tick', 'social_crawl_tick', 'social_retention', 'crawl_retention', 'crawl_coverage_refresh', 'venue_geocode', 'venue_dedupe', 'osm_extract_refresh', 'player_stats_refresh', 'seo_pages_refresh', 'seo_revalidate', 'area_outlines_refresh', 'crawl_run_requests', 'crawl_verification_judge', 'source_accuracy_refresh', 'game_sweep'));