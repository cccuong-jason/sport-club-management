# 0061. Brand colours, Home's opening day and its two bands

- Status: Proposed
- Date: 2026-12-24
- Builds on: ADR 0039 (player card, ratings), 0053 (games for individuals), 0059 (visual system)

## Context

Home opened on today even when today had nothing to join, so the row and the map were often empty. It
said nothing about the match the player had just played, and it ended without a way on. The owner
approved a new Home with brand colours of its own. A first drawing for the logo and a mascot was
rejected the same day; new artwork follows, so this decision covers what does not depend on it.

## Decision

1. **Home opens on the nearest day with a place.** Today stays open while the viewer has something
   on today that is not cancelled, or can join a game today; else the nearest day with such a game;
   else today. `openingDay` (`lib/home-row.ts`) reads only the props both sides get, so server and
   browser agree.
2. **A band for the last match.** The latest score both teams confirmed, over the player's clubs, from
   their own side (`getLatestClubResult`), with the wording following the result. Reports nobody
   confirmed, disputes and walkovers have no score and are not shown. Beside it the player's streak
   of confirmed matches from their card: up to four balls and the dashed next one; the words carry
   a longer streak. Without a result the streak stands alone; without both there is no band.
3. **Rating is offered only when it is possible**: the player played, has a card, the window is open, a
   rating is left and a teammate can be rated (`canRateTeammates`). The web had no such screen, so the
   action leads to a small new page, `/games/rate/[matchId]`; core still decides (ADR 0039).
4. **A closing band** asks for the one missing player and leads to posting a game.
5. **Brand colours** `--brand-tomato`, `-sun`, `-pitch`, `-ink`, `-cream`, the same in both themes. Tomato
   is for bands and the logo tile only. The approved `#ff5b35` gave cream 2.86:1, so tomato is a
   touch darker (`#fb5229`: cream 3.06:1, for the giant score only) and ink darker (`#12261a`: 4.8:1),
   which is the text on it.
6. **Artwork has a slot.** Both bands take an `art` node, drawn as decoration (`aria-hidden`, no pointer
   events). Empty, it reserves nothing.

## Consequences

- One more read per club on Home; it applies no timeouts and takes no locks.
- The bands are drawn by the server; the opening day is the only client code added.
- The logo, icons, mascot and drawn states are still to come and need their own decision.
