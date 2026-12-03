-- Discovery access rules (ADR 0027).
--
-- Read models venue_search / venue_search_prices are global like venues (ADR 0015):
--   scm_app           SELECT only (public search).
--   scm_venue_writer  full DML (refreshVenueSearch rebuilds rows).
--
-- Club-owned inputs:
--   club_discovery_profiles  the owning club reads and writes its row; any club (and an
--                            anonymous reader) may read discoverable rows. Repositories
--                            only ever return distances to other clubs' home locations.
--   club_blocks              the blocking club reads and writes its rows; the blocked club
--                            may read rows that name it, so its own searches can exclude
--                            the blocker. The API never lists inbound blocks.

-- 0001 gives scm_app full DML on every new table by default; narrow it for the read models.
REVOKE ALL ON venue_search, venue_search_prices FROM scm_app;
--> statement-breakpoint
GRANT SELECT ON venue_search, venue_search_prices TO scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON venue_search, venue_search_prices TO scm_venue_writer;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON club_discovery_profiles, club_blocks TO scm_app;
--> statement-breakpoint
ALTER TABLE venue_search ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_search FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_search_prices ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_search_prices FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE club_discovery_profiles ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE club_discovery_profiles FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE club_blocks ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE club_blocks FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY venue_search_public_read ON venue_search FOR SELECT TO scm_app USING (true);
--> statement-breakpoint
CREATE POLICY venue_search_prices_public_read ON venue_search_prices FOR SELECT TO scm_app USING (true);
--> statement-breakpoint
CREATE POLICY venue_search_writer ON venue_search FOR ALL TO scm_venue_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY venue_search_prices_writer ON venue_search_prices FOR ALL TO scm_venue_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY club_discovery_profiles_tenant ON club_discovery_profiles FOR ALL TO scm_app
  USING (club_id = app_club_id())
  WITH CHECK (club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY club_discovery_profiles_discoverable_read ON club_discovery_profiles FOR SELECT TO scm_app
  USING (discoverable);
--> statement-breakpoint
CREATE POLICY club_blocks_tenant ON club_blocks FOR ALL TO scm_app
  USING (club_id = app_club_id())
  WITH CHECK (club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY club_blocks_blocked_read ON club_blocks FOR SELECT TO scm_app
  USING (blocked_club_id = app_club_id());
--> statement-breakpoint
-- Open-match discovery near a point: open public posts with a known pitch location,
-- indexed by that location. The expression must match the one in the discovery query.
-- Production note: on a large live table build it with CREATE INDEX CONCURRENTLY outside
-- the migration transaction instead.
CREATE INDEX IF NOT EXISTS match_posts_discovery_geo ON match_posts
  USING gist ((ST_SetSRID(ST_MakePoint(venue_lng, venue_lat), 4326)::geography))
  WHERE status = 'open' AND visibility = 'public' AND venue_lat IS NOT NULL;
