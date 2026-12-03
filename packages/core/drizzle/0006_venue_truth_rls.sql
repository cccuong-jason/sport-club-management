-- Venue truth access rules (ADR 0015). Venue data is global, not club-owned, so the
-- question is not "which club" but "who may write":
--   scm_app           public reads only: venues, venue_sources, venue_facts.
--                     No access to observations (evidence keys, reporter ids), the
--                     verification queue or resolution reviews.
--   scm_venue_writer  ingest, recompute, verification queue (service and operators).
--                     observations are append-only: SELECT and INSERT, no UPDATE/DELETE.
-- Grants are the first wall; RLS (enabled and forced, explicit per-role policies) is the
-- second, so a grant added by mistake still exposes nothing without a matching policy.
-- The API/worker login role must be granted scm_venue_writer; the web role must not.

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'scm_venue_writer') THEN
    CREATE ROLE scm_venue_writer NOLOGIN;
  END IF;
END $$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO scm_venue_writer;
--> statement-breakpoint
-- 0001 gives scm_app full DML on every new table by default; take it back here.
REVOKE ALL ON venues, venue_sources, observations, venue_facts, verification_tasks, resolution_reviews FROM scm_app;
--> statement-breakpoint
GRANT SELECT ON venues, venue_sources, venue_facts TO scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON venues, venue_sources, venue_facts, verification_tasks, resolution_reviews TO scm_venue_writer;
--> statement-breakpoint
GRANT SELECT, INSERT ON observations TO scm_venue_writer;
--> statement-breakpoint
ALTER TABLE venues ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venues FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_sources ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_sources FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_facts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_facts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE observations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE observations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE verification_tasks ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE verification_tasks FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE resolution_reviews ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE resolution_reviews FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY venues_public_read ON venues FOR SELECT TO scm_app USING (true);
--> statement-breakpoint
CREATE POLICY venue_sources_public_read ON venue_sources FOR SELECT TO scm_app USING (true);
--> statement-breakpoint
CREATE POLICY venue_facts_public_read ON venue_facts FOR SELECT TO scm_app USING (true);
--> statement-breakpoint
CREATE POLICY venues_writer ON venues FOR ALL TO scm_venue_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY venue_sources_writer ON venue_sources FOR ALL TO scm_venue_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY venue_facts_writer ON venue_facts FOR ALL TO scm_venue_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY verification_tasks_writer ON verification_tasks FOR ALL TO scm_venue_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY resolution_reviews_writer ON resolution_reviews FOR ALL TO scm_venue_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
-- Append-only: read and insert policies only. No UPDATE or DELETE policy exists.
CREATE POLICY observations_writer_read ON observations FOR SELECT TO scm_venue_writer USING (true);
--> statement-breakpoint
CREATE POLICY observations_writer_insert ON observations FOR INSERT TO scm_venue_writer WITH CHECK (true);
