-- Push to the mobile app (ADR 0082): access rules, like push_subscriptions (0020).
--
-- scm_app           a person's own devices. A phone that changes hands keeps its token, so the one who
--                   presents a token (app.device_token) may also take over the row that has it.
-- scm_notifier      reads the devices to send to, notes a success, deletes what is gone or unused.
-- scm_player_stats  the data export: when which kind of phone was registered, never the token.
CREATE OR REPLACE FUNCTION app_device_token() RETURNS text LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('app.device_token', true), '') $$;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_device_token() TO scm_app;
--> statement-breakpoint
-- 0001 gives scm_app full DML on every new table by default; say it here.
REVOKE ALL ON mobile_devices FROM scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON mobile_devices TO scm_app;
--> statement-breakpoint
GRANT SELECT, DELETE ON mobile_devices TO scm_notifier;
--> statement-breakpoint
GRANT UPDATE (last_success_at) ON mobile_devices TO scm_notifier;
--> statement-breakpoint
GRANT SELECT (user_id, platform, locale, created_at, last_seen_at) ON mobile_devices TO scm_player_stats;
--> statement-breakpoint
ALTER TABLE mobile_devices ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE mobile_devices FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY mobile_devices_owner ON mobile_devices FOR ALL TO scm_app
  USING (user_id = app_user_id() OR token = app_device_token())
  WITH CHECK (user_id = app_user_id());
--> statement-breakpoint
CREATE POLICY mobile_devices_notifier ON mobile_devices FOR ALL TO scm_notifier USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY mobile_devices_stats_read ON mobile_devices FOR SELECT TO scm_player_stats USING (true);
