ALTER TYPE "public"."venue_source_kind" ADD VALUE 'geocoder';--> statement-breakpoint
CREATE TABLE "geocode_cache" (
	"cache_key" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"query" text NOT NULL,
	"status" text NOT NULL,
	"hits" jsonb NOT NULL,
	"attribution" text,
	"fetched_at" timestamp with time zone NOT NULL,
	CONSTRAINT "geocode_cache_key_ck" CHECK ("geocode_cache"."cache_key" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "geocode_cache_provider_ck" CHECK ("geocode_cache"."provider" ~ '^[a-z][a-z0-9_]{1,30}$'),
	CONSTRAINT "geocode_cache_status_ck" CHECK ("geocode_cache"."status" in ('found', 'not_found')),
	CONSTRAINT "geocode_cache_query_ck" CHECK (length("geocode_cache"."query") between 1 and 500)
);
--> statement-breakpoint
CREATE TABLE "venue_geocodes" (
	"venue_id" uuid PRIMARY KEY NOT NULL,
	"address" text NOT NULL,
	"status" text NOT NULL,
	"level" text,
	"confidence" real,
	"provider" text,
	"cache_key" text,
	"requests" integer DEFAULT 0 NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	"last_error_code" text,
	"next_attempt_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "venue_geocodes_status_ck" CHECK ("venue_geocodes"."status" in ('geocoded', 'no_match', 'failed')),
	CONSTRAINT "venue_geocodes_level_ck" CHECK (coalesce("venue_geocodes"."level" in ('house', 'street', 'ward', 'district', 'province'), "venue_geocodes"."level" is null)),
	CONSTRAINT "venue_geocodes_confidence_ck" CHECK ("venue_geocodes"."confidence" is null or "venue_geocodes"."confidence" between 0 and 1),
	CONSTRAINT "venue_geocodes_counts_ck" CHECK ("venue_geocodes"."requests" >= 0 and "venue_geocodes"."attempts" >= 1),
	CONSTRAINT "venue_geocodes_geocoded_ck" CHECK (("venue_geocodes"."status" = 'geocoded') = ("venue_geocodes"."level" is not null and "venue_geocodes"."confidence" is not null and "venue_geocodes"."cache_key" is not null)),
	CONSTRAINT "venue_geocodes_retry_ck" CHECK (("venue_geocodes"."status" = 'failed') = ("venue_geocodes"."next_attempt_at" is not null and "venue_geocodes"."last_error_code" is not null))
);
--> statement-breakpoint
CREATE TABLE "venue_match_labels" (
	"id" uuid PRIMARY KEY NOT NULL,
	"venue_a_id" uuid NOT NULL,
	"venue_b_id" uuid NOT NULL,
	"label" text NOT NULL,
	"source" text NOT NULL,
	"actor" text NOT NULL,
	"pair_id" uuid,
	"merge_event_id" uuid,
	"matcher_version" text NOT NULL,
	"score" real,
	"features" jsonb,
	"note" text,
	"entity_a" jsonb NOT NULL,
	"entity_b" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "venue_match_labels_order_ck" CHECK ("venue_match_labels"."venue_a_id" < "venue_match_labels"."venue_b_id"),
	CONSTRAINT "venue_match_labels_label_ck" CHECK ("venue_match_labels"."label" in ('same', 'different')),
	CONSTRAINT "venue_match_labels_note_ck" CHECK ("venue_match_labels"."note" is null or length("venue_match_labels"."note") <= 500),
	CONSTRAINT "venue_match_labels_source_ck" CHECK ("venue_match_labels"."source" in ('operator_merge', 'operator_keep_separate', 'operator_split'))
);
--> statement-breakpoint
CREATE TABLE "venue_match_pairs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"venue_a_id" uuid NOT NULL,
	"venue_b_id" uuid NOT NULL,
	"score" real NOT NULL,
	"probability" real NOT NULL,
	"band" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"features" jsonb NOT NULL,
	"contributions" jsonb NOT NULL,
	"vetoes" text[] DEFAULT '{}' NOT NULL,
	"matcher_version" text NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "venue_match_pairs_order_ck" CHECK ("venue_match_pairs"."venue_a_id" < "venue_match_pairs"."venue_b_id"),
	CONSTRAINT "venue_match_pairs_band_ck" CHECK ("venue_match_pairs"."band" in ('auto_merge', 'review', 'distinct')),
	CONSTRAINT "venue_match_pairs_status_ck" CHECK ("venue_match_pairs"."status" in ('open', 'merged', 'kept_separate', 'superseded')),
	CONSTRAINT "venue_match_pairs_probability_ck" CHECK ("venue_match_pairs"."probability" between 0 and 1),
	CONSTRAINT "venue_match_pairs_decided_ck" CHECK (("venue_match_pairs"."status" in ('merged', 'kept_separate')) = ("venue_match_pairs"."decided_at" is not null and "venue_match_pairs"."decided_by" is not null))
);
--> statement-breakpoint
CREATE TABLE "venue_merge_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"from_venue_id" uuid NOT NULL,
	"into_venue_id" uuid NOT NULL,
	"undoes_event_id" uuid,
	"pair_id" uuid,
	"reason" text NOT NULL,
	"actor" text NOT NULL,
	"note" text,
	"score" real,
	"matcher_version" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "venue_merge_events_kind_ck" CHECK ("venue_merge_events"."kind" in ('merge', 'split')),
	CONSTRAINT "venue_merge_events_reason_ck" CHECK ("venue_merge_events"."reason" in ('auto_merge', 'operator', 'split')),
	CONSTRAINT "venue_merge_events_split_ck" CHECK (("venue_merge_events"."kind" = 'split') = ("venue_merge_events"."undoes_event_id" is not null) and ("venue_merge_events"."kind" = 'split') = ("venue_merge_events"."reason" = 'split')),
	CONSTRAINT "venue_merge_events_distinct_ck" CHECK ("venue_merge_events"."from_venue_id" <> "venue_merge_events"."into_venue_id"),
	CONSTRAINT "venue_merge_events_note_ck" CHECK ("venue_merge_events"."note" is null or length("venue_merge_events"."note") <= 500)
);
--> statement-breakpoint
ALTER TABLE "job_runs" DROP CONSTRAINT "job_runs_job_ck";--> statement-breakpoint
ALTER TABLE "scheduled_jobs" DROP CONSTRAINT "scheduled_jobs_job_ck";--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "merged_into_id" uuid;--> statement-breakpoint
ALTER TABLE "venue_geocodes" ADD CONSTRAINT "venue_geocodes_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_geocodes" ADD CONSTRAINT "venue_geocodes_cache_key_geocode_cache_cache_key_fk" FOREIGN KEY ("cache_key") REFERENCES "public"."geocode_cache"("cache_key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_match_labels" ADD CONSTRAINT "venue_match_labels_venue_a_id_venues_id_fk" FOREIGN KEY ("venue_a_id") REFERENCES "public"."venues"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_match_labels" ADD CONSTRAINT "venue_match_labels_venue_b_id_venues_id_fk" FOREIGN KEY ("venue_b_id") REFERENCES "public"."venues"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_match_labels" ADD CONSTRAINT "venue_match_labels_pair_id_venue_match_pairs_id_fk" FOREIGN KEY ("pair_id") REFERENCES "public"."venue_match_pairs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_match_labels" ADD CONSTRAINT "venue_match_labels_merge_event_id_venue_merge_events_id_fk" FOREIGN KEY ("merge_event_id") REFERENCES "public"."venue_merge_events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_match_pairs" ADD CONSTRAINT "venue_match_pairs_venue_a_id_venues_id_fk" FOREIGN KEY ("venue_a_id") REFERENCES "public"."venues"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_match_pairs" ADD CONSTRAINT "venue_match_pairs_venue_b_id_venues_id_fk" FOREIGN KEY ("venue_b_id") REFERENCES "public"."venues"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_merge_events" ADD CONSTRAINT "venue_merge_events_from_venue_id_venues_id_fk" FOREIGN KEY ("from_venue_id") REFERENCES "public"."venues"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_merge_events" ADD CONSTRAINT "venue_merge_events_into_venue_id_venues_id_fk" FOREIGN KEY ("into_venue_id") REFERENCES "public"."venues"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_merge_events" ADD CONSTRAINT "venue_merge_events_undoes_event_id_venue_merge_events_id_fk" FOREIGN KEY ("undoes_event_id") REFERENCES "public"."venue_merge_events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_merge_events" ADD CONSTRAINT "venue_merge_events_pair_id_venue_match_pairs_id_fk" FOREIGN KEY ("pair_id") REFERENCES "public"."venue_match_pairs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "venue_match_pairs_pair_key" ON "venue_match_pairs" USING btree ("venue_a_id","venue_b_id");--> statement-breakpoint
CREATE INDEX "venue_match_pairs_queue_idx" ON "venue_match_pairs" USING btree ("status","band","score","id");--> statement-breakpoint
CREATE INDEX "venue_match_pairs_b_idx" ON "venue_match_pairs" USING btree ("venue_b_id");--> statement-breakpoint
CREATE UNIQUE INDEX "venue_merge_events_undoes_key" ON "venue_merge_events" USING btree ("undoes_event_id") WHERE "venue_merge_events"."undoes_event_id" is not null;--> statement-breakpoint
ALTER TABLE "venues" ADD CONSTRAINT "venues_merged_into_id_venues_id_fk" FOREIGN KEY ("merged_into_id") REFERENCES "public"."venues"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "venues_merged_into_idx" ON "venues" USING btree ("merged_into_id") WHERE "venues"."merged_into_id" is not null;--> statement-breakpoint
ALTER TABLE "venues" ADD CONSTRAINT "venues_merged_into_ck" CHECK ("venues"."merged_into_id" is null or "venues"."merged_into_id" <> "venues"."id");--> statement-breakpoint
ALTER TABLE "job_runs" ADD CONSTRAINT "job_runs_job_ck" CHECK (job in ('venue_truth_recompute', 'discovery_refresh', 'match_sweep', 'verification_tick', 'notify_dispatch', 'notify_deliver', 'notify_sweep', 'retention', 'rate_limit_cleanup', 'inquiry_agent_tick', 'social_crawl_tick', 'social_retention', 'crawl_retention', 'crawl_coverage_refresh', 'venue_geocode', 'venue_dedupe'));--> statement-breakpoint
ALTER TABLE "scheduled_jobs" ADD CONSTRAINT "scheduled_jobs_job_ck" CHECK (job in ('venue_truth_recompute', 'discovery_refresh', 'match_sweep', 'verification_tick', 'notify_dispatch', 'notify_deliver', 'notify_sweep', 'retention', 'rate_limit_cleanup', 'inquiry_agent_tick', 'social_crawl_tick', 'social_retention', 'crawl_retention', 'crawl_coverage_refresh', 'venue_geocode', 'venue_dedupe'));