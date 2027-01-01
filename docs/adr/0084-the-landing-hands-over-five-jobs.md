# 0084. The landing hands over five jobs, in a flat picture drawn on a canvas

- Status: Proposed (the owner approved the design; the built section waits for the owner's look)
- Date: 2027-01-02
- Builds on: ADR 0081 (the flat style, sections that start and stop their own motion), 0013 (messages)

## Context

The owner chose how the landing compares a game with and without the app: a player carries five boxes, each flies to the other
side and comes back done, that side leaves, and the player plays eight sports in turn. Flat, seen from the side.

## Decision

- **One canvas.** Boxes, nets, a stand and balls are a few shapes that change every frame; as elements they would be some hundred
  layers. The people are strips of poses. `effects/handoff-scene.ts` draws a moment from the seconds it is given and nothing
  else, `effects/handoff.ts` keeps the clock, so tests name a time instead of waiting for it.
- **The words are in the page.** A heading, five pairs and the second title are text in the section; the canvas is hidden from screen readers.
  The titles take turns by opacity, so nothing is announced again. Without JavaScript the text is the section. With less
  motion it is one still picture: five green boxes and both titles.
- **Late and little.** The code comes when the section is less than a screen away, with two strips; the eight sports' strips after the first box has
  moved, in the order they are played. The clock waits for a strip that is not there yet. The strips are AVIF (371 KB
  together, WebP was 1.2 MB); the balls are the ones the landing already has.
- **People keep clear of the title.** The scene gets the title's place and makes the people smaller where they would stand in it,
  in any language and text size.
- **One button** stops and starts it. It stands still out of view and in a hidden tab as well.

## Consequences

- A browser without AVIF (before 2023) keeps the text.
- The words on the boxes are part of the picture: they grow with the browser's zoom, not with its text size alone.
- Two things differ from the prototype: the ball of table tennis is a ball, not the bat, and the shuttlecock flies with its cork first.
