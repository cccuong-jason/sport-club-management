# DESIGN.md

The design system for web (and, later, the Zalo Mini App and the Expo app). Tokens are the
contract: `apps/web/src/styles/tokens.css` is the only file that defines colors, and lint rejects
hex/rgb/hsl literals in components.

## 1. Idea

A fixture board (visual system v5, ADR 0051): near-black neutrals, sharp corners, condensed
capitals, the kick-off time as white numerals on a black block. Colour means status and nothing
else. The product is player-first: what is next, what do I have to do, what can I join. Football
is one sport among several, so no screen assumes a pitch. Signed-in screens are designed dark
first and must hold in light. Vietnamese first: every layout is designed with Vietnamese strings,
which run longer and carry stacked diacritics.

The public landing page is for players and uses the same system as the signed-in pages (section 9,
"Teams, profile and landing").

## 2. Color tokens

HSL channel triplets in CSS variables, used through Tailwind (`bg-surface`, `text-success`,
`border-line/20`) or `hsl(var(--token))`. The hex values are the owner's palette for dark.

| Token | Dark | Light | Use |
| --- | --- | --- | --- |
| `--background` | `#0c0d0f` | warm grey | Page. |
| `--surface`, `-raised`, `-strong` | `#15171a`, `#1c1f23`, `#272b31` | white, then darker | Tiles and cards; hover, selected and date blocks; secondary buttons and the active section. |
| `--foreground`, `--muted-foreground` | `#f3f2ee`, `#a3a7ad` | ink, slate | Text. |
| `--faint` | `#6b7077` | mid grey | **Marks only** (an empty seat): as text it fails AA. |
| `--action` / `-foreground` | off-white / ink | ink / off-white | The primary button and an active filter. Never a hue. |
| `--success` | `#3ecf8e` | deep green | Fits, confirmed, places left. |
| `--warning` | `#f0a83a` | deep amber | Closing soon, something to do. |
| `--danger` / `-foreground` | `#ef5350` | deep red | Cancelled; errors and destructive buttons. |
| `--sport-<id>` | one muted hue per sport | same | The 3px bar on top of a card. No text on it, no meaning beyond the sport named beside it. |
| `--board` (+ `-foreground`, `-muted`) | black / off-white | same | The kick-off block. |
| `--crest-*` | steel | same | A team's crest. |
| `--stadium` (+ `-foreground`, `-muted`, `-raised`) | surface | white | The top bar and the phone menu. |
| `--court-<id>` | the sport's hue, very deep | its light tint | The playing surface behind a card's content; text sits on it. |
| `--court-band`, `--court-line` | white 2%, off-white 10% | white 28%, white 85% | A surface's second tone and its lines. |
| `--pitch*`, `--line` | green / white | same | The brand's green and white. |
| `--map-*` (land, water, park, building, road, label, me ...) | neutral greys, muted water | near-black greys | The Games map style only (`lib/map-style.ts`): muted so pins carry the status. |
| `--chart-1..5` | pitch, action, teal, amber, danger | same | Charts, in that order. |

Rules:

- **Colour is status.** Green, amber and red answer "can I play, must I act, is it off". Never
  decoration, never "hot" or "new", never for a link or a button.
- **Status text never sits on `--surface-strong`**: the red does not reach AA there. On a tint of
  itself (10%) and on the other surfaces it does.
- No glow, no neon, no gradients except the crest's plate, no `text-shadow`. Only floating menus
  and dialogs cast a shadow.
- shadcn aliases: `primary` = `action`, `destructive` = `danger`. Use the semantic names in new code.
- Tailwind palette classes (`bg-zinc-900`, `text-blue-600`) are legacy. Replace them with tokens
  when touching a file; do not add new ones.
- A status tint on a card is an opaque plate (`plate-ok`, `-warn`, `-bad`), so the court never shows
  through under status text.
- A new sport is one `--sport-<id>` and one `--court-<id>` token (both themes), a drawing in
  `lib/court.ts` (without one the card stays plain), one entry in `SPORT_TOKENS` (`lib/sport.ts`) and one
  `Sports.<id>` label.

Contrast: text >= 4.5:1, marks and field borders >= 3:1, in both themes.
`tests/tokens-contrast.test.ts` holds the token pairs to it; axe and `e2e/card-contrast.ts` check
what is drawn.

## 3. Typography

