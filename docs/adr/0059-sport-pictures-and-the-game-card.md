# 0059. Sport pictures, soft shapes and one card per game (visual system v13)

- Status: Proposed (owner approved the v11 and v13 mocks, 24 Dec 2026; owner reviews the UI)
- Date: 2026-12-24
- Supersedes: the visual system v5 in [0051](0051-player-first-shell-and-multi-sport-brand.md) (sharp
  corners, Barlow Condensed, drawn courts, card v5). Its shell and navigation stay.
- Changed by: the amendment below (the card), and [0062](0062-home-is-the-players-page-and-asking-for-the-location.md)
  (Home)
- Relates to: [0053](0053-games-individual-players-join.md) (who may see the players),
  [0055](0055-map-stack-and-location-privacy.md) (map stack, location privacy),
  [0056](0056-match-attendance-and-organiser-note.md) (who is going),
  [0057](0057-host-reliability-schedule-and-district-labels.md) (host reliability)

## Context

The v5 look was correct and cold: flat black and white blocks where every sport looked alike. The
owner asked for a product that feels like sport, stays easy to read, and is soft instead of stiff.
A round of chips and badges on the cards was tried and dropped: too busy.

## Decision

### Pictures

- One Blender scene per sport (`design/3d`) gives every picture: the wide hero, the ball
  cut out, the empty court. They are our own renders, so there is no licence to track.
- Files are static, versioned WebP in `public/sport` (`lib/sport-art.ts`); a new render gets a new
  version. No image service, no client code. A sport without a render gets the picture with every
  ball, and a card without a ball.
- White text lies only on a shade mixed from the sport's own deep colour, dark enough over the
  white court lines (`tests/tokens-contrast.test.ts`, `e2e/card-contrast.ts`).

### Shapes and type

- Corners are soft everywhere: 18px buttons and fields, 26px game cards, 28 to 44px panels.
- Nunito 800/900 for headings, times and numbers; Be Vietnam Pro for the rest.
- No chips and no badges on games. A state is a sentence, a count or a shirt.

### One card per game

- `GameCard` is one collectible-style card, 516px high everywhere: a foil frame in the sport's
  colour, title and time, the ball breaking the frame, a shirt per place, the host, the venue,
  three facts, and a button with "3/4" and a segment per place. It is our own frame: no card
  brand's look, logo or type.
- **Shirts are the real numbers.** Filled is taken, dashed is open, the glowing one with "?" is the
  viewer's to take. Shirts are blank and stand on either side in turn: who plays is shown only to
  those who joined (ADR 0053), and the card does not know sides. Shirts lie in front of the ball,
  so none is hidden. From 2 to 40 places the size follows from the room (`sideLayout`).
- A match between two teams has two shirts: the two teams. Core has no squad size to show.
- Each state has the same card: joined (the viewer's shirt is yellow, the button is white and links
  to the game), offered, asked, waiting, full, locked, cancelled (grey, struck through).
- No money on the card, as before; the confirm step says it.
- The drawing (`GameCard`, `GameAction`, `Shirts`) has no server or client code and gets its words
  as props, so the server card, the landing page and the create form's preview share it.
- Tilt and foil are for a mouse without reduced motion: a small chunk loaded when the pointer first
  enters a row.

### Home

- The hero is the viewer's real next match on its sport's picture, with the time written twice: giant,
  where the ball never covers a digit (owner's review; the mock had it partly behind), and in the
  sentence. The ball rolls in as a short film for football only,
  and only without reduced motion, data saving or a slow connection; the still image is the LCP.
- The team in the hero is shirts too: who is going out of the players this pitch needs ("6/7", from
  the pitch type). This changes ADR 0051's "a head count has no denominator": the denominator is the
  pitch's, never the club's size, and is left out when the pitch is unknown.
- Seven days on a curved line; the day's games as cards, a short day filled up with other days'
  games under their dates; only games with a place to take (or already joined), never full ones; a
  live map of the same games, loaded when it comes near the view. Choosing a ball on the map flies
  to that pitch at street zoom and names it; "Back" restores the view.
- Home no longer has filters by format, price and level: the approved page has none, and Games has them.
- Distances and "near you" counts are worked out on the device from a rounded position that is
  never sent, stored or logged (ADR 0055).

## Consequences

- Pictures cost bytes instead of code: a card loads its ball and court (8 to 60 KB), lazily.
  First-load JS stays under the 240 KB ceiling, but `/games` and `/home` have less than 1 KB left.
- `mask-image`, `:has()` and `color-mix()` are required (all evergreen browsers since 2023).
- Pages that still use older pieces (the club dashboard, /ops) take the tokens, so they match in
  colour and corners until they get their own pass.

## Amendment, 24 Dec 2026: a simpler card

After using the card the owner asked for less on it. What changed from "One card per game" above:

- **No host row.** The host, their record and the start and end are on the game's page. A match between
  teams still names the host team in its title.
- **The shirts are on the button**, in place of its segment bar, so how full a game is stands once, with
  the count and the verb. One row up to 12 places, two up to 24, three up to 40 (`rowLayout`); the button
  has one height, so cards stay equal. A place kept for the viewer counts as taken. With an unknown capacity
  only those who are in are drawn and counted.
- **The level is a mark** (`LevelMark`): a tick in a disc, two peaks, a low hill or two heads, with one or two
  words. When the viewer's level is unknown, the disc has an up and a down mark ("from, to") beside "2–4":
  recognised as a level, and compared with nobody. The whole sentence is for screen readers and on the game's
  page.
- **The last fact is the most useful true one** (`factsOf`): the positions still wanted (two at most), else the
  host's rate or "never cancelled", else nothing. The length is gone, and a new host is not labelled.
- "1h20 left" stands under the verb, where it matters.
- The venue's second line is the district only. The day comes before the sport, which the ball shows too.
- The card is 468px high instead of 516px, with more of the picture in view.
- On a phone's Games sheet the docked action is the words and the count on one line, so it does not cover the
  card; at the end of the scroll it lies on that line of the card's own button.
