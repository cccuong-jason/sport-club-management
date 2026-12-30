-- Wards played (ADR 0077): what scm_player_stats reads to say where a player really played. No new
-- table and no new role; column grants on what the count needs, always filtered by one user id.
GRANT SELECT (venue_id, venue_name, venue_lat, venue_lng) ON games, match_posts TO scm_player_stats;
--> statement-breakpoint
-- Public data, read by everybody as scm_app already: where a venue stands, and the outlines.
GRANT SELECT (id, merged_into_id, location) ON venues TO scm_player_stats;
--> statement-breakpoint
GRANT SELECT (code, kind, outline) ON map_areas TO scm_player_stats;
--> statement-breakpoint
CREATE POLICY venues_player_stats ON venues FOR SELECT TO scm_player_stats USING (true);
--> statement-breakpoint
CREATE POLICY map_areas_player_stats ON map_areas FOR SELECT TO scm_player_stats USING (true);
