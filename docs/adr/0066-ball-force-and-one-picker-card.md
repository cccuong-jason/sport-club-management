# 0066. The ball says how hard: one picker card, and sheets for the answers

- Status: Proposed (owner approved the idea "ball force", 26 Dec 2026)
- Date: 2026-12-26
- Builds on: ADR 0059 (the renders), 0063 (the landing's finder), 0064 (the first questions), 0065 (the cast)
- Replaces: the four poses that stood for a level (0063, 0064, 0065), and the landing's two trays of questions (0063)
- Superseded in part by: [0081](0081-the-landing-is-a-changing-room-and-a-lit-city.md) (the landing's picker card, sheets and calendar). The ball as the level stays on `/welcome`.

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

### One picker card, and a quiet mark that there is more to choose

- The landing asks with one slanted card: sport and level on the court, the day on cream paper. Its three parts are
  buttons with full names ("Level: For fun") that share the whole card, 44 px at least.
- Sport and level each end in one small open wedge. It is drawn like a letter of that word: its colour, weight and slant,
  much smaller, on the middle of its small letters. It counts as a letter when the name is sized, so it never reaches
  the ball. It moves a little on hover, focus and press, never by itself. The first version had grey line chevrons,
  which looked cheap, and then nothing, which told nobody that the names can be pressed (owner, 26 Dec 2026). A solid
  triangle, a pair of wedges and a brush tail were tried too; the triangle read as a form control, the others were
  not readable at this size.
- The day has no wedge. It is a page of a calendar: the date, the weekday, the month, and a lower corner that lifts.
- The answers live in sheets: a native modal `<dialog>`, from the lower edge on a phone, in the middle of a wide
  screen, always with a visible way out. The button opens it by `commandfor`, so it works before and without our
  JavaScript; a browser that does not know it yet is helped by one handler. In a sheet an answer is still a link.
- One answer closes its sheet. Each sheet has "any" to clear.

### The day is picked in a calendar

- The day sheet is a month calendar, Monday first, as anybody knows it. Above it stand "today", "tomorrow" and
  "weekend" (on a Saturday that is today and tomorrow, on a Sunday the next one); one press on these answers and closes.
  In the grid a press adds a day or takes it off, and the sheet stays open until "Done", its one way out.
- **Reach:** today and the thirty days after it (`PICK_DAYS`, from `DISCOVERY_LIMITS.matchMaxWindowDays`), in Vietnam's
  days whatever the browser's time zone. Days gone by and days out of reach are small faint numbers, not links, and there is
  no way to a month without a day to pick.
- The months lie side by side in a row that scrolls. So the arrows are plain links to the next month and work without
  JavaScript, a finger can swipe, and the height never changes. An arrow puts the focus on the month's name, which is
  how a screen reader hears the change. Each month is a table; each day's name is its full date.
- A day with a game that suits the other choices carries the ball of its first one. Every day that can be
  picked is in full ink, so the ball alone marks a game; of a day known to have none only a screen reader hears it.
  A day we have not read is neither: it never says "none".
- **The data follows.** The landing reads all thirty-one days. Discovery takes thirty days in one read, so the last day
  is a read of its own. The page still carries the soonest 60 games. When that list stops before a picked day, the server
  reads the day by itself (`loadLandingDays`, about 60 games more for all such days together).
- **The card** shows "26", "26-27" for days in a row, "28, 30", and each date with its month when there are two
  ("30/12, 2/1"). More than the line holds is a count ("5 days"); the button's name still lists them all.
- **A far day survives.** `/welcome`, the way back from a game and `/games` accept the same thirty-one days. The Games
  page keeps its strip of 14; a later day, which only a link can ask for, stands at the strip's end with its month
  ("25/1"). That page shows one day or all of its strip, so several days with one beyond the strip open on the first.
- The calendar's code comes with the code of the next cards (`late.ts`), after the page or with the first press on the
  day. Until then the server's own calendar stands there, where every day is a link.

### The first screen is three blocks

- Headline, picker card, map with the best game. On a phone of 390 by 844 all three are visible, with the button. The
  area and "Near me" stay on the map; the areas are a sheet too. A city without a drawing keeps its list on the page.
- A wide screen has the headline over the card on the left and the map beside both.
- The answer says each fact once: time and day, the venue, then what differs. When that is the day, it says "not the
  day you picked" without the date again; the cards further down say it the same way. Nothing is cut: a long venue takes a second line.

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
