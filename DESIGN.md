# DESIGN.md

The design system for web (and, later, the Zalo Mini App and the Expo app). Tokens are the
contract: `apps/web/src/styles/tokens.css` is the only file that defines colors, and lint rejects
hex/rgb/hsl literals in components.

## 1. Idea

The pitch at night: deep green turf, white line markings, floodlight lime on the things you can
press. Public pages are dark and expressive; the club dashboard is light (dark optional) and
functional. Vietnamese first: every layout is designed with Vietnamese strings, which run longer
and carry stacked diacritics.

## 2. Color tokens

HSL channel triplets in CSS variables, used through Tailwind (`bg-pitch`, `text-action-ink`,
`border-line/20`) or `hsl(var(--token))`.

| Token                           | Light                              | Dark                | Use                                                                 |
| ------------------------------- | ---------------------------------- | ------------------- | ------------------------------------------------------------------- |
| `--pitch` / `-foreground`       | 152 58% 22% / white                | 152 50% 14% / white | Brand surfaces: sidebar, landing hero, section bands, headers.      |
| `--pitch-muted`                 | 152 35% 30%                        | 152 35% 20%         | Hover/active rows on pitch surfaces.                                |
| `--line`                        | white                              | white               | Pitch markings: rules, outlines, dividers on pitch surfaces.        |
| `--action` / `-foreground`      | 84 81% 44% / ink                   | 84 81% 50% / ink    | **Actions only**: primary buttons, active nav, toggles, focus ring. |
| `--action-ink`                  | 86 80% 26%                         | 84 81% 55%          | Lime text/links that must pass 4.5:1 on the current surface.        |
| `--danger` / `-foreground`      | 6 72% 47% / white                  | 6 85% 64% / ink     | **Errors only**: coral. Validation, destructive buttons, overdue.   |
| `--success`, `--warning`        | green / amber                      | green / amber       | Status badges (paid, pending). Never decorative.                    |
| `--background`, `--foreground`  | white / 150 30% 8%                 | 155 45% 5% / 97%    | Page.                                                               |
| `--card`, `--popover`           | white                              | 155 38% 8%          | Raised surfaces.                                                    |
| `--muted`, `--muted-foreground` | 140 14% 95% / 38%                  | 155 25% 13% / 65%   | Secondary surfaces and text.                                        |
| `--border`, `--input`           | 140 14% 88%                        | 155 22% 17%         | Hairlines.                                                          |
| `--chart-1..5`                  | pitch, action, teal, amber, danger | same, lifted        | Charts, in that order.                                              |

Rules:

- **Lime is for actions.** If you cannot click it, it is not lime. Decorative highlights use
  `pitch`, `line` or typography, not `action`.
- **Coral is for errors.** Never for decoration, never for "hot" or "new".
- shadcn aliases: `primary` = `action`, `destructive` = `danger`. Use the semantic names in new code.
- Tailwind palette classes (`bg-zinc-900`, `text-blue-600`) are legacy. Replace them with tokens
  when touching a file; do not add new ones.
- Shadows and glows come from tokens too: `shadow-float`, `shadow-glow`, `shadow-offset`,
  `drop-shadow-glow`.

Contrast: body text >= 4.5:1, large text and UI parts >= 3:1, in both themes. axe runs in e2e.

## 3. Typography

| Role    | Family                                                          | Use                                                                                                                |
| ------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Display | **Anton** 400 (`font-heading`, `--font-display`)                | Hero lines, section titles, scoreboard numbers. Uppercase, tracking 0.04em. Never for body or anything under 20px. |
| Body    | **Be Vietnam Pro** 400/500/600/700 (`font-sans`, `--font-body`) | Everything else: UI, tables, forms, paragraphs.                                                                    |

- Both load through `next/font/google` with the `vietnamese` subset, `display: swap`, self-hosted
  by Next (no request to Google at runtime).
- Body 16px / 1.6 on public pages, 14-16px / 1.5 in the dashboard. Numbers in tables use
  `tabular-nums`.
- Check every heading with real Vietnamese copy from `messages/vi.json` (for example
  `Team.title`, `Funds.title`, the voting headings), which stacks diacritics above and below:
  stacked marks must not clip; give display text `leading-[1.05]` or more.

## 4. Light and dark

- `next-themes` toggles `.dark` on `<html>`; default follows the system.
- Public pages are designed dark-first, the dashboard light-first; both must work in both themes.
- Only tokens change between themes. If a component needs `dark:` overrides for color, the token
  is missing; add it to `tokens.css` instead.

## 5. Layout

- Mobile first. Design at 390px, then 1440px. No horizontal scroll at 390px.
- Touch targets >= 44x44px. Primary actions reachable by thumb on mobile (bottom of the card or a
  sticky bar).
- Dashboard: sidebar on the pitch (`bg-sidebar`), content on `background`, cards on `card`.
  Tables scroll horizontally inside their card, never the page.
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
- Icons: `lucide-react`. **No emoji as icons**, anywhere.
- Empty states say what to do next, with one action. Errors say what happened and how to fix it,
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
