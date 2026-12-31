# 0076. Strengths, designs and the look of a player card

- Status: Accepted (owner's brief, December 2026); the skill lists wait for the owner's last word
- Date: 2026-12-31
- Supersedes: ADR 0071 (ratings and levels for each sport), and section 4 of ADR 0039 (peer ratings from 1 to 5) once the web
  has moved to strengths. Rosters, reputation, level and the public card of ADR 0039 stay.

## Context

After a match players rated each other from 1 to 5 in six football words. That does three things we do not want: it asks people to say
something low about a friend, it fits one sport of eight, and it leaves out everybody who plays in a game without a club. The card
also had one look and no picture.

## Decision

### Strengths instead of marks

- After a game or a match, a person who played names **up to two strengths** of **up to three people** they played with, teammates or
  opponents. Nothing low can be said, and nobody has to say anything.
- **Who and when** follows ADR 0039. Match: both rosters confirmed, 72 hours from the second confirmation. Game: from the moment it counts
  as played until 72 hours after its end. Only people who were there choose and are chosen: `played` on a confirmed roster, or a
  confirmed place that the organiser did not mark as a no-show. An organiser may still mark one inside the window, so presence is
  checked **again** when choices are counted; those of absent people are dropped. Both need a player card.
- Rosters work for every sport now. Football and futsal keep their sizes; other sports take 1 to 25 players a side.
- **Six skills for each of eight sports**, in `packages/contract/src/player-strengths.ts`. The sport is that of the game, never the
  player's choice. The database checks that a skill belongs to its sport. An id is never reused for something else.

| Sport | Skills | We would change |
| --- | --- | --- |
| Football | finishing, pace, passing, dribbling, stamina, defending | |
| Futsal | ball control, tight space, passing, finishing, stamina, defending | |
| Basketball | long shot, ball handling, passing, jumping, stamina, defending | jumping to rebounding: what one sees in a game |
| Volleyball | attack, jumping, block, reception, stamina, serve | jumping to setting: a setter has no word of their own |
| Badminton | smash, movement, net drop, reflexes, stamina, serve | serve to clears: at club level a serve decides little |
| Tennis | serve, forehand, backhand, movement, stamina, net play | |
| Pickleball | volley, dink, movement, serve, reflexes, smash | |
| Table tennis | topspin, serve, reflexes, spin, movement, block | spin to receive: spin is part of topspin and serve |

The prototype's lists are built as they are.

### The number

- A skill's number comes from **how many different people** chose it: `50 + 49 * n / (n + 8)`, rounded, at most 99. One person counts once
  for a skill, however often they choose it. It never falls because somebody did not choose, and does not fade with time.
- The big number is the mean of the **best three** skills. Nothing is shown until **three different people** chose something in that
  sport; the card shows a question mark.
- `half = 8` was picked with `packages/core/scripts/player-strengths-sim.ts` (1000 people in groups of ten, 60 % of a game from one's own
  group, four in ten choose, three people each):

| Who | Shows numbers | Different people | Big number (p10 / median / p90) | Best skill |
| --- | --- | --- | --- | --- |
| New, 4 games | 79 % | 4 | 57 / 59 / 63 | 63 |
| Normal, 25 games | all | 19 | 71 / 75 / 77 | 81 |
| Very active, 100 games | all | 56 | 83 / 86 / 87 | 90 |
| Ring of 4 friends, 30 games | all | 3 | 59 | 63 |
| Ring of 6 friends, 30 games | all | 5 | 63 | 69 |
| Ring of 12 friends, 30 games | all | 11 | 69 | 78 |

- So friends who only choose each other end where a newcomer does, below everybody who plays with many people. More games do not help
  them, only more people. Throwaway accounts count for nothing until each has **played twice** itself.
- The number says how many people saw a strength, not how strong somebody is. It favours those who play with many. That is the
  intention, and the reason why it is not used to match teams.

### Nobody learns who chose what

- A choice can be read by its author only (row security); no answer, notification or export tells a chosen person who it was.
- Numbers move **once a day**, at 06:00 in Vietnam, with windows that closed before. Choices about one person in one sport are taken in
  only when they come from **three different people**; one or two keep waiting. So a number never moves after one person's choice.
- What is left: in a small group that always plays together, three people can still be guessed at. They are three, and nothing low can be
  said.
- When an author deletes their card, what was counted stays as a number without them (`player_strength_residuals`), what waited goes.

### Designs are earned

Fixed rules, the same for all, nothing random and nothing for sale: `home_ground` at once, `floodlights` 10 games from 18:00,
`afternoon_sun` 10 before 18:00, `rainy_season` 10 from May to November, `around_town` 10 different wards, `hundred` 100 games. Vietnam time, all
sports together, games and matches the player really played. A design once earned stays when a record is corrected. The server checks it.
Wards are counted by `loadPlayedWards` (ADR 0077); while `map_areas` is empty nobody can earn `around_town`.

### Colour and picture

- A colour is a hue (0 to 359) and a depth (26 to 88) and nothing else: no CSS can be sent.
- Only the finished, cropped picture reaches us, at most 2 MB. The server decodes it and writes a new WebP file: no EXIF, place or time
  survives, and what is not a picture is refused. Pictures over 24 million pixels are refused.
- The file has a random key that no answer contains. A picture is read through the card, so it is visible exactly as the card is.
  No cache keeps it (`private, no-store`), nor the public card itself: the owner can make the card private on the card page, and then both
  are "not found" with the next request (changed on 2026-12-31; both were cached for five minutes). A picture somebody already saved or was
  sent stays with them.
- Replaced, removed and orphaned files are noted in `player_photo_deletions` in the same transaction and deleted right after it; what fails
  is tried again by the stats job. Deleting the card or the account takes this way too.
- Any signed-in reader of a public card can report its picture. It is hidden from others **at once**, until an operator keeps or removes it.
  A picture that was kept cannot be hidden again by reports. The owner still sees it, and that it is being looked at.

### Moving over

Everything is additive (migrations 0078 and 0079). The 1 to 5 ratings keep working until the web uses strengths; then their code goes,
and their tables in a later release, once it is confirmed that production holds none.

## Consequences

- `sharp` (Apache-2.0, with libvips under LGPL) is a dependency of our own now; it came with Next before. The API image gets it beside
  its bundle.
- The API and the worker need the web app's `R2_*` values. Without them the API answers 503 for pictures, and only the web app deletes files.
- One person may send ten pictures an hour and twenty reports a day, counted before the request's body is read and for the API and
  the web app together (`CARD_PHOTO_BUDGET`, `PHOTO_REPORT_BUDGET`).
- A reporter can hide a picture for as long as nobody looks. There is a list for operators in the API, not yet a screen.
- ADR 0071's level for each sport is not decided here: levels stay football's and futsal's.

## Part 2: the drawn card, its picture and its editor

- Status: Proposed (the owner looks at the screens first)
- Date: 2026-12-31
- Builds on: ADR 0075 (upright facts), ADR 0070 (profile pages)

### Context

Part 1 gives a card its numbers and nothing to show them on. The owner chose a shirt-shaped card with six designs, a colour of the
player's own and a picture of them. The same card has to be on the web, in a picture people share, and later in the app.

### Decision

1. **One drawing, as text.** `@scm/card` has no dependencies. It turns a card into SVG markup, front and back, and holds the colours
   (`makeColours`), the place of a picture (`firstPlace`, `clampPlace`) and the fitting of names. The web puts the markup into an
   `<svg>`, the shared picture draws it on a canvas, and the app can hand it to its own SVG view.
2. **Colour.** A player picks a hue and a depth. The card works out the rest, so that words have 4.5:1 and accents 3:1. A test goes
   through all 22,680 colours that can be picked, and the six designs' own.
3. **Two sides without client code.** A checkbox turns the card, so it works with a keyboard and before any script. The drawings are
   hidden from screen readers; one paragraph says both sides once. Nobody who asked for less motion sees it turn or tilt.
4. **The picture is made on the device.** MediaPipe finds a face and takes the background away in the browser. The original stays in
   the page; what is sent is the crop, drawn anew at 666 by 900, and the server writes it again (part 1). It finds a face, it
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
8. **Room before size.** The card is 300 by 480. At least half a name's height is free under the name, and a number is much closer to
   its label than to the next row; tests hold both. Only skills somebody chose are on the card, laid out evenly. While there is no
   number, one sentence says how the numbers come.
9. **The back holds facts we have:** games of this sport, the share of games they came to, the month they joined, games of other
   sports beside each sport's drawing, positions and city. The city is on the back alone, so on no shared picture. The public card
   has only the total of all sports, as before.
10. **On a phone the card stays in sight while it is edited.** Picture, design and colour are three parts under it, one shown at a time.

### Consequences

- `apps/web/public/card` holds the sport marks, a small drawing for each skill of each sport and the ward map as files, so they are in no page's JavaScript. The wards are
  OpenStreetMap's (ODbL): the design that uses them says so on the card, wherever the card goes.
- The vision program is 11 MB (about 3.3 MB compressed) and is copied from the package before each build; it is not committed.
- A finished crop cannot be widened later: another place in the original means choosing the picture again.
- Security updates of MediaPipe do not reach us by themselves. If 0.10.35 has to go, the choice is a version whose reporting can be
  turned off, or another library.
