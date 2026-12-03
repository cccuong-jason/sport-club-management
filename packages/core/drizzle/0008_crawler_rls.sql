-- Crawler tables are global (no club_id) and belong to the worker alone.
-- The worker runs its queries as scm_crawler (SET LOCAL ROLE in withCrawler()).
-- scm_app (web and api) gets no grants here, and scm_crawler gets no grants on
-- club tables: a bug or a compromise on either side cannot cross over.
-- RLS is enabled and forced with a policy for scm_crawler only, so even the
-- table owner (when not a superuser) goes through it.

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'scm_crawler') THEN
    CREATE ROLE scm_crawler NOLOGIN;
  END IF;
END $$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO scm_crawler;
--> statement-breakpoint
-- 0001 set default privileges for scm_app on every new table; take them back here.
REVOKE ALL ON crawl_runs, crawl_snapshots, crawl_job_keys, crawl_host_slots FROM scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON crawl_runs, crawl_snapshots, crawl_job_keys, crawl_host_slots TO scm_crawler;
--> statement-breakpoint
ALTER TABLE crawl_runs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE crawl_runs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE crawl_snapshots ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE crawl_snapshots FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE crawl_job_keys ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE crawl_job_keys FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE crawl_host_slots ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE crawl_host_slots FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY crawl_runs_crawler ON crawl_runs TO scm_crawler USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY crawl_snapshots_crawler ON crawl_snapshots TO scm_crawler USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY crawl_job_keys_crawler ON crawl_job_keys TO scm_crawler USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY crawl_host_slots_crawler ON crawl_host_slots TO scm_crawler USING (true) WITH CHECK (true);
