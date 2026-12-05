CREATE TABLE "social_account_usage" (
	"platform" text NOT NULL,
	"local_day" date NOT NULL,
	"navigations" integer DEFAULT 0 NOT NULL,
	"scrolls" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "social_account_usage_platform_local_day_pk" PRIMARY KEY("platform","local_day"),
	CONSTRAINT "social_account_usage_platform_ck" CHECK ("social_account_usage"."platform" in ('facebook', 'tiktok')),
	CONSTRAINT "social_account_usage_counters_ck" CHECK ("social_account_usage"."navigations" >= 0 and "social_account_usage"."scrolls" >= 0)
);
--> statement-breakpoint
CREATE TABLE "social_source_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"platform" text NOT NULL,
	"kind" text NOT NULL,
	"reason" text,
	"actor" text NOT NULL,
	"run_id" uuid,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "social_source_events_platform_ck" CHECK ("social_source_events"."platform" in ('facebook', 'tiktok')),
	CONSTRAINT "social_source_events_kind_ck" CHECK ("social_source_events"."kind" in ('halted', 'paused', 'resumed')),
	CONSTRAINT "social_source_events_actor_ck" CHECK ("social_source_events"."actor" in ('system', 'operator')),
	CONSTRAINT "social_source_events_reason_ck" CHECK (coalesce(("social_source_events"."kind" = 'resumed' and "social_source_events"."reason" is null)
        or ("social_source_events"."kind" = 'halted' and "social_source_events"."reason" in ('checkpoint', 'captcha', 'login_wall', 'rate_limited') and "social_source_events"."actor" = 'system')
        or ("social_source_events"."kind" = 'paused' and "social_source_events"."reason" = 'owner_paused' and "social_source_events"."actor" = 'operator'), false))
);
--> statement-breakpoint
CREATE TABLE "social_sources" (
	"platform" text PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"reason" text,
	"since" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "social_sources_platform_ck" CHECK ("social_sources"."platform" in ('facebook', 'tiktok')),
	CONSTRAINT "social_sources_status_ck" CHECK ("social_sources"."status" in ('active', 'halted', 'paused')),
	CONSTRAINT "social_sources_reason_ck" CHECK (coalesce(("social_sources"."status" = 'active' and "social_sources"."reason" is null)
        or ("social_sources"."status" = 'halted' and "social_sources"."reason" in ('checkpoint', 'captcha', 'login_wall', 'rate_limited'))
        or ("social_sources"."status" = 'paused' and "social_sources"."reason" = 'owner_paused'), false))
);
--> statement-breakpoint
CREATE TABLE "social_target_visits" (
	"target_id" text PRIMARY KEY NOT NULL,
	"platform" text NOT NULL,
	"last_visited_at" timestamp with time zone NOT NULL,
	"last_outcome" text NOT NULL,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"next_due_at" timestamp with time zone NOT NULL,
	"last_run_id" uuid,
	CONSTRAINT "social_target_visits_id_ck" CHECK ("social_target_visits"."target_id" ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
	CONSTRAINT "social_target_visits_platform_ck" CHECK ("social_target_visits"."platform" in ('facebook', 'tiktok')),
	CONSTRAINT "social_target_visits_outcome_ck" CHECK ("social_target_visits"."last_outcome" ~ '^[a-z][a-z0-9_]{0,63}$'),
	CONSTRAINT "social_target_visits_failures_ck" CHECK ("social_target_visits"."consecutive_failures" >= 0),
	CONSTRAINT "social_target_visits_due_ck" CHECK ("social_target_visits"."next_due_at" >= "social_target_visits"."last_visited_at")
);
--> statement-breakpoint
ALTER TABLE "job_runs" DROP CONSTRAINT "job_runs_job_ck";--> statement-breakpoint
ALTER TABLE "scheduled_jobs" DROP CONSTRAINT "scheduled_jobs_job_ck";--> statement-breakpoint
ALTER TABLE "social_source_events" ADD CONSTRAINT "social_source_events_run_id_crawl_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."crawl_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_target_visits" ADD CONSTRAINT "social_target_visits_last_run_id_crawl_runs_id_fk" FOREIGN KEY ("last_run_id") REFERENCES "public"."crawl_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "social_source_events_platform_idx" ON "social_source_events" USING btree ("platform","occurred_at");--> statement-breakpoint
ALTER TABLE "job_runs" ADD CONSTRAINT "job_runs_job_ck" CHECK (job in ('venue_truth_recompute', 'discovery_refresh', 'match_sweep', 'verification_tick', 'notify_dispatch', 'notify_deliver', 'notify_sweep', 'retention', 'rate_limit_cleanup', 'inquiry_agent_tick', 'social_crawl_tick', 'social_retention'));--> statement-breakpoint
ALTER TABLE "scheduled_jobs" ADD CONSTRAINT "scheduled_jobs_job_ck" CHECK (job in ('venue_truth_recompute', 'discovery_refresh', 'match_sweep', 'verification_tick', 'notify_dispatch', 'notify_deliver', 'notify_sweep', 'retention', 'rate_limit_cleanup', 'inquiry_agent_tick', 'social_crawl_tick', 'social_retention'));