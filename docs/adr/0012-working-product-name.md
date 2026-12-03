# 0012. Working product name: San Chuan

- Status: Accepted, amended by [0013](0013-english-only-code.md) (where the name lives)
- Date: 2026-12-03

## Context

The code still carried other names: the landing showed the logo text and mail address of the
template the design was modelled on, and the Vercel project is named after an earlier team. Neither names this product, and showing another brand's name and mail address is
misleading. The owner has picked a name, but neither the domain nor a trademark search has been done.

## Decision

- Working product name: **San Chuan** (written here without diacritics; ASCII id `san-chuan`).
  The display name with diacritics and the positioning line are user-facing text and live only in
  the messages files as `Brand.name` and `Brand.tagline` (en tagline: "Pitches you can trust.
  Games you can count on.").
- It is a **working name pending a domain and trademark check**. Until that check passes, nothing
  outside the repo depends on it (no domain, no store listing, no package scope).
- Code knows only the ASCII id: `BRAND.id` in `packages/contract/src/brand.ts`, used for
  identifiers and machine-facing titles (the OpenAPI title is `san-chuan API`). `@scm/contract` is
  the lowest layer, so web, api and core can all read it.
- The display name and tagline are `Brand.name` and `Brand.tagline` in
  `apps/web/src/messages/{vi,en}.json` (amended by ADR 0013; originally `BRAND.name` in code).
  Localized copy that mentions the product (page titles, copyright line) gets the name as the
  `{brand}` value or by composition with `t('Brand.name')`, never as a literal.
- Package scope stays `@scm/*`; the repo and root package keep the descriptive name
  `sport-club-management`. Neither is user facing.
- No contact address is shown until the product has its own domain.

## Consequences

- A rename changes `BRAND.id` and `Brand.name` (plus `Brand.tagline` if the positioning
  changes) in both messages files. A test checks that the id is an ASCII slug.
- The Vercel project rename is an owner action in the Vercel dashboard; it is not
  in the code.
