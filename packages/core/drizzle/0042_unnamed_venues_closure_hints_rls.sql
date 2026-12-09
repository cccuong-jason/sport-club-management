-- Unnamed venues and closure hints (ADR 0040).
--   venue_closure_decisions  append-only, written by the venue truth job as scm_venue_writer:
--                            SELECT and INSERT, no UPDATE/DELETE.
--   venue_closure_state      projection of the log: SELECT, INSERT, UPDATE, no DELETE.
--   scm_ops_reader           reads the trail (operator reports).
-- The closure rule reads, as scm_venue_writer and read-only:
--   crawl_change_events      the status hints (closure_hint, opening_hint);
--   crawl_item_events        not_seen events of dataset sources, crawl_source_items for whether
--                            the item is still not seen, crawl_sources for the candidate source kind;
--   match_posts, match_results  confirmed played matches at the venue: the columns it needs
--                            only (no club, people, money or scores).
-- venues.name_source / name_label and venue_sources.name_label are columns of tables scm_app
-- already reads (public projections: a generated label is public like the name).

-- 0001 gives scm_app full DML on every new table by default; take it back here.
REVOKE ALL ON venue_closure_decisions, venue_closure_state FROM scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON venue_closure_decisions TO scm_venue_writer;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON venue_closure_state TO scm_venue_writer;
--> statement-breakpoint
GRANT SELECT ON venue_closure_decisions, venue_closure_state TO scm_ops_reader;
--> statement-breakpoint
GRANT SELECT ON crawl_change_events, crawl_item_events, crawl_source_items TO scm_venue_writer;
--> statement-breakpoint
GRANT SELECT (id, candidate_source) ON crawl_sources TO scm_venue_writer;
--> statement-breakpoint
GRANT SELECT (id, venue_id, ends_at) ON match_posts TO scm_venue_writer;
--> statement-breakpoint
GRANT SELECT (match_id, outcome, confirmed_at) ON match_results TO scm_venue_writer;
--> statement-breakpoint
ALTER TABLE venue_closure_decisions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_closure_decisions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_closure_state ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_closure_state FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY venue_closure_decisions_writer_read ON venue_closure_decisions FOR SELECT TO scm_venue_writer USING (true);
--> statement-breakpoint
CREATE POLICY venue_closure_decisions_writer_insert ON venue_closure_decisions FOR INSERT TO scm_venue_writer WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY venue_closure_decisions_ops_read ON venue_closure_decisions FOR SELECT TO scm_ops_reader USING (true);
--> statement-breakpoint
CREATE POLICY venue_closure_state_writer_read ON venue_closure_state FOR SELECT TO scm_venue_writer USING (true);
--> statement-breakpoint
CREATE POLICY venue_closure_state_writer_insert ON venue_closure_state FOR INSERT TO scm_venue_writer WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY venue_closure_state_writer_update ON venue_closure_state FOR UPDATE TO scm_venue_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY venue_closure_state_ops_read ON venue_closure_state FOR SELECT TO scm_ops_reader USING (true);
--> statement-breakpoint
-- Read-only policies on the inputs of the closure rule.
CREATE POLICY crawl_change_events_venue_writer_read ON crawl_change_events FOR SELECT TO scm_venue_writer USING (true);
--> statement-breakpoint
CREATE POLICY crawl_item_events_venue_writer_read ON crawl_item_events FOR SELECT TO scm_venue_writer USING (true);
--> statement-breakpoint
CREATE POLICY crawl_source_items_venue_writer_read ON crawl_source_items FOR SELECT TO scm_venue_writer USING (true);
--> statement-breakpoint
CREATE POLICY crawl_sources_venue_writer_read ON crawl_sources FOR SELECT TO scm_venue_writer USING (true);
--> statement-breakpoint
CREATE POLICY match_posts_venue_writer_read ON match_posts FOR SELECT TO scm_venue_writer USING (true);
--> statement-breakpoint
CREATE POLICY match_results_venue_writer_read ON match_results FOR SELECT TO scm_venue_writer USING (true);
