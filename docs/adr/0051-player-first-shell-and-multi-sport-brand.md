# 0051. Player-first app shell, information architecture and a multi-sport brand

- Status: Proposed (owner decision of 20 Dec 2026 on the direction; the owner reviews the UI; its visual system v5 is superseded by [0059](0059-sport-pictures-and-the-game-card.md)
  taste before merging)
- Date: 2026-12-20
- Related: DESIGN.md sections 1, 2, 4, 5 and 8 follow this ADR.

## Context

The signed-in web app was a club-management dashboard: a sidebar on the pitch green (Overview,
Members, Events, Calendar, MVP voting, Seasons, Funds, Reports), and `requireClub()` sent anyone
without an active membership to a forced "I am a player / I manage a team" choice. Nothing
worked before that choice.

On 20 Dec 2026 the owner changed direction: the product is **player-first and multi-sport**.
A player finds a game ("keo"), builds a player card and belongs to teams; managing a club is one
area among the others. Football is one sport of several (futsal, badminton, pickleball, tennis,
basketball, volleyball). The cores for matches and deposits (ADRs 0021-0026), discovery (0027),
venue truth (0014-0017), the player card (0039) and notifications (0029) already exist; the web
had no screens for them.

The owner likes the layout of a football-manager style tool: no sidebar, a two-row top bar,
full-width panel dashboards, structure from thin rules, big tabular numbers and one expressive
object, a trading card. Only the patterns are taken; the brand stays our own.

## Decision

### Information architecture

Five sections, each with sub-tabs, defined once in `apps/web/src/lib/nav.ts` (pure data, unit
tested):

| Section | Sub-tabs                                                                        | Needs a club |
| ------- | ------------------------------------------------------------------------------- | ------------ |
| Home    | For you (`/home`)                                                               | no           |
| Games   | Open games (`/games`), My games (`/games/mine`)                                 | no           |
| Profile | Player card (`/profile`), Personal details (`/profile/edit`)                    | no           |
| Teams   | My teams (`/teams`), then the active club's pages: Overview, Members, Events,  | club pages   |
|         | Calendar, MVP voting, Seasons, Funds, Reports (admins)                          | only         |
| Venues  | Find a venue (`/venues`)                                                        | no           |

- The club pages keep their URLs (`/dashboard`, `/team`, `/events`, ...). They sit under Teams
  in the navigation only; moving their URLs under `/teams/...` is left for later (redirects and
  every `revalidatePath` would move with them).
- A tab owns its detail pages through `also` prefixes (`/attendance` belongs to Events,
  `/match-payments` to MVP voting). The longest matching prefix wins.
- Signed-in landing is `/home` (was `/dashboard`).

### No club required outside Teams

- The `(main)` layout needs a session only (`requireSession`). Every Teams page keeps its own
  `requireClub()`, which now redirects to `/teams` (My teams: the player's teams, pending
  requests, and how to join or create one) instead of a forced onboarding screen.
- `/onboarding` (join or create a team) moved inside the shell and is optional;
  `/onboarding/pending` redirects to `/teams`, which lists pending requests.
- Player read models (`apps/web/src/lib/server/player.ts`) read every club the player is an
  active member of, **each with its own `ClubContext`**: no query spans clubs. A link into a page
  of a club that is not the active one switches the active club first, through a server action
  (`openClubAction`, a POST, no client JS; the target path is allow-listed).

### The shell

- Row 1 (56px, on the `stadium` surface in both themes): back and forward (desktop), the context
  crest (the active club in Teams, with a club switcher; the player elsewhere), section menus
  (dropdown buttons at full bar height; the active one white with a 2px lime underline), then
  the view's one primary action, notifications and the avatar menu (profile, teams, theme,
  language, sign out).
- Row 2 (40px, on `card`): the current section's sub-tabs; active = bold with a 2px underline;
  counts beside labels where the number is already known.
- Below 1024px the section menus fold into a left sheet and the sub-tab row scrolls sideways.
- A skip link leads to `<main id="main">`.

