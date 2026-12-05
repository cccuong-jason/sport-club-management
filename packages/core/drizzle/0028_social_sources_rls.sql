-- Social sources access rules (ADR 0033). Global crawler bookkeeping without personal data.
--   scm_crawler          the worker's social tick: platform state, halts, the daily budget,
--                        target visits. It already has DELETE on crawl_snapshots (retention).
--   scm_social_operator  the API's owner controls: read the state and usage, pause and resume.
--   scm_app              nothing.
-- social_source_events is append-only for both roles: SELECT and INSERT, no UPDATE or DELETE.
-- The API login role must be allowed to SET ROLE scm_social_operator.

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'scm_social_operator') THEN
    CREATE ROLE scm_social_operator NOLOGIN;
  END IF;
END $$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO scm_social_operator;
--> statement-breakpoint
REVOKE ALL ON social_sources, social_source_events, social_account_usage, social_target_visits FROM scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON social_sources TO scm_crawler, scm_social_operator;
--> statement-breakpoint
GRANT SELECT, INSERT ON social_source_events TO scm_crawler, scm_social_operator;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON social_account_usage, social_target_visits TO scm_crawler;
--> statement-breakpoint
GRANT SELECT ON social_account_usage TO scm_social_operator;
--> statement-breakpoint
ALTER TABLE social_sources ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE social_sources FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE social_source_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE social_source_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE social_account_usage ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE social_account_usage FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE social_target_visits ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE social_target_visits FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY social_sources_crawler ON social_sources FOR ALL TO scm_crawler USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY social_sources_operator ON social_sources FOR ALL TO scm_social_operator USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY social_source_events_crawler_read ON social_source_events FOR SELECT TO scm_crawler USING (true);
--> statement-breakpoint
CREATE POLICY social_source_events_crawler_insert ON social_source_events FOR INSERT TO scm_crawler WITH CHECK (actor = 'system');
--> statement-breakpoint
CREATE POLICY social_source_events_operator_read ON social_source_events FOR SELECT TO scm_social_operator USING (true);
--> statement-breakpoint
CREATE POLICY social_source_events_operator_insert ON social_source_events FOR INSERT TO scm_social_operator WITH CHECK (actor = 'operator');
--> statement-breakpoint
CREATE POLICY social_account_usage_crawler ON social_account_usage FOR ALL TO scm_crawler USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY social_account_usage_operator_read ON social_account_usage FOR SELECT TO scm_social_operator USING (true);
--> statement-breakpoint
CREATE POLICY social_target_visits_crawler ON social_target_visits FOR ALL TO scm_crawler USING (true) WITH CHECK (true);
--> statement-breakpoint
INSERT INTO social_sources (platform, status) VALUES ('facebook', 'active'), ('tiktok', 'active') ON CONFLICT DO NOTHING;
