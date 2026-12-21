-- Games individual players join (ADR 0053): access rules. Tenancy is by person, not by club.
--
-- Roles:
--   scm_app          the organiser (everything on their games), players (their own place, the
--                    places of a game they are a member of, counters of a game they join),
--                    readers of public games, share-link holders and the club a game is posted
--                    for. Organisers' payment accounts and bank transactions are their own rows.
--   scm_game_system  (api and worker) the game sweep (confirm deadlines, reminders, played) and
--                    SePay webhooks for organiser accounts: every game row, no user context.
--   scm_notifier     reads who may hear about a game (organiser, members).
--   scm_player_stats reads late leaves, no-shows and played places for reliability (ADR 0039).
-- Grants are the first wall; RLS (enabled and forced) is the second; two BEFORE triggers guard
-- what a non-organiser may change, since policies cannot compare old and new rows.

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'scm_game_system') THEN
    CREATE ROLE scm_game_system NOLOGIN;
  END IF;
END $$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO scm_game_system;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_club_id(), app_user_id(), app_share_token() TO scm_game_system;
--> statement-breakpoint
-- 0001 gives scm_app full DML on every new table by default; take it back and grant per table.
REVOKE ALL ON games, game_places, game_events, organiser_payment_accounts, game_bank_transactions FROM scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON games, game_places TO scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON game_events TO scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON organiser_payment_accounts TO scm_app;
--> statement-breakpoint
GRANT SELECT ON game_bank_transactions TO scm_app;
--> statement-breakpoint
GRANT SELECT, UPDATE ON games, game_places TO scm_game_system;
--> statement-breakpoint
GRANT SELECT, INSERT ON game_events, game_bank_transactions TO scm_game_system;
--> statement-breakpoint
GRANT SELECT (user_id, bank_bin, account_number, account_name, sepay_key_hash) ON organiser_payment_accounts TO scm_game_system;
--> statement-breakpoint
GRANT INSERT ON domain_events, outbox_pending, player_stats_queue TO scm_game_system;
--> statement-breakpoint
GRANT SELECT (id, organiser_id, member_ids) ON games TO scm_notifier;
--> statement-breakpoint
GRANT SELECT (id, status, starts_at) ON games TO scm_player_stats;
--> statement-breakpoint
GRANT SELECT (game_id, user_id, state, late) ON game_places TO scm_player_stats;
--> statement-breakpoint
ALTER TABLE games ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE games FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE game_places ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE game_places FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE game_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE game_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE organiser_payment_accounts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE organiser_payment_accounts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE game_bank_transactions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE game_bank_transactions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint

