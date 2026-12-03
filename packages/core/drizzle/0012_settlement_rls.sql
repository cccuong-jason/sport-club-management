-- Settlement (ADR 0026). All three tables are shared match rows: visible to and
-- writable by the two clubs of the match only (like deposits, ADR 0021).
-- match_events is append-only: scm_app may read and insert, never update or delete.
--
-- scm_match_system is the deadline sweeper's scanning role. It reads only the
-- columns needed to find due work (ids, statuses and deadlines) across clubs,
-- and writes nothing: every change is then made as scm_app in the context of
-- the match's host club, under the same RLS as any request.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'scm_match_system') THEN
    CREATE ROLE scm_match_system NOLOGIN;
  END IF;
END $$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO scm_match_system;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON settlement_obligations, settlement_waivers TO scm_app;
--> statement-breakpoint
-- 0001 granted every privilege on new tables to scm_app; the event log is append-only.
REVOKE UPDATE, DELETE, TRUNCATE ON match_events FROM scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON match_events TO scm_app;
--> statement-breakpoint
ALTER TABLE settlement_obligations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE settlement_obligations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE settlement_waivers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE settlement_waivers FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE match_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE match_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- The composite FK (match_id, host_club_id, guest_club_id) -> match_posts means a
-- club can only create obligations and waivers for a real match it is part of.
CREATE POLICY settlement_obligations_parties ON settlement_obligations FOR ALL TO scm_app
  USING (host_club_id = app_club_id() OR guest_club_id = app_club_id())
  WITH CHECK (host_club_id = app_club_id() OR guest_club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY settlement_waivers_parties ON settlement_waivers FOR ALL TO scm_app
  USING (host_club_id = app_club_id() OR guest_club_id = app_club_id())
  WITH CHECK (host_club_id = app_club_id() OR guest_club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY match_events_read ON match_events FOR SELECT TO scm_app
  USING (host_club_id = app_club_id() OR guest_club_id = app_club_id());
--> statement-breakpoint
-- An event names its match's real parties: the match must be visible to the
-- writer (RLS on match_posts) with exactly these host and guest ids.
CREATE POLICY match_events_append ON match_events FOR INSERT TO scm_app
  WITH CHECK (
    (host_club_id = app_club_id() OR guest_club_id = app_club_id())
    AND EXISTS (
      SELECT 1 FROM match_posts m
      WHERE m.id = match_events.match_id
        AND m.club_id = match_events.host_club_id
        AND m.guest_club_id IS NOT DISTINCT FROM match_events.guest_club_id));
--> statement-breakpoint
-- Even the table owner cannot rewrite history (deletes still cascade from a deleted match).
CREATE OR REPLACE FUNCTION match_events_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'match_events is append-only' USING ERRCODE = 'insufficient_privilege';
END $$;
--> statement-breakpoint
CREATE TRIGGER match_events_append_only BEFORE UPDATE ON match_events
  FOR EACH ROW EXECUTE FUNCTION match_events_append_only();
--> statement-breakpoint
-- The sweeper's scan: deadlines only, no names, money or bank details.
GRANT SELECT (id, club_id, guest_club_id, status, starts_at, ends_at, deposit_due_at)
  ON match_posts TO scm_match_system;
--> statement-breakpoint
GRANT SELECT (match_id, proposed_at, confirmed_at, disputed) ON match_results TO scm_match_system;
--> statement-breakpoint
GRANT SELECT (id, match_id, host_club_id, status, due_at, overdue_at, marked_paid_at)
  ON settlement_obligations TO scm_match_system;
--> statement-breakpoint
CREATE POLICY match_posts_system_scan ON match_posts FOR SELECT TO scm_match_system USING (true);
--> statement-breakpoint
CREATE POLICY match_results_system_scan ON match_results FOR SELECT TO scm_match_system
  USING (true);
--> statement-breakpoint
CREATE POLICY settlement_obligations_system_scan ON settlement_obligations FOR SELECT
  TO scm_match_system USING (true);
