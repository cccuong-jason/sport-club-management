-- Sports and game formats (ADR 0052).
--   scm_app            reads the sports list (reference data; only migrations write it).
--   scm_match_system   reads it too, next to the match posts it already scans.
-- The new match_posts columns inherit the table's grants and policies (ADR 0021).

REVOKE ALL ON sports FROM scm_app;
--> statement-breakpoint
GRANT SELECT ON sports TO scm_app, scm_match_system;
--> statement-breakpoint
ALTER TABLE sports ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE sports FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY sports_read ON sports FOR SELECT TO scm_app, scm_match_system USING (true);
