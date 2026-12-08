-- Dataset sources (ADR 0038): what a dataset source listed per area, global crawler
-- bookkeeping like 0032. Only scm_crawler (the worker, SET LOCAL ROLE in withCrawler()) may
-- read or write; scm_app (web and api) gets nothing. crawl_item_events is append-only:
-- scm_crawler may read and insert, never update or delete. RLS is enabled and forced with a
-- policy for scm_crawler only, so the table owner goes through it too.

-- 0001 set default privileges for scm_app on every new table; take them back here.
REVOKE ALL ON crawl_source_items, crawl_item_events FROM scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON crawl_source_items TO scm_crawler;
--> statement-breakpoint
GRANT SELECT, INSERT ON crawl_item_events TO scm_crawler;
--> statement-breakpoint
ALTER TABLE crawl_source_items ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE crawl_source_items FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE crawl_item_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE crawl_item_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY crawl_source_items_crawler ON crawl_source_items TO scm_crawler USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY crawl_item_events_crawler ON crawl_item_events TO scm_crawler USING (true) WITH CHECK (true);
