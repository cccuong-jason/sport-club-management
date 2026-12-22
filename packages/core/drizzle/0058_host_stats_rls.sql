-- Host reliability (ADR 0057): no new table or column. scm_host_stats counts, across clubs and
-- organisers, what happened to the matches and games a host was committed to. Read-only, column
-- grants only: ids, statuses and times. No names, venues, notes, money or player ids.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'scm_host_stats') THEN
    CREATE ROLE scm_host_stats NOLOGIN;
  END IF;
END $$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO scm_host_stats;
--> statement-breakpoint
GRANT SELECT (id, club_id, guest_club_id, status, starts_at, closed_at) ON match_posts TO scm_host_stats;
--> statement-breakpoint
GRANT SELECT (match_id, status, reason) ON settlement_waivers TO scm_host_stats;
--> statement-breakpoint
GRANT SELECT (id, organiser_id, status, starts_at, cancelled_at) ON games TO scm_host_stats;
--> statement-breakpoint
GRANT SELECT (game_id, state, is_organiser, confirmed_at) ON game_places TO scm_host_stats;
--> statement-breakpoint
CREATE POLICY match_posts_host_stats ON match_posts FOR SELECT TO scm_host_stats USING (true);
--> statement-breakpoint
CREATE POLICY settlement_waivers_host_stats ON settlement_waivers FOR SELECT TO scm_host_stats USING (true);
--> statement-breakpoint
CREATE POLICY games_host_stats ON games FOR SELECT TO scm_host_stats USING (true);
--> statement-breakpoint
CREATE POLICY game_places_host_stats ON game_places FOR SELECT TO scm_host_stats USING (true);
