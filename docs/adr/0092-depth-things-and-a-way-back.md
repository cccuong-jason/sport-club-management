# 0092. Strengths as things, depth in layers, answers that open smoothly, and a way back to the top

- Status: Proposed (asked for by the owner on the running page; the built page waits for the owner's look)
- Date: 2027-01-02
- Builds on: ADR 0076 (the card), 0081 and 0084 (the landing), 0065 (the art pack)

## Decision

- **A strength is a thing, not a word alone:** a boot with strokes of air, a ball with a curved trail, a ball in the net, cones with a ball
  between them, two training dummies, a bottle and a stopwatch. Drawn with the scenes' own materials and light
  (`design/landing/blender/strengths.py`), 192 px, readable at 44. The same picture flies to the card and stays beside the word.
- **Depth is layers with their own pace.** The sideline was one picture; `design/landing/build_layers.py` lifts the pitch and the bench off
  it. Light, crowd, far side, pitch, bench, buttons and card move by `--drift`, which the browser does itself from the scroll
  (`animation-timeline: view()`, `translate` only). The sports' panels do the same: every other panel, and in each the court, the
  coloured ground and the player. The court's lines are part of the court's picture and move with it.
- **In the scene of the eight sports nothing names the sport** (owner, second look): the play says it.
- **Answers stay native `details`** and open in CSS (`::details-content`): height, text and sign in 260 ms, both ways. A browser that cannot
  animate to `auto` is told the height by a small file; one that has no `::details-content` opens at once.
- **A way back to the top** after the first screen: our jersey with an arrow on it, 52 px, upright, always in the lower right corner, also over the
  footer (owner, second look). A light edge in a dark one shows it on every ground. Pause buttons stand beside its column or on the other
  side, and the footer and the last door leave the corner free. Focus goes to the headline. Small targets (the signs of the questions, the last buttons, the footer's links, the
  map's credit) keep out of its column (`--corner`), so it never lies on one while the page is scrolled.
- **The language switch's mark stretches** towards the other language while that is pressed and draws together on the next page. CSS only.
- **Colours and movements of `:hover` only for a mouse** (`hover: hover` and `pointer: fine`): a finger leaves the hover behind, and a day looked
  chosen that was not.

## Consequences

- A browser without scroll-driven animation shows the layers standing still, in their drawn places.
- Without JavaScript there is no way-back button; the top bar stays in reach.