### Brand: the stadium at night

The pitch green was a football colour. The new palette keeps the floodlight lime for actions
(it reads as a tennis ball and a shuttlecock as much as a pitch) and moves the chrome to a
night-sky ink:

- `stadium` (+ `-foreground`, `-muted`, `-raised`, `-border`): the top bar, both themes.
- `family-{field,court,hoop,other}` (+ `-deep`): trading-card gradients by sport family
  (`apps/web/src/lib/sport.ts` maps each sport id to a family; a new sport is one entry there and
  one `Sports.<id>` label). Cards are coloured by family, never by a score.
- `band-1..5` (+ `-foreground`): level bands borrow card-rarity colours (slate, green, blue,
  violet, gold) on the level chip only. The UI never uses game words for them.
- `pitch` stays for the public landing pages and as the field family's root.
- Radius 6px everywhere except pills, avatars and the cards (`--radius-card`, 14px). No shadows
  on chrome; only floating menus, dialogs and the trading cards (`shadow-card`) are lifted.

### Data rules for the new screens

Every number on Home, Games, Profile and Teams comes from core. Where core has no data yet, the
screen shows a designed empty state; nothing is invented. Gaps found while building this slice
are listed in the pull request and in `docs/status.md`.

## Consequences

- A player can sign in and use Home, Games, Profile and Venues with no team. Teams pages still
  need one, and say how to get one.
- The player card can be created from the web (consent text from ADR 0039, the current terms
  version sent back and checked by core). The web reads the live `player_card` rules from the
  config store (`web_player_card` is listed as a live consumer).
- Home costs one query set per active club (events + RSVP state, matches, dues, members, team
  reputation). Players are in few clubs (one per sport); revisit with a per-player read model
  if that changes.
- Old sidebar code (`app-sidebar`, `ui/sidebar`, `use-mobile`) and its tokens are gone.
- Open: per-sport player cards, a web flow to post and accept a game, and a player-level
  notification inbox (the inbox is per club today). Sports on match posts came with ADR 0052.

## Amendment (21 Dec 2026): match cards and icons

The owner asked for a component-first pass before more layout work: an icon set, one match card
with variants per kind of game, and badges, reviewed in a gallery.

- **Icons.** Material Symbols Rounded, filled, weight 700, Apache-2.0, generated at build time
  from an exact pin into a typed map (docs/third-party.md). Lucide is outline-only and has few
  sports; filled glyphs read on a coloured strip at 14px. Lucide stays for generic chrome so the
  rest of the app does not churn. Our own glyphs in the same style where Material has none.
- **Courts** drawn per sport in true proportions (football 11/7/5, futsal, volleyball,
  basketball, badminton, pickleball, tennis, table tennis), and a `sport-<id>` colour pair per
  sport (white text >= 6:1 on both).
- **One card, four variants** chosen by what the player is looking for: scoreboard (team vs
  team), sides (singles, doubles), ticket (open session), lineup (players wanted on a pitch with
  positions). Same footprint, header, facts and footer. Real screens use scoreboards only: core
  posts are club against club (ADR 0052); the other variants show the ADR 0053 proposal in the
  gallery from typed fixtures.
- **Badges by meaning**, each backed by a core field or not shown. Coral stays for errors and
  cancellations; kick-off urgency is solid amber.
- **Gallery** at `/gallery/match-cards`, a 404 unless `COMPONENT_GALLERY=true` (local review and
  e2e only), checked by axe in both themes.

## Addendum (21 Dec 2026): Floodlight art direction for match cards

The owner reviewed the first match cards and rejected the look as flat ("low poly"): primitive
rectangles and generic chips. Three directions were mocked (Floodlight, Matchday print, Street
court). Decision: **Floodlight** as the base, plus two borrowed elements. DESIGN.md section 9 has
the rules; this records the decision.

