# 0012. Working product name: Sân Chuẩn

- Status: Accepted
- Date: 2026-12-03

## Context

The code still carried other names: the landing showed the logo text and mail address of the
template the design was modelled on, and the Vercel project is named after an earlier team. Neither names this product, and showing another brand's name and mail address is
misleading. The owner has picked a name, but neither the domain nor a trademark search has been done.

## Decision

- Working product name: **Sân Chuẩn** (ASCII slug `san-chuan`). Positioning line:
  "Sân đáng tin, kèo đáng tin." (en: "Pitches you can trust. Games you can count on.").
- It is a **working name pending a domain and trademark check**. Until that check passes, nothing
  outside the repo depends on it (no domain, no store listing, no package scope).
- The name lives in one place: `BRAND` in `packages/contract/src/brand.ts` (`name`, `slug`).
  `@scm/contract` is the lowest layer, so web, api and core can all read it; the package is
  marked `sideEffects: false` so a client component that imports `BRAND` does not pull in the
  Zod schemas.
- Localized copy that mentions the product (tagline, page titles, copyright line) lives in
  `apps/web/src/messages/{vi,en}.json` and gets the name as the `{brand}` value or by
  composition in code, never as a literal.
- Package scope stays `@scm/*`; the repo and root package keep the descriptive name
  `sport-club-management`. Neither is user facing.
- No contact address is shown until the product has its own domain.

## Consequences

- A rename is a one-file change to `brand.ts` (plus the tagline in `messages/*.json` if the
  positioning changes). A test checks that the slug is the ASCII form of the name.
- The Vercel project rename is an owner action in the Vercel dashboard; it is not
  in the code.
