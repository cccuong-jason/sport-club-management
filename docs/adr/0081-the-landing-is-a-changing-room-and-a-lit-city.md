# 0081. The landing is a changing room and a lit city, and the common flat style

- Status: Proposed (the owner approved the prototype; the built page waits for the owner's look)
- Date: 2027-01-01
- Builds on: ADR 0013 (messages), 0055 (location privacy), 0063 (the finder's logic and its address), 0061 (the logo)
- Replaces: in [0063](0063-the-landing-finds-your-game.md) everything one sees (the drawn city with pins, the cards, the answer
  strip, the trays); in [0066](0066-ball-force-and-one-picker-card.md) the landing's picker card, sheets and calendar. The questions of `/welcome` keep
  their drawn city (0064) and the ball that tells a level.

## Context

The landing found a game, but it looked like a form over a map. The owner asked for one bold picture with things to
touch, and approved a prototype. The same style comes to the app later, so its colours and its display face are
shared tokens from the start.

## Decision

### The common style

- Three hard tones per thing. No gradients, no shadows on panels. A dry-brush edge only where light meets shade.
- Pictures break out of a flat rounded panel. Buttons are slanted (`clip-path`).
- Tokens `--flat-*` and `--wall-*` (`styles/tokens.css`), the same in both themes. The main action stays `--main`.
- Display face: **Saira**, one cut (900, italic), token `--font-display`. Self-hosted, OFL 1.1. Only the landing uses it for now.
  It leans as a whole, so the rule of [0075](0075-facts-stand-upright-in-a-face-of-their-own.md), one slanted text per page, does not hold for the landing. There only this
  face leans: lead text, labels and the facts on a card stay upright. The rule holds for every other page.

### Independent sections

Header, changing room, city and sport panels each have their own component, stylesheet (`styles/landing/<section>.css`)
and effects file. They share the choices (`useFinder`) and nothing else. `Finder.tsx` is the one place that knows their
order, so a section can be moved, joined or added.

### The choices

Sport, day and area are asked; each answer is a link, and the address is the one of ADR 0063. A level, several days
and days further off still work in an address and are said on the page, but have no control in the bar. The
position is asked for on a press, rounded, and never goes into the address.

### Which game lights which court

The city is an illustration: a court stands for a sport, never for a venue. The card says the area in words.

1. Games that fit come soonest first. Each takes the first dark court of its sport (`lib/courts.ts`).
2. Futsal shares the two football courts, table tennis the badminton court, each with its own ball over it. The phone's
   picture has one football court.
3. The number is the number of games, not of courts. Games without a court are reached by "See all games", which
   stands there only when there are some.
4. A list that was cut says "12+", and never "0": with nothing found yet it says how far it has looked.
5. No game: the number is 0 and the action is "Open a game", with the choices filled in. Not loaded: its own words and "Try again".

A card shows time, area, day and places left. Never who opened the game, their note or the venue.

### Links for a visitor

Every signed-in page sends a visitor without a session back to the landing, so the menu goes through sign-in with the way
back to the page it names. "Find a game" needs no account and leads to the city.

### Effects

- The server draws a complete still page; scenes are placed in CSS with container units (`--u`, one unit of the picture).
- Effects load after the page's load event; the city's and the panels' when their section is near. They add decoration and set
  styles, and React does not know them.
- One frame loop per section, only while it is in view and the tab is shown. Reduced motion: no loop, balls at rest, courts lit.
- The small lead text is solid: no ball rests on it or passes behind it, thrown ones bounce off.
- The room has `touch-action: pan-y`: a finger that starts on a ball still scrolls the page.
- Without JavaScript: title, links, the questions, and the games as a list.

### Pictures

`design/landing/build.py` cuts them from the renders (sources in `design/landing/blender`). Names carry a version and are
cached for a year. A scene has a wide and an upright picture; a turning ball is one sheet per sport, loaded when it is shown.

## Consequences

- The headline is the largest paint. It is one block of text and slides in by `transform` only. The scene covers the whole screen, and
  browsers leave such a picture out of that measure: it comes after the headline, so look at it too when judging speed.
- More bytes than the old page, nearly all of them pictures asked for after the first paint.
- A new sport needs a ball, a panel with two players, a wall colour and a court, or a court to share.
- The weekend and several days at once can no longer be picked on the page. An address that has them still works.
