# DESIGN.md

The design system for web (and, later, the Zalo Mini App and the Expo app). Tokens are the
contract: `apps/web/src/styles/tokens.css` is the only file that defines colors, and lint rejects
hex/rgb/hsl literals in components.

## 1. Idea

Sport you can almost touch (visual system v13, ADR 0059): every sport has its own rendered ball and
court, on a warm paper page with soft corners and big round numerals. The product is player-first:
what is next, what do I have to do, what can I join. Football is one sport among several, so no
screen assumes a pitch. Vietnamese first: every layout is designed with Vietnamese strings, which
run longer and carry stacked diacritics.

The public landing page is for players and uses the same system (section 9, "Teams, profile and
landing").

## 2. Color tokens

HSL channel triplets in CSS variables, used through Tailwind (`bg-surface`, `text-success`,
`border-line/20`) or `hsl(var(--token))`. The hex values are the owner's palette for dark.

| Token                                                           | Dark                                | Light                           | Use                                                                                                                                                            |
| --------------------------------------------------------------- | ----------------------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--background`                                                  | `#0a120d`                           | sand `#e8e2cc`                  | The ground: darker than every panel.                                                                                                                           |
| `--surface`, `-raised`, `-strong`                               | `#1b2820`, `#27362c`, `#304137`     | white, `#f3efe0`, `#efebdb`     | Panels; a well or a field in one; quiet buttons.                                                                                                               |
| `--foreground`, `--muted-foreground`                            | `#f3f2ee`, `#a3a7ad`                | ink, slate                      | Text.                                                                                                                                                          |
| `--faint`                                                       | `#6b7077`                           | mid grey                        | **Marks only** (an empty seat): as text it fails AA.                                                                                                           |
| `--main` / `-foreground`                                        | tomato `#d4380f` / white            | same                            | **The one main action of a screen.**                                                                                                                           |
| `--support` / `-foreground`                                     | `#2f5233` / `#dcf0c8`               | `#dfeacb` / `#143f1d`           | An action that supports the panel it is in.                                                                                                                    |
| `--attention` (+ `-well`, `-support`, `-foreground`)            | deep warm `#3e3419` / light         | pale sun `#ffeab0` / ink        | A panel that waits for the player. Full sun (`--brand-sun`) only in small things: a dot, a fold, the current place.                                            |
| `--urgent`                                                      | `#ff9a7a`                           | `#c2330d`                       | One short urgent fact, as text on a panel or the dock only.                                                                                                    |
| `--past` (+ `-foreground`, `-date`, `-sheet`, `-number`)        | `#33332a`                           | `#ddd6bd`, `#435148`, `#666d5c` | Over or called off.                                                                                                                                            |
| `--sheet*`, `--lead`, `--field`, `--card-stage`, `--card-light` | per theme                           | per theme                       | The paper of a day; a lead or panel sentence; a form field; behind the player card.                                                                            |
| `--date`, `--stat`, `--dock`, `--nav*`, `--current`             | per theme                           | per theme                       | A day's block, a big number, the dock, the five places, the place one is in.                                                                                   |
| `--action` / `-foreground`                                      | off-white / ink                     | ink / off-white                 | What is chosen or switched on (a filter).                                                                                                                      |
| `--success`                                                     | `#3ecf8e`                           | deep green                      | Fits, confirmed, places left.                                                                                                                                  |
| `--warning`                                                     | `#f0a83a`                           | deep amber                      | Closing soon, something to do.                                                                                                                                 |
| `--danger` / `-foreground`                                      | `#ef5350`                           | deep red                        | Cancelled; errors and destructive buttons.                                                                                                                     |
| `--sport-<id>`                                                  | one muted hue per sport             | same                            | The 3px bar on top of a card. No text on it, no meaning beyond the sport named beside it.                                                                      |
| `--board` (+ `-foreground`, `-muted`)                           | black / off-white                   | same                            | The kick-off block.                                                                                                                                            |
| `--crest-*`                                                     | steel                               | same                            | A team's crest.                                                                                                                                                |
| `--stadium` (+ `-foreground`, `-muted`, `-raised`)              | surface                             | white                           | The top bar.                                                                                                                                                   |
| `--court-<id>`                                                  | the sport's hue, very deep          | its light tint                  | The playing surface behind a card's content; text sits on it.                                                                                                  |
| `--court-band`, `--court-line`                                  | white 2%, off-white 10%             | white 28%, white 85%            | A surface's second tone and its lines.                                                                                                                         |
| `--pitch*`, `--line`                                            | green / white                       | same                            | The brand's green and white.                                                                                                                                   |
| `--brand-*` (tomato, sun, pitch, ink, cream)                    | same                                | same                            | Bands, logo and kits (ADR 0061). On tomato text is ink; cream only for the giant score.                                                                        |
| `--kit-*`, `--shorts-*`, `--skin-*`, `--hair`, `--ball-*`       | same                                | same                            | The drawn player only (section 9.1).                                                                                                                           |
| `--map-veil`, `--map-area`, `--map-area-casing`                 | dim outside, border, its white edge | the same, for dark              | A chosen area and the way to a pitch (ADR 0067).                                                                                                               |
| `--map-*` (land, water, park, building, road, label, me ...)    | neutral greys, muted water          | near-black greys                | The Games map style only (`lib/map-style.ts`): muted so pins carry the status.                                                                                 |
| `--ground-*`, `--floor-*`, `--number-*`                         | one set per sport                   | same; numbers darker            | The court picker's ground, its lines and the name of its sport (ADR 0070), and the ground under a team's people at play. Futsal's ground is light: dark words. |
| `--chart-1..5`                                                  | pitch, action, teal, amber, danger  | same                            | Charts, in that order.                                                                                                                                         |

Rules:

- **Colour is the sport or a status.** A sport's hue (`--k`, `--tint`, `--deep`, `--tone`, `--ray` from
  `sportStyle`, `lib/sport-art.ts`) colours its own pictures and cards; green, amber and red answer
  "can I play, must I act, is it off". Yellow (`--you`) is the viewer. Never colour as the only signal.
