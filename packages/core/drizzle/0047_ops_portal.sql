CREATE TABLE "config_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"module" text NOT NULL,
	"version" integer NOT NULL,
	"overrides" jsonb NOT NULL,
	"kind" text NOT NULL,
	"rollback_of" integer,
	"note" text DEFAULT '' NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "config_versions_module_ck" CHECK ("config_versions"."module" ~ '^[a-z][a-z0-9_]{1,40}$'),
	CONSTRAINT "config_versions_version_ck" CHECK ("config_versions"."version" >= 1),
	CONSTRAINT "config_versions_kind_ck" CHECK ("config_versions"."kind" in ('publish', 'rollback')),
	CONSTRAINT "config_versions_rollback_ck" CHECK (("config_versions"."kind" = 'rollback') = ("config_versions"."rollback_of" is not null) and coalesce("config_versions"."rollback_of" between 0 and "config_versions"."version" - 1, true)),
	CONSTRAINT "config_versions_overrides_ck" CHECK (jsonb_typeof("config_versions"."overrides") = 'object'),
	CONSTRAINT "config_versions_note_ck" CHECK (char_length("config_versions"."note") <= 500),
	CONSTRAINT "config_versions_created_by_ck" CHECK ("config_versions"."created_by" ~ '^(staff|token|cli):[A-Za-z0-9._@-]{1,100}$')
);
--> statement-breakpoint
CREATE TABLE "crawl_areas" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"name_en" text,
	"kind" text NOT NULL,
	"province_id" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crawl_areas_id_ck" CHECK ("crawl_areas"."id" ~ '^[a-z0-9][a-z0-9-]{0,60}$'),
	CONSTRAINT "crawl_areas_name_ck" CHECK (char_length("crawl_areas"."name") between 1 and 200),
	CONSTRAINT "crawl_areas_kind_ck" CHECK ("crawl_areas"."kind" ~ '^[a-z][a-z_]{1,30}$')
);
--> statement-breakpoint
CREATE TABLE "crawl_run_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"area_id" text NOT NULL,
	"source_ids" text[] NOT NULL,
	"dry_run" boolean NOT NULL,
	"force" boolean DEFAULT false NOT NULL,
	"max_pages" integer,
	"status" text DEFAULT 'pending' NOT NULL,
	"results" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"requested_by" text NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"claimed_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "crawl_run_requests_status_ck" CHECK ("crawl_run_requests"."status" in ('pending', 'started', 'failed', 'cancelled')),
	CONSTRAINT "crawl_run_requests_area_ck" CHECK ("crawl_run_requests"."area_id" ~ '^[a-z0-9][a-z0-9-]{0,60}$'),
	CONSTRAINT "crawl_run_requests_sources_ck" CHECK (cardinality("crawl_run_requests"."source_ids") between 1 and 20 and array_position("crawl_run_requests"."source_ids", null) is null),
	CONSTRAINT "crawl_run_requests_max_pages_ck" CHECK ("crawl_run_requests"."max_pages" is null or "crawl_run_requests"."max_pages" between 1 and 100000),
	CONSTRAINT "crawl_run_requests_finished_ck" CHECK (("crawl_run_requests"."status" = 'pending') = ("crawl_run_requests"."finished_at" is null)),
	CONSTRAINT "crawl_run_requests_results_ck" CHECK (jsonb_typeof("crawl_run_requests"."results") = 'object'),
	CONSTRAINT "crawl_run_requests_by_ck" CHECK ("crawl_run_requests"."requested_by" ~ '^(staff|token|cli):[A-Za-z0-9._@-]{1,100}$')
);
--> statement-breakpoint
CREATE TABLE "ops_audit_log" (
	"id" uuid PRIMARY KEY NOT NULL,
	"actor" text NOT NULL,
	"action" text NOT NULL,
	"target_type" text NOT NULL,
	"target_id" text NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ops_audit_log_actor_ck" CHECK ("ops_audit_log"."actor" ~ '^(staff|token|cli):[A-Za-z0-9._@-]{1,100}$'),
	CONSTRAINT "ops_audit_log_action_ck" CHECK ("ops_audit_log"."action" ~ '^[a-z][a-z0-9_]{1,63}$'),
	CONSTRAINT "ops_audit_log_target_type_ck" CHECK ("ops_audit_log"."target_type" ~ '^[a-z][a-z0-9_]{1,40}$'),
	CONSTRAINT "ops_audit_log_target_id_ck" CHECK (char_length("ops_audit_log"."target_id") between 1 and 300)
);
--> statement-breakpoint
CREATE TABLE "ops_service_env" (
	"service" text NOT NULL,
	"name" text NOT NULL,
	"is_set" boolean NOT NULL,
	"reported_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ops_service_env_pk" PRIMARY KEY("service","name"),
	CONSTRAINT "ops_service_env_service_ck" CHECK ("ops_service_env"."service" in ('web', 'api', 'worker')),
	CONSTRAINT "ops_service_env_name_ck" CHECK ("ops_service_env"."name" ~ '^[A-Z][A-Z0-9_]{1,63}$')
);
--> statement-breakpoint
CREATE TABLE "staff_members" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"role" text NOT NULL,
	"granted_by" text NOT NULL,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_members_role_ck" CHECK ("staff_members"."role" in ('viewer', 'operator', 'admin')),
	CONSTRAINT "staff_members_granted_by_ck" CHECK (char_length("staff_members"."granted_by") between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "job_runs" DROP CONSTRAINT "job_runs_job_ck";--> statement-breakpoint
ALTER TABLE "scheduled_jobs" DROP CONSTRAINT "scheduled_jobs_job_ck";--> statement-breakpoint
ALTER TABLE "staff_members" ADD CONSTRAINT "staff_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "config_versions_module_version_key" ON "config_versions" USING btree ("module","version");--> statement-breakpoint
CREATE INDEX "crawl_run_requests_pending_idx" ON "crawl_run_requests" USING btree ("requested_at") WHERE "crawl_run_requests"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "ops_audit_log_target_idx" ON "ops_audit_log" USING btree ("target_type","target_id","id");--> statement-breakpoint
CREATE INDEX "crawl_snapshots_run_idx" ON "crawl_snapshots" USING btree ("run_id");--> statement-breakpoint
ALTER TABLE "job_runs" ADD CONSTRAINT "job_runs_job_ck" CHECK (job in ('venue_truth_recompute', 'discovery_refresh', 'match_sweep', 'verification_tick', 'notify_dispatch', 'notify_deliver', 'notify_sweep', 'retention', 'rate_limit_cleanup', 'inquiry_agent_tick', 'social_crawl_tick', 'social_retention', 'crawl_retention', 'crawl_coverage_refresh', 'venue_geocode', 'venue_dedupe', 'osm_extract_refresh', 'player_stats_refresh', 'seo_pages_refresh', 'seo_revalidate', 'crawl_run_requests'));--> statement-breakpoint
ALTER TABLE "scheduled_jobs" ADD CONSTRAINT "scheduled_jobs_job_ck" CHECK (job in ('venue_truth_recompute', 'discovery_refresh', 'match_sweep', 'verification_tick', 'notify_dispatch', 'notify_deliver', 'notify_sweep', 'retention', 'rate_limit_cleanup', 'inquiry_agent_tick', 'social_crawl_tick', 'social_retention', 'crawl_retention', 'crawl_coverage_refresh', 'venue_geocode', 'venue_dedupe', 'osm_extract_refresh', 'player_stats_refresh', 'seo_pages_refresh', 'seo_revalidate', 'crawl_run_requests'));