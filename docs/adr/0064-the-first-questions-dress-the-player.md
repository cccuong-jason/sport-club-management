# 0064. The first questions dress the player

- Status: Proposed (owner's brief, 25 Dec 2026)
- Date: 2026-12-25
- Amended by: 0066 (the ball, not a pose, tells how you play)
- Builds on: ADR 0039 (levels are earned; the player card has its own consent), 0051 (never a wall), 0061 (the
  invisible player), 0062 (Home, and how we ask for the location), 0063 (the landing's finder)

## Context

A new account landed on a Home that knew nothing about it. `/onboarding` only joined or created a team, which
most new players do not want yet. The landing had already asked what suits a visitor and then forgot it.

## Decision

### Four small questions, one figure

- `/welcome` asks, one at a time: which sports, where, how you play, and the name on the shirt. The one figure
  on the court is the progress: a shirt with a question mark gets its colours, shorts and ball, then boots on the
  drawn city, then a pose, then a body and a name. Assistive technology hears "Question 2 of 4".
- "When do you play?" was dropped: with it the third question no longer fits a small phone in one look.
- Each way of playing is a held pose of its own (crouch, reach, run, the sport's action), on the figure at once and
  small on its button. One yellow button per screen is the way on; choices and "skip" are quieter. On a 320 x 568
  phone it is reachable without scrolling.
- A game past its leave cut-off says "leaving counts as late" on its join button, everywhere the card is used; the
  message after a join only says there is a place. Messages stand at the top, clear of the cards' buttons.
- Every question can be skipped, "Later" leaves at once, and Back goes back one question (the step is in the
  address, the answers wait in the tab). At the end stand at most three real games that take players, one per
  sport before a second of any; a near miss says what differs; without any, the button opens a game.
- Each picture is one small component (`WelcomeFigure`, `OwnFigure`, `TeamPicture`), so new drawings can take
  their place. After the questions the player is somebody: no question mark at the end, on Home or on the team
  page.

### Who sees it

- A new account without a destination: Clerk's fallback after sign-up, and the landing's general links. What the
  landing asked is not asked again. `/welcome` itself sends on anybody with a team, a game or an answer.
- Whoever signs up for one game, or to open one, goes straight there. Home never redirects; it shows one line that
  invites. Existing players see nothing new.

### What is kept, and where

- `player_preferences`, one row per user: sports, the level of game they look for, and how the questions ended.
  Forced RLS on `user_id`, gone with the account, part of the data export (which, as before, needs a player
  card). The migration only adds a table.
- **That level is a wish, not a level.** It orders suggestions and is the first filter on Games. No other user can
  read it, and no card shows it as the player's level.
- **Position and picked area are not kept in the account** (ADR 0062). The device picks the games at the end from
  cards the server drew without knowing where the player is, and no link there carries the area, because links are
  fetched ahead. The exception is unchanged: choices made on the landing are in that address (ADR 0063).
- The sport once kept in the browser (`scm-sport`) moves to the account and is removed.
- The player card is only offered, after the games, with its own consent (Decree 13). No phone, birthday, photo
  or notifications.

## Consequences

- Another device does not ask the questions again, but it does ask for the location once: it cannot know it.
- `/onboarding` is only about teams: find mine, or bring mine here.
- Games opens on the saved sport only if there is exactly one, because its filter holds one. This is done on the
  server, so the page's code did not grow.
- Clerk's forms take our colours, type and corners from tokens (`components/auth/look.ts`).