- **Status text never sits on `--surface-strong`**: the red does not reach AA there. On a tint of
  itself (10%) and on the other surfaces it does.
- **One meaning per colour** (ADR 0078): never two `main` buttons on a screen. The brand's brighter tomato is for bands,
  kits and the logo.
- White text on a picture needs a shade of the sport's own deep colour under it, also over white
  court lines (4.5:1). Shadows are soft and mean "this lies on top".
- shadcn aliases: `primary` = `action`, `destructive` = `danger`. Use the semantic names in new code.
- Tailwind palette classes (`bg-zinc-900`, `text-blue-600`) are legacy. Replace them with tokens
  when touching a file; do not add new ones.
- A status tint on a card is an opaque plate (`plate-ok`, `-warn`, `-bad`), so the court never shows
  through under status text.
- A new sport is one render (`design/3d/README.md`), its `scrim`, `tint`, `deep`, `tone` and
  `ray` tokens, one entry in `lib/sport-art.ts` and one `Sports.<id>` label. Without a render it gets
  the picture with every ball.

Contrast: text >= 4.5:1, marks and field borders >= 3:1, in both themes.
`tests/tokens-contrast.test.ts` holds the token pairs to it; axe and `e2e/card-contrast.ts` check
what is drawn.

## 3. Typography

| Role    | Family                                                                                               | Use                                                                     |
| ------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Display | **Nunito** 800/900 (`--font-num`, `.numerals`, `.page-title`, `.section-title`)                      | Headings, the brand, times and numbers.                                 |
| Landing | **Saira** 800 upright (`font-display`, `--font-display`)                                             | The common flat style (ADR 0081, 0087): headings, buttons, numbers.     |
| Body    | **Be Vietnam Pro** 400/500/600/700 (`font-sans`, `--font-body`)                                      | Paragraphs, buttons, fields, empty states, titles of games.             |
| Facts   | **Info Condensed** 500/600 (`font-info`, `--font-info`, `.info-label`, `.info-value`, `.info-table`) | Labels and values, second lines, counts, table cells, notes about data. |

- Self-hosted, `display: swap`, declared in `styles/fonts.css`: one file per weight with Latin and
  Vietnamese together (eight files, 141 KB). Other Latin letters are in `-ext` files that load only when
  a name needs one. `design/fonts/build.py` builds them.
- Facts are always upright, labels 15px and values 17px (ADR 0075). Info Condensed is IBM Plex Sans Condensed, cut and renamed
  because its name is reserved.
- At most one slanted text on a screen or card: its biggest number or its title. On the landing the display face leans instead, and
  nothing else (ADR 0081). The logo, court cuts and icons of navigation
  and actions keep their lean; an icon beside a fact is upright (`<Icon upright>`).
- 12px is the floor, on cards too. Body is 14-16px / 1.5 in the app, 16px / 1.6 on public pages.
- App scale: a hero title 27-44px, a section title 27px, 34px from 761px, a card's time 46px.
- Check headings with real Vietnamese copy from `messages/vi.json`: stacked marks must not clip,
  so display text that can wrap or truncate gets a `line-height` of 1.15 or some padding.

## 4. Light and dark

- `next-themes` toggles `.dark` on `<html>`; default follows the system.
- The page is designed light first; both themes must work. The
  avatar menu switches dark, light or the device's setting.