- **Floodlight base.** A match card is a night stadium seen from the stand. The sport's surface
  sits in perspective with its real court lines, under two floodlight beams with lamp glints, a
  vignette, film grain and a lit top edge. Card parts:
  - the kick-off in an LED treatment;
  - crests as our own metallic shield, not a federation shape;
  - the open slot as a dashed, glowing "?";
  - players as lit figures, with empty places as ghosts;
  - prices in metal numerals.
- **Night surface in both themes.** Cards keep the night surface in the light theme too, as a
  media card does; only the page chrome follows light and dark. This replaces the sport-coloured
  header strip of the first pass. The brand stays "the stadium at night", now literally.
- **Borrowed from Matchday print:** the perforated ticket stub, for a per-player price.
- **Borrowed from Street court:** sticker badges (white keyline, tilt, shadow), only for starts
  soon, last places and new. Every other badge is a glow-outline chip.
- **Type.** Two faces join Anton and Be Vietnam Pro:
  - Oswald 700, condensed and Vietnamese-capable, for labels and team names;
  - Share Tech Mono, for the LED digits only (it has no Vietnamese).

  Both are OFL. They are self-hosted from exact-pinned Fontsource packages via
  `next/font/local`, not preloaded (docs/third-party.md).
- **Density** (owner review of the screenshots):
  - cards are a fixed 264px from sm up and 216px on a phone, down from about 450px, so two fit a
    phone screen;
  - at most three badges show, with the rest behind "+N" (a native popover, no script);
  - nothing repeats: no date line under the clock, no title that repeats the team, no "Futsal ·
    Futsal";
  - team names wrap to two lines instead of truncating next to the clock;
  - the Home agenda rows lead with a sport tile and let titles wrap.
- **Contrast is tested on what is drawn.** An e2e helper hides the text, screenshots the cards
  and checks the pixels behind every text box against AA. axe cannot judge text over gradients
  and light.
- **Cost.** CSS, inline SVG and a data-URI noise tile; no images, no client JS, no library. About
  30 KB of fonts, loaded only where cards render.
- **Unchanged and still open:** the "fits your team" badge logic (owner decision pending).

## Addendum (21 Dec 2026, later): the decluttered card

The owner approved Floodlight but found the card cluttered. The card now answers six things
only: sport, when, where, who against whom, level and price.

- **Top row:** the sport chip only. The relative day ("tomorrow") moves into the LED caption:
  today, tomorrow or the weekday, then the date and the end time.
