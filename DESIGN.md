# DESIGN.md

The design system for web (and, later, the Zalo Mini App and the Expo app). Tokens are the
contract: `apps/web/src/styles/tokens.css` is the only file that defines colors, and lint rejects
hex/rgb/hsl literals in components.

## 1. Idea

The stadium at night, for every sport (ADR 0051): a night-sky ink for the chrome, floodlight lime
on the things you can press, and one expressive object, the trading card, coloured by sport
family. The product is player-first: find a game, build a player card, belong to teams. Football
is one sport among several, so no screen assumes a pitch (the public landing keeps its turf
green). Signed-in screens are designed dark first and must hold in light. Vietnamese first: every
layout is designed with Vietnamese strings, which run longer and carry stacked diacritics.

## 2. Color tokens

HSL channel triplets in CSS variables, used through Tailwind (`bg-pitch`, `text-action-ink`,
`border-line/20`) or `hsl(var(--token))`.

| Token                                                         | Light                              | Dark                | Use                                                                      |
| ------------------------------------------------------------- | ---------------------------------- | ------------------- | ------------------------------------------------------------------------ |
| `--stadium` (+ `-foreground`, `-muted`, `-raised`, `-border`) | 222 39% 12% / white                | 222 42% 8% / white  | App chrome: the two-row top bar and the phone menu sheet.                |
| `--pitch` / `-foreground`                                     | 152 58% 22% / white                | 152 50% 14% / white | Public brand surfaces: landing hero, section bands.                      |
| `--pitch-muted`                                               | 152 35% 30%                        | 152 35% 20%         | Hover/active rows on pitch surfaces.                                     |
| `--line`                                                      | white                              | white               | Pitch markings: rules, outlines, dividers on pitch surfaces.             |
| `--action` / `-foreground`                                    | 84 81% 44% / ink                   | 84 81% 50% / ink    | **Actions only**: primary buttons, active nav, toggles, focus ring.      |
| `--action-ink`                                                | 86 80% 26%                         | 84 81% 55%          | Lime text/links that must pass 4.5:1 on the current surface.             |
| `--danger` / `-foreground`                                    | 6 72% 47% / white                  | 6 85% 64% / ink     | **Errors only**: coral. Validation, destructive buttons, overdue.        |
| `--success` (+ `-foreground`), `--warning`                    | green / amber                      | green / amber       | Status badges (paid, pending, fits your level). Never decorative.        |
| `--background`, `--foreground`                                | white / 150 30% 8%                 | 155 45% 5% / 97%    | Page.                                                                    |
| `--card`, `--popover`                                         | white                              | 155 38% 8%          | Raised surfaces.                                                         |
| `--muted`, `--muted-foreground`                               | 140 14% 95% / 38%                  | 155 25% 13% / 65%   | Secondary surfaces and text.                                             |
| `--border`, `--input`                                         | 140 14% 88%                        | 155 22% 17%         | Hairlines.                                                               |
| `--chart-1..5`                                                | pitch, action, teal, amber, danger | same, lifted        | Charts, in that order.                                                   |
| `--family-{field,court,hoop,other}` (+ `-deep`)               | green, blue, orange, violet        | same                | Trading-card gradients by sport family (`lib/sport.ts`). Never by score. |
| `--band-1..5` (+ `-foreground`)                               | slate, green, blue, violet, gold   | same                | Level band chip only (common .. legendary). No game words in the UI.     |
| `--sport-<id>` (+ `-deep`)                                    | one hue per sport                  | same                | Match cards only: the header strip and the stage behind the court.       |
| `--info`                                                      | 212 76% 42%                        | 212 85% 66%         | Badges for news (a new post, rotating). Never for actions.               |

Rules:

- **Lime is for actions.** If you cannot click it, it is not lime. Decorative highlights use
  `pitch`, `line` or typography, not `action`.
- **Coral is for errors.** Never for decoration, never for "hot" or "new".
- shadcn aliases: `primary` = `action`, `destructive` = `danger`. Use the semantic names in new code.
- Tailwind palette classes (`bg-zinc-900`, `text-blue-600`) are legacy. Replace them with tokens
  when touching a file; do not add new ones.
