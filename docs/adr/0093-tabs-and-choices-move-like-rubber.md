# 0093. Tabs and choices move like rubber

- Status: Proposed (the owner asked for it; the built pages wait for the owner's look)
- Date: 2027-01-02
- Replaces: in [0079](0079-one-set-of-parts-for-playing.md) the pale green choice with a folded corner, for one choice of a few
- Builds on: ADR 0078 (the five places), 0087 (the upright style and its corners)

## Context

The owner wants the effect of `RubberSegment` of React Bits on every tab and segmented choice of the product: the thumb
stretches over the old and the new slot, contracts with a small squash, can be dragged and flicked, and a label has
its active colour only inside the thumb. The product had nine looks for the same thing: links, toggle buttons and radios, in rows,
a column and grids. Several pages are within 0.3 KB of the 240 KB budget, and framer-motion was installed but loaded nowhere.

## Decision

- **One track.** `RubberTrack` (`components/rubber`) is markup and CSS only, so server components draw it. What is in it stays what it
  is: links with `aria-current`, buttons with `aria-pressed` (or `aria-selected` for real tabs), labels around native radios. No
  role was changed.
- **At rest the thumb is CSS:** the ground of the chosen slot. It is in the server's HTML, needs no measuring, works without
  JavaScript and cannot be out of place after a resize or another font.
- **While it moves** a copy of the whole track in the chosen colours lies over it, cut by `clip-path` to the thumb's edges. The copy is
  hidden from assistive technology, holds no field, id or link, and is removed when the thumb has landed.
- **One watcher for the page** (`RubberMotion`, once in each app layout), not one component for each track. It follows what the page says is
  chosen. Its code, with framer-motion's spring (`JSAnimation` and `motionValue` from `framer-motion/dom`; the whole `animate` is
  three times as large), is loaded after the page. The landing has no track and no watcher.
- **A link's thumb does not wait for its page.** It leaves at the press. If the page does not come in ten seconds, or a button changed
  nothing in 0.3 seconds (who sees the card asks first), it goes back. `aria-current` is never ahead of the truth.
- **Dragging** chooses by pressing the slot where the thumb lands, so links, buttons and radios do what they always do. A finger drags
  only in a row or column that fits; in a row that scrolls and in a grid a finger scrolls, and a mouse still drags.
- **Less motion:** the moving part is not loaded. A choice changes at once and nothing is dragged.
- **Look:** green `--thumb` (#1f6a2c) with cream words, Saira 800, 14 px outside, 10 px inside, each slot at least 44 px high. In the
  dark theme the track is darker than a panel. Main actions stay tomato.
- **Not for** several answers, a calendar, a stepper, an on/off switch, a menu, or a long list to pick from. Several answers and days keep
  the pale or dark green with the folded corner: the two looks tell one answer from several.

## Licence

`slots.ts` and `ride.ts` are adapted from React Bits (MIT + Commons Clause, Copyright (c) 2026 David Haz). Using and changing it inside our
application is allowed, also commercially; selling or giving away the component itself, alone, in a bundle or ported, is not. The notice
lies beside the files, and `docs/third-party.md` lists it. So these files must not go into a package that we publish.

## Consequences

- A new tab bar or choice uses `Segmented`, `Choice`, `DayStrip` or `RubberTrack`; it draws no chosen state of its own.
- CSS for a slot selects `.rubber-slot`, never `> *` or `:last-child`: while it moves the track has one more child.
- `/games/new` is 35 bytes under its budget. The next addition there has to remove something first.
- On the dark theme and the phone's bar the green has less than 3:1 against what lies around it. The chosen place is also told by the colour of its
  words and by `aria-current`.
