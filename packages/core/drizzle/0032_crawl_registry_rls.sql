-- Crawl registry, cells and frontier (ADR 0035): global crawler bookkeeping like 0008.
-- Only scm_crawler (the worker, SET LOCAL ROLE in withCrawler()) may read or write them;
-- scm_app (web and api) gets nothing. RLS is enabled and forced with a policy for
-- scm_crawler only, so the table owner goes through it too.

-- 0001 set default privileges for scm_app on every new table; take them back here.
REVOKE ALL ON crawl_sources, crawl_cells, crawl_frontier FROM scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON crawl_sources, crawl_cells, crawl_frontier TO scm_crawler;
--> statement-breakpoint
ALTER TABLE crawl_sources ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE crawl_sources FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE crawl_cells ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE crawl_cells FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE crawl_frontier ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE crawl_frontier FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY crawl_sources_crawler ON crawl_sources TO scm_crawler USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY crawl_cells_crawler ON crawl_cells TO scm_crawler USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY crawl_frontier_crawler ON crawl_frontier TO scm_crawler USING (true) WITH CHECK (true);
