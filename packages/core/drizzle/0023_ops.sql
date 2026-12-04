CREATE TABLE "team_unpaid_obligations" (
	"obligation_id" uuid PRIMARY KEY NOT NULL,
	"club_id" uuid NOT NULL,
	"overdue_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "job_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"job" text NOT NULL,
	"status" text NOT NULL,
	"holder" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone NOT NULL,
	"duration_ms" integer NOT NULL,
	"error_code" text,
	"result" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "job_runs_job_ck" CHECK (job in ('venue_truth_recompute', 'discovery_refresh', 'match_sweep', 'verification_tick', 'notify_dispatch', 'notify_deliver', 'notify_sweep', 'retention', 'rate_limit_cleanup')),
	CONSTRAINT "job_runs_status_ck" CHECK (status in ('succeeded', 'failed', 'abandoned')),
	CONSTRAINT "job_runs_times_ck" CHECK ("job_runs"."finished_at" >= "job_runs"."started_at" and "job_runs"."duration_ms" >= 0),
	CONSTRAINT "job_runs_error_ck" CHECK ((status = 'succeeded') = (error_code is null) and (error_code is null or error_code ~ '^[a-z0-9_.]{1,64}$')),
	CONSTRAINT "job_runs_holder_ck" CHECK (length("job_runs"."holder") between 1 and 200)
);
--> statement-breakpoint
CREATE TABLE "rate_limit_buckets" (
	"scope" text NOT NULL,
	"key_hash" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "rate_limit_buckets_pk" PRIMARY KEY("scope","key_hash","window_start"),
	CONSTRAINT "rate_limit_buckets_count_ck" CHECK ("rate_limit_buckets"."count" >= 1),
	CONSTRAINT "rate_limit_buckets_expiry_ck" CHECK ("rate_limit_buckets"."expires_at" > "rate_limit_buckets"."window_start"),
	CONSTRAINT "rate_limit_buckets_scope_ck" CHECK ("rate_limit_buckets"."scope" ~ '^[a-z0-9_.:-]{1,64}$'),
	CONSTRAINT "rate_limit_buckets_key_ck" CHECK ("rate_limit_buckets"."key_hash" ~ '^[A-Za-z0-9_-]{43}$')
);
--> statement-breakpoint
CREATE TABLE "scheduled_jobs" (
	"job" text PRIMARY KEY NOT NULL,
	"enabled" boolean NOT NULL,
	"cron" text NOT NULL,
	"timezone" text NOT NULL,
	"stale_after_seconds" integer NOT NULL,
	"lease_ttl_seconds" integer NOT NULL,
	"registered_at" timestamp with time zone NOT NULL,
	"definition_updated_at" timestamp with time zone NOT NULL,
	"lease_holder" text,
	"lease_run_id" uuid,
	"lease_acquired_at" timestamp with time zone,
	"lease_until" timestamp with time zone,
	"last_run_id" uuid,
	"last_status" text,
	"last_started_at" timestamp with time zone,
	"last_finished_at" timestamp with time zone,
	"last_duration_ms" integer,
	"last_error_code" text,
	"last_result" jsonb,
	"last_success_at" timestamp with time zone,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "scheduled_jobs_job_ck" CHECK (job in ('venue_truth_recompute', 'discovery_refresh', 'match_sweep', 'verification_tick', 'notify_dispatch', 'notify_deliver', 'notify_sweep', 'retention', 'rate_limit_cleanup')),
	CONSTRAINT "scheduled_jobs_cron_ck" CHECK (cron ~ '^\S+( +\S+){4}$'),
	CONSTRAINT "scheduled_jobs_timezone_ck" CHECK (length("scheduled_jobs"."timezone") between 1 and 64),
	CONSTRAINT "scheduled_jobs_seconds_ck" CHECK ("scheduled_jobs"."stale_after_seconds" > 0 and "scheduled_jobs"."lease_ttl_seconds" > 0),
	CONSTRAINT "scheduled_jobs_lease_ck" CHECK (("scheduled_jobs"."lease_run_id" is null) = ("scheduled_jobs"."lease_holder" is null)
        and ("scheduled_jobs"."lease_run_id" is null) = ("scheduled_jobs"."lease_acquired_at" is null)
        and ("scheduled_jobs"."lease_run_id" is null) = ("scheduled_jobs"."lease_until" is null)
        and ("scheduled_jobs"."lease_until" is null or "scheduled_jobs"."lease_until" > "scheduled_jobs"."lease_acquired_at")),
	CONSTRAINT "scheduled_jobs_last_ck" CHECK ((last_status is null or last_status in ('succeeded', 'failed', 'abandoned'))
        and (last_status is null) = (last_run_id is null)
        and (last_status is null) = (last_finished_at is null)
        and (last_error_code is null or last_error_code ~ '^[a-z0-9_.]{1,64}$')
        and (last_duration_ms is null or last_duration_ms >= 0)),
	CONSTRAINT "scheduled_jobs_failures_ck" CHECK ("scheduled_jobs"."consecutive_failures" >= 0)
);
--> statement-breakpoint
ALTER TABLE "domain_events" DROP CONSTRAINT "domain_events_code_ck";--> statement-breakpoint
-- Owner decision 4 Dec 2026 (ADR 0030): no fee share may depend on the result. The enum
-- becomes text + CHECK and every result-based split becomes an equal split.
ALTER TABLE "match_posts" ALTER COLUMN "fee_split" SET DATA TYPE text USING (CASE WHEN "fee_split"::text = 'loser_pays' THEN 'split_even' ELSE "fee_split"::text END);--> statement-breakpoint
ALTER TABLE "match_posts" ADD COLUMN "host_fee_share" bigint;--> statement-breakpoint
ALTER TABLE "match_posts" ADD COLUMN "guest_fee_share" bigint;--> statement-breakpoint
ALTER TABLE "team_reputations" ADD COLUMN "oldest_overdue_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "team_unpaid_obligations" ADD CONSTRAINT "team_unpaid_obligations_obligation_fk" FOREIGN KEY ("obligation_id") REFERENCES "public"."settlement_obligations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_unpaid_obligations" ADD CONSTRAINT "team_unpaid_obligations_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "team_unpaid_obligations_club_idx" ON "team_unpaid_obligations" USING btree ("club_id","overdue_at");--> statement-breakpoint
CREATE INDEX "job_runs_job_started_idx" ON "job_runs" USING btree ("job","started_at");--> statement-breakpoint
CREATE INDEX "rate_limit_buckets_expires_idx" ON "rate_limit_buckets" USING btree ("expires_at");--> statement-breakpoint
-- Backfill the unpaid-obligation projection and the reputation columns from existing
-- obligations (ADR 0030). Migrations run as the table owner, whom FORCE ROW LEVEL SECURITY
-- also restricts; it is lifted for these two statements and restored right after.
ALTER TABLE "settlement_obligations" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "team_reputations" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO "team_unpaid_obligations" ("obligation_id", "club_id", "overdue_at")
  SELECT "id", "debtor_club_id", "overdue_at" FROM "settlement_obligations"
  WHERE "status" = 'pending' AND "overdue_at" IS NOT NULL AND "marked_paid_at" IS NULL;--> statement-breakpoint
