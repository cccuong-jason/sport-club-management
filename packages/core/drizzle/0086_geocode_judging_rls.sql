-- Geocodes judged again (ADR 0098).
-- Which observation is in effect for the outcomes recorded so far: the venue's own pin from the
-- answer the outcome came from. NO FORCE lets the owner see the rows while it fills them in.
ALTER TABLE venue_geocodes NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE observations NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
UPDATE venue_geocodes g SET observation_id = (
  SELECT o.id FROM observations o
  WHERE o.venue_id = g.venue_id AND o.source::text = 'geocoder' AND o.field::text = 'location'
    AND o.evidence_hash = g.cache_key
  ORDER BY o.created_at DESC, o.id DESC LIMIT 1
) WHERE g.status = 'geocoded';
--> statement-breakpoint
ALTER TABLE observations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_geocodes FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- A withdrawn pin can leave a venue without a location fact. Facts are a projection of the
-- observations, which stay append-only.
GRANT DELETE ON venue_facts TO scm_venue_writer;