- Pictures, a game card's frame and the text on them are the same in both themes; a card's body
  follows the theme (a pale tint, or a dark one).
- Only tokens change between themes. If a component needs `dark:` overrides for color, the token
  is missing; add it to `tokens.css` instead.

## 5. Layout

- Mobile first. Design at 390px, then 1440px. No horizontal scroll at 390px.
- Touch targets >= 44x44px. Primary actions reachable by thumb on mobile (bottom of the card or a
  sticky bar).
- **Three levels at most** (ADR 0078): a stage, panels, a dock. One panel, one job; no outlines, dividers, chips
  or "+N". Gap 12px on a phone, 16 to 20 from 1024px; text never touches a panel's edge.
- **Buttons have fixed places**: the main action in the dock or right under what it acts on, a supporting one in
  its panel, `danger` at the end of the page.
- App shell, no sidebar. The brand (links to Home), from 1024px the five main places, then the bell and the avatar,
  whose menu has Home, the account and the teams. On a phone the five places are a bar at the lower edge (76px). The other
  pages of a section are one quiet list, an icon and words each (`PageList`), on the section's `hub` alone (the team page,
  the card); the others have a button back to it. The map has no hub: the list is at the end of each of its pages. The
  navigation is data in `apps/web/src/lib/nav.ts`.
- A page about one thing (`Stage` with `back`) shows on a phone its own back button and its dock instead of both bars.
  `--lower-bar` is the height either takes; anything fixed or as high as the screen counts with it.

The parts (`components/layout/parts.tsx`, `styles/layout.css`; all on `/gallery/match-cards`):

| Part                                                                 | Use                                                                                                                                                                                                      |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Stage`                                                              | What the page is about, low and dark: court, giant time, a line, the day's sheet; back and share. `picture`: a drawn court with who stands on it. `low`: only a bar, when all words stand in the panels. |
| `GroundHead`                                                         | The page's title on the ground, its lead sentence, one supporting button, `back` to the hub.                                                                                                             |
| `Panel`                                                              | One job, with one sentence (`text`). `page`: the first panel, with the page's title and lead. `tone="attention"` or `"past"`, `flush` for a map or picture. In a `.panels` stack.                        |
| `Dock`                                                               | The one main action, last in a `.with-dock`: a bar on a phone, a sticky side panel from 1024px.                                                                                                          |
| `StatRow`, `DateBlock`, `Segmented`                                  | Big numbers side by side; a day as a calendar sheet; one of two to four views.                                                                                                                           |
| `.field`, `.field-group`                                             | Every form field: filled, a line at its lower edge, a ring as focus. Fields that belong together, with why they are asked for.                                                                           |
| `.facts`, `.ground-head`, `.panels-title`, `.panel-key`              | Terms and answers; the page's title on the ground; a group's name; an urgent fact.                                                                                                                       |
| `.btn` + `-primary`, `-secondary`, `-quiet`, `-danger` (`btn-small`) | Main, supporting, aside, cannot be undone. The shadcn `Button` wears the same.                                                                                                                           |

- **Sentences** (`Lead` in the messages files): every page has one lead sentence under its title, the person's situation now;
  every panel with a heading one short sentence, what it is for or what comes next, unless it would repeat the content. Whole sentences with a subject,
  no slang, no exclamation marks. One that would be false or empty is left out (`agendaLead`, `lineUpSay`); a day in a
  sentence is `whenPhrase` (`lib/when.ts`). Facts people compare (time, price, places left) stay large and apart.
- **Tabs and one choice of a few** stand on a `RubberTrack` (`components/rubber`, `styles/rubber.css`, ADR 0093), also inside `Segmented`, `Choice` and
  `DayStrip`: a green thumb (`--thumb`) with cream words in Saira 800, which stretches to the new slot and can be dragged. At rest it is CSS. Several answers
  and calendar days are no track: they keep the folded corner.
- **A day** is a sheet of a tear-off calendar (`DateBlock`): the week's dots from Monday, the weekday, the number. Today is tomato, a
  folded corner is a yes, a torn sheet is over or called off; the state is always in words too.
- **Home**: the stage holds the time, the day's sheet and how long it still is as people say it (`untilOf`), beside the player;
  the greeting, the opponent and the place are the first panel. The week is one strip of the calendar: the band with its dots,
  a sheet with the time for a day with something on, only the number for a free one.
- **A few games** (Home, the end of the first questions, the review of a new game) stand on their courts (`CourtCard`,
  8.1): time, ball and line-up, one sentence, the venue, the levels and one button.
- **Opening a game** is five steps over one draft (`components/games`): sport, date and time, venue, players and cost, review.
  The steps are in the address (`?step=2`), so the browser's back button walks them; leaving with something said asks first;
  "Edit" on the review comes straight back to it. What is wrong stands at the field, in words, and holds the step; a clash with
  a game of one's own is only said.
- **One picture a screen.** No balls or photographs in the rows of a list.

- Full-width panel dashboards: use the viewport; add columns at 1600px and 1920px instead of
  stretching. Grids start from `grid-cols-1` (minmax 0) so long text truncates instead of
  pushing the page wider. Long lists scroll inside their panel, never the page.

### 5.1 Soft shapes (player pages)

- **Corners:** 17px buttons, 18px fields (`--radius`), 24px panels (`--radius-panel`), 26px game cards,
  34px other cards (`--radius-card`), 44px the map. `e2e/calm.ts` (`expectSoft`) checks them.
- **No outlines.** A group is a filled shape, apart from the next by space. Only form fields keep a border.
- **No chips or badges on games.** A state is a sentence, a count or a shirt.
- **The current page or filter** is a word with a short smile under it.
- **One focal point.** Home opens with the next agreed match.
- **Cancelled:** the past's sand, the picture grey, a short word.
- A field without data is left out; nothing stands in for it.

### 5.2 Home (ADR 0062, 0080)

The player's own page: "what about me?" and nothing that explains or sells the app. No greeting, no sentence under a
heading, and every part is there only with real data. Each fact stands once. CSS in `styles/home.css`.

- **The next game** (`NextMatchHero` in a `NextField`): a green field. One calendar page holds the day and date, the hour as
  its figure and how long it still is; beside it the title, the pitch with its distance, a shirt per place and who
  comes, then the answer or directions. The kit on the grass is empty until the viewer says they are coming. With nothing coming
  up: the viewer in their own shirt (`OwnFigure`) and one button to Games.
- **Waiting for you** (`Needs`): yellow `GameRow`s, what is due soonest first, one small button each. One or two stand beside the
  next game from 1200px, more get a panel of their own; one alone on a phone is just its row. Nothing waits: no panel.
- **The week** (`Week`): seven days from today by morning, afternoon and evening, in `GameCell`s: pale green, yellow when it
  waits, struck through when called off. Several games in one part: the first and the count. A free part leads to that day
  on Games.
- **Games for you** (`Suggested`): the best fit large on its sport's photo (`MatchFeature`), three more as rows, and
  the way to all of them with their number.
- **The location** (`components/location`): our sheet once, then a quiet line under the games. Distances
  say "from you", or "from <area>" for an area picked by hand.

- Money: integer VND, `Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' })`
  (`150.000 ₫`). Never `$`, never decimals.
