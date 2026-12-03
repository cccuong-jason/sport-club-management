-- RLS for the matches domain (ADR 0021). Three kinds of rows:
-- 1. Tenant rows (payment_accounts, bank_transactions, checkins): club_id = app_club_id().
-- 2. match_posts: the host owns it; the guest reads and updates it once accepted; while
--    open it is readable when public or by whoever presents its share token
--    (app.share_token), and any club holding the token may claim it as guest.
-- 3. Shared match rows: visible to and writable by the two clubs of the match only.
--    Their composite FK to match_posts (id, club_id, guest_club_id) means a club can
--    only create rows for a real match it is part of.
-- team_reputations is public read; a club may write its own row or the row of a club
-- it has a match with (reputation is updated when a match ends).
CREATE OR REPLACE FUNCTION app_share_token() RETURNS text LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('app.share_token', true), '') $$;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_share_token() TO scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON payment_accounts, bank_transactions, checkins, match_participants, deposits, match_results, fair_play_ratings, match_posts, team_reputations TO scm_app;
--> statement-breakpoint
ALTER TABLE payment_accounts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE payment_accounts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE bank_transactions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE bank_transactions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE checkins ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE checkins FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE match_participants ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE match_participants FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE deposits ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE deposits FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE match_results ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE match_results FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE fair_play_ratings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE fair_play_ratings FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE match_posts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE match_posts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE team_reputations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE team_reputations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY payment_accounts_tenant ON payment_accounts FOR ALL TO scm_app
  USING (club_id = app_club_id())
  WITH CHECK (club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY bank_transactions_tenant ON bank_transactions FOR ALL TO scm_app
  USING (club_id = app_club_id())
  WITH CHECK (club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY checkins_tenant ON checkins FOR ALL TO scm_app
  USING (club_id = app_club_id())
  WITH CHECK (club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY match_posts_host ON match_posts FOR ALL TO scm_app
  USING (club_id = app_club_id())
  WITH CHECK (club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY match_posts_guest_read ON match_posts FOR SELECT TO scm_app
  USING (guest_club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY match_posts_guest_update ON match_posts FOR UPDATE TO scm_app
  USING (guest_club_id = app_club_id())
  WITH CHECK (guest_club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY match_posts_open_read ON match_posts FOR SELECT TO scm_app
  USING (status = 'open' AND (visibility = 'public' OR share_token = app_share_token()));
--> statement-breakpoint
CREATE POLICY match_posts_accept ON match_posts FOR UPDATE TO scm_app
  USING (status = 'open' AND guest_club_id IS NULL AND share_token = app_share_token()
         AND app_club_id() IS NOT NULL)
  WITH CHECK (guest_club_id = app_club_id());
--> statement-breakpoint
-- Policies cannot compare old and new values, so a trigger guards the parties:
-- the host never changes, and the guest is set once, by the accepting club itself.
-- Outside an app transaction (migrations, superuser) app_club_id() is NULL and the
-- second check does not fire.
CREATE OR REPLACE FUNCTION match_posts_parties_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.club_id <> OLD.club_id THEN
    RAISE EXCEPTION 'match host cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.guest_club_id IS DISTINCT FROM OLD.guest_club_id
     AND (OLD.guest_club_id IS NOT NULL OR NEW.guest_club_id IS NULL
          OR NEW.guest_club_id <> app_club_id()) THEN
    RAISE EXCEPTION 'match guest is set once, by the accepting club' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER match_posts_parties_guard BEFORE UPDATE ON match_posts
  FOR EACH ROW EXECUTE FUNCTION match_posts_parties_guard();
--> statement-breakpoint
CREATE POLICY match_participants_parties ON match_participants FOR ALL TO scm_app
  USING (host_club_id = app_club_id() OR guest_club_id = app_club_id())
  WITH CHECK (host_club_id = app_club_id() OR guest_club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY deposits_parties ON deposits FOR ALL TO scm_app
  USING (host_club_id = app_club_id() OR guest_club_id = app_club_id())
  WITH CHECK (host_club_id = app_club_id() OR guest_club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY match_results_parties ON match_results FOR ALL TO scm_app
  USING (host_club_id = app_club_id() OR guest_club_id = app_club_id())
  WITH CHECK (host_club_id = app_club_id() OR guest_club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY fair_play_ratings_parties ON fair_play_ratings FOR ALL TO scm_app
  USING (host_club_id = app_club_id() OR guest_club_id = app_club_id())
  WITH CHECK (host_club_id = app_club_id() OR guest_club_id = app_club_id());
--> statement-breakpoint
CREATE POLICY team_reputations_read ON team_reputations FOR SELECT TO scm_app
  USING (true);
--> statement-breakpoint
CREATE POLICY team_reputations_insert ON team_reputations FOR INSERT TO scm_app
  WITH CHECK (club_id = app_club_id() OR EXISTS (
    SELECT 1 FROM match_posts m
    WHERE (m.club_id = app_club_id() AND m.guest_club_id = team_reputations.club_id)
       OR (m.guest_club_id = app_club_id() AND m.club_id = team_reputations.club_id)));
--> statement-breakpoint
CREATE POLICY team_reputations_update ON team_reputations FOR UPDATE TO scm_app
  USING (club_id = app_club_id() OR EXISTS (
    SELECT 1 FROM match_posts m
    WHERE (m.club_id = app_club_id() AND m.guest_club_id = team_reputations.club_id)
       OR (m.guest_club_id = app_club_id() AND m.club_id = team_reputations.club_id)))
  WITH CHECK (club_id = app_club_id() OR EXISTS (
    SELECT 1 FROM match_posts m
    WHERE (m.club_id = app_club_id() AND m.guest_club_id = team_reputations.club_id)
       OR (m.guest_club_id = app_club_id() AND m.club_id = team_reputations.club_id)));
