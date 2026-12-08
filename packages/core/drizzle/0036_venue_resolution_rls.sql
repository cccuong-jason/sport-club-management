-- Venue entity resolution and geocoding (ADR 0037). Internal venue tables, written by the
-- dedupe and geocode jobs and by operators, all as scm_venue_writer. The public role
-- scm_app gets nothing: pairs, labels and the merge log are operator data, and the
-- geocode cache holds provider answers we may not redistribute in bulk (ODbL).
--   venue_merge_events, venue_match_labels  append-only: SELECT and INSERT, no UPDATE/DELETE.
--   geocode_cache                           permanent (Nominatim usage policy): SELECT, INSERT.
--   venue_match_pairs, venue_geocodes       state: SELECT, INSERT, UPDATE, no DELETE.
-- venues.merged_into_id is a column of a table scm_app already reads (public projection).

-- 0001 gives scm_app full DML on every new table by default; take it back here.
REVOKE ALL ON venue_match_pairs, venue_merge_events, venue_match_labels, geocode_cache, venue_geocodes FROM scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON venue_match_pairs, venue_geocodes TO scm_venue_writer;
--> statement-breakpoint
GRANT SELECT, INSERT ON venue_merge_events, venue_match_labels, geocode_cache TO scm_venue_writer;
--> statement-breakpoint
ALTER TABLE venue_match_pairs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_match_pairs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_merge_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_merge_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_match_labels ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_match_labels FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE geocode_cache ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE geocode_cache FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_geocodes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_geocodes FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY venue_match_pairs_writer ON venue_match_pairs FOR ALL TO scm_venue_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY venue_geocodes_writer ON venue_geocodes FOR ALL TO scm_venue_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
-- Append-only and permanent tables: read and insert policies only.
CREATE POLICY venue_merge_events_writer_read ON venue_merge_events FOR SELECT TO scm_venue_writer USING (true);
--> statement-breakpoint
CREATE POLICY venue_merge_events_writer_insert ON venue_merge_events FOR INSERT TO scm_venue_writer WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY venue_match_labels_writer_read ON venue_match_labels FOR SELECT TO scm_venue_writer USING (true);
--> statement-breakpoint
CREATE POLICY venue_match_labels_writer_insert ON venue_match_labels FOR INSERT TO scm_venue_writer WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY geocode_cache_writer_read ON geocode_cache FOR SELECT TO scm_venue_writer USING (true);
--> statement-breakpoint
CREATE POLICY geocode_cache_writer_insert ON geocode_cache FOR INSERT TO scm_venue_writer WITH CHECK (true);
