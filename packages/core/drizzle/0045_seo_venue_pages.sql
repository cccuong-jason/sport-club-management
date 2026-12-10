CREATE TABLE "seo_areas" (
	"province_id" text NOT NULL,
	"ward_slug" text NOT NULL,
	"kind" text NOT NULL,
	"ward_name" text NOT NULL,
	"venue_count" integer NOT NULL,
	"indexable_venue_count" integer NOT NULL,
	"pitches_5" integer NOT NULL,
	"pitches_7" integer NOT NULL,
	"pitches_11" integer NOT NULL,
	"pitches_other" integer NOT NULL,
	"price_min_vnd" bigint,
	"price_max_vnd" bigint,
	"price_venues" integer NOT NULL,
	"price_verified_venues" integer NOT NULL,
	"centroid_lat" double precision,
	"centroid_lng" double precision,
	"indexable" boolean NOT NULL,
	"digest" text NOT NULL,
	"content_changed_at" timestamp with time zone NOT NULL,
	"refreshed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "seo_areas_pk" PRIMARY KEY("province_id","ward_slug"),
	CONSTRAINT "seo_areas_province_ck" CHECK (province_id ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
	CONSTRAINT "seo_areas_kind_ck" CHECK (coalesce((kind = 'province' and ward_slug = '' and ward_name = '') or (kind = 'ward' and ward_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(ward_slug) <= 80 and length(ward_name) between 1 and 200), false)),
	CONSTRAINT "seo_areas_counts_ck" CHECK ("seo_areas"."venue_count" >= 0 and "seo_areas"."indexable_venue_count" between 0 and "seo_areas"."venue_count"
        and "seo_areas"."pitches_5" >= 0 and "seo_areas"."pitches_7" >= 0 and "seo_areas"."pitches_11" >= 0 and "seo_areas"."pitches_other" >= 0),
	CONSTRAINT "seo_areas_price_ck" CHECK (("seo_areas"."price_min_vnd" is null) = ("seo_areas"."price_max_vnd" is null)
        and ("seo_areas"."price_min_vnd" is null or ("seo_areas"."price_min_vnd" >= 0 and "seo_areas"."price_min_vnd" <= "seo_areas"."price_max_vnd"))
        and (("seo_areas"."price_min_vnd" is null) = ("seo_areas"."price_venues" = 0))
        and "seo_areas"."price_verified_venues" between 0 and "seo_areas"."price_venues"),
	CONSTRAINT "seo_areas_centroid_ck" CHECK (("seo_areas"."centroid_lat" is null) = ("seo_areas"."centroid_lng" is null)
        and ("seo_areas"."centroid_lat" is null or ("seo_areas"."centroid_lat" between -90 and 90 and "seo_areas"."centroid_lng" between -180 and 180))),
	CONSTRAINT "seo_areas_digest_ck" CHECK (digest ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "venue_pages" (
	"venue_id" uuid PRIMARY KEY NOT NULL,
	"digest" text NOT NULL,
	"content_changed_at" timestamp with time zone NOT NULL,
	"indexable" boolean NOT NULL,
	"noindex_reasons" text[] DEFAULT '{}'::text[] NOT NULL,
	"alternative_names" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"verified_facts" text[] DEFAULT '{}'::text[] NOT NULL,
	"independent_sources" integer NOT NULL,
	"placement_input" text NOT NULL,
	"placed_input" text,
	"province_id" text,
	"province_basis" text,
	"ward_slug" text,
	"ward_name" text,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "venue_pages_digest_ck" CHECK (digest ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "venue_pages_placement_input_ck" CHECK (placement_input ~ '^[0-9a-f]{64}$' and (placed_input is null or placed_input ~ '^[0-9a-f]{64}$')),
	CONSTRAINT "venue_pages_reasons_ck" CHECK (noindex_reasons <@ array['possibly_closed', 'generated_single_source', 'thin', 'too_few_venues']::text[] and indexable = (cardinality(noindex_reasons) = 0)),
	CONSTRAINT "venue_pages_alt_names_ck" CHECK (jsonb_typeof("venue_pages"."alternative_names") = 'array' and jsonb_array_length("venue_pages"."alternative_names") <= 5),
	CONSTRAINT "venue_pages_sources_ck" CHECK ("venue_pages"."independent_sources" >= 0),
	CONSTRAINT "venue_pages_province_ck" CHECK ((province_id is null) = (province_basis is null) and (province_id is null or province_id ~ '^[a-z0-9][a-z0-9-]{0,63}$') and coalesce(province_basis in ('address', 'location'), true)),
	CONSTRAINT "venue_pages_ward_ck" CHECK ((ward_slug is null) = (ward_name is null) and (ward_slug is null or (province_id is not null and ward_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(ward_slug) <= 80 and length(ward_name) between 1 and 200)))
);
--> statement-breakpoint
CREATE TABLE "venue_slugs" (
	"slug" text PRIMARY KEY NOT NULL,
	"venue_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "venue_slugs_slug_ck" CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 120),
	CONSTRAINT "venue_slugs_reason_ck" CHECK (reason in ('created', 'renamed', 'backfill'))
);
--> statement-breakpoint
ALTER TABLE "domain_events" DROP CONSTRAINT "domain_events_code_ck";--> statement-breakpoint
ALTER TABLE "outbox_pending" DROP CONSTRAINT "outbox_pending_consumer_ck";--> statement-breakpoint
ALTER TABLE "job_runs" DROP CONSTRAINT "job_runs_job_ck";--> statement-breakpoint
ALTER TABLE "scheduled_jobs" DROP CONSTRAINT "scheduled_jobs_job_ck";--> statement-breakpoint
ALTER TABLE "venue_pages" ADD CONSTRAINT "venue_pages_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_slugs" ADD CONSTRAINT "venue_slugs_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "venue_pages_placement_due_idx" ON "venue_pages" USING btree ("venue_id") WHERE "venue_pages"."placed_input" is distinct from "venue_pages"."placement_input";--> statement-breakpoint
CREATE INDEX "venue_pages_area_idx" ON "venue_pages" USING btree ("province_id","ward_slug");--> statement-breakpoint
CREATE INDEX "venue_pages_sitemap_idx" ON "venue_pages" USING btree ("province_id","venue_id") WHERE "venue_pages"."indexable";--> statement-breakpoint
CREATE INDEX "venue_slugs_venue_idx" ON "venue_slugs" USING btree ("venue_id","created_at");--> statement-breakpoint
ALTER TABLE "domain_events" ADD CONSTRAINT "domain_events_code_ck" CHECK (code in ('match.accepted', 'match.deposit_paid', 'match.cancelled', 'match.expired', 'match.result_confirmed', 'match.deposit_due_soon', 'match.starting_soon', 'match.result_confirmation_due', 'venue.status_changed', 'obligation.overdue', 'settlement.obligation_overdue', 'player.rating_invite', 'match.result_dispute_decided', 'match.result_dispute_appealed', 'match.voided', 'venue.page_changed', 'venue.merged'));--> statement-breakpoint
ALTER TABLE "outbox_pending" ADD CONSTRAINT "outbox_pending_consumer_ck" CHECK ("outbox_pending"."consumer" in ('notifications', 'seo_revalidate'));--> statement-breakpoint
ALTER TABLE "job_runs" ADD CONSTRAINT "job_runs_job_ck" CHECK (job in ('venue_truth_recompute', 'discovery_refresh', 'match_sweep', 'verification_tick', 'notify_dispatch', 'notify_deliver', 'notify_sweep', 'retention', 'rate_limit_cleanup', 'inquiry_agent_tick', 'social_crawl_tick', 'social_retention', 'crawl_retention', 'crawl_coverage_refresh', 'venue_geocode', 'venue_dedupe', 'osm_extract_refresh', 'player_stats_refresh', 'seo_pages_refresh', 'seo_revalidate'));--> statement-breakpoint
ALTER TABLE "scheduled_jobs" ADD CONSTRAINT "scheduled_jobs_job_ck" CHECK (job in ('venue_truth_recompute', 'discovery_refresh', 'match_sweep', 'verification_tick', 'notify_dispatch', 'notify_deliver', 'notify_sweep', 'retention', 'rate_limit_cleanup', 'inquiry_agent_tick', 'social_crawl_tick', 'social_retention', 'crawl_retention', 'crawl_coverage_refresh', 'venue_geocode', 'venue_dedupe', 'osm_extract_refresh', 'player_stats_refresh', 'seo_pages_refresh', 'seo_revalidate'));