| Role | Family | Use |
| --- | --- | --- |
| Display | **Barlow Condensed** 600/700/800 (`font-heading`, `.caps`, `.numerals`) | Page titles, labels, buttons, tags, filters, team names (uppercase, slightly tracked); times and numbers (`.numerals`, tabular). |
| Body | **Be Vietnam Pro** 400/500/600/700 (`font-sans`, `--font-body`) | Everything else: titles of games, venues, forms, paragraphs. |

- Both load through `next/font/google` with the `vietnamese` subset, `display: swap`, self-hosted
  by Next (no request to Google at runtime).
- 12px is the floor, on cards too. Body is 14-16px / 1.5 in the app, 16px / 1.6 on public pages.
- App scale: page title 24px, 34px from 1024px (`PageHeader`); a section heading is a small muted
  caption in capitals (`Section`); a stat is a caption over a big numeral (`Stat`).
- Check headings with real Vietnamese copy from `messages/vi.json`: stacked marks must not clip,
  so display text that can wrap or truncate gets a `line-height` of 1.15 or some padding.

## 4. Light and dark

- `next-themes` toggles `.dark` on `<html>`; default follows the system.
- Public pages and the signed-in app are designed dark-first; both must work in both themes. The
  avatar menu switches dark, light or the device's setting.
- Cards follow the theme like everything else (white tiles on light). Only the kick-off block and
  the crests are the same in both.
- Only tokens change between themes. If a component needs `dark:` overrides for color, the token
  is missing; add it to `tokens.css` instead.

## 5. Layout

- Mobile first. Design at 390px, then 1440px. No horizontal scroll at 390px.
- Touch targets >= 44x44px. Primary actions reachable by thumb on mobile (bottom of the card or a
  sticky bar).
- App shell (ADR 0051), no sidebar. One row (64px, `bg-stadium`): the brand (links to Home), the
  section menus (Home, Games, Profile, Teams, Venues; the current one filled `bg-stadium-raised`),
  then on the right only "Find a game" (primary), the bell and the avatar. No back/forward, no
  team block: the avatar menu switches teams, and so does Teams. A row of pages under it only
  when the section has more than one page, as flat filters on the page background (the current
  one inverted), counts as plain text. Below 1024px the section menus fold into a left
  sheet (loaded on first open). The navigation is data in `apps/web/src/lib/nav.ts`.
- Full-width panel dashboards: use the viewport; add columns at 1600px and 1920px instead of
  stretching. Grids start from `grid-cols-1` (minmax 0) so long text truncates instead of
  pushing the page wider. Long lists scroll inside their panel, never the page.

### 5.1 Flat and sharp (player pages)

For Home, Games, My games, Teams, Venues and Profile. The club dashboard and /ops take the tokens
(so they are sharp too) but keep their ruled layouts until they get the same pass.

- **No rounded corners.** Radius is 0 everywhere; an avatar photo may be round. A card cuts its
  top-right corner and a primary button its bottom-right one (`clip-path`, `styles/match.css`).
  Because the shape clips, focus rings are drawn inside.
- **No lines, no outlines.** A group is a filled tile, apart from the next by space. Only form
  fields keep a border.
- **Tags, filters and tabs are flat rectangles.** The active one is inverted.
- **Less text.** The greeting is "Hi <given name>" (the last word of the name) without a subtitle. A list row is one title and
  one meta line of two or three items.
- **One focal point.** Home opens with the next agreed match (`NextMatchCard`).
- **Cancelled:** the title struck through, with a short red word.
- A field without data is left out; nothing stands in for it.

e2e `calm.ts` checks the pages: `expectNoLines` (no borders but form fields), `expectSharp` (no
border radius and no text shadow, the top bar included) and `expectTouchTargets` (44px).

### 5.2 Home

`components/home/HomeBoard.tsx` holds the selection; the server draws every card, so choosing a
day or a filter sends no request.

- **Next 7 days** (380px on the left; a strip of seven days on a phone). A day shows the player's
  own item (time, title, status) or how many games they can join and the earliest. The counts come
  from the bounded list on the page (`lib/week.ts`); a day the list does not reach has no number.
- **Next match** with how many of each team are going ("FC Ben Nghe · 6 going"), the to-do bar in
  amber for the viewer's own answer, the organiser's note and the answer buttons (ADR 0056). An answer shows at once and the toast can
  undo it; "Directions" opens Google Maps with the pitch's coordinates only.
- **Games to join** on the chosen day, with filters by sport, format, price and level. A filter
  that cannot separate anything is not shown.
- **For captains**, one row to the matches between teams.
- The player card, funds and teams are not on Home.

