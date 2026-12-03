# 0011. Design tokens and performance budgets enforced in CI

- Status: Accepted
- Date: 2026-12-03

## Context

Colors were hard-coded across pages (`bg-white`, `bg-blue-600`, raw rgba shadows), the documented
fonts did not match the code, and nothing measured bundle size.

## Decision

- `apps/web/src/styles/tokens.css` is the only file that defines colors (light and dark). Tailwind
  maps semantic names to it. Lint rule `scm/no-color-literals` rejects hex/rgb/hsl literals in
  component files (color functions wrapping `var(--token)` are allowed).
- Fonts: Anton (display) and Be Vietnam Pro (body) via `next/font` with the Vietnamese subset.
- First-load JS budgets (DESIGN.md section 7) are checked after every build by
  `apps/web/scripts/check-bundle-size.mjs`. Routes over budget when the check landed are recorded
  in `bundle-baseline.json`; they may not grow and the file only shrinks.

## Consequences

- Phase 0 PR 3 (feature port) is expected to remove most baseline entries.
- Web vitals (LCP, INP, CLS) are budgets in DESIGN.md; field measurement arrives with PostHog/Sentry.
- Amended 2026-12-03 (owner decision): the signed-in app budget is a **240 KB ceiling** for now,
  because Clerk's React provider costs about 70 KB on every app page. The goal stays **180 KB**
  once the app shell is slimmed (`appGoalKb` in `bundle-budgets.json`, reported but not enforced).
  Public pages keep 120 KB.
