-- Attendance on club matches and the organiser's note (ADR 0056): access rules.
--
-- Roles:
--   scm_app           a club's own answers and their log (club_id = app_club_id()); the note of
--                     its matches, which only the host club writes.
--   scm_match_counts  (web and api) one read inside a match transaction: how many members of
--                     each side are going. It still runs in a club's context: RLS limits it to
--                     the matches of app.club_id and to the members and answers of their two
--                     clubs. Read only, no names, no contact data.
--   scm_notifier      who has not answered yet, for the attendance reminder.
-- The log is append-only (no UPDATE or DELETE grant); answers are never deleted.

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'scm_match_counts') THEN
    CREATE ROLE scm_match_counts NOLOGIN;
  END IF;
END $$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO scm_match_counts;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_club_id() TO scm_match_counts;
--> statement-breakpoint
-- 0001 gives scm_app full DML on every new table by default; take it back and grant per table.
REVOKE ALL ON match_attendance, match_attendance_log, match_organiser_notes FROM scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON match_attendance TO scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON match_attendance_log TO scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON match_organiser_notes TO scm_app;
--> statement-breakpoint
GRANT SELECT (id, club_id, guest_club_id) ON match_posts TO scm_match_counts;
--> statement-breakpoint
GRANT SELECT (club_id, user_id, status) ON club_members TO scm_match_counts;
--> statement-breakpoint
GRANT SELECT (match_id, club_id, user_id, state) ON match_attendance TO scm_match_counts;
--> statement-breakpoint
GRANT SELECT (id, status) ON match_posts TO scm_notifier;
--> statement-breakpoint
GRANT SELECT (match_id, club_id, user_id, state) ON match_attendance TO scm_notifier;
--> statement-breakpoint
ALTER TABLE match_attendance ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE match_attendance FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE match_attendance_log ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE match_attendance_log FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE match_organiser_notes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE match_organiser_notes FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY match_attendance_tenant ON match_attendance FOR ALL TO scm_app
  USING (club_id = app_club_id())
  WITH CHECK (club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY match_attendance_log_tenant ON match_attendance_log FOR ALL TO scm_app
  USING (club_id = app_club_id())
  WITH CHECK (club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY match_organiser_notes_read ON match_organiser_notes FOR SELECT TO scm_app
  USING (host_club_id = app_club_id() OR guest_club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY match_organiser_notes_host ON match_organiser_notes FOR ALL TO scm_app
  USING (host_club_id = app_club_id())
  WITH CHECK (host_club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY match_posts_counts_read ON match_posts FOR SELECT TO scm_match_counts
  USING (club_id = app_club_id() OR guest_club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY club_members_counts_read ON club_members FOR SELECT TO scm_match_counts
  USING (club_id = app_club_id() OR EXISTS (
    SELECT 1 FROM match_posts m
    WHERE (m.club_id = app_club_id() AND m.guest_club_id = club_members.club_id)
       OR (m.guest_club_id = app_club_id() AND m.club_id = club_members.club_id)));
--> statement-breakpoint
CREATE POLICY match_attendance_counts_read ON match_attendance FOR SELECT TO scm_match_counts
  USING (EXISTS (
    SELECT 1 FROM match_posts m
    WHERE m.id = match_attendance.match_id
      AND (m.club_id = app_club_id() OR m.guest_club_id = app_club_id())));
--> statement-breakpoint
CREATE POLICY match_posts_notifier_read ON match_posts FOR SELECT TO scm_notifier USING (true);
--> statement-breakpoint
CREATE POLICY match_attendance_notifier_read ON match_attendance FOR SELECT TO scm_notifier USING (true);
