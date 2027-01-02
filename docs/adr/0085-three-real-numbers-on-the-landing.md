# 0085. Three real numbers on the landing, from one public count

- Status: Proposed (the owner approved the design; the built band waits for the owner's look)
- Date: 2027-01-02
- Builds on: ADR 0081 (the landing), 0039 and 0053 (what counts as played), 0027 (the venue search), 0067 (areas)

## Context

The owner wants a short, calm band before the comparison (ADR 0084): games finished, sports, venues on the map. Every number has to
be real, and a small number of games does not speak for the product yet.

## Decision

- **`GET /v1/stats`** answers `{ gamesFinished, venues, provinces }` to anybody. Counts only. The API counts at most once in ten minutes per
  process and lets caches keep the answer as long. The web page calls the same function in core (`getPublicStats`), as server
  components do, and keeps its answer for ten minutes.
- **A finished game** was not cancelled, its end is past, and at least two people were in it. In a game that people join one by one
  these are the confirmed places: a no-show does not count, the organiser only with a place of their own. A match of
  two clubs counts once both agreed and nobody called it off or stayed away; one person who runs both clubs is not two. The stored
  status `played` is not asked for, because the sweeper writes it later.
- **Venues** are the rows the map's search shows when nobody filters it, with its own list of statuses, so the two cannot drift apart.
- **Who counts:** the role `scm_player_stats`, which reads games across clubs already, with three more column grants (migration 0084). It was
  for work about one player; it may now also count.
- **From 50 finished games on** the band says so; below that the provinces stand there (`GAMES_FROM` in `lib/landing-numbers.ts`). If
  the counts cannot be read, the page says what the code knows: sports and provinces. Never a zero, never an error.
- **The page stays as it was for caches.** It is drawn for each visit already (sign-in and the choices in the address), so the numbers
  add no new reason; a visit waits for a count only when none is kept yet.
- **In the first screen, not in a band of their own** (owner, 2 January 2027, landing11). The numbers are the changing room's
  scoreboard, joined to the top of the search bar: a strip under the lead covered the balls and, at 1024 px, the second
  shirt. On a phone they are one row of three and the shirts hang between the headline and the board. The heading over them
  says where they come from ("On {brand} now").
- **Nothing lies behind the board.** On a computer it is the left wall of the bench for the balls; where no bench is left beside it, as on a
  phone, they lie on top of it. Its words are never under 13 px.
- **No counting.** The numbers are text in the HTML and only the board rises a little with the page.

## Consequences

- A number can be ten minutes old, and the web and the API may differ for that long.
- The pictures are those of the empty states (ADR 0083): the trophy for games, the magnifier over a pitch for provinces, the pin for venues;
  a football stands for the sports.
- The count reads every finished game. With 50,000 games and 400,000 places it took 48 ms on PGlite; seeded data takes 3 ms.
