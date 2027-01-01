# 0070. Profile pages in the colour of the sport, and positions for each sport

- Status: Proposed (owner approved the mocks, 30 Dec 2026)
- Date: 2026-12-30
- Builds on: ADR 0039 (the player card), 0051 (the player shell), 0061/0065 (the figures), 0069 (the account)

## Context

The card, the information page and the account page looked like three products. The card spoke of football only, while a player
can be in teams of eight sports. A position existed twice: codes on the card (football) and free text on the profile.

## Decision

### The look

*Replaced by [0078](0078-panels-a-dock-and-five-places.md): panels instead of one large colour area, the sun behind the card.*

- **One large colour area per page**: the top, in the colour of the sport (`--ground-*`, `--floor-*`), with a slanted lower edge. The
  rest is cream, white panels and type; one accent below at most. `ProfileTop` draws it, `groundStyle` gives the colours.
- `--number-*` is the ground as a coloured number on the page. Futsal's ground is light: its words are dark, and its numbers
  have a darker tone. All pairs are held at WCAG AA by `tests/tokens-contrast.test.ts`, in both themes.
- Somebody at play stands only on the card, a portrait only on the information page. Position drawings stand only on the court
  picker and beside the position's name. They are files in `public/sport`, so they cost no client code.
- The avatar is the last thing in the top bar on every signed-in page.

### One sport at a time

- `/profile?sport=<id>`: plain links, no client code. The **main sport** is the one with most played matches; a tie keeps the order of the
  player's own list; with nothing at all it is football. The other two pages have its colour.
- "Add a sport" keeps the sport already shown and writes the player's own list (`player_preferences.sports`), the one the first questions already fill.
- **Skills and a level exist for football alone.** Another sport shows its matches, attendance, medals and position, and says that ratings are
  not open yet. Ratings from futsal matches feed the football card today, and futsal's card says exactly that. ADR 0071 proposes the rest.
- The shape has a corner only for a skill with a score. Fewer than three scores make no shape. A skill without enough ratings is named in
  words, never drawn as 0. The names and scores are a real list; the drawing is hidden from screen readers.

### Positions: one source

- `player_sport_positions` (user, sport, codes, shared), checked per sport in the database. The card, the information page and the team
  pages read it. `player_profiles.positions` stays as a copy of football's row, written in the same transaction, for the public card.
- The migration copies the cards' football positions as **not shared**: until now nobody else saw them. Teammates read a position
  only once its owner saved a new one or ticked "let teammates see it", and only the one of their club's own sport (row security).
- The free text of `users.position` is kept and never interpreted. A team shows it until the member gives a position; the information page
  shows it to its owner with a way to delete it. No column is dropped.

### Counts for each sport

- `player_sport_reputations` is a projection like `player_reputations`, written by the same job from the same confirmed facts, readable by the owner
  only. The job fills it for everybody who has a card. Until then the card shows the total and says that the split is being worked out.

### The public card (`/[locale]/p/[slug]`)

- The link the API always named had no page. It shows what the public card holds (ADR 0039) in the same look: the total of matches, at most
  three strengths, the football position. No level, nothing about missing or weaker skills, the neutral figure, and `noindex`. A private card
  and one that does not exist answer alike. No button to publish a card is added: that is for the owner to decide.

### Who sees the phone number

The old sentence said "only club admins". Core gives it to the person and to every admin of a club where they have a membership of any state, a
request included. The page now says that.

## Consequences

- Two tables, two migrations (0073, 0074), both additive.
- Deleting the card deletes the counts and the positions nobody else could see; shared ones belong to the profile and go with the account.
- The card no longer lists the teams, the late cancels and the best streaks; teams have their own page, the rest is in the data export.
