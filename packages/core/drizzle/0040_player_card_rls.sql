-- Player card (ADR 0039): access rules. Grants are the first wall; RLS (enabled and forced,
-- explicit policies per role) is the second.
--
--   scm_app           (web and api) user-owned rows of the current user (app.user_id); a public
--                     card through its share slug (app.card_slug); rosters, entries and conduct
--                     reports as shared match rows (host or guest is app.club_id, ADR 0021);
--                     raw peer ratings of the rater only; the stats queue insert-only.
--   scm_player_stats  (api and worker) the projections, skill updates, export and erasure:
--                     reads confirmed match facts across clubs (only the columns it needs).

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'scm_player_stats') THEN
    CREATE ROLE scm_player_stats NOLOGIN;
  END IF;
END $$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO scm_player_stats;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app_card_slug() RETURNS text LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('app.card_slug', true), '') $$;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_card_slug() TO scm_app, scm_player_stats;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_club_id(), app_user_id() TO scm_player_stats;
--> statement-breakpoint
-- 0001 gives scm_app full DML on every new table by default; take it back and grant per table.
REVOKE ALL ON player_profiles, player_directory, player_consent_events, match_rosters, match_roster_entries, player_conduct_reports, player_ratings, player_rating_residuals, player_reputations, player_skill_ratings, player_skill_matches, player_attribute_stats, player_stats_queue FROM scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON player_profiles, player_directory TO scm_app;
--> statement-breakpoint
-- Proof of consent is append-only.
GRANT SELECT, INSERT ON player_consent_events TO scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON match_rosters, match_roster_entries TO scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON player_conduct_reports TO scm_app;
--> statement-breakpoint
-- A rating is replaced within its window, never deleted by the rater.
GRANT SELECT, INSERT, UPDATE ON player_ratings TO scm_app;
--> statement-breakpoint
GRANT SELECT ON player_reputations, player_skill_ratings, player_attribute_stats TO scm_app;
--> statement-breakpoint
GRANT INSERT ON player_stats_queue TO scm_app;
--> statement-breakpoint

-- scm_player_stats ------------------------------------------------------------------------------
GRANT SELECT, DELETE ON player_profiles, player_directory TO scm_player_stats;
--> statement-breakpoint
-- Erasure locks the profile row (SELECT ... FOR UPDATE needs an UPDATE privilege); nothing else.
GRANT UPDATE (updated_at) ON player_profiles TO scm_player_stats;
--> statement-breakpoint
GRANT SELECT, INSERT ON player_consent_events TO scm_player_stats;
--> statement-breakpoint
GRANT SELECT ON match_rosters TO scm_player_stats;
--> statement-breakpoint
-- Erasure keeps the club's record but takes the person out of it.
GRANT SELECT, UPDATE (user_id, display_name) ON match_roster_entries TO scm_player_stats;
--> statement-breakpoint
GRANT SELECT, UPDATE (reported_user_id) ON player_conduct_reports TO scm_player_stats;
--> statement-breakpoint
GRANT SELECT, DELETE ON player_ratings TO scm_player_stats;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON player_rating_residuals, player_reputations, player_skill_ratings, player_attribute_stats TO scm_player_stats;
--> statement-breakpoint
-- The skill log is append-only (rows go only when their match is deleted).
GRANT SELECT, INSERT ON player_skill_matches TO scm_player_stats;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON player_stats_queue TO scm_player_stats;
--> statement-breakpoint
-- The drain claims rows with SELECT ... FOR UPDATE SKIP LOCKED, which needs an UPDATE privilege.
GRANT UPDATE (kind) ON player_stats_queue TO scm_player_stats;
--> statement-breakpoint
-- Match facts, column by column: nothing about money, venues or bank accounts.
GRANT SELECT (id, club_id, guest_club_id, status, starts_at, ends_at, pitch_type) ON match_posts TO scm_player_stats;
--> statement-breakpoint
GRANT SELECT (match_id, outcome, confirmed_at, confirmed_by, host_score, guest_score) ON match_results TO scm_player_stats;
--> statement-breakpoint
GRANT SELECT (match_id, user_id, checked_in_at) ON checkins TO scm_player_stats;
--> statement-breakpoint
GRANT SELECT (id, created_at) ON users TO scm_player_stats;
--> statement-breakpoint

-- RLS ---------------------------------------------------------------------------------------------
ALTER TABLE player_profiles ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_profiles FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_directory ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_directory FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_consent_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_consent_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE match_rosters ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE match_rosters FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE match_roster_entries ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE match_roster_entries FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_conduct_reports ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_conduct_reports FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_ratings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_ratings FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_rating_residuals ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_rating_residuals FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_reputations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_reputations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_skill_ratings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_skill_ratings FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_skill_matches ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_skill_matches FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_attribute_stats ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_attribute_stats FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_stats_queue ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_stats_queue FORCE ROW LEVEL SECURITY;
--> statement-breakpoint

-- User-owned: the owner; a public card's profile through its slug.
CREATE POLICY player_profiles_owner ON player_profiles FOR ALL TO scm_app
  USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());
