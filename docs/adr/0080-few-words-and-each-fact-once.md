# 0080. Few words, each fact once, one calendar page per game

- Status: Accepted (owner approved the drawings, 1 Jan 2027)
- Date: 2027-01-01
- Amends: [0078](0078-panels-a-dock-and-five-places.md) (lead sentences, the tear-off sheet beside an hour, the stage
  on Home), [0062](0062-home-is-the-players-page-and-asking-for-the-location.md) (the parts of Home)

## Context

The first build of the new layout explained itself: a lead sentence under every heading, a greeting, and the same day or
count two or three times on one card. On a wide screen it was a stretched phone page.

## Decision

- **Little text.** No sentence under a heading and none that repeats the data. A full sentence only for an empty
  state, an error, consent or a decision.
- **Each fact once per card**: "7 places left" or "5/12", never both.
- **Colour has one job.** Sand ground, white panels, green for what is the player's. Tomato for the one main action of a
  section and for the shirts of who joined; yellow only for what waits, and said in words for screen readers. A
  sport's own colour stays inside its photo.
- **Day and hour are one object.** The next game is a calendar page with the hour as its figure; a list row starts with the hour
  and has the date beside it. No tear-off sheet beside an hour.
- **Nothing scrolls sideways**, nothing is cut off or under a bar.
- **Shared parts** (`components/game`, `styles/game-parts.css`): `GameRow`, `GameCell`, `DayStrip`, `NumberTiles`,
  `PhotoHead`, `PlayerShirts`, `OpenGame`.
- **Home** is the next game, what waits, the week and games for the player. The card in short, the last result, the streak
  and the list of teams are gone from it: each has its own page.
- "Create a game" is in the header from 1024px.

## Consequences

- Wide and narrow screens are drawn and judged each on their own (1440, 1280, 390, 360).
- The streak and the last result are shown nowhere for now. Core still reads the result (`getLatestClubResult`).
- A captain finds open team matches on Games, no longer from Home.