- Dates: `vi-VN` (`T7, 14/12`), 24h times.

### 5.3 The schedule, the calendar and opening a game

CSS in `styles/schedule.css`.

- **Schedule** (`/games/mine`, `lib/agenda.ts`, `GameLists.tsx`; parts from `components/game`): the month's grid is the page. A
  day with a game holds its ball, hour and, from 1024px, its venue (`GameCell`): the next game dark green, one that waits
  yellow, the others pale green, what is over or called off on sand. Two or more games in a day: the first and the count.
  Over the grid stand the month and three numbers; the one that waits (thirty days ahead) leads to the first of them.
  A pressed day (`?d=`, `&g=` for one of its games) gets a green ring and opens as `OpenGame`: beside the grid from 1024px, which
  is at full width until then, and under it on a phone, where the next day with a game is open from the start. Pressed again it
  closes. A phone lists what is coming up under it. An empty day or month says so in one line with the way to the open games.
- **Calendar** (`/calendar`): the active club's events with the viewer's own matches and games, as the month
  sheet and the chosen day's rows (`?d=`, `?m=`). Days are Vietnam calendar days (`lib/month.ts`).
- **Open a game**: a page about one thing. The stage changes with the sport, each question is a panel, a chosen answer
  is dark green (pale green in the dark), and the dock says the price beside the one button. The real card (`GameCard`), fed from the form's own fields
  (`game-draft.ts`), is under the dock from 1024px and at the end on a phone. Rules with good defaults are folded. The price is never on the card.

## 6. Motion

- **Public pages: CSS transitions/animations and the View Transitions API only.** No animation
  runtime (framer-motion) on public pages; it costs first-load JS and INP. Scroll reveals use
  CSS (`@starting-style`, `animation-timeline: view()` where supported) and degrade to no motion.
- **Dashboard:** CSS transitions for hover/press/expand (`duration-fast` 120ms, `duration-base`
  200ms, `ease-out`). Radix data-state animations for dialogs and sheets. Skeletons match the
  final layout so nothing jumps (CLS).
