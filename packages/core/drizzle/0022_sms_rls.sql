-- SMS (ADR 0030): access rules. Not club-owned; grants are the first wall, forced RLS with
-- explicit per-role policies the second.
--   scm_notifier       critical notification SMS: records messages, takes budget units.
--   scm_venue_writer   owner-claim codes: records messages, takes budget units.
--   scm_sms_reporter   the delivery report webhook (API): adds reports, moves a message's
--                      status. The API login role must be granted scm_sms_reporter.
-- Nobody may delete SMS rows or reports; messages never hold their text (a code is secret).

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'scm_sms_reporter') THEN
    CREATE ROLE scm_sms_reporter NOLOGIN;
  END IF;
END $$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO scm_sms_reporter;
--> statement-breakpoint
-- 0001 gives scm_app full DML on every new table by default; the web role gets none here.
REVOKE ALL ON sms_messages, sms_delivery_reports, sms_daily_usage FROM scm_app;
--> statement-breakpoint
GRANT INSERT ON sms_messages TO scm_notifier, scm_venue_writer;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON sms_daily_usage TO scm_notifier, scm_venue_writer;
--> statement-breakpoint
GRANT SELECT (id, provider, provider_message_id, status) ON sms_messages TO scm_sms_reporter;
--> statement-breakpoint
GRANT UPDATE (status, status_code, status_at) ON sms_messages TO scm_sms_reporter;
--> statement-breakpoint
GRANT SELECT, INSERT ON sms_delivery_reports TO scm_sms_reporter;
--> statement-breakpoint
ALTER TABLE sms_messages ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE sms_messages FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE sms_delivery_reports ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE sms_delivery_reports FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE sms_daily_usage ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE sms_daily_usage FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY sms_messages_senders_insert ON sms_messages FOR INSERT TO scm_notifier, scm_venue_writer
  WITH CHECK (status = 'accepted');
--> statement-breakpoint
CREATE POLICY sms_messages_reporter_read ON sms_messages FOR SELECT TO scm_sms_reporter USING (true);
--> statement-breakpoint
-- Reports only move an accepted message to a final state.
CREATE POLICY sms_messages_reporter_update ON sms_messages FOR UPDATE TO scm_sms_reporter
  USING (status = 'accepted') WITH CHECK (status IN ('delivered', 'failed'));
--> statement-breakpoint
CREATE POLICY sms_delivery_reports_reporter_read ON sms_delivery_reports FOR SELECT TO scm_sms_reporter USING (true);
--> statement-breakpoint
CREATE POLICY sms_delivery_reports_reporter_insert ON sms_delivery_reports FOR INSERT TO scm_sms_reporter WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY sms_daily_usage_senders ON sms_daily_usage FOR ALL TO scm_notifier, scm_venue_writer
  USING (true) WITH CHECK (used >= 0);
