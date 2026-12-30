# 0076. The drawn card, its picture and its editor

- Status: Proposed (the owner looks at the screens first)
- Date: 2026-12-31
- Builds on: ADR 0074 (strengths, designs and look: the data), ADR 0073 (upright facts), ADR 0070 (profile pages)

## Context

A card had numbers from 0074 and nothing to show them on. The owner chose a shirt-shaped card with six designs, a colour of the
player's own and a picture of them. The same card has to be on the web, in a picture people share, and later in the app.

## Decision

1. **One drawing, as text.** `@scm/card` has no dependencies. It turns a card into SVG markup, front and back, and holds the colours
   (`makeColours`), the place of a picture (`firstPlace`, `clampPlace`) and the fitting of names. The web puts the markup into an
   `<svg>`, the shared picture draws it on a canvas, and the app can hand it to its own SVG view.
2. **Colour.** A player picks a hue and a depth. The card works out the rest, so that words have 4.5:1 and accents 3:1. A test goes
   through all 22,680 colours that can be picked, and the six designs' own.
3. **Two sides without client code.** A checkbox turns the card, so it works with a keyboard and before any script. The drawings are
   hidden from screen readers; one paragraph says both sides once. Nobody who asked for less motion sees it turn or tilt.
4. **The picture is made on the device.** MediaPipe finds a face and takes the background away in the browser. The original stays in
   the page; what is sent is the crop, drawn anew at 666 by 900, and the server writes it again (ADR 0074). It finds a face, it
   does not know whose, and nothing about the face is sent or kept. Without a face, with a background that is hard to remove, or on a
   device that cannot run it, the player drags and zooms by hand with the original background.
5. **MediaPipe stays at 0.10.35.** From 1.0 the library sends its use to Google (its README says so, and the address is in the
   code). 0.10.35 is the last version without it. The version is exact, a unit test holds it, and the build stops if the copied
   files contain the reporting code. An end-to-end test fails if the editor asks any other origin for anything. Code and both models
   (BlazeFace short range, Selfie Segmentation) are Apache-2.0. They are our own files under `/vision`, asked for when somebody
   starts a picture.
6. **The shared picture is made on the device too**, 9:16 or 1:1, with or without the name. The card has no venue, area or time, so
   neither has the picture. The small picture a chat shows for a link stays missing: it needs a renderer on the server.
7. **Marks from 1 to 5 leave the web.** `/games/strengths/{game|match}/{id}` takes their place, one person at a time, each can be
   skipped, reached from Home and from the game. Old links to `/games/rate/…` lead there.

## Consequences

- `apps/web/public/card` holds the sport marks and the ward map as files, so they are in no page's JavaScript. The wards are
  OpenStreetMap's (ODbL): the design that uses them says so on the card, wherever the card goes.
- The vision program is 11 MB (about 3.3 MB compressed) and is copied from the package before each build; it is not committed.
- A finished crop cannot be widened later: another place in the original means choosing the picture again.
- Security updates of MediaPipe do not reach us by themselves. If 0.10.35 has to go, the choice is a version whose reporting can be
  turned off, or another library.
