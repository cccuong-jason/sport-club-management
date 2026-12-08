CREATE TABLE "coverage_overlap" (
	"province_id" text NOT NULL,
	"source_a" text NOT NULL,
	"source_b" text NOT NULL,
	"venues" integer NOT NULL,
	"refreshed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "coverage_overlap_pk" PRIMARY KEY("province_id","source_a","source_b"),
	CONSTRAINT "coverage_overlap_province_ck" CHECK (province_id ~ '^([a-z0-9][a-z0-9-]{0,63}|\*)$'),
	CONSTRAINT "coverage_overlap_pair_ck" CHECK ("coverage_overlap"."source_a" collate "C" < "coverage_overlap"."source_b" collate "C"),
	CONSTRAINT "coverage_overlap_venues_ck" CHECK ("coverage_overlap"."venues" > 0)
);
--> statement-breakpoint
CREATE TABLE "coverage_stats" (
	"province_id" text NOT NULL,
	"source_label" text NOT NULL,
	"venues" integer NOT NULL,
	"with_price" integer NOT NULL,
	"with_phone" integer NOT NULL,
	"with_zalo" integer NOT NULL,
	"with_location" integer NOT NULL,
	"location_precise" integer NOT NULL,
	"location_approximate" integer NOT NULL,
	"location_coarse" integer NOT NULL,
	"location_unknown" integer NOT NULL,
	"with_hours" integer NOT NULL,
	"with_photos" integer NOT NULL,
	"verified" integer NOT NULL,
	"multi_source" integer NOT NULL,
	"unique_venues" integer NOT NULL,
	"placed_by_address" integer NOT NULL,
	"placed_by_location" integer NOT NULL,
	"refreshed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "coverage_stats_pk" PRIMARY KEY("province_id","source_label"),
	CONSTRAINT "coverage_stats_province_ck" CHECK (province_id ~ '^([a-z0-9][a-z0-9-]{0,63}|\*)$'),
	CONSTRAINT "coverage_stats_label_ck" CHECK (source_label = '*' or source_label ~ '^[a-z][a-z0-9_]{1,40}$'),
	CONSTRAINT "coverage_stats_counts_ck" CHECK ("coverage_stats"."venues" >= 0 and "coverage_stats"."with_price" between 0 and "coverage_stats"."venues"
        and "coverage_stats"."with_phone" between 0 and "coverage_stats"."venues" and "coverage_stats"."with_zalo" between 0 and "coverage_stats"."venues"
        and "coverage_stats"."with_location" between 0 and "coverage_stats"."venues" and "coverage_stats"."with_hours" between 0 and "coverage_stats"."venues"
        and "coverage_stats"."with_photos" between 0 and "coverage_stats"."venues" and "coverage_stats"."verified" between 0 and "coverage_stats"."venues"
        and "coverage_stats"."multi_source" between 0 and "coverage_stats"."venues" and "coverage_stats"."unique_venues" between 0 and "coverage_stats"."venues"
        and "coverage_stats"."location_precise" + "coverage_stats"."location_approximate" + "coverage_stats"."location_coarse" + "coverage_stats"."location_unknown" = "coverage_stats"."with_location"
        and "coverage_stats"."placed_by_address" + "coverage_stats"."placed_by_location" <= "coverage_stats"."venues")
);
--> statement-breakpoint
CREATE TABLE "crawl_change_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"dedupe_key" text NOT NULL,
	"source" text NOT NULL,
	"source_ref" text NOT NULL,
	"source_id" text NOT NULL,
	"area_id" text,
	"unit_key" text,
	"frontier_id" uuid,
	"run_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"observed_at" timestamp with time zone NOT NULL,
	"snapshot_sha256" text NOT NULL,
	"detected_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crawl_change_events_kind_ck" CHECK (kind in ('price_changed', 'hours_changed', 'phone_changed', 'zalo_changed', 'closure_hint', 'opening_hint')),
	CONSTRAINT "crawl_change_events_source_ck" CHECK (source in ('google_places','osm','web_page','facebook_page','tiktok','directory_site')),
	CONSTRAINT "crawl_change_events_source_id_ck" CHECK (source_id ~ '^[a-z][a-z0-9_]{1,40}$'),
	CONSTRAINT "crawl_change_events_sha_ck" CHECK ("crawl_change_events"."snapshot_sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "crawl_ref_state" (
	"source" text NOT NULL,
	"source_ref" text NOT NULL,
	"source_id" text NOT NULL,
	"tracked" jsonb NOT NULL,
	"last_observed_at" timestamp with time zone NOT NULL,
	"last_run_id" uuid NOT NULL,
	"last_snapshot_sha256" text NOT NULL,
	"change_count" integer DEFAULT 0 NOT NULL,
	"last_changed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crawl_ref_state_pk" PRIMARY KEY("source","source_ref"),
	CONSTRAINT "crawl_ref_state_source_ck" CHECK (source in ('google_places','osm','web_page','facebook_page','tiktok','directory_site')),
	CONSTRAINT "crawl_ref_state_source_id_ck" CHECK (source_id ~ '^[a-z][a-z0-9_]{1,40}$'),
	CONSTRAINT "crawl_ref_state_sha_ck" CHECK ("crawl_ref_state"."last_snapshot_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "crawl_ref_state_count_ck" CHECK ("crawl_ref_state"."change_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "crawl_social_targets" (
	"id" text PRIMARY KEY NOT NULL,
	"source_id" text NOT NULL,
	"platform" text NOT NULL,
	"kind" text NOT NULL,
	"ref" text NOT NULL,
	"area_id" text NOT NULL,
	"revisit_hours" integer,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crawl_social_targets_id_ck" CHECK ("crawl_social_targets"."id" ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
	CONSTRAINT "crawl_social_targets_platform_ck" CHECK ("crawl_social_targets"."platform" in ('facebook', 'tiktok')),
	CONSTRAINT "crawl_social_targets_kind_ck" CHECK (coalesce(("crawl_social_targets"."platform" = 'facebook' and "crawl_social_targets"."kind" in ('fb_page', 'fb_group'))
        or ("crawl_social_targets"."platform" = 'tiktok' and "crawl_social_targets"."kind" in ('tiktok_profile', 'tiktok_search')), false)),
	CONSTRAINT "crawl_social_targets_ref_ck" CHECK (char_length("crawl_social_targets"."ref") between 2 and 100 and "crawl_social_targets"."ref" !~ '[\r\n]'),
	CONSTRAINT "crawl_social_targets_area_ck" CHECK (char_length("crawl_social_targets"."area_id") between 1 and 64),
	CONSTRAINT "crawl_social_targets_revisit_ck" CHECK ("crawl_social_targets"."revisit_hours" is null or "crawl_social_targets"."revisit_hours" between 6 and 2160)
);
--> statement-breakpoint
CREATE TABLE "venue_coverage" (
	"venue_id" uuid PRIMARY KEY NOT NULL,
	"province_id" text NOT NULL,
	"province_basis" text NOT NULL,
	"has_price" boolean NOT NULL,
	"has_phone" boolean NOT NULL,
	"has_zalo" boolean NOT NULL,
	"location_precision" text NOT NULL,
	"has_hours" boolean NOT NULL,
	"photo_count" integer NOT NULL,
	"venue_status" text NOT NULL,
	"source_count" integer NOT NULL,
	"row_hash" text NOT NULL,
	"refreshed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "venue_coverage_province_ck" CHECK (province_id ~ '^([a-z0-9][a-z0-9-]{0,63}|\*)$' and province_id <> '*'),
	CONSTRAINT "venue_coverage_basis_ck" CHECK (province_basis in ('address', 'location', 'none')),
	CONSTRAINT "venue_coverage_basis_none_ck" CHECK (("venue_coverage"."province_basis" = 'none') = ("venue_coverage"."province_id" = 'unknown')),
	CONSTRAINT "venue_coverage_precision_ck" CHECK (location_precision in ('none', 'precise', 'approximate', 'coarse', 'unknown')),
	CONSTRAINT "venue_coverage_counts_ck" CHECK ("venue_coverage"."photo_count" >= 0 and "venue_coverage"."source_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "venue_coverage_sources" (
	"venue_id" uuid NOT NULL,
	"source_label" text NOT NULL,
	"gave_price" boolean NOT NULL,
	"gave_phone" boolean NOT NULL,
	"gave_zalo" boolean NOT NULL,
	"gave_location" boolean NOT NULL,
	"gave_hours" boolean NOT NULL,
	"gave_photo" boolean NOT NULL,
	CONSTRAINT "venue_coverage_sources_pk" PRIMARY KEY("venue_id","source_label"),
	CONSTRAINT "venue_coverage_sources_label_ck" CHECK (source_label ~ '^[a-z][a-z0-9_]{1,40}$')
);
--> statement-breakpoint
ALTER TABLE "job_runs" DROP CONSTRAINT "job_runs_job_ck";--> statement-breakpoint
ALTER TABLE "scheduled_jobs" DROP CONSTRAINT "scheduled_jobs_job_ck";--> statement-breakpoint
ALTER TABLE "crawl_cells" ADD COLUMN "recrawl_hours" integer;--> statement-breakpoint
ALTER TABLE "crawl_cells" ADD COLUMN "unchanged_streak" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "crawl_cells" ADD COLUMN "change_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "crawl_cells" ADD COLUMN "last_changed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "crawl_cells" ADD COLUMN "adapted_run_id" uuid;--> statement-breakpoint
ALTER TABLE "crawl_cells" ADD COLUMN "adapt_base_hours" integer;--> statement-breakpoint
ALTER TABLE "crawl_cells" ADD COLUMN "adapt_changed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "crawl_frontier" ADD COLUMN "recrawl_hours" integer;--> statement-breakpoint
ALTER TABLE "crawl_frontier" ADD COLUMN "unchanged_streak" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "crawl_frontier" ADD COLUMN "change_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "crawl_frontier" ADD COLUMN "last_changed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "crawl_frontier" ADD COLUMN "adapted_run_id" uuid;--> statement-breakpoint
ALTER TABLE "crawl_frontier" ADD COLUMN "adapt_base_hours" integer;--> statement-breakpoint
ALTER TABLE "crawl_frontier" ADD COLUMN "adapt_changed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "crawl_social_targets" ADD CONSTRAINT "crawl_social_targets_source_id_crawl_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."crawl_sources"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_coverage" ADD CONSTRAINT "venue_coverage_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_coverage_sources" ADD CONSTRAINT "venue_coverage_sources_venue_id_venue_coverage_venue_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venue_coverage"("venue_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "crawl_change_events_dedupe_key" ON "crawl_change_events" USING btree ("dedupe_key");--> statement-breakpoint
CREATE INDEX "crawl_change_events_source_idx" ON "crawl_change_events" USING btree ("source_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "crawl_social_targets_ref_key" ON "crawl_social_targets" USING btree ("kind",lower("ref"));--> statement-breakpoint
ALTER TABLE "job_runs" ADD CONSTRAINT "job_runs_job_ck" CHECK (job in ('venue_truth_recompute', 'discovery_refresh', 'match_sweep', 'verification_tick', 'notify_dispatch', 'notify_deliver', 'notify_sweep', 'retention', 'rate_limit_cleanup', 'inquiry_agent_tick', 'social_crawl_tick', 'social_retention', 'crawl_retention', 'crawl_coverage_refresh'));--> statement-breakpoint
ALTER TABLE "scheduled_jobs" ADD CONSTRAINT "scheduled_jobs_job_ck" CHECK (job in ('venue_truth_recompute', 'discovery_refresh', 'match_sweep', 'verification_tick', 'notify_dispatch', 'notify_deliver', 'notify_sweep', 'retention', 'rate_limit_cleanup', 'inquiry_agent_tick', 'social_crawl_tick', 'social_retention', 'crawl_retention', 'crawl_coverage_refresh'));--> statement-breakpoint
ALTER TABLE "crawl_cells" ADD CONSTRAINT "crawl_cells_adapt_chk" CHECK (("crawl_cells"."recrawl_hours" is null or "crawl_cells"."recrawl_hours" between 1 and 87600) and "crawl_cells"."unchanged_streak" >= 0 and "crawl_cells"."change_count" >= 0);--> statement-breakpoint
ALTER TABLE "crawl_frontier" ADD CONSTRAINT "crawl_frontier_adapt_chk" CHECK (("crawl_frontier"."recrawl_hours" is null or "crawl_frontier"."recrawl_hours" between 1 and 87600) and "crawl_frontier"."unchanged_streak" >= 0 and "crawl_frontier"."change_count" >= 0);