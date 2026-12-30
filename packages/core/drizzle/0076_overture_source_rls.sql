-- Overture Places (ADR 0073).
--   scm_app   a venue page credits and counts only sources that may add to it: it reads which
--             kinds of source are on probation (kind and trust only, no settings, no switches).
GRANT SELECT (candidate_source, trust) ON crawl_sources TO scm_app;
--> statement-breakpoint
CREATE POLICY crawl_sources_app_read ON crawl_sources FOR SELECT TO scm_app USING (true);
