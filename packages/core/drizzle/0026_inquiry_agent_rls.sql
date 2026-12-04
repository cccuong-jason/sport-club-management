-- Inquiry agent access rules (ADR 0032). Like the venue verification tables (0018), these are
-- global (no club_id) and internal: only scm_venue_writer (API and worker, acting for the
-- service or the operator) may touch them. scm_app (the web app's public role) gets nothing:
-- the transcript holds message text.
--   agent_transcript, agent_fact_evidence and venue_contact_optouts are append-only: SELECT and
--   INSERT. An opt-out can therefore never be undone by the application (permanent).
-- The transport settings row is seeded here: the agent starts in draft_only mode.
REVOKE ALL ON agent_settings, agent_contacts, agent_conversations, agent_outbox, agent_transcript, agent_fact_evidence, venue_contact_optouts FROM scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON agent_settings, agent_contacts, agent_conversations, agent_outbox TO scm_venue_writer;
--> statement-breakpoint
GRANT SELECT, INSERT ON agent_transcript, agent_fact_evidence, venue_contact_optouts TO scm_venue_writer;
--> statement-breakpoint
ALTER TABLE agent_settings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE agent_settings FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE agent_contacts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE agent_contacts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE agent_conversations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE agent_conversations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE agent_outbox ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE agent_outbox FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE agent_transcript ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE agent_transcript FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE agent_fact_evidence ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE agent_fact_evidence FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_contact_optouts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_contact_optouts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY agent_settings_writer ON agent_settings FOR ALL TO scm_venue_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY agent_contacts_writer ON agent_contacts FOR ALL TO scm_venue_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY agent_conversations_writer ON agent_conversations FOR ALL TO scm_venue_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY agent_outbox_writer ON agent_outbox FOR ALL TO scm_venue_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
-- Append-only: read and insert policies only. No UPDATE or DELETE policy exists.
CREATE POLICY agent_transcript_writer_read ON agent_transcript FOR SELECT TO scm_venue_writer USING (true);
--> statement-breakpoint
CREATE POLICY agent_transcript_writer_insert ON agent_transcript FOR INSERT TO scm_venue_writer WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY agent_fact_evidence_writer_read ON agent_fact_evidence FOR SELECT TO scm_venue_writer USING (true);
--> statement-breakpoint
CREATE POLICY agent_fact_evidence_writer_insert ON agent_fact_evidence FOR INSERT TO scm_venue_writer WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY venue_contact_optouts_writer_read ON venue_contact_optouts FOR SELECT TO scm_venue_writer USING (true);
--> statement-breakpoint
CREATE POLICY venue_contact_optouts_writer_insert ON venue_contact_optouts FOR INSERT TO scm_venue_writer WITH CHECK (true);
--> statement-breakpoint
INSERT INTO agent_settings (transport, mode) VALUES ('zalo_personal', 'draft_only') ON CONFLICT (transport) DO NOTHING;
