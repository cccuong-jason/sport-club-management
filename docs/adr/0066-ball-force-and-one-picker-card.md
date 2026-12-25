# 0066. The ball says how hard: one picker card, and sheets for the answers

- Status: Proposed (owner approved the idea "ball force", 26 Dec 2026)
- Date: 2026-12-26
- Builds on: ADR 0059 (the renders), 0063 (the landing's finder), 0064 (the first questions), 0065 (the cast)
- Replaces: the four poses that stood for a level (0063, 0064, 0065), and the landing's two trays of questions (0063)

## Context

The landing's questions were lists on a tray: four sports, days and levels as text, "more" behind a chevron. The
owner found them cheap and without a focal point. The level was told by four people, and a person must not stand for
a level, whatever they do. On a phone the first screen was still text and zones that ran together.

## Decision

### The ball tells the level

- `components/sport-art/BallForce.tsx` is the one picture of a level, for every sport: **1** the ball lies still with
  its shadow under it, **2** it bounces on the spot, **3** it flies out over the top edge with wind behind it, **4** it
  tears the picture's corner open. The tear is a real hole: the page shows through it, with a torn paper rim and a few
  pieces of that court.
- **No level chosen is not a state of force:** a large ball stands at the edge, cut by the picture. No sport chosen: up
  to three balls, those played most in the city, the first of them large, on a painted court.
- A shuttle leads with its cork, also in a bounce (it turns over at the top). In table tennis the bat stays on the
  court and only its ball moves. Both come from the pictures we have.
- It has two views: `card` (room for words on the left) and `tile` (sheet rows, the first questions). Each sport names
  the piece of its court without a line where words stand (`PIECES`, `lib/sport-art.ts`).
- One element is the ball in every state, so a new level moves it there. Only `transform` and `opacity` move. A bounce
  repeats only while it is on screen, and reduced motion shows each state still; the still picture says it by itself.

### One picker card, and nothing that says "press here"

- The landing asks with one slanted card: sport and level on the court, the day on cream paper. Its three parts are
  buttons with full names ("Level: For fun") that share the whole card, 44 px at least. No chevron, icon, underline or
  outline marks them (owner's rule); size, a pressed state and the focus ring do.
- The answers live in sheets: a native modal `<dialog>`, from the lower edge on a phone, in the middle of a wide
  screen, always with a visible way out. The button opens it by `commandfor`, so it works before and without our
  JavaScript; a browser that does not know it yet is helped by one handler. In a sheet an answer is still a link.
- The weekend is an answer of its own on every day. On a Saturday it is today and tomorrow; on a Sunday the days go one
  further, to the end of the next one.
- One answer closes its sheet. Later days can be several, so theirs stays open. Each sheet has "any" to clear.

### The first screen is three blocks

- Headline, picker card, map with the best game. On a phone of 390 by 844 all three are visible, with the button. The
  area and "Near me" stay on the map; the areas are a sheet too. A city without a drawing keeps its list on the page.
- A wide screen has the headline over the card on the left and the map beside both.
- The answer says each fact once: time and day, the venue, then what differs. When that is the day, it says "not the
  day you picked" without the date again. Nothing is cut: a long venue takes a second line.

### Where a level stood with a person

- The landing and the first questions (`/welcome`, both the four buttons and the large picture) now use the ball. There
  the figure rests for that one question.
- Nothing else asks for a level with a person. The game form's level fields are plain selects, cards use `LevelMark`,
  and the figure a player chose for the profile says nothing about a level, so these stay.

## Consequences

- On a phone the page's text is still the largest paint. That is why "every sport" has a painted court and not a photo,
  and why its large ball shows clearly less than the lead text takes (a test holds the margin). With a sport
  in the address the court's photo is larger than the text and can be the largest paint, so it is asked for first and
  stays under 20 KB (a test holds that). Grass was 100 KB; its file has detail only in the piece the card shows.
- Only the chosen sport's court is loaded. The sport sheet loads the small balls when it opens.
- Without JavaScript the sheets need a browser with `commandfor` (Chrome 135, Firefox 144, Safari 26.2).
- A bounce on screen goes on until a level is changed, the page scrolls on or reduced motion is set. If that is too much,
  a number of repeats in `styles/ball-force.css` ends it.
- A new sport needs its `PIECES` entry besides what ADR 0059 asks.