- **One status at most**, no "+N" (it replaces "at most three badges" above). A state that ends
  the search wins (cancelled, full, waitlist, locked). Otherwise the order is:
  1. closing soon (the post closes within two hours, from core's `acceptBy`);
  2. players still missing (a per-player game);
  3. new.

  Amenities, fee split, gender, reliability and the like belong on the game's own page.
- **Fit is not a badge:** the level band and words turn lime, with a check and a spoken
  "fits". The fit logic itself is unchanged and still open.
- **Trust is a mark:** a small labelled icon after the venue name, not a badge.
- **Deposits are hidden** from every screen (`SHOW_DEPOSIT = false` in `lib/features.ts`). Core,
  the API and the data are untouched. A match waiting for its deposit reads as accepted.
- **The card sizes itself by its own width** (container queries split at 27rem), so it is
  compact in a narrow column as on a phone.

## Addendum (22 Dec 2026): calm player pages

The owner approved a calmer direction for the player pages (the rules are in DESIGN.md section
5.1). Floodlight and the data stay the same.

- **No lines, no outlines:** groups are filled rounded surfaces apart by space. Two new tokens,
  `--surface` and `--surface-raised`, carry them in both themes.
- **The shell has one row:** the brand, the sections, then Find a game, the bell and the
  avatar. Back/forward and the team block are gone; the avatar menu switches teams. The row of
  pages shows only for a section with more than one page.
- **Home has one focal point:** the next agreed match (confirmed, or accepted while deposits are
  hidden) is the only large night card. The other matches and events of the next 14 days are
  rows, and open games are compact night cards.
- **Compact money** in cards and rows (`150K`, `1tr`), from `Money.thousands` and
  `Money.millions`; the full amount stays for screen readers and on detail pages.
- **The greeting** uses the first word of the display name.
- **Open games on Home** keep the honest heading "Open games": they are not yet filtered by fit,
  so "Games that fit you" would claim more than they do (the fit rule is still the owner's call).


## Addendum (22 Dec 2026, later): card v3, first part

The owner approved "card v3" and then, while card v4 is designed, released only four of its
rules. They apply to the full card (Games) and the compact card (Home's rail):

- **No money on a card.** No price, no "150K", no "per team" or "per person" caption, no deposit,
  no ticket stub. The price and the deposit belong on the game's own page.
- **Head to head in three columns** (`1fr auto 1fr`) for a team match: each crest, or the "?"
  slot, centred over its name, the clock in the middle column, clear space between the sides.
- **One straight status pill**, in the top row. Cancelled, full, waitlist and locked still win;
  then "1h20 left to accept" in amber with a pulsing dot (a still dot under reduced motion)
  when the post closes within two hours; then "2 players missing" in lime. "New" is gone.
  Stickers and their tilt are gone.
- **The level as a five-bar signal meter** with the range ("3–5"); when it fits the viewer the lit
  bars glow lime and the words say "3–5 · fits you". The fit rule itself is unchanged.

On hold until the card v4 brief: the venue footer with distance and amenities, the fair-play
stars under a team's name, the per-player "6/8 joined" slot, and the Home layout (calendar on
the left, next matches on the right).

## Addendum (22 Dec 2026, last): visual system v5, card v5 and Home v5

The owner approved a new direction from a mock. It replaces the Floodlight look, the card v3 rules
where they differ, and the calm Home. DESIGN.md sections 1 to 5, 8 and 9 hold the rules.

- **Look:** no neon, glow, text shadow or rounded corners; colour only for status; Barlow Condensed
  replaces Anton, Oswald and the LED face. Primary buttons are off-white (ink in light), not lime.
- **Cards follow the theme.** Floodlight kept a night surface in both themes; v5 has a light
  version by the same rules. The kick-off block stays black in both.
- **The landing page keeps its look** (its colours and corners sit in a `.landing` scope), except
  for the display font.
- **A player's feed is games they can join themselves** (ADR 0053). Matches between teams show only
  to someone who runs a club, on their own tab of Games (`?for=team`) and through one row on Home.
- **The card has an action.** Joining a free game is one tap. A price, a position or a team's
  commitment is confirmed first, and that step is the one place that names money, the deposit
  included: `SHOW_DEPOSIT` hides deposits as information, but a captain must know what they accept.
- **Reliability as words**, from core's `hostReliability` (ADR 0057): "Never cancelled", "Shows up
  N%" or "New here", for clubs and for people alike.
- **Home answers three questions:** what is next, what do I have to do, what can I join this week.
  Counts per day come from the list on the page; past the point where that list was cut there is no
  number.
- **The next match takes the viewer's answer** (ADR 0056): going or absent, shown at once, with an
  undo in the toast. Each team shows how many are going and nothing it is out of: core has no squad
  selection, and the club's size would read as people missing (owner, 23 Dec 2026).
- **Home reads the viewer's schedule** (`getMySchedule`, ADR 0057) and then each match once for its
  attendance and note. My games keeps the clubs' match lists, which also hold posts that still wait
  for an opponent.
- **The greeting uses the given name**, the last word of a Vietnamese name (owner, 23 Dec 2026). It
  replaces the first word in the calm addendum.
- **Playing surfaces are back, flat** (owner, 23 Dec 2026). Each card has its sport's pitch or court
  behind the content, in place of the diagonal stripes. The Floodlight lamps, glare and glow stay
  gone, and the surface follows the theme.
- **Not built:** "Post a game for this day" waits for the page it leads to.