- Shadows and glows come from tokens too: `shadow-float`, `shadow-glow`, `shadow-offset`,
  `shadow-card`, `drop-shadow-glow`. Chrome is flat: only floating menus, dialogs and trading
  cards cast a shadow.
- Sport families: football and futsal are `field`; badminton, tennis, pickleball and volleyball
  `court`; basketball `hoop`; anything else `other`. A new sport is one entry in
  `SPORT_FAMILY` and one `Sports.<id>` label.

Contrast: body text >= 4.5:1, large text and UI parts >= 3:1, in both themes. axe runs in e2e.

## 3. Typography

| Role    | Family                                                          | Use                                                                                                                |
| ------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Display | **Anton** 400 (`font-heading`, `--font-display`)                | Hero lines, section titles, scoreboard numbers. Uppercase, tracking 0.04em. Never for body or anything under 20px. |
| Body    | **Be Vietnam Pro** 400/500/600/700 (`font-sans`, `--font-body`) | Everything else: UI, tables, forms, paragraphs.                                                                    |

- Both load through `next/font/google` with the `vietnamese` subset, `display: swap`, self-hosted
  by Next (no request to Google at runtime).
- Body 16px / 1.6 on public pages, 14-16px / 1.5 in the app. 12px is the floor. Numbers in
  tables use `tabular-nums`.
- App type scale: page title 24px bold (`PageHeader`); section heading 20px bold after a 1px
  hairline, with an aside on the right (`Section`); stat = small uppercase tracked label
  (`text-xs font-semibold uppercase tracking-[0.08em]`) over a big Anton numeral (`Stat`).
  Anton also sets names on the trading cards; it is never used for headings in the app.
- Check every heading with real Vietnamese copy from `messages/vi.json` (for example
  `Team.title`, `Funds.title`, the voting headings), which stacks diacritics above and below:
  stacked marks must not clip; give display text `leading-[1.05]` or more.

## 4. Light and dark

- `next-themes` toggles `.dark` on `<html>`; default follows the system.
- Public pages and the signed-in app are designed dark-first; both must work in both themes. The
  avatar menu switches dark, light or the device's setting.
- Only tokens change between themes. If a component needs `dark:` overrides for color, the token
  is missing; add it to `tokens.css` instead.

## 5. Layout

- Mobile first. Design at 390px, then 1440px. No horizontal scroll at 390px.
- Touch targets >= 44x44px. Primary actions reachable by thumb on mobile (bottom of the card or a
  sticky bar).
- App shell (ADR 0051), no sidebar. One row (64px, `bg-stadium`): the brand (links to Home), the
  section menus (Home, Games, Profile, Teams, Venues; the current one filled `bg-stadium-raised`),
  then on the right only "Find a game" (lime), the bell and the avatar. No back/forward, no
  team block: the avatar menu switches teams, and so does Teams. A row of pages under it only
  when the section has more than one page, as filled pills on the page background (the current
  one on `bg-surface`), counts as plain text. Below 1024px the section menus fold into a left
  sheet (loaded on first open). The navigation is data in `apps/web/src/lib/nav.ts`.
- Full-width panel dashboards: use the viewport; add columns at 1600px and 1920px instead of
  stretching. Grids start from `grid-cols-1` (minmax 0) so long text truncates instead of
  pushing the page wider. Long lists scroll inside their panel, never the page.

### 5.1 Calm (player pages)

The owner's calm rules (22 Dec 2026) for Home, Games, My games, Teams, Venues and Profile. The
club dashboard and /ops still use the older ruled style until they get the same pass.

- **No lines.** No hairline above a section, no row separators, no vertical rules. Groups sit
  about 40px apart (`space-y-10`). A group is a filled surface (`bg-surface`, `rounded-2xl`, no
  border): white tiles on the light-grey page, a lifted slate in dark. `bg-surface-raised` is the
  hover and the date block. A section heading is a small muted caption (`text-sm`, still an
  `h2` that labels its `section`), with an optional lime link on the right.
