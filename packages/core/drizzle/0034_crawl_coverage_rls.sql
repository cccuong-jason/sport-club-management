-- Coverage, change detection and social targets (ADR 0036). Global data, no club_id.
--   scm_crawler          the worker's pipeline and social tick: social targets (seed copy),
--                        per-reference tracked state, change events (append-only: SELECT and
--                        INSERT, no UPDATE or DELETE).
--   scm_venue_writer     the coverage refresh job: the four coverage tables.
--   scm_ops_reader       the API's operator reports: coverage aggregates and change events.
--   scm_social_operator  the API's owner controls: list targets, flip `enabled` (that column
--                        only), and read the registry's switch for the join.
--   scm_app              nothing.
-- RLS is enabled and forced with a policy per role, so the table owner goes through it too.

-- 0001 set default privileges for scm_app on every new table; take them back here.
REVOKE ALL ON crawl_social_targets, crawl_ref_state, crawl_change_events, venue_coverage,
  venue_coverage_sources, coverage_stats, coverage_overlap FROM scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON crawl_social_targets, crawl_ref_state TO scm_crawler;
--> statement-breakpoint
GRANT SELECT, INSERT ON crawl_change_events TO scm_crawler;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON venue_coverage, venue_coverage_sources, coverage_stats,
  coverage_overlap TO scm_venue_writer;
--> statement-breakpoint
GRANT SELECT ON coverage_stats, coverage_overlap, crawl_change_events TO scm_ops_reader;
--> statement-breakpoint
GRANT SELECT ON crawl_social_targets, crawl_sources TO scm_social_operator;
--> statement-breakpoint
GRANT UPDATE (enabled, updated_at) ON crawl_social_targets TO scm_social_operator;
--> statement-breakpoint
ALTER TABLE crawl_social_targets ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE crawl_social_targets FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE crawl_ref_state ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE crawl_ref_state FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE crawl_change_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE crawl_change_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_coverage ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_coverage FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_coverage_sources ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_coverage_sources FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE coverage_stats ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE coverage_stats FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE coverage_overlap ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE coverage_overlap FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY crawl_social_targets_crawler ON crawl_social_targets TO scm_crawler USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY crawl_social_targets_operator_read ON crawl_social_targets FOR SELECT TO scm_social_operator USING (true);
--> statement-breakpoint
CREATE POLICY crawl_social_targets_operator_switch ON crawl_social_targets FOR UPDATE TO scm_social_operator USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY crawl_sources_social_operator_read ON crawl_sources FOR SELECT TO scm_social_operator USING (true);
--> statement-breakpoint
CREATE POLICY crawl_ref_state_crawler ON crawl_ref_state TO scm_crawler USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY crawl_change_events_crawler_read ON crawl_change_events FOR SELECT TO scm_crawler USING (true);
--> statement-breakpoint
CREATE POLICY crawl_change_events_crawler_insert ON crawl_change_events FOR INSERT TO scm_crawler WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY crawl_change_events_ops_read ON crawl_change_events FOR SELECT TO scm_ops_reader USING (true);
--> statement-breakpoint
CREATE POLICY venue_coverage_writer ON venue_coverage TO scm_venue_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY venue_coverage_sources_writer ON venue_coverage_sources TO scm_venue_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY coverage_stats_writer ON coverage_stats TO scm_venue_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY coverage_overlap_writer ON coverage_overlap TO scm_venue_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY coverage_stats_ops_read ON coverage_stats FOR SELECT TO scm_ops_reader USING (true);
--> statement-breakpoint
CREATE POLICY coverage_overlap_ops_read ON coverage_overlap FOR SELECT TO scm_ops_reader USING (true);