--> statement-breakpoint
CREATE POLICY player_profiles_public_card ON player_profiles FOR SELECT TO scm_app
  USING (visibility = 'public' AND share_slug = app_card_slug());
--> statement-breakpoint
CREATE POLICY player_directory_owner ON player_directory FOR ALL TO scm_app
  USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());
--> statement-breakpoint
-- Clubmates, and clubs whose matches the player was rostered in (RLS on the subqueries keeps
-- both to the current club).
CREATE POLICY player_directory_known ON player_directory FOR SELECT TO scm_app
  USING (
    EXISTS (SELECT 1 FROM club_members m
            WHERE m.user_id = player_directory.user_id AND m.club_id = app_club_id())
    OR EXISTS (SELECT 1 FROM match_roster_entries e WHERE e.user_id = player_directory.user_id));
--> statement-breakpoint
CREATE POLICY player_consent_events_owner ON player_consent_events FOR ALL TO scm_app
  USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());
--> statement-breakpoint

-- Shared match rows (ADR 0021): host or guest is the current club.
CREATE POLICY match_rosters_parties ON match_rosters FOR ALL TO scm_app
  USING (host_club_id = app_club_id() OR guest_club_id = app_club_id())
  WITH CHECK (host_club_id = app_club_id() OR guest_club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY match_roster_entries_parties ON match_roster_entries FOR ALL TO scm_app
  USING (host_club_id = app_club_id() OR guest_club_id = app_club_id())
  WITH CHECK (host_club_id = app_club_id() OR guest_club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY player_conduct_reports_parties ON player_conduct_reports FOR ALL TO scm_app
  USING (host_club_id = app_club_id() OR guest_club_id = app_club_id())
  WITH CHECK (host_club_id = app_club_id() OR guest_club_id = app_club_id());
--> statement-breakpoint

-- Raw peer ratings: the rater, in the club they rated from. Not the ratee, not the clubs.
CREATE POLICY player_ratings_rater ON player_ratings FOR ALL TO scm_app
  USING (rater_user_id = app_user_id() AND rater_club_id = app_club_id())
  WITH CHECK (rater_user_id = app_user_id() AND rater_club_id = app_club_id());
--> statement-breakpoint

-- Projections: the owner; a public card's reader sees reputation, and the band and attributes
-- only where the job marked them public.
CREATE POLICY player_reputations_read ON player_reputations FOR SELECT TO scm_app
  USING (user_id = app_user_id() OR EXISTS (
    SELECT 1 FROM player_profiles p
    WHERE p.user_id = player_reputations.user_id
      AND p.visibility = 'public' AND p.share_slug = app_card_slug()));
--> statement-breakpoint
CREATE POLICY player_skill_ratings_read ON player_skill_ratings FOR SELECT TO scm_app
  USING (user_id = app_user_id() OR (band_public AND EXISTS (
    SELECT 1 FROM player_profiles p
    WHERE p.user_id = player_skill_ratings.user_id
      AND p.visibility = 'public' AND p.share_slug = app_card_slug())));
--> statement-breakpoint
CREATE POLICY player_attribute_stats_read ON player_attribute_stats FOR SELECT TO scm_app
  USING (user_id = app_user_id() OR (public_strength AND EXISTS (
    SELECT 1 FROM player_profiles p
    WHERE p.user_id = player_attribute_stats.user_id
      AND p.visibility = 'public' AND p.share_slug = app_card_slug())));
--> statement-breakpoint
CREATE POLICY player_stats_queue_enqueue ON player_stats_queue FOR INSERT TO scm_app
  WITH CHECK (true);
--> statement-breakpoint

-- scm_player_stats: every row of its tables (grants limit what it may do with them).
CREATE POLICY player_profiles_stats ON player_profiles TO scm_player_stats USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY player_directory_stats ON player_directory TO scm_player_stats USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY player_consent_events_stats ON player_consent_events TO scm_player_stats USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY match_rosters_stats ON match_rosters TO scm_player_stats USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY match_roster_entries_stats ON match_roster_entries TO scm_player_stats USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY player_conduct_reports_stats ON player_conduct_reports TO scm_player_stats USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY player_ratings_stats ON player_ratings TO scm_player_stats USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY player_rating_residuals_stats ON player_rating_residuals TO scm_player_stats USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY player_reputations_stats ON player_reputations TO scm_player_stats USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY player_skill_ratings_stats ON player_skill_ratings TO scm_player_stats USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY player_skill_matches_stats ON player_skill_matches TO scm_player_stats USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY player_attribute_stats_stats ON player_attribute_stats TO scm_player_stats USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY player_stats_queue_stats ON player_stats_queue TO scm_player_stats USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY match_posts_player_stats ON match_posts FOR SELECT TO scm_player_stats USING (true);
--> statement-breakpoint
CREATE POLICY match_results_player_stats ON match_results FOR SELECT TO scm_player_stats USING (true);
--> statement-breakpoint
CREATE POLICY checkins_player_stats ON checkins FOR SELECT TO scm_player_stats USING (true);
