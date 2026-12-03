-- Row Level Security. The application role (scm_app) sees only rows of the club set
-- in app.club_id for the current transaction. Repositories run every query inside
-- withClub()/withUser(), which do SET LOCAL ROLE scm_app and set_config(..., true).
-- FORCE makes the policies apply to the table owner as well; only superusers bypass them.

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'scm_app') THEN
    CREATE ROLE scm_app NOLOGIN;
  END IF;
END $$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO scm_app;
--> statement-breakpoint
-- Current club and user for this transaction, NULL when unset.
CREATE OR REPLACE FUNCTION app_club_id() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('app.club_id', true), '')::uuid $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app_user_id() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_club_id(), app_user_id() TO scm_app;
--> statement-breakpoint
ALTER TABLE club_members ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE club_members FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE seasons ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE seasons FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE rsvps ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE rsvps FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE attendance ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE attendance FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE votes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE votes FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE fund_transactions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE fund_transactions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE match_payments ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE match_payments FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE payment_requests ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE payment_requests FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE payment_records ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE payment_records FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE notifications FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY seasons_tenant ON seasons FOR ALL TO scm_app
  USING (club_id = app_club_id())
  WITH CHECK (club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY events_tenant ON events FOR ALL TO scm_app
  USING (club_id = app_club_id())
  WITH CHECK (club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY rsvps_tenant ON rsvps FOR ALL TO scm_app
  USING (club_id = app_club_id())
  WITH CHECK (club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY attendance_tenant ON attendance FOR ALL TO scm_app
  USING (club_id = app_club_id())
  WITH CHECK (club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY votes_tenant ON votes FOR ALL TO scm_app
  USING (club_id = app_club_id())
  WITH CHECK (club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY fund_transactions_tenant ON fund_transactions FOR ALL TO scm_app
  USING (club_id = app_club_id())
  WITH CHECK (club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY match_payments_tenant ON match_payments FOR ALL TO scm_app
  USING (club_id = app_club_id())
  WITH CHECK (club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY payment_requests_tenant ON payment_requests FOR ALL TO scm_app
  USING (club_id = app_club_id())
  WITH CHECK (club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY payment_records_tenant ON payment_records FOR ALL TO scm_app
  USING (club_id = app_club_id())
  WITH CHECK (club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY notifications_tenant ON notifications FOR ALL TO scm_app
  USING (club_id = app_club_id())
  WITH CHECK (club_id = app_club_id());
--> statement-breakpoint
-- Members: a club sees its own rows; a user also sees their own memberships in any
-- club (to list and switch clubs) and may file a join request (pending, member role).
CREATE POLICY club_members_tenant ON club_members FOR ALL TO scm_app
  USING (club_id = app_club_id())
  WITH CHECK (club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY club_members_self_read ON club_members FOR SELECT TO scm_app
  USING (user_id = app_user_id());
--> statement-breakpoint
CREATE POLICY club_members_self_join ON club_members FOR INSERT TO scm_app
  WITH CHECK (user_id = app_user_id() AND role = 'member' AND status = 'pending_approval');
--> statement-breakpoint
-- RLS here is about tenancy. Roles (admin vs member) are checked in core repositories.
-- Clubs: readable when public, when it is the current club, or when the user belongs to it.
-- Created by the acting user; updated only in its own context; never deleted by the app.
ALTER TABLE clubs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE clubs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY clubs_read ON clubs FOR SELECT TO scm_app
  USING (
    is_public
    OR id = app_club_id()
    OR EXISTS (SELECT 1 FROM club_members m WHERE m.club_id = clubs.id AND m.user_id = app_user_id())
  );
--> statement-breakpoint
CREATE POLICY clubs_create ON clubs FOR INSERT TO scm_app
  WITH CHECK (created_by = app_user_id() AND id = app_club_id());
--> statement-breakpoint
CREATE POLICY clubs_update ON clubs FOR UPDATE TO scm_app
  USING (id = app_club_id())
  WITH CHECK (id = app_club_id());
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO scm_app;
