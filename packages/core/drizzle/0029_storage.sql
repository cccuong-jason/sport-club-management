CREATE TABLE "blob_objects" (
	"sha256" text PRIMARY KEY NOT NULL,
	"byte_size" integer NOT NULL,
	"stored_size" integer NOT NULL,
	"data" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "blob_objects_sha_ck" CHECK ("blob_objects"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "blob_objects_sizes_ck" CHECK ("blob_objects"."byte_size" >= 0 and "blob_objects"."stored_size" > 0),
	CONSTRAINT "blob_objects_stored_ck" CHECK (octet_length("blob_objects"."data") = "blob_objects"."stored_size")
);
--> statement-breakpoint
CREATE TABLE "crawl_blob_gc" (
	"sha256" text PRIMARY KEY NOT NULL,
	"marked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crawl_blob_gc_sha_ck" CHECK ("crawl_blob_gc"."sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "job_runs" DROP CONSTRAINT "job_runs_job_ck";--> statement-breakpoint
ALTER TABLE "scheduled_jobs" DROP CONSTRAINT "scheduled_jobs_job_ck";--> statement-breakpoint
CREATE INDEX "crawl_blob_gc_marked_idx" ON "crawl_blob_gc" USING btree ("marked_at");--> statement-breakpoint
ALTER TABLE "job_runs" ADD CONSTRAINT "job_runs_job_ck" CHECK (job in ('venue_truth_recompute', 'discovery_refresh', 'match_sweep', 'verification_tick', 'notify_dispatch', 'notify_deliver', 'notify_sweep', 'retention', 'rate_limit_cleanup', 'inquiry_agent_tick', 'social_crawl_tick', 'social_retention', 'crawl_retention'));--> statement-breakpoint
ALTER TABLE "scheduled_jobs" ADD CONSTRAINT "scheduled_jobs_job_ck" CHECK (job in ('venue_truth_recompute', 'discovery_refresh', 'match_sweep', 'verification_tick', 'notify_dispatch', 'notify_deliver', 'notify_sweep', 'retention', 'rate_limit_cleanup', 'inquiry_agent_tick', 'social_crawl_tick', 'social_retention', 'crawl_retention'));