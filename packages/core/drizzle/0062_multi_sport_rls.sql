-- Multi-sport venues and paid discovery (ADR 0058). Global data, no club_id, no personal data.
--   coverage_sport_stats  written by the coverage refresh (scm_venue_writer), read by the
--                         operator reports (scm_ops_reader), like coverage_stats (0034).
--   crawl_api_usage       the ledger of paid discovery APIs: scm_crawler only, no DELETE, so
--                         the crawler cannot reset its own caps.
-- scm_app gets nothing (0001 set default privileges for it on every new table).
REVOKE ALL ON coverage_sport_stats, crawl_api_usage FROM scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON coverage_sport_stats TO scm_venue_writer;
--> statement-breakpoint
GRANT SELECT ON coverage_sport_stats TO scm_ops_reader;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON crawl_api_usage TO scm_crawler;
--> statement-breakpoint
ALTER TABLE coverage_sport_stats ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE coverage_sport_stats FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE crawl_api_usage ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE crawl_api_usage FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY coverage_sport_stats_writer ON coverage_sport_stats TO scm_venue_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY coverage_sport_stats_ops_read ON coverage_sport_stats FOR SELECT TO scm_ops_reader USING (true);
--> statement-breakpoint
CREATE POLICY crawl_api_usage_crawler ON crawl_api_usage TO scm_crawler USING (true) WITH CHECK (true);
