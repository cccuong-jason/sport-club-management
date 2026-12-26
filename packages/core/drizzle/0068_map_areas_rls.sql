-- Areas of the map (ADR 0067). New table, so the running version is not touched.
--   scm_app           reads it: public data, like venues.
--   scm_venue_writer  replaces it (area_outlines_refresh).
-- 0001 gives scm_app full DML on every new table by default; take it back here.
REVOKE ALL ON map_areas FROM scm_app;
--> statement-breakpoint
GRANT SELECT ON map_areas TO scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON map_areas TO scm_venue_writer;
--> statement-breakpoint
ALTER TABLE map_areas ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE map_areas FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY map_areas_public_read ON map_areas FOR SELECT TO scm_app USING (true);
--> statement-breakpoint
CREATE POLICY map_areas_writer ON map_areas FOR ALL TO scm_venue_writer USING (true) WITH CHECK (true);