- **No outlines.** Chips, pills, the sport line and the date block are filled. The status is one
  straight filled pill. "Active" is lime text, not a pill. Only form fields keep a
  border; focus rings stay.
- **Less text.** The greeting is "Hi <first name>" without a subtitle. A list row is one title
  and one meta line of two or three items (time and place; the sport as an icon; never the
  viewer's own team). Match cards show no money at all (card v3): the price and the deposit
  are on the game's own page. Other rows show compact money (`150K`, `1tr`;
  `formatVndCompact`, the full amount for screen readers); detail pages show the full amount.
- **One focal point.** Home opens with the next agreed match as the only large night card
  (`NextMatchCard`). The list under it leaves that match out. Open games are compact night
  cards (`MatchCardCompact` in a `MatchRail`: three columns on wide screens, a sideways swipe on
  phones) with "See on the map" to /games. The night surface is for matches only: the side tiles
  (to-dos, teams) are neutral surfaces. The player card keeps its look.
- **Cancelled:** the row is muted, the title struck through, with a small red "Host cancelled",
  never a red pill.

e2e `expectNoLines` checks that nothing in `main` on these pages draws a border, apart from
form fields and the inside of the night and player cards.

- Corners: 6px (`rounded-lg`) everywhere except pills, avatars and trading cards
  (`rounded-card`, 14px).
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
    `@material-symbols/svg-700`, docs/third-party.md) for match cards and badges: sports, trust,
    places, time, amenities. Filled glyphs read on a coloured strip at 14px; outline ones do not.
    Our own glyphs in the same style where Material has none: people in poses (standing, racket,
    kicking; dashed for an empty place), the futsal ball, the table-tennis paddle. `SportIcon`
    maps a sport id to its glyph.
- Trading cards (`components/cards/TradingCards.tsx`): the player card and the team squad card.
  Gradient body by sport family, `rounded-card`, `shadow-card`, Anton name, big numerals. A
  clickable card uses a full-card cover link or button inside it (never a card inside a
  button). Every number on a card comes from core; a missing number is a dash.
- Match cards (`components/match/MatchCard.tsx`): one shell, four variants picked by what the
  player is looking for (`variantOf`): **scoreboard** (a team waiting for a team: two crests and
  the LED clock between them, a pulsing "?" for the open slot), **sides** (singles and doubles:
  each side's players lit or as ghosts, the clock between), **ticket** (an open session: the
  clock, the people and a glowing fill bar) and **lineup** (a team short of players: the clock,
  who is missing, the formation drawn on the pitch with the missing positions ringed in lime).
  Same fixed footprint for all: 264px on a wide card, 216px on a narrow one, so two fit a phone
  screen. Narrow and wide are the card's own width, not the screen's (container queries,
  `card-narrow:` / `card-wide:`, split at 27rem): a card in a game page's 26rem side column is
  as compact as on a phone, and a title on the stage takes two lines there, then an ellipsis.
  The parts:
  a top row (the sport and format chip on the left, at most one status on the right), the stage
  (with the kick-off clock, whose caption carries the day: today, tomorrow or the weekday, then
  the date and the end), and the venue row (the venue with a trust mark after its name, its
  address, and the level meter on the right). Card v3 (owner, 22 Dec 2026): **no money on a
  card**, no price, no deposit, no "per team" or "per person" caption; a team match is **head to
  head in three columns** (`1fr auto 1fr`), each crest (or the "?" slot) centred over its name.
  The card answers five things only: sport, when, where, who against whom and level; price,
  amenities, fee split, gender and the like belong on the game's own page. Deposits are
  hidden everywhere for now (`SHOW_DEPOSIT` in `lib/features.ts`, owner decision 21 Dec 2026;
  the data stays). The material, type and badge rules are section 9. The stage drawings are decorative (`aria-hidden`); every fact on
  them is also text. Scoreboard and sides name the teams on the stage, so their title is
  screen-reader only; no line repeats the clock, and "Futsal · Futsal" says it once. Today core
  has team matches only (ADR 0052): real screens show scoreboards; the other three variants are
  the ADR 0053 proposal and live in the gallery.
