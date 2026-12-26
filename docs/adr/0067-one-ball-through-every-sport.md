# 0067. One ball through every sport: the sign-in banner

- Status: Proposed (owner asked for it, 26 Dec 2026)
- Date: 2026-12-26
- Builds on: ADR 0061 (the sign-in page), 0065 (the cast, its poses and things)
- Replaces: the one person who waved on a green court (0065), on sign-in and sign-up

## Context

One person stood and waved beside the form. The owner found it boring: a mock-up. The banner should show many sports
in motion.

## Decision

### A rally, not a slide show

- The banner is a loop of **plays**, one for each of the app's eight sports, each with its own court, its own people of the
  cast and a real playing moment: a volley from the knee, a block at the net, a save, a serve, a dunk, a smash, a rally
  over the table, a forehand at the kitchen line. Nobody is in two of them.
- **The change is the ball.** The last hit of a play sends the ball at the viewer. Where it is largest, the slanted edge
  behind which the next court opens passes it: on one side it is the old ball, on the other the new one. It flies on to
  whoever plays it next. There is no fade and there are no dots.
- Plays stand left and right in turns, so the ball goes to and fro like in a real rally. Neighbours never share a colour.
- A hit has weight: a wind-up, a strike of about 0.12 s, both the ball and the body held for 0.09 s, a follow-through.
- A phone's banner is a low strip: people from the thighs up, with a camera that goes up with a jump. A desktop's is a
  tall panel: the whole figure and a court with depth. Each play has a camera for each.
- No ball is ever over the logo: between two plays it makes way for it, in a play the camera sees to it. A test holds
  this for every play at every size.

### When it stands still

- The server draws one finished contact, of another sport each visit. The browser is told which one, so it never guesses,
  and plays on from that very moment.
- It rests while somebody types (until they leave the field, or 8 s after the last key), while the tab is hidden or the
  banner is off the screen, and when its button is pressed (WCAG 2.2.2). It never rests with two courts half open.
- Under reduced motion there is the one picture, no button, and the code is not loaded.
- To a screen reader the banner is not there, but for the button.

### How it is built

- `components/art/rally`: `plays/*` (one sport each, as functions of seconds), `clock.ts` (order and stop rules, pure),
  `flight.ts` (the ball between two plays and the edge, pure), `slot.ts` (a play as markup, the same from server and
  browser), `stage.ts` (moves it; its own chunk, loaded when the page is idle).
- Courts are painted once. The ball, the camera and the edge take transforms only; the people are what is drawn again each
  frame. The edge is a leaning box that cuts and a second one inside that leans back, not an animated `clip-path`.

## Consequences

- This is the one drawing that does not end by itself (DESIGN.md section 9.1), and so the one with a button.
- A new sport needs a play in `plays/` and a place in the order (`index.ts`); a test fails while it has none. The number of
  plays should stay even, or two neighbours stand on one side.
