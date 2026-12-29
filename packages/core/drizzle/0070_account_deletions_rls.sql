-- Deleting an account (ADR 0069): access rules.
--
-- account_deletions, like users, is read and written by the service login only: 0001 gives scm_app
-- every new table by default, so that is taken back.
REVOKE ALL ON account_deletions FROM scm_app;
--> statement-breakpoint
-- A past game outlives its host without their name: the log's snapshots of it are cleared. Nothing
-- else in the log can change.
GRANT UPDATE (player_name) ON game_events TO scm_game_system;
--> statement-breakpoint
-- The organiser of a game never changes, with one exception: the transaction that deletes this
-- very organiser's account (it says so in app.forget_user) hands their past games to a nameless
-- stand-in. scm_app cannot use it: its policies bind organiser_id to the acting user.
CREATE OR REPLACE FUNCTION games_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  counters text[] := ARRAY['confirmed_count', 'offered_count', 'waitlist_count', 'request_count',
                           'slot_taken', 'member_ids', 'updated_at'];
BEGIN
  IF NEW.organiser_id <> OLD.organiser_id
     AND (app_user_id() IS NOT NULL
          OR current_setting('app.forget_user', true) IS DISTINCT FROM OLD.organiser_id::text) THEN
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