- Money: integer VND, `Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' })`
  (`150.000 ₫`). Never `$`, never decimals.
- Dates: `vi-VN` (`T7, 14/12`), 24h times.

## 6. Motion

- **Public pages: CSS transitions/animations and the View Transitions API only.** No animation
  runtime (framer-motion) on public pages; it costs first-load JS and INP. Scroll reveals use
  CSS (`@starting-style`, `animation-timeline: view()` where supported) and degrade to no motion.
- **Dashboard:** CSS transitions for hover/press/expand (`duration-fast` 120ms, `duration-base`
  200ms, `ease-out`). Radix data-state animations for dialogs and sheets. Skeletons match the
  final layout so nothing jumps (CLS).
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

## 8. Components and icons

- Primitives: shadcn/ui (Radix) in `apps/web/src/components/ui`. Extend them; do not fork ad hoc
  markup.
- Icons: **No emoji as icons**, anywhere. Two sets, by job:
  - `lucide-react` (outline) for generic interface chrome: navigation, menus, buttons, forms.
  - Material Symbols Rounded, filled, weight 700 (`components/icons/Icon.tsx`, generated from
    `@material-symbols/svg-700`, docs/third-party.md) for sports and trust marks. Our own glyphs
    in the same style where Material has none: the futsal ball, the table-tennis paddle.
    `SportIcon` maps a sport id to its glyph.
- Match cards: section 9.
- Team panels (`components/sport-art/TeamPanel.tsx`): a team on My teams, a sport on the profile.
  A clickable one uses a full-panel cover link or button inside it (never a panel inside a button).
  Every number comes from core; a missing number is left out.
- Status tags (`components/match/Tag.tsx`): `ok`, `warn`, `bad`, `mute` (section 9).
- Component gallery: `/gallery/match-cards`, every card and state, the hero, tags, controls and
  sport bars in a light and a dark panel, from typed fixtures (`components/match/fixtures.ts`). It
  is a 404 unless `COMPONENT_GALLERY=true` (local review and the e2e server; never in production).
- Grid for match cards: 1 column on phones, 2 from 640px, 3 from 1280px, 4 from 1920px.
- Agenda rows (`AgendaList`, My games): the date block, the title, one meta line, and one short
  state on the right.
- Filters are links or toggle buttons (`.chip`), with the count per option when one page of
  results holds them all.
- Games map (`components/games-map/`, ADR 0055): the map is an enhancement, the list is the
  primary path. Visual system v5 like the rest (section 9): sharp, flat, no glow or rounding,
  Barlow Condensed for labels and numerals, colour for status only. The basemap is neutral greys
  (`--map-*`: warm greys in light, near-black in dark) so the markers carry the contrast. A pin
  is a solid block in the foreground colour (ink in light, off-white in dark) with the sport's
  3 px bar on top, the sport's Material glyph and the count in `.numerals`, and a small tail; the
  chosen pin is inverted. Status marks only: a green check square when a game fits the viewer,
  an amber `.blink` square while the next game closes within 2 hours (still under reduced
  motion). A place with games paid per player adds a ticket glyph after the count; a legend in
  the filters sheet names the marks on the map now. A cluster is the same block with up to three
  stacked sport tiles (each with its bar) and the total; no two markers ever overlap. On one
  block it fans out into square sport tiles on a circle (74 px; 44 px tiles on phones) with thin
  spokes and a details chip (the kick-off on a `board` block, name, trust, day), by CSS
  transition only. The popup is a small `.cut-card` with the sport's bar, built from the card's
  parts (`SportLine`, `TrustMark`, `Kickoff`, `Shield`): the venue and its district, the kick-off
  block, then the host's crest (team match) or the ticket and the places left (in `success`), and
  a `.btn-ghost`; no money, like the cards. Floating controls (one search bar: the field, "near me" and
  create; `.chip` sport chips; zoom and locate; the 14-day strip with the current day inverted) are flat
  `surface` blocks with no outline and no shadow; MapLibre's own controls are squared
  (`styles/games-map.css`). Only the popup, the fan chip and the dialogs cast the dialog shadow.
  The list's header is one caps line ("N games · <day>") with a filters button; a captain also
  gets the "All / Per person / Team" `.chip` switch at the top of the list (team posts only for
  captains; All by default). The filters sheet (a native modal `dialog` on the `board` backdrop: a bottom sheet
  on phones, centred from 1024px) holds the day picker, the notes and the legend. On phones the
  list is a bottom sheet (peek 160px: the header and one compact cut card, the place nearest the
  player or else the soonest in view; half; full), and the fan's chip sits above the map
  attribution, inside the safe area; on wide screens it is a 31rem column. The map fills the
  screen under the page's chrome (measured), so nothing sits below the fold.
