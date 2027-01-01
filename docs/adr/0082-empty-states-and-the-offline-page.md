# 0082. Empty states are one picture, one line and one button; the offline page is kept on the device

- Status: Proposed (the owner approved the style; the built pages wait for the owner's look)
- Date: 2027-01-02
- Builds on: ADR 0080 (few words), 0081 (the flat style and its tokens), 0013 (messages), 0039 (the notice before a card)
- Replaces: the drawn scenes of [0065](0065-a-cast-of-our-own.md) for empty pages, wrong addresses and games called off

## Context

Pages without content had a small drawing, a title, a paragraph and up to three buttons, each page in its own way. The
owner approved one look for all: a field of one colour, an object, one short line and one button.

## Decision

- **One component**, `EmptyState` (`components/layout/EmptyState.tsx`), in two sizes. `page` fills the page under its title on a
  phone and is a wide panel with the words on the left from there; `small` takes the place of one panel. The room decides the form (container
  queries), so the list beside the map gets the phone's.
- **The button does what it says, or is not there.** Who may not add an entry or an event reads the line alone. So does
  everybody on a vote before the first match, and in the notifications: the web app has no switch for push yet, only the API has.
- **Text needed to decide stays, one step on.** The notice before a player card is on `/profile?create=1`, above the button that agrees.
- **Filters that leave nothing** have one way on: all of them are let go at once. An area without games offers to open one there, and
  `/games/new` now takes the map's area codes (ADR 0067).
- **Small empty parts** are a small `EmptyState` only where the part is a panel of its own; a list inside a panel keeps one plain line.
- **Pictures** are cut by `design/states/build.py` into `public/states` in two widths. Paper on the red is 3.9:1, so only the large line stands
  on it. `tests/tokens-contrast.test.ts` keeps every pair.
- **Without a network** the service worker answers a page that cannot be fetched with `/<locale>/offline`. It keeps those two pages,
  their styles, one picture and the display face, from the moment it installs. It keeps no page of a person and answers
  nothing else from the cache. The app's shell registers it; a failure to keep the pages does not stop push.

## Consequences

- `public/sw.js` now runs for everybody who opened the app, not only for who will turn push on. Its `fetch` handler passes all but
  pages to the browser while there is a network.
- A change to the offline page reaches a device when `sw.js` changes: raise the number in `OFFLINE`, and remove the old cache then.
- Generic errors keep their drawn scene: they are not an empty page, and the owner's list does not name them.
