ALTER TYPE "public"."venue_source_kind" ADD VALUE 'llm_assessment';--> statement-breakpoint
CREATE TABLE "llm_judge_budget_days" (
	"day" date PRIMARY KEY NOT NULL,
	"tokens" bigint DEFAULT 0 NOT NULL,
	"cost_micros" bigint DEFAULT 0 NOT NULL,
	"calls" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "llm_judge_budget_days_ck" CHECK ("llm_judge_budget_days"."tokens" >= 0 and "llm_judge_budget_days"."cost_micros" >= 0 and "llm_judge_budget_days"."calls" >= 0)
);
--> statement-breakpoint
CREATE TABLE "llm_judge_cache" (
	"key" text PRIMARY KEY NOT NULL,
	"prompt_version" text NOT NULL,
	"model" text NOT NULL,
	"response" jsonb NOT NULL,
	"input_tokens" integer NOT NULL,
	"output_tokens" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "llm_judge_cache_key_ck" CHECK ("llm_judge_cache"."key" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "llm_judge_cache_tokens_ck" CHECK ("llm_judge_cache"."input_tokens" >= 0 and "llm_judge_cache"."output_tokens" >= 0)
);
--> statement-breakpoint
CREATE TABLE "llm_judge_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"status" text NOT NULL,
	"stop_reason" text,
	"error_code" text,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"prompt_version" text NOT NULL,
	"trigger" text NOT NULL,
	"venues_considered" integer DEFAULT 0 NOT NULL,
	"calls" integer DEFAULT 0 NOT NULL,
	"cache_hits" integer DEFAULT 0 NOT NULL,
	"accepted" integer DEFAULT 0 NOT NULL,
	"rejected" integer DEFAULT 0 NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cost_micros" bigint DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "llm_judge_runs_status_ck" CHECK (status in ('running', 'succeeded', 'stopped', 'failed', 'not_configured')),
	CONSTRAINT "llm_judge_runs_finished_ck" CHECK (("llm_judge_runs"."status" = 'running') = ("llm_judge_runs"."finished_at" is null)),
	CONSTRAINT "llm_judge_runs_counts_ck" CHECK ("llm_judge_runs"."venues_considered" >= 0 and "llm_judge_runs"."calls" >= 0 and "llm_judge_runs"."cache_hits" >= 0 and "llm_judge_runs"."accepted" >= 0 and "llm_judge_runs"."rejected" >= 0 and "llm_judge_runs"."input_tokens" >= 0 and "llm_judge_runs"."output_tokens" >= 0 and "llm_judge_runs"."cost_micros" >= 0)
);
--> statement-breakpoint
CREATE TABLE "llm_judge_verdicts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"field" text NOT NULL,
	"fact_key" text NOT NULL,
	"cache_key" text NOT NULL,
	"candidate_observation_id" uuid,
	"answer" text,
	"confidence" real,
	"quotes" jsonb NOT NULL,
	"accepted" boolean NOT NULL,
	"rejection_reason" text,
	"observation_id" uuid,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "llm_judge_verdicts_answer_ck" CHECK (answer is null or answer in ('supported', 'contradicted', 'outdated', 'not_enough_evidence')),
	CONSTRAINT "llm_judge_verdicts_accepted_ck" CHECK ("llm_judge_verdicts"."accepted" = ("llm_judge_verdicts"."rejection_reason" is null) and (not "llm_judge_verdicts"."accepted" or "llm_judge_verdicts"."answer" is not null)),
	CONSTRAINT "llm_judge_verdicts_confidence_ck" CHECK ("llm_judge_verdicts"."confidence" is null or ("llm_judge_verdicts"."confidence" >= 0 and "llm_judge_verdicts"."confidence" <= 1)),
	CONSTRAINT "llm_judge_verdicts_observation_ck" CHECK ("llm_judge_verdicts"."observation_id" is null or ("llm_judge_verdicts"."accepted" and "llm_judge_verdicts"."answer" <> 'not_enough_evidence'))
);
--> statement-breakpoint
CREATE TABLE "source_accuracy" (
	"id" uuid PRIMARY KEY NOT NULL,
	"period_start" date NOT NULL,
	"level" text NOT NULL,
	"subject" text NOT NULL,
	"source_kind" text NOT NULL,
	"field" text NOT NULL,
	"agree" integer NOT NULL,
	"disagree" integer NOT NULL,
	"precision" real,
	"method_version" text NOT NULL,
	"computed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "source_accuracy_period_key" UNIQUE("period_start","level","subject","field","method_version"),
	CONSTRAINT "source_accuracy_level_ck" CHECK (level in ('kind', 'family')),
	CONSTRAINT "source_accuracy_counts_ck" CHECK ("source_accuracy"."agree" >= 0 and "source_accuracy"."disagree" >= 0),
	CONSTRAINT "source_accuracy_precision_ck" CHECK (("source_accuracy"."precision" is null) = ("source_accuracy"."agree" + "source_accuracy"."disagree" = 0) and ("source_accuracy"."precision" is null or ("source_accuracy"."precision" >= 0 and "source_accuracy"."precision" <= 1)))
);
--> statement-breakpoint
CREATE TABLE "source_prior_decisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"proposal_id" uuid NOT NULL,
	"decision" text NOT NULL,
	"decided_by" text NOT NULL,
	"note" text,
	"decided_at" timestamp with time zone NOT NULL,
	CONSTRAINT "source_prior_decisions_proposal_key" UNIQUE("proposal_id"),
	CONSTRAINT "source_prior_decisions_decision_ck" CHECK (decision in ('approved', 'rejected')),
	CONSTRAINT "source_prior_decisions_note_ck" CHECK ("source_prior_decisions"."note" is null or length("source_prior_decisions"."note") <= 500)
);
--> statement-breakpoint
CREATE TABLE "source_prior_proposals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"source_kind" text NOT NULL,
	"field" text NOT NULL,
	"current_prior" real NOT NULL,
	"proposed_prior" real NOT NULL,
	"precision" real NOT NULL,
	"samples" integer NOT NULL,
	"period_start" date NOT NULL,
	"method_version" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "source_prior_proposals_period_key" UNIQUE("source_kind","field","period_start","method_version"),
	CONSTRAINT "source_prior_proposals_range_ck" CHECK ("source_prior_proposals"."current_prior" between 0 and 1 and "source_prior_proposals"."proposed_prior" between 0 and 1 and "source_prior_proposals"."precision" between 0 and 1 and "source_prior_proposals"."samples" > 0),
	CONSTRAINT "source_prior_proposals_change_ck" CHECK ("source_prior_proposals"."proposed_prior" <> "source_prior_proposals"."current_prior")
);
--> statement-breakpoint
CREATE TABLE "source_priors_applied" (
	"source_kind" text NOT NULL,
	"field" text NOT NULL,
	"prior" real NOT NULL,
	"proposal_id" uuid NOT NULL,
	"applied_at" timestamp with time zone NOT NULL,
	CONSTRAINT "source_priors_applied_pk" PRIMARY KEY("source_kind","field"),
	CONSTRAINT "source_priors_applied_prior_ck" CHECK ("source_priors_applied"."prior" between 0 and 1)
);
--> statement-breakpoint
CREATE TABLE "venue_field_verdicts" (
	"venue_id" uuid NOT NULL,
	"field" text NOT NULL,
	"fact_key" text DEFAULT '' NOT NULL,
	"verdict" text NOT NULL,
	"value" jsonb,
	"families" integer NOT NULL,
	"rival_families" integer NOT NULL,
	"newest_at" timestamp with time zone,
	"evidence" jsonb NOT NULL,
	"judge" jsonb,
	"rule_version" text NOT NULL,
	"computed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "venue_field_verdicts_pk" PRIMARY KEY("venue_id","field","fact_key"),
	CONSTRAINT "venue_field_verdicts_field_ck" CHECK (field in ('existence', 'status', 'name', 'location', 'phone', 'pitch_types', 'price', 'opening_hours')),
	CONSTRAINT "venue_field_verdicts_verdict_ck" CHECK (verdict in ('corroborated', 'single_source', 'conflicting', 'stale')),
	CONSTRAINT "venue_field_verdicts_families_ck" CHECK ("venue_field_verdicts"."families" >= 0 and "venue_field_verdicts"."rival_families" >= 0),
	CONSTRAINT "venue_field_verdicts_conflict_ck" CHECK (("venue_field_verdicts"."verdict" = 'conflicting') = ("venue_field_verdicts"."rival_families" > 0 or ("venue_field_verdicts"."field" = 'existence' and "venue_field_verdicts"."verdict" = 'conflicting')))
);
--> statement-breakpoint
ALTER TABLE "job_runs" DROP CONSTRAINT "job_runs_job_ck";--> statement-breakpoint
ALTER TABLE "scheduled_jobs" DROP CONSTRAINT "scheduled_jobs_job_ck";--> statement-breakpoint
ALTER TABLE "observations" ADD COLUMN "assessment" text;--> statement-breakpoint
ALTER TABLE "llm_judge_verdicts" ADD CONSTRAINT "llm_judge_verdicts_run_id_llm_judge_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."llm_judge_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "llm_judge_verdicts" ADD CONSTRAINT "llm_judge_verdicts_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "llm_judge_verdicts" ADD CONSTRAINT "llm_judge_verdicts_observation_id_observations_id_fk" FOREIGN KEY ("observation_id") REFERENCES "public"."observations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_prior_decisions" ADD CONSTRAINT "source_prior_decisions_proposal_id_source_prior_proposals_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."source_prior_proposals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_priors_applied" ADD CONSTRAINT "source_priors_applied_proposal_id_source_prior_proposals_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."source_prior_proposals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_field_verdicts" ADD CONSTRAINT "venue_field_verdicts_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "llm_judge_verdicts_venue_idx" ON "llm_judge_verdicts" USING btree ("venue_id","id");--> statement-breakpoint
CREATE INDEX "llm_judge_verdicts_run_idx" ON "llm_judge_verdicts" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "source_accuracy_subject_idx" ON "source_accuracy" USING btree ("level","subject","period_start");--> statement-breakpoint
CREATE INDEX "source_prior_proposals_key_idx" ON "source_prior_proposals" USING btree ("source_kind","field","id");--> statement-breakpoint
CREATE INDEX "venue_field_verdicts_verdict_idx" ON "venue_field_verdicts" USING btree ("verdict","field");--> statement-breakpoint
ALTER TABLE "observations" ADD CONSTRAINT "observations_assessment_ck" CHECK (("observations"."assessment" is null) = ("observations"."source"::text <> 'llm_assessment') and ("observations"."assessment" is null or "observations"."assessment" in ('supported', 'contradicted', 'outdated')));--> statement-breakpoint
ALTER TABLE "job_runs" ADD CONSTRAINT "job_runs_job_ck" CHECK (job in ('venue_truth_recompute', 'discovery_refresh', 'match_sweep', 'verification_tick', 'notify_dispatch', 'notify_deliver', 'notify_sweep', 'retention', 'rate_limit_cleanup', 'inquiry_agent_tick', 'social_crawl_tick', 'social_retention', 'crawl_retention', 'crawl_coverage_refresh', 'venue_geocode', 'venue_dedupe', 'osm_extract_refresh', 'player_stats_refresh', 'seo_pages_refresh', 'seo_revalidate', 'crawl_run_requests', 'crawl_verification_judge', 'source_accuracy_refresh'));--> statement-breakpoint
ALTER TABLE "scheduled_jobs" ADD CONSTRAINT "scheduled_jobs_job_ck" CHECK (job in ('venue_truth_recompute', 'discovery_refresh', 'match_sweep', 'verification_tick', 'notify_dispatch', 'notify_deliver', 'notify_sweep', 'retention', 'rate_limit_cleanup', 'inquiry_agent_tick', 'social_crawl_tick', 'social_retention', 'crawl_retention', 'crawl_coverage_refresh', 'venue_geocode', 'venue_dedupe', 'osm_extract_refresh', 'player_stats_refresh', 'seo_pages_refresh', 'seo_revalidate', 'crawl_run_requests', 'crawl_verification_judge', 'source_accuracy_refresh'));