- Empty states say what to do next, with one action (`EmptyState`). Errors say what happened and how to fix it,
  in red, next to the field.
- No invented content: no fake KPIs, no sample testimonials, no "500+ clubs". Real numbers or
  nothing.

## 9. Match cards (v5)

Six facts and one action (`components/match/MatchCard.tsx`, server components; CSS in
`styles/match.css`). From top to bottom:

1. **Head:** the sport and the kind of game ("FOOTBALL · 7-A-SIDE"; a game of individual players
   has no pitch size in core, so it names its format), and at most one status tag.
2. **Kick-off:** the time as white numerals on a black block, the day under it (today, tonight,
   tomorrow, else the weekday and date).
   - _A game of individual players:_ the title (the host's own words, else the format) and one
     square per place, filled when taken, with "8/10".
   - _A match between teams:_ three columns, each crest centred over its name, the block between
     them; "?" is "Your team".
3. **Host:** who runs it and one plain answer about how far to rely on them ("Never cancelled",
   "Shows up 96%", "New here"). From `hostReliability` (ADR 0057). Never stars.
4. **Where:** the venue with a trust mark, then the district (the address when core does not know it)
   and the distance. The distance is worked out on the device, only when the player has already
   allowed the location, from a rounded position that is never sent.
5. **Level:** five ascending bars; "FITS YOU" in green, else the range.
6. **Action**, full width: "Join" or "Accept for <team>". Matches between teams show only to
   someone who runs a team.

**The playing surface** lies behind the content (`Surface.tsx`, drawn in `lib/court.ts`): the sport's
own pitch or court from above, at its true proportions, filling the card from the middle. Mown turf
for football, floor boards for basketball, the kitchen for pickleball. Two flat tones and thin
lines: no lamps, glare, glow or gradient. Dark uses a deep tone, light a pale tint of the same
surface; both keep every text at AA, on the lines too. Player and team cards have it as well.

**A head count has no denominator** unless the game itself has a number of places. A team shows how
many are going, never "6/20" out of the club's size; who has not answered or is absent shows only as
the viewer's own to-do.

**No money, no amenities, no stars on a card.** Money comes up in the confirm step: a price per
player, or the pitch share and any deposit a captain commits the team to. A free game without
positions is joined at once.

**One status, the most useful first:** cancelled (red); the viewer's own place; full, waitlist or
locked; closing within three hours (amber, a blinking square dot); places left (green).

| Tone | Means |
| --- | --- |
| `ok` | Fits, confirmed, places left |
| `warn` | Closing soon, something to do |
| `bad` | Cancelled |
| `mute` | A fact |

**Compact** cards (Home) keep the head, the time, the title and the action, and put place, distance
and fit on one line.

**Motion:** the dot blinks; nothing else moves. It stands still under `prefers-reduced-motion`.

**Cost:** CSS and inline SVG, no images. The only client code is the action button and the
distance.

### Teams, profile and landing (`styles/people.css`)

- **Team**: a short hero (name, sport, the viewer's role), up to four big numbers, the next match
  and the members in one grid. It says how many are going and who; it never says "out of", picks no
  squad, and shows "not answered" or "not coming" only to the person it is about (ADR 0056). Edits
  open in a native dialog, loaded when first opened.
- **Profile**: the given name behind the ball, positions as the headline, big numbers, then what
  other players rated ("4.3 out of 5", no bars), the sports played, reliability, level and badges.
  The visibility rules are ADR 0039's.
- **Landing**: server components only, no translations or auth in the client (`AppProviders` brings
  both to signed-in pages), so it links with `next/link` and full locale paths. Open games are the
  public feed, at most a minute old, and the section is left out when there are none. A visitor sees
  the organiser's given name only, and no note that carries a phone number (`lib/landing.ts`).

## 10. Checklist before handing off UI

- [ ] Tokens only; lint is clean.
- [ ] 390px and 1440px, light and dark, checked in the running app.
- [ ] Vietnamese copy in place and not clipped.
- [ ] Keyboard: focus visible (drawn inside cut shapes), order sensible, dialogs trap focus.
- [ ] axe: no serious or critical violations.
- [ ] Bundle check passes; nothing new on the client that could stay on the server.
- [ ] Reduced motion respected.
