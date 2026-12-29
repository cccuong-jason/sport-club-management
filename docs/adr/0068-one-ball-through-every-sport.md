# 0068. One ball through every sport: the sign-in banner

- Status: Proposed (owner asked for it, 26 Dec 2026)
- Date: 2026-12-26; the phone's part changed 2026-12-29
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
- A desktop's banner is a tall panel: the whole figure and a court with depth. A phone's is a low, wide strip with plays
  of its own (below). Order, colours and the ball's way are the same in both.
- No ball is ever over the logo or a strip's button: between two plays it makes way for them, in a play the camera sees
  to it. A test holds this for every play at every size.

### The phone's strip (29 Dec 2026)

The first strip was the desktop's plays seen from the thighs up. The slanted edge cut people across, and the owner found
that odd. So a phone has eight plays composed for its shape (`strip/*`):

- **Nobody is cut.** Everybody is whole, head to shoes, at every moment, on ground that is seen. The camera stands on the
  ground, which lies just over the slanted edge: the edge cuts floor only. Courts, nets and floors may run out of the sides.
- **Two sides across the width**, the ball between them: a shot and the keeper's dive, a jump and a spike over the block, a
  chip over a slide tackle, a stretched return, a crossover and a pass over the defender, a lift out of a
  lunge and the smash, a long table from its side, fast hands at the kitchen line. No dunk and no tennis serve: they are
  too tall. The smash and the spike stand in the gap between the logo and the button, and may use its full height.
- The corners belong to the logo and the button. The button is cream on a phone, so it shows on the ink wall too.
- **The strip takes what the form leaves**: `100svh - 36.5rem`, from 10rem to 17.5rem (21rem on a tablet). At 390 by 844
  it is 260 px, was 240, and the form starts 20 px higher, so Clerk's sign-up ends above the bottom edge. A phone on its
  side has room between the corners, so everybody stands there at the strip's full height.
- **On a short phone both give way** (under 640 wide and up to 700 high): the strip goes down to 9.75rem and Clerk's form
  takes the page's width and smaller gaps (`SHORT_PHONE` in `components/auth/look.ts`), so the button of sign-up ends at
  621 px on 360 by 640, from 658 in Vietnamese and 716 in English. Fields and buttons keep their 54 px.
- Somebody takes 60 to 79 % of the strip's height at the hit on a usual phone, 50 to 74 % on a short one, where the logo's
  row leaves less.
- The second sides are people of the strip only (`strip/people.ts`): the cast has too few for a round where nobody comes twice.
- The page holds both stills and CSS shows one; the browser drops the other and makes plays of one shape only.

### When it stands still

- The server draws one finished contact, of another sport each visit. The browser is told which one, so it never guesses,
  and plays on from that very moment.
- It rests while somebody types (until they leave the field, or 8 s after the last key), while the tab is hidden or the
  banner is off the screen, and when its button is pressed (WCAG 2.2.2). It never rests with two courts half open.
- Under reduced motion there is the one picture, no button, and the code is not loaded.
- To a screen reader the banner is not there, but for the button.

### How it is built

- `components/art/rally`: `plays/*` and `strip/*` (one sport each, as functions of seconds), `clock.ts` (order and stop rules, pure),
  `flight.ts` (the ball between two plays and the edge, pure), `slot.ts` (a play as markup, the same from server and
  browser), `stage.ts` (moves it; its own chunk, loaded when the page is idle).
- Courts are painted once. The ball and the edge take transforms only; the people are what is drawn again each
  frame. The edge is a leaning box that cuts and a second one inside that leans back, not an animated `clip-path`.

## Consequences

- This is the one drawing that does not end by itself (DESIGN.md section 9.1), and so the one with a button.
- A new sport needs a play in `plays/` and one in `strip/`, and a place in the order (`index.ts`); a test fails while it
  has none. The number of
  plays should stay even, or two neighbours stand on one side.
