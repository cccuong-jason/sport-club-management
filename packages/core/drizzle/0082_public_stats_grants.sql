-- Three public counts (ADR 0085): what scm_player_stats needs to tell a game that is over with at least two people in
-- it. No new table, role or policy.
GRANT SELECT (ends_at) ON games TO scm_player_stats;
--> statement-breakpoint
GRANT SELECT (created_by, accepted_by) ON match_posts TO scm_player_stats;
