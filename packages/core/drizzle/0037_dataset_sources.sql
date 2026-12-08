CREATE TABLE "crawl_item_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"source_id" text NOT NULL,
	"area_id" text NOT NULL,
	"item_ref" text NOT NULL,
	"event" text NOT NULL,
	"version" timestamp with time zone NOT NULL,
	"run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crawl_item_events_event_chk" CHECK ("crawl_item_events"."event" in ('first_seen', 'not_seen', 'seen_again')),
	CONSTRAINT "crawl_item_events_ref_chk" CHECK (char_length("crawl_item_events"."item_ref") between 1 and 200)
);
--> statement-breakpoint
CREATE TABLE "crawl_source_items" (
	"source_id" text NOT NULL,
	"area_id" text NOT NULL,
	"item_ref" text NOT NULL,
	"status" text DEFAULT 'present' NOT NULL,
	"version" timestamp with time zone NOT NULL,
	"first_seen_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	"not_seen_since" timestamp with time zone,
	"last_run_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crawl_source_items_pk" PRIMARY KEY("source_id","area_id","item_ref"),
	CONSTRAINT "crawl_source_items_status_chk" CHECK ("crawl_source_items"."status" in ('present', 'not_seen')),
	CONSTRAINT "crawl_source_items_ref_chk" CHECK (char_length("crawl_source_items"."item_ref") between 1 and 200),
	CONSTRAINT "crawl_source_items_not_seen_chk" CHECK (("crawl_source_items"."status" = 'not_seen') = ("crawl_source_items"."not_seen_since" is not null))
);
--> statement-breakpoint
ALTER TABLE "job_runs" DROP CONSTRAINT "job_runs_job_ck";--> statement-breakpoint
ALTER TABLE "scheduled_jobs" DROP CONSTRAINT "scheduled_jobs_job_ck";--> statement-breakpoint
ALTER TABLE "crawl_sources" DROP CONSTRAINT "crawl_sources_adapter_chk";--> statement-breakpoint
ALTER TABLE "crawl_sources" DROP CONSTRAINT "crawl_sources_robots_chk";--> statement-breakpoint
ALTER TABLE "crawl_item_events" ADD CONSTRAINT "crawl_item_events_source_id_crawl_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."crawl_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crawl_source_items" ADD CONSTRAINT "crawl_source_items_source_id_crawl_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."crawl_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_runs" ADD CONSTRAINT "job_runs_job_ck" CHECK (job in ('venue_truth_recompute', 'discovery_refresh', 'match_sweep', 'verification_tick', 'notify_dispatch', 'notify_deliver', 'notify_sweep', 'retention', 'rate_limit_cleanup', 'inquiry_agent_tick', 'social_crawl_tick', 'social_retention', 'crawl_retention', 'crawl_coverage_refresh', 'venue_geocode', 'venue_dedupe', 'osm_extract_refresh'));--> statement-breakpoint
ALTER TABLE "scheduled_jobs" ADD CONSTRAINT "scheduled_jobs_job_ck" CHECK (job in ('venue_truth_recompute', 'discovery_refresh', 'match_sweep', 'verification_tick', 'notify_dispatch', 'notify_deliver', 'notify_sweep', 'retention', 'rate_limit_cleanup', 'inquiry_agent_tick', 'social_crawl_tick', 'social_retention', 'crawl_retention', 'crawl_coverage_refresh', 'venue_geocode', 'venue_dedupe', 'osm_extract_refresh'));--> statement-breakpoint
ALTER TABLE "crawl_sources" ADD CONSTRAINT "crawl_sources_adapter_chk" CHECK (adapter in ('osm','google_places','web_page','web_search','directory','osm_extract','commoncrawl','stub'));--> statement-breakpoint
ALTER TABLE "crawl_sources" ADD CONSTRAINT "crawl_sources_robots_chk" CHECK ("crawl_sources"."robots_policy" in ('respect', 'own_service', 'dataset_download'));