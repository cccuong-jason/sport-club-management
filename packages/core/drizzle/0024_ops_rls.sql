-- Operations, shared rate limits, retention and the unpaid-obligation projection: access
-- rules (ADR 0030). Grants are the first wall; RLS (enabled and forced, one explicit policy
-- per role) is the second.
--
-- Roles:
--   scm_scheduler   the worker's scheduler: job definitions, leases, run log (insert only).
--   scm_ops_reader  the API's job status routes: read jobs and runs, nothing else.
--   scm_retention   the retention job: the only role that may DELETE history (old outbox
--                   events, delivery attempts, finished deliveries, job runs).
--   scm_app         (existing) shared rate-limit buckets; the unpaid-obligation projection.
-- The worker login role must be allowed to SET ROLE scm_scheduler and scm_retention; the API
-- login role scm_ops_reader. The web role gets none of them.

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'scm_scheduler') THEN
    CREATE ROLE scm_scheduler NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'scm_ops_reader') THEN
    CREATE ROLE scm_ops_reader NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'scm_retention') THEN
    CREATE ROLE scm_retention NOLOGIN;
  END IF;
END $$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO scm_scheduler, scm_ops_reader, scm_retention;
--> statement-breakpoint
-- 0001 gives scm_app full DML on every new table by default; take it back here.
REVOKE ALL ON scheduled_jobs, job_runs, rate_limit_buckets, team_unpaid_obligations FROM scm_app;
--> statement-breakpoint

-- Scheduler ------------------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON scheduled_jobs TO scm_scheduler;
--> statement-breakpoint
-- The run log is history: insert and read, never change.
GRANT SELECT, INSERT ON job_runs TO scm_scheduler;
--> statement-breakpoint
GRANT SELECT ON scheduled_jobs, job_runs TO scm_ops_reader;
--> statement-breakpoint
ALTER TABLE scheduled_jobs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE scheduled_jobs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE job_runs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE job_runs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY scheduled_jobs_scheduler ON scheduled_jobs FOR ALL TO scm_scheduler USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY job_runs_scheduler_read ON job_runs FOR SELECT TO scm_scheduler USING (true);
--> statement-breakpoint
CREATE POLICY job_runs_scheduler_insert ON job_runs FOR INSERT TO scm_scheduler WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY scheduled_jobs_ops_read ON scheduled_jobs FOR SELECT TO scm_ops_reader USING (true);
--> statement-breakpoint
CREATE POLICY job_runs_ops_read ON job_runs FOR SELECT TO scm_ops_reader USING (true);
--> statement-breakpoint

-- Shared rate limiter (API instances act as scm_app before any club context) ------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON rate_limit_buckets TO scm_app;
--> statement-breakpoint
ALTER TABLE rate_limit_buckets ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE rate_limit_buckets FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY rate_limit_buckets_app ON rate_limit_buckets FOR ALL TO scm_app USING (true) WITH CHECK (true);
--> statement-breakpoint

-- Unpaid-obligation projection (matches domain) ------------------------------------------------
-- Public read like team_reputations; written only by a party of the obligation: the policy
-- looks the obligation up through the writer's own RLS on settlement_obligations.
GRANT SELECT, INSERT, DELETE ON team_unpaid_obligations TO scm_app;
--> statement-breakpoint
ALTER TABLE team_unpaid_obligations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE team_unpaid_obligations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY team_unpaid_obligations_read ON team_unpaid_obligations FOR SELECT TO scm_app USING (true);
--> statement-breakpoint
CREATE POLICY team_unpaid_obligations_insert ON team_unpaid_obligations FOR INSERT TO scm_app
  WITH CHECK (EXISTS (
    SELECT 1 FROM settlement_obligations o
    WHERE o.id = team_unpaid_obligations.obligation_id
      AND o.debtor_club_id = team_unpaid_obligations.club_id));
--> statement-breakpoint
CREATE POLICY team_unpaid_obligations_delete ON team_unpaid_obligations FOR DELETE TO scm_app
  USING (EXISTS (
    SELECT 1 FROM settlement_obligations o
    WHERE o.id = team_unpaid_obligations.obligation_id
      AND o.debtor_club_id = team_unpaid_obligations.club_id));
--> statement-breakpoint

-- Retention ------------------------------------------------------------------------------------
-- Reads whole rows (an optional archive receives them before the delete) and deletes old
-- history. Outbox rows are only read: an event with pending work is never deleted.
GRANT SELECT, DELETE ON domain_events, notification_delivery_attempts, notification_deliveries, job_runs TO scm_retention;
--> statement-breakpoint
GRANT SELECT (event_id) ON outbox_pending TO scm_retention;
--> statement-breakpoint
CREATE POLICY domain_events_retention ON domain_events FOR SELECT TO scm_retention USING (true);
--> statement-breakpoint
CREATE POLICY domain_events_retention_delete ON domain_events FOR DELETE TO scm_retention USING (true);
--> statement-breakpoint
CREATE POLICY outbox_pending_retention ON outbox_pending FOR SELECT TO scm_retention USING (true);
--> statement-breakpoint
CREATE POLICY notification_delivery_attempts_retention ON notification_delivery_attempts FOR SELECT TO scm_retention USING (true);
--> statement-breakpoint
CREATE POLICY notification_delivery_attempts_retention_delete ON notification_delivery_attempts FOR DELETE TO scm_retention USING (true);
--> statement-breakpoint
-- Only finished deliveries may go; pending or sending work stays whatever its age.
CREATE POLICY notification_deliveries_retention ON notification_deliveries FOR SELECT TO scm_retention USING (true);
--> statement-breakpoint
CREATE POLICY notification_deliveries_retention_delete ON notification_deliveries FOR DELETE TO scm_retention
  USING (status IN ('sent', 'failed', 'cancelled', 'digested'));
--> statement-breakpoint
CREATE POLICY job_runs_retention ON job_runs FOR SELECT TO scm_retention USING (true);
--> statement-breakpoint
CREATE POLICY job_runs_retention_delete ON job_runs FOR DELETE TO scm_retention USING (true);
