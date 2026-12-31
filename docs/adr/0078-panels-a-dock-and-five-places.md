# 0078. Panels on a darker ground, one main action, five places

- Status: Accepted (owner approved the mockup, 31 Dec 2026)
- Date: 2026-12-31
- Amends: [0051](0051-player-first-shell-and-multi-sport-brand.md) (the shell: section menus, tab row, menu
  button), [0059](0059-sport-pictures-and-the-game-card.md) (the paper page)

## Context

Pages had grown several looks of the same button and card, two or three filled buttons on a screen, and on a phone a
row of text tabs plus a menu button. It was not clear at a glance what a page is for or what to press.

## Decision

- **One panel, one job.** White panels on a darker sand ground, no outlines, dividers or chips. At most three levels:
  a stage (what is this about), panels, a dock.
- **One meaning per colour**, as tokens: `main` the one main action of a screen, `support` an action that supports
  the panel it is in, `attention` waits for the player, `urgent` one short fact, `past` over or called off. What cannot
  be taken back keeps `danger` and stands at the end of the page.
- **Buttons have fixed places.** The main action is in the dock at a phone's lower edge, or right under what it acts on. From
  1024px the same dock is a sticky panel on the right.
- **Five places** in a bar at a phone's lower edge and in the header from 1024px: games, schedule, map, teams, card. Home is
  the logo and the first item of the avatar's menu. A section's other pages are a quiet list on its main page (at first on each of its pages). A
  page about one thing shows a back button and its dock instead of both bars.
- The parts live once: `components/layout/parts.tsx` and `styles/layout.css`, shown on `/gallery/match-cards`. The older
  button looks (light, scrim, tone, ghost, ink, outline) are gone.

## Consequences

- Every page needs a decision which action is the main one. Pages not yet moved keep their order and only wear the new
  ground, buttons and navigation.
- The section menus, the row of tabs and the phone's menu sheet are gone, and with them some client code on every
  signed-in page.
- One tap more to a club's page from another section: the team first, then its page.

## Addendum, 31 December 2026: sentences and calmer colour

The owner found the first pages all buttons and pictures, and dazzling.

- A day is a sheet of a tear-off calendar instead of a green square.
- Every page has one lead sentence and every panel with a heading one short sentence (`Lead` in the messages files).
- `attention` is a pale sun (a deep, warm panel in the dark). Full sun only in small things. Stages are lower and
  darker and have no ball; lists have no pictures in their rows. A game's title stands in its first panel.
- Every form field has one filled look, `.field`.
