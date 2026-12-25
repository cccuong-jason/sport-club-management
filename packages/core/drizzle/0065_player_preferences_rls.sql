-- What a player said suits them (ADR 0064): their own row only. New table, so the running version
-- is not touched.
-- 0001 gives scm_app full DML on every new table by default; take it back here.
REVOKE ALL ON player_preferences FROM scm_app;
--> statement-breakpoint
-- No DELETE: the row goes with the account (ON DELETE CASCADE).
GRANT SELECT, INSERT, UPDATE ON player_preferences TO scm_app;
--> statement-breakpoint
-- The player's data export runs as scm_player_stats and reads by the caller's own id (ADR 0039).
GRANT SELECT ON player_preferences TO scm_player_stats;
--> statement-breakpoint
ALTER TABLE player_preferences ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_preferences FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY player_preferences_owner ON player_preferences FOR ALL TO scm_app
  USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());
--> statement-breakpoint
CREATE POLICY player_preferences_export ON player_preferences FOR SELECT TO scm_player_stats
  USING (true);
