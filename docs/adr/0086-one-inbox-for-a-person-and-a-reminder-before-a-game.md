# 0086. One inbox for a person, and a reminder before a game

- Status: Proposed (the owner asked for both on 2 Jan 2027)
- Date: 2027-01-02
- Amends: [0029](0029-domain-events-and-notification-delivery.md) (inbox, reminders),
  [0053](0053-games-individual-players-join.md) (the game sweep), [0082](0082-push-to-the-mobile-app.md) (its last open gap)

## Context

Somebody who plays without a club gets notifications about games, but every API route that lists them is under
`/v1/clubs/{clubId}` and needs a membership. Somebody with two clubs has to look in two places. And nothing reminds a
player that a game starts soon: only club matches had that.

## Decision

### The inbox of a person

- `GET /v1/me/notifications`, `POST /v1/me/notifications/{notificationId}/read`, `POST /v1/me/notifications/read-all`
  and `POST /v1/me/notifications/{notificationId}/receipt`. Same query, paging and answers as the club routes, which
  stay as they are. The unread count is `unread` in the page, over the whole inbox.
- **What is in it:** the person's own notifications (games, no club) and those of every club they are an active member
  of. Somebody who left a club no longer sees that club's, as on the club route.
- **Each row says what it is about:** `clubId` (null for the person's own) and `gameId` (null when it is not about a
  game). `id` never changes: it is the id to mark read or acknowledge, and the `notificationId` of the push.
- **Same functions, no club:** the repository functions take a club context or only a user. Row security has its own
  policies for the second case (`notifications_member`, `notifications_member_update`). They apply only while no club
  is selected, so a club's pages are fenced in exactly as before.
- **Paging** compares with the stored row of the cursor. The cursor holds milliseconds and the column microseconds, so
  a second row written in the same millisecond used to be skipped. This fixes the club list too.

### The reminder before a game

- **Who:** the host, playing or not, and every player with a confirmed place. Not the waitlist, an offer or a request.
- **When:** 2 hours before the start. When that moment falls in the default quiet hours (22:00-07:00 in Vietnam), at
  the last 20:00 before it: a game at 06:00 is announced the evening before, one at 00:30 at 20:00 that evening. The
  moment is the same for everybody in the game.
- **Not for a latecomer:** a game made, or moved, after that moment gets none, and neither does a player whose place
  was confirmed after it. They have just read the time.
- **Kept on the game:** `games.reminder_at` is set when the game is made and when its start changes, and cleared when
  the reminder is sent. The game sweep (every minute) publishes one `game.starting_soon` event per game.
  `scheduled_reminders` was not used: it is filled by events, and making a game publishes none.
- **Once per person, game and start time.** The dispatcher leaves out who was reminded of this game at this start. When a
  game moves after its reminder, everybody still in it is reminded again before the new start (the owner's decision,
  2 Jan 2027). Moved back to a start they were already told about, they are not. When the new moment has already passed,
  nobody is: the message about the change says it.
- **Checked again on the way.** The dispatcher, and the sender for a push that waited, ask whether the game is still on
  at that time and the person still in it. Otherwise nothing goes out (`recipient_absent`).
- **Category `reminders`,** like `match.starting_soon`: it is sent by the clock. `matches` is for what somebody did, and
  a person can switch one off without the other.
- **Ends at the start.** No push arrives after it.
- **No SMS.** SMS stays with the owner's list of critical messages (ADR 0030).
- **Quiet hours of one's own hold it,** unlike the reminder of a club match: it is timed to avoid the night, so what
  falls in somebody's quiet hours was meant to be quiet. Whoever has quiet hours from before 20:00 until after the
  start gets it in the inbox only.
- **Text:** place and time, on the locked screen and in the app.

## Data model

`games.reminder_at timestamptz null`, with a partial index; `notifications_inbox_idx (recipient_id, created_at, id)`;
`game.starting_soon` among the event codes. Migration 0082 is additive. Migration 0083 has the policies, the notifier's
read access to `games(status, starts_at)` and `game_places(game_id, user_id, state)`, and sets `reminder_at` for games
already planned.

## Consequences

- The migrations come first, then API and worker in any order. Only the worker writes the new event, so an older API is
  not disturbed by it.
- A reminder has normal push urgency, so a phone in deep sleep may show it some minutes late.
- The mobile app opens a game from `gameId`, in the list as in the push.

## Alternatives considered

- **One reminder per person at a time of their own quiet hours:** two players of one game would be told at different
  times, and the sweep would read everybody's settings. The sender already respects them.
- **Bypassing quiet hours, as for club matches:** would wake people for a game they were told about at 20:00.
- **The inbox as a client-side merge of the club lists:** cannot page, and still needs a route for people without a club.
