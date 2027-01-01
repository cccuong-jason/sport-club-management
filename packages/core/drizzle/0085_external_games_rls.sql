-- Open games from other sites (ADR 0074). Public facts, apart from our own games. No new role.
--   scm_crawler   the worker only (web and API cannot switch to it): writes what it read.
--   scm_app       reads.
-- 0001 gives scm_app full DML on every new table by default; take it back here.
REVOKE ALL ON external_games FROM scm_app;
--> statement-breakpoint
GRANT SELECT ON external_games TO scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON external_games TO scm_crawler;
--> statement-breakpoint
ALTER TABLE external_games ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE external_games FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY external_games_public_read ON external_games FOR SELECT TO scm_app USING (true);
--> statement-breakpoint
CREATE POLICY external_games_crawler ON external_games FOR ALL TO scm_crawler USING (true) WITH CHECK (true);
