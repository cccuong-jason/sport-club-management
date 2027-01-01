# 0063. The landing finds the visitor's game on a drawn city

- Status: Proposed (the owner chose direction B of three prototypes, 24 Dec 2026)
- Date: 2026-12-25
- Builds on: ADR 0013 (messages), 0047 (ward outlines), 0053 (games), 0055 (map and location privacy),
  0059 (game card), 0061 (the invisible player), 0062 (landing, Games and Home answer different questions)
- Superseded in part by: [0081](0081-the-landing-is-a-changing-room-and-a-lit-city.md) (everything one sees: drawn city, pins, cards, answer strip). Its logic, its address and its
  privacy rules stay.
- Amended by: 0066 (one picker card and sheets instead of the trays; the ball tells the level)
- Replaces: the landing's part of 0061 (the line of players in the hero)

## Context

The landing explained the app and then showed four games. The owner's rule for the new one: its spine is
finding a game that suits the visitor. There may be many games open, a few, or none, and the page must be
honest and useful in each case, on a phone, before anybody signs up.

## Decision

### Say it, see it, join it

- The first screen of a phone holds the headline, the sports, the map with an answer on it, and the way to
  join. Sport, days, area and level are all optional, and the page answers after each one.
- **One best answer, then a few cards.** The answer is the soonest game that suits everything said. When none
  does, the nearest misses lead and each says what differs ("Another day: tomorrow"). Reasons are words, never
  a score. Without any game the kit asks where you play, and the button opens the first game with the choices
  filled in.
- The matching is one pure module (`lib/finder.ts`) that server and browser share, so both always agree.
- `/games` stays the place to browse: live map, every game, filters. The landing has no map library.

### Three zones, told apart by surface and space (amended 25 Dec 2026)

The owner found the first version one mass of text: headline, sports, days, levels, area names and the cards'
title floated on one green at nearly one size.

- **Promise, choices, answer.** The headline stands on the court's deep colour. The questions stand on a tray of
  their own (cream, or the dark theme's surface). The map and its answer are one panel with its own edge, and
  the cards are a section on the page's ground. The tray and the panel lean the same way. No divider lines,
  outlines, chips or badges, and nothing of the choices lies on the map.
- **Each question is asked in a few words and offers a few answers.** Four sports, those with most games in the
  city; today, tomorrow and the weekend. The rest is behind one word ("More sports", "Another day"), which is
  a `details`, so it opens without JavaScript. A chosen answer always comes out from behind it.
- **No counts under the days.** A day we know to have no game is quieter and says so to a screen reader; when
  the list was cut it says nothing.
- **The levels keep their four poses,** smaller than the sports. A closed line with the present answer would save
  four words, but the poses explain the levels faster than the words do, and a phone shows them after the map.
- **The map names only areas with games, five at most,** quieter than the time at the best game. A map without
  any game names a few, because there it asks where the visitor plays.
- **The answer strip gives a reason only when it adds something:** what differs, how far, or the level. The day
  and the sport can be seen already.
- **On a phone** the order is promise, sports, map with its answer, then days and levels on a second tray. The
  strip stays in sight below the map's place and above it, so a day or a level still answers at once. In the
  document days and levels come before the map, as on a wide screen, so there a keyboard's order differs from
  the phone's.
- First screen of the Vietnamese page, same data: 77 words at 1440 by 900 (138 before) and 50 at 390 by
  844 (86 before).

### Choices live in the address, a position never does

- `sport`, `days`, `area`, `level`, `city`. Every choice is a link, so the page works without JavaScript; with
  it the browser answers in place from the games already in the page and updates the address.
- Unknown values are dropped. The position is asked for on a press only, rounded, kept in the component's
  memory, and never put in the address or sent.
- The choices go along through sign-up. `/games` now reads `area` (where the map opens) and `level` (a filter in
  core, `bandMin` and `bandMax` on the open-game list and pins, with a line that says so and a link that drops
  it), `/games/new` reads `sport`, `date`, `area` and `level`, and a game's back link returns to the choices.
- A `redirect_url` that is not a page of this app is dropped before Clerk sees it (`lib/return-path.ts`).

### Never a wrong number

- The feed is read anonymously, one page per format, cached for a minute. When a page is not the last one we know
  only how far the list is complete. Later days then have no count, totals are not shown, and the page never says
  "none". Picking a sport reads that sport alone.
- A game without a position (the web form does not ask for one) is matched by the area its address names, without
  a distance or a ball. If its address does not name the city, it says that its area is not known.

### The drawn city

- Ho Chi Minh City and Hanoi are drawn: rivers, lakes and the former districts, which people still say, each
  put together from the wards it became (GSO codes). `design/maps/build.mjs` paints OpenStreetMap ward outlines
  (the crawler's file, ADR 0047) and the water of our map's own tiles (ADR 0055) on one grid and traces it into
  a few straight lines, about 5 KB compressed for both. Positions stay true to about 150 m.
- This is a small picture made from the data (a produced work), not a copy of the database, so 0047's rule that
  the repository holds no OSM database still stands. The page shows the credit.
- Balls stand where the venues are. `lib/city-map.ts` places balls, times, names and the kit so that nothing
  covers anything: close balls become one group, a name that has no room on its own area is left out.
- Any other city has no drawing. The visitor picks the city and gets cards. We never show a map we cannot draw.

## Consequences

- The landing is dynamic. Its first load is 114 of 120 KB: the finder replaced class-merging code that the ball
  picture used to bring. The cards' code and the player's motion load after the first paint.
- The headline is still the largest paint (tested).
- One ward of Thu Duc has no outline in OpenStreetMap yet, so that area is a little too small in the drawing. Run
  the script again when it has one.
- Areas on the landing are former districts, while the location sheet offers wards (ADR 0062). A visitor names a
  district; the sheet measures a distance and wants a precise centre.
- The level a visitor picks is a wish for this search. It is not stored and not their level (ADR 0039).
