-- Ops portal, staff roles and config store (ADR 0041): access rules. Grants are the first wall;
-- RLS (enabled and forced, explicit policies per role) is the second. Global data, no club_id.
--
--   scm_ops_portal  (web and api) the portal: staff rows, the audit log and config versions
--                   (append-only: SELECT and INSERT), run requests (insert, cancel), areas and
--                   service env (read); on the crawler's tables reads plus narrow column
--                   updates (source switch, run cancel, frontier and cell re-queue).
--   scm_crawler     (worker) claims and finishes run requests, copies areas.
--   scm_app         (every service) reads config versions (config is not secret) and reports
--                   whether its own secrets are set (booleans only).

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'scm_ops_portal') THEN
    CREATE ROLE scm_ops_portal NOLOGIN;
  END IF;
END $$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO scm_ops_portal;
--> statement-breakpoint
-- 0001 gives scm_app full DML on every new table by default; take it back and grant per table.
REVOKE ALL ON staff_members, ops_audit_log, config_versions, crawl_run_requests, crawl_areas, ops_service_env FROM scm_app;
--> statement-breakpoint
GRANT SELECT ON config_versions TO scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON ops_service_env TO scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON staff_members TO scm_ops_portal;
--> statement-breakpoint
GRANT SELECT, INSERT ON ops_audit_log, config_versions TO scm_ops_portal;
--> statement-breakpoint
GRANT SELECT, INSERT ON crawl_run_requests TO scm_ops_portal;
--> statement-breakpoint
GRANT UPDATE (status, finished_at) ON crawl_run_requests TO scm_ops_portal;
--> statement-breakpoint
GRANT SELECT ON crawl_areas, ops_service_env TO scm_ops_portal;
--> statement-breakpoint
GRANT SELECT, UPDATE ON crawl_run_requests TO scm_crawler;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON crawl_areas TO scm_crawler;
--> statement-breakpoint
-- Staff names for the audit trail and the CLI's lookup by email; nothing else of a user.
GRANT SELECT (id, name, email) ON users TO scm_ops_portal;
--> statement-breakpoint
GRANT SELECT ON crawl_runs, crawl_sources, crawl_cells, crawl_frontier, crawl_snapshots TO scm_ops_portal;
--> statement-breakpoint
GRANT UPDATE (enabled, updated_at) ON crawl_sources TO scm_ops_portal;
--> statement-breakpoint
GRANT UPDATE (status, stop_reason, finished_at) ON crawl_runs TO scm_ops_portal;
--> statement-breakpoint
GRANT UPDATE (status, due_at, attempts, lease_run_id, lease_until, last_error_code, updated_at) ON crawl_frontier, crawl_cells TO scm_ops_portal;
--> statement-breakpoint
GRANT UPDATE (finished_at) ON crawl_cells TO scm_ops_portal;
--> statement-breakpoint
ALTER TABLE staff_members ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE staff_members FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE ops_audit_log ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE ops_audit_log FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE config_versions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE config_versions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE crawl_run_requests ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE crawl_run_requests FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE crawl_areas ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE crawl_areas FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE ops_service_env ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE ops_service_env FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY staff_members_ops_portal ON staff_members TO scm_ops_portal USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY ops_audit_log_ops_portal_read ON ops_audit_log FOR SELECT TO scm_ops_portal USING (true);
--> statement-breakpoint
CREATE POLICY ops_audit_log_ops_portal_insert ON ops_audit_log FOR INSERT TO scm_ops_portal WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY config_versions_ops_portal_read ON config_versions FOR SELECT TO scm_ops_portal USING (true);
--> statement-breakpoint
CREATE POLICY config_versions_ops_portal_insert ON config_versions FOR INSERT TO scm_ops_portal WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY config_versions_app_read ON config_versions FOR SELECT TO scm_app USING (true);
--> statement-breakpoint
CREATE POLICY crawl_run_requests_ops_portal ON crawl_run_requests TO scm_ops_portal USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY crawl_run_requests_crawler ON crawl_run_requests TO scm_crawler USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY crawl_areas_ops_portal_read ON crawl_areas FOR SELECT TO scm_ops_portal USING (true);
--> statement-breakpoint
CREATE POLICY crawl_areas_crawler ON crawl_areas TO scm_crawler USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY ops_service_env_app ON ops_service_env TO scm_app USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY ops_service_env_ops_portal_read ON ops_service_env FOR SELECT TO scm_ops_portal USING (true);
--> statement-breakpoint
CREATE POLICY crawl_runs_ops_portal_read ON crawl_runs FOR SELECT TO scm_ops_portal USING (true);
--> statement-breakpoint
CREATE POLICY crawl_runs_ops_portal_cancel ON crawl_runs FOR UPDATE TO scm_ops_portal USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY crawl_sources_ops_portal_read ON crawl_sources FOR SELECT TO scm_ops_portal USING (true);
--> statement-breakpoint
CREATE POLICY crawl_sources_ops_portal_switch ON crawl_sources FOR UPDATE TO scm_ops_portal USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY crawl_cells_ops_portal_read ON crawl_cells FOR SELECT TO scm_ops_portal USING (true);
--> statement-breakpoint
CREATE POLICY crawl_cells_ops_portal_requeue ON crawl_cells FOR UPDATE TO scm_ops_portal USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY crawl_frontier_ops_portal_read ON crawl_frontier FOR SELECT TO scm_ops_portal USING (true);
--> statement-breakpoint
CREATE POLICY crawl_frontier_ops_portal_requeue ON crawl_frontier FOR UPDATE TO scm_ops_portal USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY crawl_snapshots_ops_portal_read ON crawl_snapshots FOR SELECT TO scm_ops_portal USING (true);
--> statement-breakpoint
-- The snapshot viewer reads raw documents kept in Postgres (CRAWL_BLOB_STORE=postgres).
GRANT SELECT ON blob_objects TO scm_ops_portal;
--> statement-breakpoint
CREATE POLICY blob_objects_ops_portal_read ON blob_objects FOR SELECT TO scm_ops_portal USING (true);
