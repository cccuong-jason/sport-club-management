-- Result disputes and phone verification (ADR 0041): access rules. Grants are the first
-- wall; RLS (enabled and forced, explicit policies per role) is the second.
--
--   scm_app             (web, api, worker) result disputes as shared match rows: visible to
--                       and written by the two clubs of the match only (like settlement,
--                       ADR 0026); operator decisions run in the host club's context too.
--                       The decision log is append-only.
--   scm_match_system    the sweeper's scan and the operator queue: ids, statuses and times of
--                       disputes only (no claims, scores, notes or operators).
--   scm_phone_verifier  (web, api) phone verification of the current user (app.user_id):
--                       their verification rows, their own number columns of users, and the
--                       SMS budget and record like the other SMS senders (ADR 0030).

-- 0001 gives scm_app full DML on every new table by default; take it back and grant per table.
REVOKE ALL ON result_disputes, result_dispute_decisions, phone_verifications FROM scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON result_disputes TO scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON result_dispute_decisions TO scm_app;
--> statement-breakpoint
ALTER TABLE result_disputes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE result_disputes FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE result_dispute_decisions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE result_dispute_decisions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- The composite FK (match_id, host_club_id, guest_club_id) -> match_posts means a club can
-- only open a dispute for a real match it is part of.
CREATE POLICY result_disputes_parties ON result_disputes FOR ALL TO scm_app
  USING (host_club_id = app_club_id() OR guest_club_id = app_club_id())
  WITH CHECK (host_club_id = app_club_id() OR guest_club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY result_dispute_decisions_read ON result_dispute_decisions FOR SELECT TO scm_app
  USING (host_club_id = app_club_id() OR guest_club_id = app_club_id());
--> statement-breakpoint
-- A decision names its dispute's real parties.
CREATE POLICY result_dispute_decisions_append ON result_dispute_decisions FOR INSERT TO scm_app
  WITH CHECK (
    (host_club_id = app_club_id() OR guest_club_id = app_club_id())
    AND EXISTS (
      SELECT 1 FROM result_disputes d
      WHERE d.id = result_dispute_decisions.dispute_id
        AND d.match_id = result_dispute_decisions.match_id
        AND d.host_club_id = result_dispute_decisions.host_club_id
        AND d.guest_club_id = result_dispute_decisions.guest_club_id));
--> statement-breakpoint
-- Even the table owner cannot rewrite a decision (deletes still cascade from a deleted match).
CREATE OR REPLACE FUNCTION result_dispute_decisions_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'result_dispute_decisions is append-only' USING ERRCODE = 'insufficient_privilege';
END $$;
--> statement-breakpoint
CREATE TRIGGER result_dispute_decisions_append_only BEFORE UPDATE ON result_dispute_decisions
  FOR EACH ROW EXECUTE FUNCTION result_dispute_decisions_append_only();
--> statement-breakpoint
GRANT SELECT (id, match_id, host_club_id, guest_club_id, status, opened_at, decided_at, appealed_at, appeal_closes_at)
  ON result_disputes TO scm_match_system;
--> statement-breakpoint
CREATE POLICY result_disputes_system_scan ON result_disputes FOR SELECT TO scm_match_system
  USING (true);
--> statement-breakpoint
-- Phone verification.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'scm_phone_verifier') THEN
    CREATE ROLE scm_phone_verifier NOLOGIN;
  END IF;
END $$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO scm_phone_verifier;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_user_id() TO scm_phone_verifier;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON phone_verifications TO scm_phone_verifier;
--> statement-breakpoint
ALTER TABLE phone_verifications ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE phone_verifications FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY phone_verifications_own ON phone_verifications FOR ALL TO scm_phone_verifier
  USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());
--> statement-breakpoint
-- users has no RLS (it is read by several roles); the repository filters on app_user_id()
-- and these column grants keep the role away from everything but the number.
GRANT SELECT (id, phone_number, phone_verified_at) ON users TO scm_phone_verifier;
--> statement-breakpoint
GRANT UPDATE (phone_number, phone_verified_at, updated_at) ON users TO scm_phone_verifier;
--> statement-breakpoint
GRANT INSERT ON sms_messages TO scm_phone_verifier;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON sms_daily_usage TO scm_phone_verifier;
--> statement-breakpoint
CREATE POLICY sms_messages_phone_verifier_insert ON sms_messages FOR INSERT TO scm_phone_verifier
  WITH CHECK (status = 'accepted' AND purpose = 'otp' AND phone_verification_id IS NOT NULL);
--> statement-breakpoint
CREATE POLICY sms_daily_usage_phone_verifier ON sms_daily_usage FOR ALL TO scm_phone_verifier
  USING (true) WITH CHECK (used >= 0);
--> statement-breakpoint
-- A verification belongs to the number it proved: any change of phone_number that does not
-- set phone_verified_at in the same statement clears it, whoever writes (ADR 0041). And
-- only the phone verifier (or the owner) may mark a number verified: scm_app can update
-- users (profiles), so a bug there must not be able to skip the code.
CREATE OR REPLACE FUNCTION users_phone_verified_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_user = 'scm_app' AND NEW.phone_verified_at IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.phone_verified_at IS DISTINCT FROM OLD.phone_verified_at) THEN
    RAISE EXCEPTION 'phone_verified_at is set by phone verification only'
      USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.phone_number IS DISTINCT FROM OLD.phone_number
     AND NEW.phone_verified_at IS NOT DISTINCT FROM OLD.phone_verified_at THEN
    NEW.phone_verified_at := NULL;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER users_phone_verified_guard BEFORE INSERT OR UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION users_phone_verified_guard();