UPDATE "team_reputations" r SET "obligations_overdue" = u.n, "oldest_overdue_at" = u.oldest
  FROM (SELECT r2."club_id", count(t."obligation_id")::int AS n, min(t."overdue_at") AS oldest
        FROM "team_reputations" r2 LEFT JOIN "team_unpaid_obligations" t ON t."club_id" = r2."club_id"
        GROUP BY r2."club_id") u
  WHERE u."club_id" = r."club_id";--> statement-breakpoint
ALTER TABLE "settlement_obligations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "team_reputations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "match_posts" ADD CONSTRAINT "match_posts_fee_split_ck" CHECK (fee_split in ('split_even', 'host_pays', 'guest_pays', 'custom'));--> statement-breakpoint
ALTER TABLE "match_posts" ADD CONSTRAINT "match_posts_fee_shares_ck" CHECK (("match_posts"."fee_split" = 'custom') = ("match_posts"."host_fee_share" is not null)
        and ("match_posts"."host_fee_share" is null) = ("match_posts"."guest_fee_share" is null)
        and ("match_posts"."host_fee_share" is null or ("match_posts"."pitch_fee" is not null
          and "match_posts"."host_fee_share" >= 0 and "match_posts"."guest_fee_share" >= 0
          and "match_posts"."host_fee_share" + "match_posts"."guest_fee_share" = "match_posts"."pitch_fee")));--> statement-breakpoint
ALTER TABLE "team_reputations" ADD CONSTRAINT "team_reputations_oldest_overdue_ck" CHECK (("team_reputations"."obligations_overdue" = 0) = ("team_reputations"."oldest_overdue_at" is null));--> statement-breakpoint
ALTER TABLE "domain_events" ADD CONSTRAINT "domain_events_code_ck" CHECK (code in ('match.accepted', 'match.deposit_paid', 'match.cancelled', 'match.expired', 'match.result_confirmed', 'match.deposit_due_soon', 'match.starting_soon', 'match.result_confirmation_due', 'venue.status_changed', 'obligation.overdue', 'settlement.obligation_overdue'));--> statement-breakpoint
DROP TYPE "public"."fee_split_rule";