- Badges (`components/match/Badge.tsx`): a Material glyph and a short label, colour by meaning:
  `ok` trust (green), `gold` standing, `warn` places running out (amber), `bad` cancelled
  (coral), `hot` closing or kicking off within hours (amber), `info` news (blue), `fit` fits you (lime: it
  answers "can I play this?"), `mute` facts. `Badge` is the page version (agenda rows, lists):
  tints keep foreground text and put the meaning in the tint and the icon. `NightBadge` is the
  card version (section 9). A badge appears only when core data backs it.
- Component gallery: `/gallery/match-cards`, every variant, sport and state, the badges on both
  surfaces, icons and courts, in a light-theme and a dark-theme panel (the cards look the same
  in both: that is the night-surface rule), from typed fixtures (`components/match/fixtures.ts`). It is a 404
  unless `COMPONENT_GALLERY=true` (local review and the e2e server; never set in production).
- Grid for cards: 1 column on phones, 2 from 1024px, 3 from 1920px.
- Agenda rows (`AgendaList`, Home "Upcoming" and My games): the date block, then the sport as a
  40px tile in its colour, then the title on up to two lines (never truncated to one) and the
  facts, which wrap. The status pill sits on the right from sm up and under the facts on a
  phone.
- Filters are a segmented control (`bg-muted` track, active segment on `card` with a lime
  underline), with the count per option when one page of results holds them all.
- Empty states say what to do next, with one action (`EmptyState`). Errors say what happened and how to fix it,
  in coral, next to the field.
- No invented content: no fake KPIs, no sample testimonials, no "500+ clubs". Real numbers or
  nothing.

## 9. Art direction: Floodlight (match cards)

Owner decision, 21 Dec 2026 (ADR 0051, addendum of that date). The player app's match cards are
a night stadium seen from the stand: deep navy and black, the sport's playing surface in
perspective under two floodlights, an LED clock, metal crests. Base: "Floodlight". Borrowed: the
perforated ticket stub (from "Matchday print") for a per-player price, and stickers (from "Street
court") for three high-salience states only; card v3 (22 Dec 2026) removed both: no money on a
card, and every status is a straight pill. The aim is the richness of a matchday object,
drawn in production CSS and SVG: no primitive rectangles, no generic chips.

**Materials and lighting** (`styles/floodlight.css`, tokens `--night-*` and friends in
`tokens.css`). Layers, bottom to top, all decorative:

1. The night base, `--night`.
2. The plane: the sport's surface tilted away (`perspective` + `rotateX(56deg)`, origin at the
   bottom), in the sport's deep and lit colours (`--sport-<id>` pair, set per card as
   `--fl-deep`/`--fl-lit` by `sportVars`). Field sports get mowing stripes; court sports a floor
   with a soft sheen. The sport's real court lines (`Court.tsx`, true proportions) are drawn on
   the plane, so they recede with it; a lineup's formation is drawn there too.
3. Two beams from the top corners, blurred gradients in `--beam`/`--lamp`, `mix-blend-mode:
   screen`, crossing over the pitch.
4. The vignette: dark at the edges and under the venue row, so text never sits on the brightest
   light.
5. Film grain: fractal noise from a 140px SVG tile in the stylesheet (`feTurbulence`, no image
   file), `overlay` at 16%.
6. The lamp heads with a glint, above the vignette.
7. A lit top edge (an inset 1px highlight) and a hairline rim.

The card keeps this surface in **both themes**, like a photo or a media card. Only the page
around it follows light and dark (its drop shadow is softer on the light page). A cancelled card
loses its colour (`grayscale`), never its contrast.

**Type.**

| Role | Family | Use |
| --- | --- | --- |
| LED clock | **Share Tech Mono** 400 (`font-led`, `--font-led`) | The kick-off time only. The face has no Vietnamese, so it is loaded for the digits and the colon (`unicode-range: U+0030-003A`); anything else falls to Oswald. Lit `--led` on the `--led-housing`, a glow in `--led-glow`, a dot-matrix screen over it. |
| Labels | **Oswald** 700 (`font-label`, `.fl-caps`) | Chips, team names, captions: uppercase, tracked 0.1em (0.05em on a phone for team names). Two faces split by unicode-range (latin, Vietnamese). |
| Numerals | **Anton** 400 | The crest monograms (and, on other screens, brushed-metal numerals: `.fl-metal-text`). |
| Body | **Be Vietnam Pro** | The venue name, the meta line, badges. |