- **The thumb of tabs and choices** (ADR 0093) is the one place with framer-motion, loaded after the page and not with reduced motion.
- **One celebration moment:** the MVP result reveal after a match. It may be expressive (confetti,
  scoreboard flip). Nothing else celebrates.
- `prefers-reduced-motion: reduce` sets all durations to 0 (done in `tokens.css`); every animation
  must still make sense without motion.

## 7. Performance budgets

Measured on a mid-range Android over 4G, p75 of real users (field) and Lighthouse mobile (lab).

| Metric                      | Budget                    |
| --------------------------- | ------------------------- |
| LCP (p75, mobile)           | <= 2.0 s                  |
| INP (p75)                   | <= 200 ms                 |
| CLS (p75)                   | <= 0.05                   |
| First-load JS, public pages | <= 120 KB gzip            |
| First-load JS, app pages    | <= 240 KB gzip (goal 180) |

- First-load JS is enforced in `pnpm verify` by `apps/web/scripts/check-bundle-size.mjs`
  (page chunks + every ancestor layout, gzip). Budgets: `apps/web/bundle-budgets.json`.
  Public = marketing/SEO pages (landing, later venue pages); auth and signed-in screens are app pages.
- App pages: 240 KB is the enforced ceiling while Clerk's React provider (~70 KB) sits on every
  signed-in page. 180 KB is the goal once the shell is slimmed (`appGoalKb`; the check reports
  routes above it). Lower `appKb` toward the goal as routes get there; never raise it.
- Routes that were already over budget when the check landed are listed in
  `apps/web/bundle-baseline.json`. They may not grow, and the list only shrinks
  (`node scripts/check-bundle-size.mjs --update-baseline`). New routes must meet the budget.
- Levers, in order: keep components on the server; no client providers on public pages that they
  do not need (Clerk belongs to signed-in routes); lazy-load heavy widgets (charts, date pickers);
  native inputs over JS pickers; images through `next/image` with explicit sizes.
- Fonts are not preloaded (`styles/fonts.css`): on a throttled phone their files held the hero
  picture back by a second. A size-matched fallback keeps the layout still.
- The landing's largest paint is its headline. Its pictures come after it, the effects after the page's load event, and
  what is further down only when it is near.

## 8. Components and icons

- Primitives: shadcn/ui (Radix) in `apps/web/src/components/ui`. Extend them; do not fork ad hoc
  markup.
- Icons: **No emoji as icons**, anywhere. One set, ours (ADR 0065): `Icon` (outline, 2 on a 24 grid, cut
  corners, a slight lean) and `SolidIcon` for solid states and trust marks. Arrows, plus, check and close are
  plain and upright. Always decoration: the meaning stands beside it in words or in the button's label.
- Drawings (`components/art`, ADR 0065; `/gallery/art` shows all):
  - The "?" kit means a free place and nothing else.
  - On a game page nobody drawn stands who could be taken for a player: the kit, the viewer's own figure, or a thing.
  - Elsewhere one drawing per screen part, of somebody doing something that fits the moment; nobody twice on a
    screen. A page that is full without a drawing gets none.
  - What a person does carries the meaning, never their body.
  - Motion ends by itself and is off under reduced motion. The sign-in banner alone goes on (`art/rally`, ADR 0068): one
    ball through every sport, with a button that stops it.
- Textures (`styles/textures.css`): turf, boards, rain; on the courts of heroes only, beside the words, never under
  small text, on cards or on forms.
- Match cards: section 9.
- Team panels (`components/sport-art/TeamPanel.tsx`): a team on My teams, a sport on the profile.
  A clickable one uses a full-panel cover link or button inside it (never a panel inside a button).
  Every number comes from core; a missing number is left out.
- Status tags (`components/match/Tag.tsx`) in lists and dashboards: `ok` (confirmed), `warn` (something to
  do), `bad` (cancelled), `mute` (a fact). Not on game cards.
- Component gallery: `/gallery/match-cards`, every card and state, the hero, tags, controls and
  sport bars in a light and a dark panel, from typed fixtures (`components/match/fixtures.ts`). It
  is a 404 unless `COMPONENT_GALLERY=true` (local review and the e2e server; never in production).
- Filters are links or toggle buttons (`.chip`), with the count per option when one page of
  results holds them all.
