-- Source independence and probation (ADR 0048).
--   scm_venue_writer   the nightly recompute rebuilds source_site_links (DELETE, INSERT) and
--                      every recompute reads it and which registry sources are on probation
--                      (crawl_sources.trust, next to the id and kind it already reads).
--   scm_ops_reader     operator reads of the links.
--   scm_app            nothing: links are operator data.
-- observations.origin and venues.publishable are new columns of tables whose grants are
-- unchanged (the writer has table-level INSERT/UPDATE, public reads table-level SELECT).

REVOKE ALL ON source_site_links FROM scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON source_site_links TO scm_venue_writer;
--> statement-breakpoint
GRANT SELECT ON source_site_links TO scm_ops_reader;
--> statement-breakpoint
GRANT SELECT (trust) ON crawl_sources TO scm_venue_writer;
--> statement-breakpoint
ALTER TABLE source_site_links ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE source_site_links FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY source_site_links_writer_read ON source_site_links FOR SELECT TO scm_venue_writer USING (true);
--> statement-breakpoint
CREATE POLICY source_site_links_writer_insert ON source_site_links FOR INSERT TO scm_venue_writer WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY source_site_links_writer_delete ON source_site_links FOR DELETE TO scm_venue_writer USING (true);
--> statement-breakpoint
CREATE POLICY source_site_links_ops_read ON source_site_links FOR SELECT TO scm_ops_reader USING (true);
