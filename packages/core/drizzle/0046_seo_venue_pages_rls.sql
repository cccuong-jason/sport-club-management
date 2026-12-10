-- SEO page data (ADR 0043).
--   venue_slugs   append-only slug history, written by the trigger below as the role that
--                 changes venues (scm_venue_writer): SELECT and INSERT, never UPDATE/DELETE.
--   venue_pages   projection written by recompute and seo_pages_refresh (scm_venue_writer);
--                 rows of merged venues are deleted.
--   seo_areas     projection rebuilt by seo_pages_refresh (scm_venue_writer).
--   scm_app       reads all three for public pages (venue data is public, ADR 0015).
-- The outbox trigger now routes per consumer: notifications for notifiable codes,
-- seo_revalidate for venue.page_changed and venue.merged (SILENT_EVENT_CODES in the contract).

-- 0001 gives scm_app full DML on every new table by default; take it back here.
REVOKE ALL ON venue_slugs, venue_pages, seo_areas FROM scm_app;
--> statement-breakpoint
GRANT SELECT ON venue_slugs, venue_pages, seo_areas TO scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON venue_slugs TO scm_venue_writer;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON venue_pages, seo_areas TO scm_venue_writer;
--> statement-breakpoint
ALTER TABLE venue_slugs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_slugs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_pages ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_pages FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE seo_areas ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE seo_areas FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY venue_slugs_public_read ON venue_slugs FOR SELECT TO scm_app USING (true);
--> statement-breakpoint
CREATE POLICY venue_slugs_writer_read ON venue_slugs FOR SELECT TO scm_venue_writer USING (true);
--> statement-breakpoint
CREATE POLICY venue_slugs_writer_insert ON venue_slugs FOR INSERT TO scm_venue_writer WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY venue_pages_public_read ON venue_pages FOR SELECT TO scm_app USING (true);
--> statement-breakpoint
CREATE POLICY venue_pages_writer ON venue_pages FOR ALL TO scm_venue_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY seo_areas_public_read ON seo_areas FOR SELECT TO scm_app USING (true);
--> statement-breakpoint
CREATE POLICY seo_areas_writer ON seo_areas FOR ALL TO scm_venue_writer USING (true) WITH CHECK (true);
--> statement-breakpoint

-- Slug history ----------------------------------------------------------------------------
-- Existing slugs first, then the trigger that keeps the history complete. A slug that belongs
-- to another venue (current or former) is refused with unique_violation, so allocation can
-- try the next candidate inside a savepoint. A venue may take back one of its own slugs.
INSERT INTO venue_slugs (slug, venue_id, reason, created_at)
  SELECT slug, id, 'backfill', created_at FROM venues
  ON CONFLICT (slug) DO NOTHING;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION venues_slug_history() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  holder uuid;
BEGIN
  SELECT venue_id INTO holder FROM venue_slugs WHERE slug = NEW.slug;
  IF holder IS NULL THEN
    INSERT INTO venue_slugs (slug, venue_id, reason, created_at)
      VALUES (NEW.slug, NEW.id, CASE WHEN TG_OP = 'INSERT' THEN 'created' ELSE 'renamed' END, now());
  ELSIF holder <> NEW.id THEN
    RAISE EXCEPTION 'venue slug % belongs to another venue', NEW.slug
      USING ERRCODE = 'unique_violation', CONSTRAINT = 'venue_slugs_pkey';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER venues_slug_history AFTER INSERT OR UPDATE OF slug ON venues
  FOR EACH ROW EXECUTE FUNCTION venues_slug_history();
--> statement-breakpoint

-- Outbox routing --------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION outbox_enqueue() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.code IN ('venue.page_changed', 'venue.merged') THEN
    INSERT INTO outbox_pending (consumer, event_id, available_at) VALUES ('seo_revalidate', NEW.id, now());
  ELSE
    INSERT INTO outbox_pending (consumer, event_id, available_at) VALUES ('notifications', NEW.id, now());
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
DROP POLICY outbox_pending_producer_insert ON outbox_pending;
--> statement-breakpoint
CREATE POLICY outbox_pending_producer_insert ON outbox_pending FOR INSERT TO scm_app, scm_venue_writer
  WITH CHECK (consumer = 'notifications' OR (consumer = 'seo_revalidate' AND current_user = 'scm_venue_writer'));