- Games page (`components/games-map/`, `styles/games-deck.css`, `styles/games-map.css`; ADR 0055
  for the stack and privacy, ADR 0060 for the look). The basemap is muted (`--map-*`), so the
  markers carry the colour.
  - Marker: up to three ball cutouts and plain words under them in the numeral face ("12 games",
    or the kick-off time of an only game), with a halo of the map's ground. Three sizes, from 1, 8
    and 20 games (`markerBox`). No two ever overlap and nothing drawn over the map covers one when
    a view opens. The chosen place wears its name.
  - The map fills the page under the top bar. On it lie the search, a dock of the sports at the left edge (ball, name, how
    many games in view) and the list: a panel at the right from 1024px, a sheet from below on a phone. Nothing covers the credits.
  - The dock lists the sports with games first and dims the others; a phone keeps those behind "More sports". It scrolls inside
    itself, so the last sport is reachable in a low window.
  - The list: how many games in one line, the next days, then every game soonest first (`components/game`): one open in its
    place, the others rows. A row or a pin opens its game and closes the other, and the map goes there; "Whole area" on the
    map, or moving it, lets go. No carousel.
    The one open at the start is the first that still has a place (`openAtStart`); the order never changes for it.
  - One main action: the open game's own; with no games, the way on. The open game has two buttons: join, and the way there.
  - No chips and no "+N" marks.
  - The phone's sheet has three stops: low (its header), half (the days and a game; how it opens) and full (up to the search,
    first game open). Its handle is a button too, and the stops grow with the reader's text (`sheetStops`).
  - The filters are links in a native `popover`: every day, "All / Per person / Team" for captains, the level. It opens
    without any script, and its button is filled while it holds a filter the list does not show.
  - A chosen area (`styles/map-areas.css`, ADR 0067): its shape small and filled, its name big in the italic
    numeral face, how many games in words, then a row per game. Pickers draw areas by their real shape on
    filled tiles, the chosen one dark green with a yellow shape. From 1024px the panel floats over the map.
  - The way to a pitch: a panel with the distance as the one huge number, the roads as a list, two
    filled buttons. The player is the blue dot; the middle of an area is a plain dark one.
- The maps of wards (`components/wards/`, `styles/wards.css`; ADR 0077, 0078): pale green land with white borders
  (`--wards-*`). My map: the lead sentence holds the two numbers; the map is one panel, each province another. The meeting
  point is a page about one thing: the map stands in for the stage, a panel names the venue and says how far the farthest
  person has it, the dock opens a game there. What lies on a map has the dock's colour, a step lighter in the dark.
- Venues (`styles/venues.css`): the search is one panel, what it found another. The location is the main action until there is
  one, then the search. What we know about a venue is a `Status` that says what it means for the player (`Venues.status`), never
  the name of a state.
- Game page (`styles/game-page.css`): the stage says when, the first panel what and for whom; then a panel each for the viewer's place, requests
  (organiser, on the sun), the line-up on the sport's court (taken tomato, the viewer's sun, free sand with "?"), the venue with its map, "before you
  go", the organiser's tools, the people and the log. Leaving and cancelling stand at the very end. The dock holds one action
  by where the viewer stands: join, confirm, directions, share (organiser), strengths, or another game when this one is over.
- Empty states (`EmptyState`, `styles/states.css`, ADR 0083) are one object on one colour, one short line in the display face and one
  button that only shows to who may use it; `page` for a whole page, `small` for one panel, one plain line inside a list. Errors say what happened and how to fix it,
  in red, next to the field.
- No invented content: no fake KPIs, no sample testimonials, no "500+ clubs". Real numbers or
  nothing.

### 8.1 Parts for playing (`components/play`, `styles/play.css`, ADR 0079)

- Level: a name and its ball picture, never "3 of 5" or a bare number, also not in `aria-label`s and on the card page.
- Status: icon and words (`ok`, `wait`, `todo`, `off`). Choice: a track up to four short words, else tiles. Field: label inside.
- One row for a game in every list (`GameRow` in `ul.game-rows`), one card for a game (`CourtCard`). A page draws no row of its own.
- The court shows places, not people: a tomato shirt is taken, a sand shirt with "?" is free. A crowd stands without a net. Without positions the count in words is the main fact and the shirts under it are small, without the "?".
- Times are upright. Only the time on a single card (`alone`) may lean: at most one slanted text per screen.
- Dragging is never the only way: tap, arrow keys and typing (24 hours, dd/mm/yyyy) do the same.

### 8.2 Parts for games (`components/game`, `styles/game-parts.css`, ADR 0080)

