# 0097. The landing is light to draw, and looks the same

- Status: Proposed (asked for by the owner: "it looks great but it lags too much"; never merged before the owner looked)
- Date: 2027-01-03
- Builds on: ADR 0081 (the landing's scenes), 0084 (five jobs), 0091 (painted edges), 0092 (depth)
- Amends: ADR 0091 (how an edge is painted), 0092 (when layers drift)

## Context

The live page lagged. The time went into drawing, not into our JavaScript: masks over whole sections with moving layers in
them, `filter: brightness()` that changed with every frame, a blend over the first screen, eight copies of the lit city,
and about fifty animations that ran out of view.

## Decision

**Light and shade are pictures or opacity, never a filter** (`design/landing/build_light.py` makes the files).

- The changing room has one picture, the lit one. The dark room was that picture under one colour (a mean difference of 2 of
  255), so the dark is a layer of that colour with a brushed hole, and only the layer's place follows the lamp.
- A shirt's or ball's shade is its own shape in black over it; its opacity is what the brightness was.
- The paint on the wall lies under the dark and is blended once, when a sport is chosen. Without a sport there is none. The
  `paint-*` tokens are the `wall-*` colours before the dark takes its share, solved so that the seen wall is the same.
- What was always darker by the same amount (the stands, four people of the last call) is dark in its file.
- A lit court is a cut-out with the brushed light in its alpha, one each.

**An edge is a strip.** The strokes between sections are a strip as high as the edge, in the colour the next section begins
with; the section behind it is cut off straight. Where the next section begins with a picture and the ground above has one
colour (the city, the wall of screens), that ground is painted down instead. What moves has its edge in its file. Nothing as large as a fifth of the screen has a mask.

**Ready before it is seen.** What moves gets its layers half a screen before it comes into view, and the city's canvas takes its
memory when it is measured. Done in the frame that first shows them, either one held that frame up.

**The lights over the stands** are three small pictures that are slanted, not one drawing that is drawn anew.

**CI counts, it does not time** (`e2e/landing-light.spec.ts`). `apps/web/scripts/landing-perf.mjs` measures times on a real
machine, with and without a graphics card.

## Consequences

- A new colour of a panel or of a section's beginning needs its strip: a run of `build_light.py` or a token.
- On a screen wider than about 2000 pixels the strokes above the city end at the floorboard; before, some lay over the wood.
- When the lamps blink, the whole room dims for a third of a second; before, only the lit part did.
- A section's first strip is clipped, so an IntersectionObserver no longer counts it as seen.
