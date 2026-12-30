-- Strengths, designs and the look of a player card (ADR 0074): access rules.
--
-- scm_app           a rater writes and reads their own choices while they can be changed; an owner reads
--                   their own numbers and progress and keeps their own look; a reader with the slug of
--                   a public card reads its numbers and its look. Nobody reads who chose what.
-- scm_player_stats  counts choices in batches, keeps the projections, hides a reported picture, and
--                   exports and erases (filtered by the person in every query).
-- 0001 gives scm_app full DML on every new table by default; take it back and grant per table.
REVOKE ALL ON player_strength_picks, player_strengths, player_strength_residuals, player_design_progress, player_card_looks, player_photo_reports, player_photo_deletions FROM scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON player_strength_picks TO scm_app;
--> statement-breakpoint
GRANT SELECT ON player_strengths, player_design_progress TO scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON player_card_looks TO scm_app;
--> statement-breakpoint
GRANT INSERT ON player_photo_deletions TO scm_app;
--> statement-breakpoint
GRANT SELECT, UPDATE, DELETE ON player_strength_picks TO scm_player_stats;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON player_strengths, player_strength_residuals, player_design_progress TO scm_player_stats;
--> statement-breakpoint
GRANT SELECT, UPDATE, DELETE ON player_card_looks TO scm_player_stats;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON player_photo_reports TO scm_player_stats;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON player_photo_deletions TO scm_player_stats;
--> statement-breakpoint
ALTER TABLE player_strength_picks ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_strength_picks FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_strengths ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_strengths FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_strength_residuals ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_strength_residuals FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_design_progress ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_design_progress FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_card_looks ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_card_looks FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_photo_reports ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_photo_reports FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_photo_deletions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_photo_deletions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY player_strength_picks_rater_read ON player_strength_picks FOR SELECT TO scm_app
  USING (rater_user_id = app_user_id());
--> statement-breakpoint
CREATE POLICY player_strength_picks_rater_insert ON player_strength_picks FOR INSERT TO scm_app
  WITH CHECK (rater_user_id = app_user_id() AND revealed_at IS NULL);
--> statement-breakpoint
-- What a batch has counted can no longer be changed or taken back.
CREATE POLICY player_strength_picks_rater_update ON player_strength_picks FOR UPDATE TO scm_app
  USING (rater_user_id = app_user_id() AND revealed_at IS NULL)
  WITH CHECK (rater_user_id = app_user_id() AND revealed_at IS NULL);
--> statement-breakpoint
CREATE POLICY player_strength_picks_rater_delete ON player_strength_picks FOR DELETE TO scm_app
  USING (rater_user_id = app_user_id() AND revealed_at IS NULL);
--> statement-breakpoint
CREATE POLICY player_strength_picks_stats ON player_strength_picks TO scm_player_stats USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY player_strengths_read ON player_strengths FOR SELECT TO scm_app
  USING (user_id = app_user_id() OR EXISTS (
    SELECT 1 FROM player_profiles p
    WHERE p.user_id = player_strengths.user_id
      AND p.visibility = 'public' AND p.share_slug = app_card_slug()));
--> statement-breakpoint
CREATE POLICY player_strengths_stats ON player_strengths TO scm_player_stats USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY player_strength_residuals_stats ON player_strength_residuals TO scm_player_stats USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY player_design_progress_owner ON player_design_progress FOR SELECT TO scm_app
  USING (user_id = app_user_id());
--> statement-breakpoint
CREATE POLICY player_design_progress_stats ON player_design_progress TO scm_player_stats USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY player_card_looks_owner ON player_card_looks FOR ALL TO scm_app
  USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());
--> statement-breakpoint
CREATE POLICY player_card_looks_public_card ON player_card_looks FOR SELECT TO scm_app
  USING (EXISTS (
    SELECT 1 FROM player_profiles p
    WHERE p.user_id = player_card_looks.user_id
      AND p.visibility = 'public' AND p.share_slug = app_card_slug()));
--> statement-breakpoint
CREATE POLICY player_card_looks_stats ON player_card_looks TO scm_player_stats USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY player_photo_reports_stats ON player_photo_reports TO scm_player_stats USING (true) WITH CHECK (true);
--> statement-breakpoint
-- A picture leaves with the change that lets go of it; only the stats role reads the list.
CREATE POLICY player_photo_deletions_insert ON player_photo_deletions FOR INSERT TO scm_app
  WITH CHECK (app_user_id() IS NOT NULL);
--> statement-breakpoint
CREATE POLICY player_photo_deletions_stats ON player_photo_deletions TO scm_player_stats USING (true) WITH CHECK (true);
--> statement-breakpoint
-- People of one game learn who of them has a card, as clubs do after a match (0040). Row security on
-- game_places keeps it to games the reader held a place in or organises.
CREATE POLICY player_directory_same_game ON player_directory FOR SELECT TO scm_app
  USING (EXISTS (SELECT 1 FROM game_places g WHERE g.user_id = player_directory.user_id));
--> statement-breakpoint
-- The export names the people somebody chose strengths for, as they were called in the game.
GRANT SELECT (display_name) ON game_places TO scm_player_stats;