Oswald and Share Tech Mono are self-hosted from exact-pinned Fontsource packages through
`next/font/local` (docs/third-party.md), not preloaded: they appear only on match cards. The
night card is the one place under the 12px floor: captions in tracked bold caps may go to 10px
and badges and the meta line to 11px, because every text pair on it clears 7:1 (see contrast).

**Crests.** Our own shield (`.fl-shield`): a raised centre point, square shoulders and a long
point, in brushed metal with an inner bevel and a drop shadow, the team's monogram in Anton. It
is not a federation's or any league's shape. The open slot is the same outline dashed in
`--signal` with a glow and a "?" that breathes.

**People.** A taken place is a lit figure (`--night-text` with a `--glow-people` halo); an open
place is a dim ghost of the same figure. The fill bar is a `--glow-people` to `--signal`
gradient with a glow.

**Level meter** (card v3). Five ascending bars like a signal meter, the post's bands lit
(`--night-text`), the rest dim, and the short range under them ("3–5"). When the level fits the
viewer the lit bars turn `--signal` with a glow and the words say "3–5 · fits you". One label for
screen readers ("Level 3 to 5, fits you"); the word "level" is not printed on the card.

**No money** (card v3). The card has no price, no deposit and no ticket stub; the game's own
page has them.

**Badges.** On the card, `NightBadge`:

- Every status is a **straight filled pill** (card v3): the label in the tone's glow colour
  (`--glow-ok`, `--glow-warn`, `--glow-bad`, `--signal`, `--night-muted`) on a tint of it over
  `--night-raised`. Nothing on a card tilts.
- **At most one status per card**, no "+N". A state that ends the search wins (cancelled,
  full, waitlist, locked); otherwise **closing soon** (the post closes within two hours: amber,
  "1h20 left to accept", with a pulsing dot), then **players still missing** (lime, a per-player
  game). "New" is gone: it does not help a player decide. Nothing else is a badge on the card.
- **Fit is not a badge**: the level meter turns lime (`--signal`) and says "fits you".
  "Beginners welcome" is not shown: the level range says it.
- **Trust is a mark**, not a badge: one small icon after the venue name (verified, several
  sources, may have closed), labelled for screen readers.

**Motion.** Three, all CSS:

- the "?" pulse;
- the closing-soon dot's ring;
- a light sweep across the card on hover and keyboard focus.

They animate filter, opacity and transform only, so nothing shifts the layout. All three stop
under `prefers-reduced-motion`. Card heights are fixed, so late fonts cannot move the list.

**Contrast.** Every text pair on the night surface is AA or better, measured on what is drawn,
not on token pairs: the e2e helper `e2e/night-contrast.ts` hides the text, screenshots the cards
and checks the pixels behind every text box (90% of them must give 4.5:1, or 3:1 for large text;
text shadows are not counted). It runs on the gallery and the Games page at both widths. Token
pairs are held well above the bar: `--night-text` 15:1 and more, `--night-muted` 8:1, every
glow 7:1 on `--night-raised`, `--led` on `--led-housing` 15:1; the darkest metal stop
`--metal-lo` 6:1 on `--night`.

**Performance.** CSS, inline SVG and one data-URI noise tile; no images, no client JS, no new
library. Cards are server components. Fonts are about 30 KB of woff2,
loaded only where a card is shown.

## 10. Checklist before handing off UI

- [ ] Tokens only; lint is clean.
- [ ] 390px and 1440px, light and dark, checked in the running app.
- [ ] Vietnamese copy in place and not clipped.
- [ ] Keyboard: focus visible (lime ring), order sensible, dialogs trap focus.
- [ ] axe: no serious or critical violations.
- [ ] Bundle check passes; nothing new on the client that could stay on the server.
- [ ] Reduced motion respected.
