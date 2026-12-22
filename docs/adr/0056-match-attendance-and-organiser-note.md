# 0056. Attendance on club matches and the organiser's note

- Status: Accepted (Home v5 is owner-approved)
- Date: 2026-12-22, addendum 2026-12-23 (notifications by answer)
- Relates to: [0021](0021-matches-cross-club-tenancy.md) (cross-club tenancy),
  [0024](0024-match-lifecycle.md) (match lifecycle),
  [0029](0029-domain-events-and-notification-delivery.md) and
  [0030](0030-player-channels-webpush-sms.md) (reminders and channels),
  [0034](0034-storage-portability-and-crawl-scale.md) (database roles),
  [0039](0039-player-card-and-peer-ratings.md) (rosters after a match)

## Context

Home v5 shows a player's next club match with "6/7 confirmed", what the player still has to do
("you have not confirmed"), and practical words from the organiser (kit colour, how the pitch fee
is paid). A confirmed match (ADR 0024) binds two clubs but knows no people before it is played:
RSVPs belong to a club's own events, and match rosters (ADR 0039) are written after the match and
record who played.

## Decision

### The roster is the club's active members, live

A side's roster is every active member of its club at the time of reading. Nothing is copied when
the match is confirmed: someone who joins the club is pending at once, someone who leaves drops
out of the counts together with their answer. `match_attendance` holds a row only for a person who
answered; no row means `pending`.

There is no squad selection. A club with more members than the format needs counts all of them
(`6/20`), and members who will not play answer `absent`.

### States and who sets them

`pending`, `going`, `absent`. The player sets their own; a captain (club admin) sets any member's
of their own club. Setting `pending` withdraws an answer. Changes are allowed while the match is
`confirmed` and strictly before kick-off, for captains too, under the match row lock, so an answer
cannot race a cancellation. A person who is in both clubs can be `going` with one side only
(`attendance_on_other_side`).

The row keeps the current answer, when it was given and by whom. Every change is also appended to
`match_attendance_log` (from, to, actor, time), which the app cannot update or delete. Answers do
not feed reliability or player cards: what counts there is the confirmed roster.

### Who sees what

- Members of either club read counts for both sides on the match (`going`, `absent`, `pending`,
  `rosterSize`).
- Members of a club read their own side person by person, as they do for club events. This is
  where a captain sees who is pending.
- Nobody reads the other club's names or answers. The public post and the share link carry nothing.

`match_attendance` and its log are plain tenant rows (`club_id = app_club_id()`), so counting the
other side needs a wider read. One new role does only that: `scm_match_counts`, switched to for a
single query inside the match transaction. It still runs in the club's context: RLS limits it to
the acting club's matches and to the members and answers of their two clubs, and column grants
leave out names, contact data and times.

Alternatives considered:

- _Shared rows readable by both clubs, stripped in the repository_: roster size would still need
  the other club's `club_members`, and widening that policy for `scm_app` weakens every query.
- _A stored counts projection_: every membership change would have to update every upcoming match.
- _A `SECURITY DEFINER` function_: forced RLS makes it depend on who owns the tables, which differs
  between the self-hosted database and Supabase.

### The organiser's note

`match_organiser_notes`: one short text (280 characters) per match, written by the host club's
captain once a guest accepted (`pending_deposit` or `confirmed`) and until kick-off, read by both
clubs' members. The post's own `note` is different: it is public and written before anyone
accepted. RLS lets only the host club write the row.

### Match reads

`MatchView` gains `attendance` (null unless the match is confirmed or was played), `organiserNote`
and `viewerTodo.needsAttendance` (the viewer is pending and can still answer). A list of matches
loads them for all its matches in one pass.

### Reminders

_Changed by the addendum below: the 3 h reminder is now part of "match starts in 3 hours"._

Acceptance schedules two more reminders next to the existing ones, 24 h and 3 h before kick-off
(`scheduled_reminders`, `attendance_24h` and `attendance_3h`). Both publish
`match.attendance_reminder`. Recipients are resolved when the event is dispatched: active members
of both clubs without an answer, and nobody while the match is not confirmed. A cancellation or
expiry cancels them like the others. They go by push and email; SMS stays with the owner's critical
list (ADR 0030). Quiet hours hold the first one back but not the last.

## Consequences

- Migrations 0059 (tables, codes) and 0060 (RLS, role). `scm_match_counts` is new for the web and
  API logins; `pnpm db:migrate` grants it (ADR 0034), and split logins need the bootstrap run again.
- Matches accepted before this release have no attendance reminders; answers work for them.

## Addendum (2026-12-23): notifications follow the answer

The owner answered both open questions: no squad selection, and a member who answered `absent`
gets no more reminders for that match.

| Answer | 24 h before | 3 h before | Match cancelled | Everything else (result, captain duties) |
| --- | --- | --- | --- | --- |
| `going` | nothing | "starts in 3 hours" | sent | sent |
| `pending` | "are you coming?" | one message: "starts in 3 hours, are you coming?" | sent | sent |
| `absent` | nothing | nothing | sent | sent |

- **Only reminders to turn up are muted**, in the app and on every channel: the rules with
  `mutedForAbsent`, `match.starting_soon` and `match.attendance_reminder`. A cancellation still
  goes out. A confirmed match cannot change its time or venue today; an event for that, if one is
  added, reaches everybody unless its rule says otherwise, which is what the owner wants.
- **A captain keeps the captain's duties** (owner decision). An absent captain still gets "confirm
  the result", dispute decisions and appeals, and deposit messages: they are about running the
  club, not about playing.
- **The answer is per club**, like the row. Someone in both clubs who is absent for one side still
  gets the reminders as a member of the other.
- **The answer is read twice**: when the event is dispatched, and again just before each push, email
  or SMS goes out. A message held by quiet hours or an SMS fallback waiting its 10 minutes is
  cancelled with `recipient_absent`. Withdrawing the answer (`pending`) ends the mute.
- **One reminder at 3 h.** `match.starting_soon` picks its message by the recipient's answer:
  `matchStartingSoon`, or `matchStartingSoonUnanswered` for a pending member of a confirmed match.
  Both keep the SMS fallback of "starts in 3 hours" (ADR 0030) with the same SMS wording.
  `attendance_3h` is no longer scheduled, and rows scheduled earlier are skipped when due.

Migration 0063 adds the delivery code `recipient_absent`.
