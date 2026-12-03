CREATE TABLE "crawl_host_slots" (
	"host" text PRIMARY KEY NOT NULL,
	"next_slot_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "crawl_job_keys" (
	"key" text PRIMARY KEY NOT NULL,
	"queue" text NOT NULL,
	"run_id" uuid,
	"outcome" text,
	"completed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "crawl_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"area_id" text NOT NULL,
	"source" text NOT NULL,
	"trigger" text NOT NULL,
	"dry_run" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"stop_reason" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"deadline_at" timestamp with time zone NOT NULL,
	"jobs_pending" integer DEFAULT 0 NOT NULL,
	"discovered" integer DEFAULT 0 NOT NULL,
	"pages_fetched" integer DEFAULT 0 NOT NULL,
	"snapshots" integer DEFAULT 0 NOT NULL,
	"extracted" integer DEFAULT 0 NOT NULL,
	"candidates" integer DEFAULT 0 NOT NULL,
	"emitted" integer DEFAULT 0 NOT NULL,
	"skipped" integer DEFAULT 0 NOT NULL,
	"errors" integer DEFAULT 0 NOT NULL,
	"llm_calls" integer DEFAULT 0 NOT NULL,
	"llm_input_tokens" integer DEFAULT 0 NOT NULL,
	"llm_output_tokens" integer DEFAULT 0 NOT NULL,
	"llm_tokens_reserved" integer DEFAULT 0 NOT NULL,
	"max_pages" integer NOT NULL,
	"max_llm_tokens" integer NOT NULL,
	"outcomes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"reasons" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_error_code" text,
	CONSTRAINT "crawl_runs_source_chk" CHECK (source in ('google_places','osm','web_page','facebook_page','tiktok','directory_site')),
	CONSTRAINT "crawl_runs_trigger_chk" CHECK ("crawl_runs"."trigger" in ('cli', 'schedule', 'api')),
	CONSTRAINT "crawl_runs_status_chk" CHECK ("crawl_runs"."status" in ('running', 'succeeded', 'failed', 'stopped')),
	CONSTRAINT "crawl_runs_counters_chk" CHECK ("crawl_runs"."jobs_pending" >= 0 and "crawl_runs"."pages_fetched" >= 0)
);
--> statement-breakpoint
CREATE TABLE "crawl_snapshots" (
	"key" text PRIMARY KEY NOT NULL,
	"run_id" uuid,
	"source" text NOT NULL,
	"source_ref" text NOT NULL,
	"url" text,
	"kind" text NOT NULL,
	"content_type" text NOT NULL,
	"byte_size" integer NOT NULL,
	"sha256" text NOT NULL,
	"http_status" integer,
	"fetched_at" timestamp with time zone NOT NULL,
	"published_at" timestamp with time zone,
	"related" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crawl_snapshots_source_chk" CHECK (source in ('google_places','osm','web_page','facebook_page','tiktok','directory_site'))
);
--> statement-breakpoint
ALTER TABLE "crawl_job_keys" ADD CONSTRAINT "crawl_job_keys_run_id_crawl_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."crawl_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crawl_snapshots" ADD CONSTRAINT "crawl_snapshots_run_id_crawl_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."crawl_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "crawl_runs_area_source_idx" ON "crawl_runs" USING btree ("area_id","source","started_at");--> statement-breakpoint
CREATE INDEX "crawl_snapshots_ref_idx" ON "crawl_snapshots" USING btree ("source","source_ref");