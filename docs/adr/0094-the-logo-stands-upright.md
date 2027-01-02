# 0094. The logo stands upright

- Status: Proposed (the drawing is approved by the owner; the built pages wait for the owner's look)
- Date: 2027-01-02
- Replaces: the leaning logo of [0061](0061-the-invisible-player.md), and "the logo" among what still leans in
  [0087](0087-the-common-flat-style-stands-upright.md)

## Decision

- The jersey and the name stand upright, with rounder letters and a round question mark. The paths are the same as in the mobile app.
- **One drawing on the web**, `apps/web/src/components/brand/logo-markup.ts`. The `Logo` component (top bars, footer, sign-in, error and
  offline pages, public profile) and the picture of a shared link (`pnpm --filter @scm/web share-images`) read it from there.
- Colours are tokens: `--logo-shirt` (the jersey) and `--logo-ask` (the question mark). The letters, with the hook on the last one, take the
  text colour of their ground.
- The logo keeps its heights, so no bar changes its height; at the same height it is narrower than before.
- The app's icons (`pnpm --filter @scm/web brand-icons`) hold the same jersey, upright, without the name.

## Consequences

- A new name (ADR 0012) still needs new letters, here and in the app.
- The screens inside the landing's phones and its wall are photographs of the app, so they were taken again (`screen-*.v2.webp`,
  `apps/web/e2e/landing-screens.ts`).
