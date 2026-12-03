-- Remote venue verification access rules (ADR 0026). Like the venue truth tables (0006),
-- these are global (no club_id) and internal: only scm_venue_writer (API and worker, acting
-- for a service, an operator or an authenticated user) may touch them. scm_app (the web
-- app's public role) gets nothing: claims and reports carry user ids.
--   verification_events and verification_evidence are append-only: SELECT and INSERT.
-- scm_venue_writer may read users' id, name and account age (column grant): report
-- weighting needs the account age, claim review the claimant's display name. Nothing else.
REVOKE ALL ON venue_inquiries, venue_claims, venue_reports, reporter_reliability, verification_events, verification_evidence FROM scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON venue_inquiries, venue_claims, venue_reports, reporter_reliability TO scm_venue_writer;
--> statement-breakpoint
GRANT SELECT, INSERT ON verification_events, verification_evidence TO scm_venue_writer;
--> statement-breakpoint
GRANT SELECT (id, name, created_at) ON users TO scm_venue_writer;
--> statement-breakpoint
ALTER TABLE venue_inquiries ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_inquiries FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_claims ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_claims FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_reports ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_reports FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE reporter_reliability ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE reporter_reliability FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE verification_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE verification_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE verification_evidence ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE verification_evidence FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY venue_inquiries_writer ON venue_inquiries FOR ALL TO scm_venue_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY venue_claims_writer ON venue_claims FOR ALL TO scm_venue_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY venue_reports_writer ON venue_reports FOR ALL TO scm_venue_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY reporter_reliability_writer ON reporter_reliability FOR ALL TO scm_venue_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
-- Append-only: read and insert policies only. No UPDATE or DELETE policy exists.
CREATE POLICY verification_events_writer_read ON verification_events FOR SELECT TO scm_venue_writer USING (true);
--> statement-breakpoint
CREATE POLICY verification_events_writer_insert ON verification_events FOR INSERT TO scm_venue_writer WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY verification_evidence_writer_read ON verification_evidence FOR SELECT TO scm_venue_writer USING (true);
--> statement-breakpoint
CREATE POLICY verification_evidence_writer_insert ON verification_evidence FOR INSERT TO scm_venue_writer WITH CHECK (true);
