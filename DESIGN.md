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
- App shell (ADR 0051), no sidebar. Row 1 (56px, `bg-stadium`): back/forward, the context crest
  (active club in Teams, else the player), section menus (Home, Games, Profile, Teams, Venues)
  as full-height dropdown buttons, the active one white with a 2px lime underline; then the
  view's one primary action, notifications and the avatar menu. Row 2 (40px, `bg-card`): the
  section's sub-tabs, active bold with a 2px underline, counts beside labels. Below 1024px the
  section menus fold into a left sheet (loaded on first open) and row 2 scrolls sideways. The
  navigation is data in `apps/web/src/lib/nav.ts`.
- Full-width panel dashboards: use the viewport; add columns at 1600px and 1920px instead of
  stretching. Grids start from `grid-cols-1` (minmax 0) so long text truncates instead of
  pushing the page wider. Long lists scroll inside their panel, never the page.
- Structure from thin rules, not boxes: a 1px hairline opens each section; lists are ruled
  (`divide-y border-y`); boxes only when content must be set apart. Tables scroll horizontally
  inside their panel.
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
  player is looking for (`variantOf`): **scoreboard** (a team waiting for a team: crest, kick-off
  in Anton, a dashed "?" opponent), **sides** (singles and doubles: the court split by the net, a
  player per place, empty places dashed), **ticket** (an open session: people grid and fill bar,
  a ticket stub footer with the price per person) and **lineup** (a team short of players on a
  pitch with positions: the formation with the missing positions dashed in lime). Same
  footprint for all: a `sport-<id>` header strip (sport and format, kick-off urgency), a stage of
  fixed height on `sport-<id>-deep` with the court in true proportions (`Court.tsx`), the facts
  (title, when, where with the venue's trust status from core, level scale, badges) and a footer
  (price, fit, the one action that works). The stage is decorative (`aria-hidden`); every fact on
  it is also in the text. Corners 6px, no shadow; stretched link when a destination exists.
  Today core has team matches only (ADR 0052): real screens show scoreboards; the other three
  variants are the ADR 0053 proposal and live in the gallery.
- Badges (`components/match/Badge.tsx`): a Material glyph and a short label, colour by meaning:
  `ok` trust (green), `gold` standing, `warn` places running out (amber tint), `bad` cancelled
  (coral tint), `hot` kick-off within hours (solid amber), `info` news (blue), `fit` fits you
  (solid lime: it answers "can I play this?"), `mute` facts. Tints keep foreground text and put
  the meaning in the tint and the icon. A badge appears only when core data backs it.
- Component gallery: `/gallery/match-cards`, every variant, sport and state, the badges, icons
  and courts, light and dark, from typed fixtures (`components/match/fixtures.ts`). It is a 404
  unless `COMPONENT_GALLERY=true` (local review and the e2e server; never set in production).
- Grid for cards: 1 column on phones, 2 from 1024px, 3 from 1920px.
- Filters are a segmented control (`bg-muted` track, active segment on `card` with a lime
  underline), with the count per option when one page of results holds them all.
- Empty states say what to do next, with one action (`EmptyState`). Errors say what happened and how to fix it,
  in coral, next to the field.
- No invented content: no fake KPIs, no sample testimonials, no "500+ clubs". Real numbers or
  nothing.

## 9. Checklist before handing off UI

- [ ] Tokens only; lint is clean.
- [ ] 390px and 1440px, light and dark, checked in the running app.
- [ ] Vietnamese copy in place and not clipped.
- [ ] Keyboard: focus visible (lime ring), order sensible, dialogs trap focus.
- [ ] axe: no serious or critical violations.
- [ ] Bundle check passes; nothing new on the client that could stay on the server.
- [ ] Reduced motion respected.