`GameRow` (ball, hour with its date, pitch, distance, places left or one small button), `GameCell` (one part of a day in
a week), `DayStrip`, `NumberTiles`, `PhotoHead` and `SportPhoto` (the sport's photo behind white words), `PlayerShirts`
(a shirt per place) and `OpenGame` (the chosen game). They take ready words, so server and client pages share them.
Yellow always comes with its words for screen readers. All are on `/gallery/match-cards`.

## 9. Pictures and game cards (ADR 0059)

**Pictures** (`components/sport-art/SportArt.tsx`, CSS in `styles/sport-art.css`): `SportBall` is
the ball alone, `SportTile` carries a name. A picture is decoration
(empty alt); the sport is always named in text beside it.

**The game card** (`components/match/GameCard.tsx`, CSS in `styles/game-card.css`), one per game,
468px high everywhere:

1. The day (when no heading above says it) and the sport, the title in two lines, the big time.
2. The ball, breaking the frame on the right.
3. The venue, its district, and on the right the distance worked out on the device.
4. Two or three facts: the level as a mark (`LevelMark`: tick, two peaks, low hill, two heads, or from-to beside "2–4"),
   the format, then the positions still wanted or else the host's record ("96% on time", "Never
   cancelled"), never stars. Nothing to say means no third fact.
5. One action (`GameAction`): **a shirt per place** (`Shirts.tsx`), the words, "3/4". Filled is taken, dashed is
   open, yellow "?" is the viewer's to take, plain yellow is the viewer. Always the real capacity, 2 to 40 in
   one to three rows. Never a "+3" or "3 missing" label. Shirts are blank; names are for those who joined.
   Two teams are two shirts. In the last three hours "1h20 left" stands under the words. A `<button>`, a
   link once the viewer holds a place, or a `<p>` when there is nothing to press.

The host, the start and end and the level in a sentence are on the game's page.

`MatchCard` (server) turns `MatchCardData` into that; `GameCard`, `GameAction`, `LevelMark` and `Shirts` get words
as props and run anywhere. No money, no amenities on a card. Rows of cards are `CardRow`: four on a
desktop, a sideways scroll below 1320px, tilt and foil for a mouse only.

**Motion:** the viewer's shirt bobs, a card leans to the mouse, the player moves (9.1). All CSS, a
tiny handler or the player's rig, all off under `prefers-reduced-motion`.

### 9.1 The invisible player (ADR 0061)

`components/brand/`, CSS in `styles/player.css` and `styles/hero.css`. A game short of a player is a kit
with nobody in it.

- **`SportHero`** opens a page: `Court` (wall, diagonal light, floor, lines, a net where the sport has one)
  in the sport's `--k` and `--deep`, the `figures`, the giant `kick`, the words. Words stand on plain
  colour: lines and net fade out before them. The lower edge is the slanted `--cut`.
- **`Player`**: `sport` picks the kit, the action and the ball; `worn` puts somebody in it; `move` is `play`,
  `look` (nothing found), `run` (loading) or `stand` (called off, a loss); `still` never moves. It is always
  decoration. In client code that seldom shows one, use `LazyPlayer`.
- **Where**: heroes; empty lists; not found and error (`look`); loading over 0.7 s (`run`); a cancelled game
  (standing, muted); the kit of the chosen sport on a new game. Not on cards, lists
  or the map.
- **Big motion ends.** Two goes, then calm, then rest. The join plays once, after the server's answer.
- **People differ** in a group by their place in it (`lookOf`), never by who they are.
- **The logo** (`Logo`, drawn once in `brand/logo-markup.ts`, ADR 0094): the jersey and the name, upright, the
  same paths as in the mobile app; letters take the text colour, 30px high on a phone and 40px above. The
  app's icons hold the same jersey alone (`brand-icons`).

### Teams, profile and landing (`styles/people.css`)

- **Team and club pages** (`styles/club.css`): the team page has three people at play instead of a court picture (`Stage`
  with `figures` and no words); its first panel carries the name, one sentence with the members and matches played, and two
  numbers (matches coming up, matches kept). Then the next match and the members, a shirt each with an initial or their
  picture; a check mark says who is going. An event's day is a `DateBlock`; its hour counts, not the morning of its day
  (`lib/event-start.ts`). It never says "out of", picks no squad, and
  shows "not answered" or "not coming" only to the person it is about (ADR 0056). A shirt opens the member's page, where an
  admin edits, approves and, at its end, removes. Whatever makes something new is a supporting button that opens a
  `SheetButton` with a `SheetForm` (`components/layout/Sheet.tsx`); its main button is the only one while it is open.
  A day in such a form is typed (`DateInput`, dd/mm/yyyy); no native date or time field. A new event has a page of its own
  (`/events/new`), because the month sheet and the time dial need the room.
  Money is on the fund page and the overview only.
- **Profile pages** (`components/profile`, `components/card`, `styles/profile.css`, `styles/card.css`, ADR 0070, 0076, 0078): the
  card, information, account, deletion and the public card. Panels with one job each; the only colour area is the calm
  stage behind the card (`.card-stage`: pale sun by day, deep green by night).
  - **Their first line** is `PageBar`: the title, a white way back, one white action, and under it the page's lead sentence. With a way back it stands in for the top bar and
    the five places on a phone. The card's own page has that stage and its title instead of the top bar, and keeps the five places.
  - **The card** is one sport at a time, on the stage so that a card of any colour stands out. Under it one panel: share (main) and turn
    (`CardFlip`, a checkbox that looks like a button). Then what the score is, the matches and the kept promises told in a sentence with
    the two numbers marked, the medals, the level, who sees the card. A sentence that would be false at 0 is left out or has its own text.
    What is not known is left out or said in words. Wards count all sports together, and say so where there are others.
  - **The sports of a card** are a `Segmented` on the stage; from four on, equal cells in fours with the ball over the name.
  - **The editor** fills a phone's screen: the card, a sheet with one of three parts, the dock with undo and save. Only the sheet
    scrolls. The chosen design or colour stands on a short tomato base, as in the approved mockup.
  - **The court picker** is a radio group on a drawn court, 44px targets at 320px; the words stand on the court's plain parts.
  - **Account**: a panel for the email, the ways in, this device, the others; deletion last. One form is open at a time, so there is one
    main button at most. A code has six boxes over one real field. The button that deletes is `btn-danger`, on its own page.
  - **Who sees the card** is chosen on the card page, private or anybody with the link. Private is saved at once; public asks once and
    lists what others will see, also what is only in the card's data (`WhoSees`, `GoPublic`).
  - **A birth date** is one field, `dd/mm/yyyy` in both languages; the slashes come while typing. A wrong one is said at the field.
  - **Before a card** the notice is three plain lines with the whole text under one button, above the button that agrees.
  - **The level** is its name and the picture of the ball, never a number. Forms use the shared `Field` (label inside); the code in six
    boxes and the button that shows a password are the account's own.
  - The visibility rules are ADR 0039's.
- **The first questions** (`/welcome`, `components/welcome`, `styles/welcome.css`, ADR 0064): one question per
  screen in a panel over the court's edge; the figure above it (beside it from 900px) is the progress, never a bar.
  Its court and pose change with every step, and each answer puts something on it. Choices are quiet blocks,
  the chosen ones pale green with a folded corner, the one level the rubber thumb; how you play is told by the ball (`LevelPicture`), and the figure rests for that question. One main
  button, "Next"; until there is an answer it is a quiet "Skip this one".
- **The viewer's own figure** (`OwnFigure`): worn, with their given name on the chest, only on pages nobody else
  sees. The question mark is for a place that waits for somebody, not for somebody who is here.
- **Team page** (`/onboarding`): two panels with a picture to choose from (`TeamPicture`), then the form of one in a panel.
- **Nothing there, or an error** (`Lost`): one panel in the middle with a picture, one main button and at most one beside it.
- **Ball force** (`LevelPicture`, ADR 0066): how hard somebody plays is what the ball does, never a person: it lies still,
  bounces, flies, or tears the corner open. Use it wherever a level is asked for.
- **The common flat style** (ADR 0081, 0087; tokens `--flat-*`, `--wall-*`, `--font-display`): three hard tones, no gradients, no shadow
  on a panel, a dry-brush edge only where light meets shade. Pictures break out of a flat rounded panel. Everything
  stands straight: what is pressed has corners of 14 px (`--flat-corner`), a bar 20 px (`--flat-corner-bar`), a panel 24 px (`--flat-corner-panel`), a line in
  a panel is level, letters are upright. The landing and the empty states so far; the app follows in later PRs.
- **Landing** (`components/landing`, `styles/landing/*.css`, loaded by that page only, ADR 0063, 0081): find a game that suits.
  Header, changing room, city and sport panels are independent sections: own component, stylesheet and effects, order
  only in `Finder.tsx`. Little text. Every answer is a link. The number is the real number of games; a court is an
  illustration, so its card names the area. No "none" when the list was cut. No translations or auth in the client. Nobody's name on a card.
  A ball never covers the small lead text. The sections after the city tell one evening: a shirt flies to its team and the clock in the
  bar follows the scroll. Two scenes stay while the page scrolls on, at 60 frames a second, and no text changes its lines
  while they move. With less motion, no code or a window lower than 40em they are still, complete and open.

## 10. Checklist before handing off UI

- [ ] Tokens only; lint is clean.
- [ ] 390px and 1440px, light and dark, checked in the running app.
- [ ] Vietnamese copy in place and not clipped.
- [ ] Keyboard: focus visible , order sensible, dialogs trap focus.
- [ ] axe: no serious or critical violations.
- [ ] Bundle check passes; nothing new on the client that could stay on the server.
- [ ] Reduced motion respected.