-- games ---------------------------------------------------------------------------------------
-- The organiser creates (for a club only in that club's context), reads and updates their games.
CREATE POLICY games_organiser_insert ON games FOR INSERT TO scm_app
  WITH CHECK (organiser_id = app_user_id() AND (club_id IS NULL OR club_id = app_club_id()));
--> statement-breakpoint
CREATE POLICY games_organiser_read ON games FOR SELECT TO scm_app
  USING (organiser_id = app_user_id());
--> statement-breakpoint
CREATE POLICY games_organiser_update ON games FOR UPDATE TO scm_app
  USING (organiser_id = app_user_id())
  WITH CHECK (organiser_id = app_user_id());
--> statement-breakpoint
-- The club a game is posted for sees it.
CREATE POLICY games_club_read ON games FOR SELECT TO scm_app
  USING (club_id IS NOT NULL AND club_id = app_club_id());
--> statement-breakpoint
-- Anyone sees a public game; an unlisted one with its share token.
CREATE POLICY games_public_read ON games FOR SELECT TO scm_app
  USING (visibility = 'public' OR share_token = app_share_token());
--> statement-breakpoint
-- People who hold or held a place see the game.
CREATE POLICY games_member_read ON games FOR SELECT TO scm_app
  USING (app_user_id() = ANY (member_ids));
--> statement-breakpoint
-- Joining, leaving and confirming change the counters (games_guard allows nothing else).
CREATE POLICY games_player_update ON games FOR UPDATE TO scm_app
  USING (app_user_id() IS NOT NULL
         AND (visibility = 'public' OR share_token = app_share_token() OR app_user_id() = ANY (member_ids)))
  WITH CHECK (app_user_id() IS NOT NULL
         AND (visibility = 'public' OR share_token = app_share_token() OR app_user_id() = ANY (member_ids)));
--> statement-breakpoint
CREATE POLICY games_system ON games TO scm_game_system USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY games_notifier_read ON games FOR SELECT TO scm_notifier USING (true);
--> statement-breakpoint
CREATE POLICY games_stats_read ON games FOR SELECT TO scm_player_stats USING (true);
--> statement-breakpoint
-- The organiser and the club never change. Anyone but the organiser may only move the counters
-- and add themselves to member_ids. System roles run without a user and are not limited here.
CREATE OR REPLACE FUNCTION games_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  counters text[] := ARRAY['confirmed_count', 'offered_count', 'waitlist_count', 'request_count',
                           'slot_taken', 'member_ids', 'updated_at'];
BEGIN
  IF NEW.organiser_id <> OLD.organiser_id THEN
    RAISE EXCEPTION 'game organiser cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.club_id IS DISTINCT FROM OLD.club_id AND NEW.club_id IS NOT NULL THEN
    RAISE EXCEPTION 'game club cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF app_user_id() IS NOT NULL AND app_user_id() <> OLD.organiser_id THEN
    IF (to_jsonb(NEW) - counters) IS DISTINCT FROM (to_jsonb(OLD) - counters) THEN
      RAISE EXCEPTION 'only the organiser changes a game' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NOT (NEW.member_ids = OLD.member_ids
            OR (NEW.member_ids = array_append(OLD.member_ids, app_user_id())
                AND NOT (app_user_id() = ANY (OLD.member_ids)))) THEN
      RAISE EXCEPTION 'a player adds only themselves' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER games_guard BEFORE UPDATE ON games
  FOR EACH ROW EXECUTE FUNCTION games_guard();
--> statement-breakpoint

-- game_places ---------------------------------------------------------------------------------
-- A player's own place: take it (in a game they can see), read it, leave it, confirm an offer.
CREATE POLICY game_places_own_read ON game_places FOR SELECT TO scm_app
  USING (user_id = app_user_id());
--> statement-breakpoint
CREATE POLICY game_places_own_insert ON game_places FOR INSERT TO scm_app
  WITH CHECK (user_id = app_user_id()
              AND EXISTS (SELECT 1 FROM games g WHERE g.id = game_places.game_id));
--> statement-breakpoint
CREATE POLICY game_places_own_update ON game_places FOR UPDATE TO scm_app
  USING (user_id = app_user_id())
  WITH CHECK (user_id = app_user_id());
--> statement-breakpoint
-- The organiser: every place of their games (organiser_id is pinned by the composite FK).
CREATE POLICY game_places_organiser ON game_places TO scm_app
  USING (organiser_id = app_user_id())
  WITH CHECK (organiser_id = app_user_id());
--> statement-breakpoint
-- Members of a game see its lineup and waitlist, and move the first in line up when they leave
-- (game_places_guard: waitlisted -> offered only). games' policies never read game_places, so
-- this reference cannot recurse.
CREATE POLICY game_places_member_read ON game_places FOR SELECT TO scm_app
  USING (EXISTS (SELECT 1 FROM games g
                 WHERE g.id = game_places.game_id AND app_user_id() = ANY (g.member_ids)));
--> statement-breakpoint
CREATE POLICY game_places_member_update ON game_places FOR UPDATE TO scm_app
  USING (EXISTS (SELECT 1 FROM games g
                 WHERE g.id = game_places.game_id AND app_user_id() = ANY (g.member_ids)))
  WITH CHECK (EXISTS (SELECT 1 FROM games g
                 WHERE g.id = game_places.game_id AND app_user_id() = ANY (g.member_ids)));
--> statement-breakpoint
CREATE POLICY game_places_system ON game_places TO scm_game_system USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY game_places_stats_read ON game_places FOR SELECT TO scm_player_stats USING (true);
--> statement-breakpoint
-- What a player may do to places (the organiser and system roles are not limited here):
-- insert their own live place, unpaid; on their own place leave or confirm an offer; on someone
-- else's place only the move-up from the waitlist. Never payment marks, slots or identities.
CREATE OR REPLACE FUNCTION game_places_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  movable text[] := ARRAY['state', 'offer_expires_at', 'confirmed_at', 'ended_at', 'late',
                          'payment_ref', 'updated_at'];
BEGIN
  IF app_user_id() IS NULL OR app_user_id() = NEW.organiser_id THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state NOT IN ('requested', 'confirmed', 'waitlisted') OR NEW.paid_at IS NOT NULL
       OR NEW.is_organiser OR NEW.reminded_at IS NOT NULL THEN
      RAISE EXCEPTION 'a player takes an unpaid live place' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - movable) IS DISTINCT FROM (to_jsonb(OLD) - movable) THEN
    RAISE EXCEPTION 'only the organiser changes this' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.user_id = app_user_id() THEN
    IF NOT (NEW.state = OLD.state
            OR (NEW.state = 'left' AND OLD.state IN ('requested', 'confirmed', 'waitlisted', 'offered'))
            OR (OLD.state = 'offered' AND NEW.state = 'confirmed')) THEN
      RAISE EXCEPTION 'a player leaves or confirms an offer' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSIF NOT (OLD.state = 'waitlisted' AND NEW.state = 'offered'
             AND NEW.payment_ref IS NOT DISTINCT FROM OLD.payment_ref) THEN
    RAISE EXCEPTION 'only a move-up changes another place' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER game_places_guard BEFORE INSERT OR UPDATE ON game_places
  FOR EACH ROW EXECUTE FUNCTION game_places_guard();
