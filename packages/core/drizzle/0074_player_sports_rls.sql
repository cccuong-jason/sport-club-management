-- A player's sports (ADR 0070): access rules, and football's positions copied from the card.
-- Additive: no column goes, and the running version keeps reading and writing what it knows.
-- 0001 gives scm_app full DML on every new table by default; take it back and grant per table.
REVOKE ALL ON player_sport_positions, player_sport_reputations FROM scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON player_sport_positions TO scm_app;
--> statement-breakpoint
GRANT SELECT ON player_sport_reputations TO scm_app;
--> statement-breakpoint
-- Export and erasure run as scm_player_stats and filter by the caller's own id (ADR 0039).
GRANT SELECT, DELETE ON player_sport_positions TO scm_player_stats;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON player_sport_reputations TO scm_player_stats;
--> statement-breakpoint
-- The one match fact the counts by sport need on top of 0040 and 0057.
GRANT SELECT (sport) ON match_posts TO scm_player_stats;
--> statement-breakpoint
GRANT SELECT (sport) ON games TO scm_player_stats;
--> statement-breakpoint
-- Moved as they are, never read into: every card's list of football positions, whole. Not shared:
-- a card is private, so teammates see a position only once the player saves it for them. The free
-- text in users.position stays where it is. This runs before the table's own row security, and the
-- owner reads past the card's only inside this transaction.
ALTER TABLE player_profiles NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
INSERT INTO player_sport_positions (user_id, sport, positions, shared, updated_at)
  SELECT user_id, 'football', positions, false, updated_at FROM player_profiles
  WHERE cardinality(positions) > 0;
--> statement-breakpoint
ALTER TABLE player_profiles FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_sport_positions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_sport_positions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_sport_reputations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE player_sport_reputations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY player_sport_positions_owner ON player_sport_positions FOR ALL TO scm_app
  USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());
--> statement-breakpoint
-- Teammates: the club's own sport, and only what the player shared.
CREATE POLICY player_sport_positions_teammates ON player_sport_positions FOR SELECT TO scm_app
  USING (
    shared
    AND EXISTS (SELECT 1 FROM club_members m
                WHERE m.user_id = player_sport_positions.user_id AND m.club_id = app_club_id())
    AND EXISTS (SELECT 1 FROM clubs c
                WHERE c.id = app_club_id() AND c.sport::text = player_sport_positions.sport));
--> statement-breakpoint
CREATE POLICY player_sport_positions_stats ON player_sport_positions TO scm_player_stats
  USING (true) WITH CHECK (true);
--> statement-breakpoint
-- The owner only. A public card shows the total it always showed, not what is played how often.
CREATE POLICY player_sport_reputations_owner ON player_sport_reputations FOR SELECT TO scm_app
  USING (user_id = app_user_id());
--> statement-breakpoint
CREATE POLICY player_sport_reputations_stats ON player_sport_reputations TO scm_player_stats
  USING (true) WITH CHECK (true);
