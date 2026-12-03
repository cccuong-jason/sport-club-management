-- Domain events and notification delivery: access rules (ADR 0029).
--
-- Roles:
--   scm_app           producers inside club transactions (insert events whose audience includes
--                     the current club), user-owned preferences and push subscriptions,
--                     club-owned venue follows. No access to deliveries, attempts, reminders.
--   scm_venue_writer  inserts venue events (venue truth recompute).
--   scm_notifier      the notification worker: reads the outbox, writes notifications for any
--                     club, owns deliveries, attempts, reminders and rate windows. The worker
--                     login role must be granted scm_notifier; the web role must not.
-- Grants are the first wall; RLS (enabled and forced, explicit per-role policies) is the second.

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'scm_notifier') THEN
    CREATE ROLE scm_notifier NOLOGIN;
  END IF;
END $$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO scm_notifier;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_club_id(), app_user_id() TO scm_notifier;
--> statement-breakpoint
-- 0001 gives scm_app full DML on every new table by default; take it back here.
REVOKE ALL ON domain_events, outbox_pending, notification_preferences, notification_settings, push_subscriptions, venue_follows, notification_deliveries, notification_delivery_attempts, scheduled_reminders, notification_rate_windows FROM scm_app;
--> statement-breakpoint

-- Outbox -------------------------------------------------------------------------------------
-- Every new event is queued for each consumer by a trigger, in the producer's transaction.
-- The trigger runs as the producer, which may INSERT into outbox_pending but never read it.
CREATE OR REPLACE FUNCTION outbox_enqueue() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO outbox_pending (consumer, event_id, available_at) VALUES ('notifications', NEW.id, now());
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER domain_events_enqueue AFTER INSERT ON domain_events
  FOR EACH ROW EXECUTE FUNCTION outbox_enqueue();
--> statement-breakpoint
GRANT INSERT ON domain_events, outbox_pending TO scm_app, scm_venue_writer;
--> statement-breakpoint
GRANT SELECT, INSERT ON domain_events TO scm_notifier;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON outbox_pending TO scm_notifier;
--> statement-breakpoint
ALTER TABLE domain_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE domain_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE outbox_pending ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE outbox_pending FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- A club may only publish events about itself (its club is in the audience).
CREATE POLICY domain_events_app_insert ON domain_events FOR INSERT TO scm_app
  WITH CHECK (app_club_id() IS NOT NULL AND app_club_id() = ANY (audience_club_ids));
--> statement-breakpoint
CREATE POLICY domain_events_venue_insert ON domain_events FOR INSERT TO scm_venue_writer
  WITH CHECK (subject_type = 'venue' AND audience_club_ids = '{}'::uuid[]);
--> statement-breakpoint
CREATE POLICY domain_events_notifier_read ON domain_events FOR SELECT TO scm_notifier USING (true);
--> statement-breakpoint
CREATE POLICY domain_events_notifier_insert ON domain_events FOR INSERT TO scm_notifier WITH CHECK (true);
--> statement-breakpoint
-- Producers only ever add work (through the trigger); a stray row only replays an existing event.
CREATE POLICY outbox_pending_producer_insert ON outbox_pending FOR INSERT TO scm_app, scm_venue_writer
  WITH CHECK (consumer = 'notifications');
--> statement-breakpoint
CREATE POLICY outbox_pending_notifier ON outbox_pending FOR ALL TO scm_notifier USING (true) WITH CHECK (true);
--> statement-breakpoint

-- Notifications (existing club-owned table): the worker writes them for any club ------------
GRANT SELECT, INSERT ON notifications TO scm_notifier;
--> statement-breakpoint
CREATE POLICY notifications_notifier_read ON notifications FOR SELECT TO scm_notifier USING (true);
--> statement-breakpoint
CREATE POLICY notifications_notifier_insert ON notifications FOR INSERT TO scm_notifier WITH CHECK (true);
--> statement-breakpoint
-- Recipients: who is an active member with which role, and how to reach them.
GRANT SELECT ON club_members TO scm_notifier;
--> statement-breakpoint
CREATE POLICY club_members_notifier_read ON club_members FOR SELECT TO scm_notifier USING (true);
--> statement-breakpoint
GRANT SELECT (id, email, phone_number) ON users TO scm_notifier;
--> statement-breakpoint
-- Club names for messages ("match accepted by <club>").
GRANT SELECT (id, name) ON clubs TO scm_notifier;
--> statement-breakpoint
CREATE POLICY clubs_notifier_read ON clubs FOR SELECT TO scm_notifier USING (true);
--> statement-breakpoint

-- User-owned: preferences, settings, push subscriptions ---------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON notification_preferences, notification_settings TO scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON push_subscriptions TO scm_app;
--> statement-breakpoint
GRANT SELECT ON notification_preferences, notification_settings TO scm_notifier;
--> statement-breakpoint
GRANT SELECT, UPDATE, DELETE ON push_subscriptions TO scm_notifier;
--> statement-breakpoint
ALTER TABLE notification_preferences ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE notification_preferences FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE notification_settings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE notification_settings FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE push_subscriptions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY notification_preferences_owner ON notification_preferences FOR ALL TO scm_app
  USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());
--> statement-breakpoint
CREATE POLICY notification_settings_owner ON notification_settings FOR ALL TO scm_app
  USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());
--> statement-breakpoint
CREATE POLICY push_subscriptions_owner ON push_subscriptions FOR ALL TO scm_app
  USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());
--> statement-breakpoint
CREATE POLICY notification_preferences_notifier ON notification_preferences FOR SELECT TO scm_notifier USING (true);
--> statement-breakpoint
CREATE POLICY notification_settings_notifier ON notification_settings FOR SELECT TO scm_notifier USING (true);
--> statement-breakpoint
CREATE POLICY push_subscriptions_notifier ON push_subscriptions FOR ALL TO scm_notifier USING (true) WITH CHECK (true);
--> statement-breakpoint

-- Club-owned: venue follows ------------------------------------------------------------------
GRANT SELECT, INSERT, DELETE ON venue_follows TO scm_app;
--> statement-breakpoint
GRANT SELECT ON venue_follows TO scm_notifier;
--> statement-breakpoint
ALTER TABLE venue_follows ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_follows FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY venue_follows_tenant ON venue_follows FOR ALL TO scm_app
  USING (club_id = app_club_id()) WITH CHECK (club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY venue_follows_notifier ON venue_follows FOR SELECT TO scm_notifier USING (true);
--> statement-breakpoint

-- Worker-owned --------------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON notification_deliveries, scheduled_reminders TO scm_notifier;
--> statement-breakpoint
-- Attempts are history: insert and read, never change.
GRANT SELECT, INSERT ON notification_delivery_attempts TO scm_notifier;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON notification_rate_windows TO scm_notifier;
--> statement-breakpoint
ALTER TABLE notification_deliveries ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE notification_deliveries FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE notification_delivery_attempts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE notification_delivery_attempts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE scheduled_reminders ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE scheduled_reminders FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE notification_rate_windows ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE notification_rate_windows FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY notification_deliveries_notifier ON notification_deliveries FOR ALL TO scm_notifier USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY notification_delivery_attempts_notifier_read ON notification_delivery_attempts FOR SELECT TO scm_notifier USING (true);
--> statement-breakpoint
CREATE POLICY notification_delivery_attempts_notifier_insert ON notification_delivery_attempts FOR INSERT TO scm_notifier WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY scheduled_reminders_notifier ON scheduled_reminders FOR ALL TO scm_notifier USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY notification_rate_windows_notifier ON notification_rate_windows FOR ALL TO scm_notifier USING (true) WITH CHECK (true);
