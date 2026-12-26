# 0062. Home is the player's own page, and how we ask for the location

- Status: Proposed (owner's review of the v18 build, 24 Dec 2026)
- Date: 2026-12-24, addendum 2026-12-26 (venues near the player)
- Builds on: ADR 0051 (shell), 0055 (map and location privacy), 0059 (game card), 0061 (the invisible player)
- Replaces: Home's part of 0059, and points 8 and 9 (the opening day, the bands) of 0061

## Context

Home had grown into a second landing page: a map, a row of everybody's games, two marketing bands. The
owner: "it should be the user's page, like their dashboard. Separate the two." And distances, the most
useful thing on a card, were missing for nearly everyone, because nothing ever asked for the location.

## Decision

### Three pages, three questions

- The landing page is for visitors, Games is for finding a game (with the map), and Home answers only "what
  about me?". It is called "My page" in the navigation, with a person as its icon.
- Home's parts, in this order, each only with real data: the next match as the hero, with the player's name
  and a countdown (or a compact greeting with one way to find a game); what waits for them; their week;
  their card, last result and streak; their teams; at most three games that would suit them.
- **What waits** (`lib/needs.ts`): an offered place first, because it lapses, then unanswered matches and
  events by date, requests to games they organise, teammates to rate. One action each. The hero's match
  is answered in the hero only.
- **The week** holds the player's own things only. A free day is a link to that day on Games.
- **Suggestions** (`lib/suggest.ts`): the server draws up to a dozen cards with a free place; the device
  picks three by sport, level, distance and day, because only it knows where the player is. A card joined
  here stays where it was.
- Someone with no team and no game has no sport on record. They pick one on Home, kept in that browser: it
  only orders the suggestions. A level is earned, never declared (ADR 0039), so Home invites to make the
  player card and says how a level comes about, instead of asking for one.
- The last result keeps the brand's tomato, as a small panel. The live map, the day's row of games, the
  captain's row and the closing band are gone from Home, with their code.

- On a wide screen both columns end together, whatever the player has: what waits stands over both, the
  side's panels grow, at most four teams are listed, and before a first result the player's panel is a fourth
  column beside the three cards (`expectFullColumns` in the e2e tests).

### Asking for the location

- On the first signed-in visit to Home or Games, when the browser has no answer yet (or cannot say), our own
  sheet explains what it is for and that the exact position stays on the device. Only its button opens the
  browser's prompt; that never happens without a press (ADR 0055).
- It opens by itself once. `scm-location-asked` in localStorage says only that it was shown. After that a quiet
  line under the games turns it on; it comes late rather than flashing for those who already allowed it.
- Refused, not available or not wanted: the player can pick an area. Distances then say "from <area>",
  never "from you". The pick is kept in localStorage (`scm-area`: a name and a public centre).
- **Areas are cities and wards, not districts.** Districts were abolished in July 2025, and our configuration
  has no centres for them. The directory's wards have centres (ADR 0046), so the list is the big cities
  and their wards with pitches (`listMapWards`, `GET /api/games/areas`). Everyone gets the same whole list,
  so the request does not tell which area was picked.
- The position is rounded, shared in memory by the page (`lib/viewer-position.ts`) and never sent, stored or
  logged. On Games the map moves near it, as "near me" does: the address then holds the box in view, around a
  centre rounded to about a kilometre, and never the position.

## Consequences

- Home is mostly server-rendered; the map's code no longer loads there.
- The sheet and its list are their own chunks. On Games the gate is one too: that page is at 239.9 of 240 KB.
- A city without wards in the directory offers its centre only.
- The sport picked on Home does not follow the player to another device.

## Addendum (2026-12-26): venues near the player

The venues page used to put the position in its address. It now follows the same rule as the rest:

- It measures from the shared origin (`useOrigin`): the position after a press (or when the browser already
  allows it), else the area picked by hand, which the page then names.
- The browser asks for the box around the **cell of a fixed grid** (0.02 degrees, about 2.2 km) the player
  stands in, grown by the 5 km radius (`lib/venues-near.ts`). Everybody in a cell sends the same box, so its
  centre is not the player's. It goes in the body of a server action, and the server answers no other box.
- The server reads the box from its centre outwards until the nearest 50 are certain for anyone in the cell.
  Distance, order, the radius and the cut to 50 are worked out on the device, from the rounded position.
- The address holds the name searched for only. `lat` and `lng` of an old link are dropped by a redirect.
