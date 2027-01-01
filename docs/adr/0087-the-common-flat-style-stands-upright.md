# 0087. The common flat style stands upright

- Status: Proposed (the owner asked for it; the built page waits for the owner's look)
- Date: 2027-01-02
- Replaces: in [0081](0081-the-landing-is-a-changing-room-and-a-lit-city.md) the slanted buttons and the leaning display face
- Builds on: ADR 0075 (facts stand upright), 0083 (empty states), 0084 (the five jobs)

## Context

The common style of 0081 had slanted buttons and black italic letters beside rounded panels. The owner found the two
together uncomfortable and chose the upright style for the web, as in the mobile app.

## Decision

- **Letters.** Saira upright at weight 800 replaces weight 900 italic. One cut, two files as before (`saira-800`): 23 KB in
  place of 25 KB. Nothing on the landing or in an empty state is italic. Titles have a line height of 1.12, so that the
  marks of Vietnamese stay clear of the line above.
- **Corners, the sizes of the mobile app.** What is pressed has 14 px (`--flat-corner`); a bar with such things in it, the search, the
  game ticket or a question, 20 px (`--flat-corner-bar`); a panel or photograph 24 px (`--flat-corner-panel`). Pixels, not rem: with
  large letters a button would become a pill. They are tokens, so that the app's pages can take them later. Only the frames of phone
  screens keep the corners of a phone.
- **No slanted cut.** Buttons, choices, language switch, search bar, photographs, the player card, the feature panels on a
  phone and the city's words have straight, level edges. The search bar is one white bar with the red button in it, 6 px
  from its edge.
- **The ground line of an empty state is level.** It crosses no word: it is above them on a phone, below them where
  they stand beside the object.
- **Focus rings** stay inside what they mark, where the colour around does not matter, and follow its corners.

What still leans, on purpose: the wall of screens, the art and its poses, the logo, and the approved movements. A title or
menu line leans for half a second while it slides in, a player while two change places, a shirt while it swings, and the
edge that brings the next court of 0084 is slanted for 0.42 seconds. At rest all of them stand.

## Consequences

- The rule of 0075 needs no exception for the landing any more. `e2e/facts.spec.ts` checks at rest that no text leans and
  no box is cut askew.
- The app's own pages keep their one slanted text (0075) until they take this style.