--> statement-breakpoint

-- game_events (append-only: no UPDATE or DELETE grants) ----------------------------------------
CREATE POLICY game_events_organiser_read ON game_events FOR SELECT TO scm_app
  USING (organiser_id = app_user_id());
--> statement-breakpoint
CREATE POLICY game_events_insert ON game_events FOR INSERT TO scm_app
  WITH CHECK (actor_user_id = app_user_id()
              AND EXISTS (SELECT 1 FROM games g WHERE g.id = game_events.game_id));
--> statement-breakpoint
CREATE POLICY game_events_system ON game_events TO scm_game_system USING (true) WITH CHECK (true);
--> statement-breakpoint

-- Organiser payment accounts and their bank transactions -----------------------------------------
CREATE POLICY organiser_payment_accounts_own ON organiser_payment_accounts TO scm_app
  USING (user_id = app_user_id())
  WITH CHECK (user_id = app_user_id());
--> statement-breakpoint
CREATE POLICY organiser_payment_accounts_system ON organiser_payment_accounts FOR SELECT TO scm_game_system
  USING (true);
--> statement-breakpoint
CREATE POLICY game_bank_transactions_own ON game_bank_transactions FOR SELECT TO scm_app
  USING (organiser_id = app_user_id());
--> statement-breakpoint
CREATE POLICY game_bank_transactions_system ON game_bank_transactions TO scm_game_system
  USING (true) WITH CHECK (true);
--> statement-breakpoint

-- Outbox: a game's organiser or members publish its events; the sweep publishes any game event.
CREATE POLICY domain_events_game_insert ON domain_events FOR INSERT TO scm_app
  WITH CHECK (subject_type = 'game' AND audience_club_ids = '{}'::uuid[] AND app_user_id() IS NOT NULL
              AND EXISTS (SELECT 1 FROM games g WHERE g.id = domain_events.subject_id
                          AND (g.organiser_id = app_user_id() OR app_user_id() = ANY (g.member_ids))));
--> statement-breakpoint
CREATE POLICY domain_events_game_system_insert ON domain_events FOR INSERT TO scm_game_system
  WITH CHECK (subject_type = 'game' AND audience_club_ids = '{}'::uuid[]);
--> statement-breakpoint
CREATE POLICY outbox_pending_game_system_insert ON outbox_pending FOR INSERT TO scm_game_system
  WITH CHECK (consumer = 'notifications');
--> statement-breakpoint
CREATE POLICY player_stats_queue_game_system ON player_stats_queue FOR INSERT TO scm_game_system
  WITH CHECK (true);
--> statement-breakpoint

-- Notifications a person owns without a club (ADR 0053): the recipient reads and marks them.
CREATE POLICY notifications_user ON notifications FOR SELECT TO scm_app
  USING (club_id IS NULL AND recipient_id = app_user_id());
--> statement-breakpoint
CREATE POLICY notifications_user_update ON notifications FOR UPDATE TO scm_app
  USING (club_id IS NULL AND recipient_id = app_user_id())
  WITH CHECK (club_id IS NULL AND recipient_id = app_user_id());
--> statement-breakpoint

-- Open public games near a point or in a map box (same expression as the discovery query).
CREATE INDEX IF NOT EXISTS games_discovery_geo ON games
  USING gist ((ST_SetSRID(ST_MakePoint(venue_lng, venue_lat), 4326)::geography))
  WHERE status = 'open' AND visibility = 'public' AND venue_lat IS NOT NULL;
