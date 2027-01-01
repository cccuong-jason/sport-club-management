-- A person's whole inbox and the reminder before a game (ADR 0086): access rules and backfill.

-- Without a club selected, a person reads and marks their own notifications of the clubs they are
-- an active member of. With a club selected nothing changes: these policies do not apply there, so
-- a club's pages still see that club only. Notifications without a club: 0057.
CREATE POLICY notifications_member ON notifications FOR SELECT TO scm_app
  USING (app_club_id() IS NULL AND recipient_id = app_user_id()
         AND EXISTS (SELECT 1 FROM club_members m WHERE m.club_id = notifications.club_id
                     AND m.user_id = app_user_id() AND m.status = 'active'));
--> statement-breakpoint
CREATE POLICY notifications_member_update ON notifications FOR UPDATE TO scm_app
  USING (app_club_id() IS NULL AND recipient_id = app_user_id()
         AND EXISTS (SELECT 1 FROM club_members m WHERE m.club_id = notifications.club_id
                     AND m.user_id = app_user_id() AND m.status = 'active'))
  WITH CHECK (app_club_id() IS NULL AND recipient_id = app_user_id()
         AND EXISTS (SELECT 1 FROM club_members m WHERE m.club_id = notifications.club_id
                     AND m.user_id = app_user_id() AND m.status = 'active'));
--> statement-breakpoint

-- The notifier checks that a reminder still holds: the game is on at that time, and the person is
-- its host or has a confirmed place.
GRANT SELECT (status, starts_at) ON games TO scm_notifier;
--> statement-breakpoint
GRANT SELECT (game_id, user_id, state) ON game_places TO scm_notifier;
--> statement-breakpoint
CREATE POLICY game_places_notifier_read ON game_places FOR SELECT TO scm_notifier USING (true);
--> statement-breakpoint

-- Games already planned get their reminder too: 2 hours before the start, or the last 20:00 in
-- Vietnam before that when it falls between 22:00 and 07:00 (startReminderAt in games/domain).
UPDATE games SET reminder_at = r.at
FROM (
  SELECT id, CASE WHEN local::time >= '22:00' OR local::time < '07:00'
                  THEN date_trunc('day', local - interval '20 hours') + interval '20 hours'
                  ELSE local END AT TIME ZONE 'Asia/Ho_Chi_Minh' AS at
  FROM (SELECT id, (starts_at - interval '2 hours') AT TIME ZONE 'Asia/Ho_Chi_Minh' AS local
        FROM games WHERE status IN ('open', 'locked')) planned
) r
WHERE games.id = r.id AND r.at > now();
