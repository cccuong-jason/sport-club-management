# 0091. No section of the landing ends in a straight line

- Status: Proposed (asked for by the owner on the running page; the built page waits for the owner's look)
- Date: 2027-01-02
- Builds on: ADR 0081 (the landing as one story)

## Context

On the running page the owner saw hard horizontal cuts between sections: black to sand, green to yellow, yellow to sand.

## Decision

One language everywhere, the painted brush edge, and five kinds of link, none next to itself:

| From -> to | Link |
| --- | --- |
| changing room -> city | the night is painted over the room, which sinks more slowly |
| city -> night pitch | the football rolls over the line, in one shared night, and the shirt goes along |
| night pitch -> after the game | the pitch is held still while the grass is painted over it |
| after the game -> features | dusk falls on the grass until it is the next ground |
| features -> sports | the doors are held still while the sand is painted over them |
| sports -> gallery | a painted edge alone (owner, second look: no circle) |
| gallery -> wall of screens | one clean painted edge, and the wall begins behind it (owner, second look: no loose phone, no strokes before the phones) |
| wall of screens -> five jobs | the wall sinks more slowly below the next ground |
| five jobs -> questions | the basketball rolls in |
| questions -> last call | the floor goes dark in three strokes |
| last call -> footer | the city's roofs |

- **CSS only** (`styles/landing/edges.css`, `Edge` in `components/landing/Seam.tsx`). A section is held by being one screen longer than its
  story, and the next one is drawn a screen higher. The rest is scroll-driven animation of `translate`, `rotate` and `opacity`.
- **Nothing is taken from the reader:** the page scrolls as far as the finger does, forwards and back.
- **Without code, without scroll-driven animation or with less motion** the same edges, balls and roofs stand still.

- **Inside a section, too:** on a phone the green behind the city's words and the wall of screens end and begin in paint.
- **The clean edge** (`brush-clean`, `design/landing/clean_edge.py`) is for where things stand close behind it: one contour, no loose strokes.

## Consequences

- The night pitch and the features are one screen longer; what reads their progress (`effects/journey.ts`, `effects/features.ts`) leaves the last
  screen out.
- A new section needs a ground colour and an `Edge` of a kind that its neighbours do not use.
