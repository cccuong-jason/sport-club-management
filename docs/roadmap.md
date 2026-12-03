# Roadmap

Phases are numbered Phase 0 to Phase 3. Each phase ends with something real users can trust.

## Phase 0: Foundation (done)

Make the current product correct and safe before adding anything.

- Monorepo (web, api, core, contract), harness docs, `pnpm verify` in CI.
- PostgreSQL + Drizzle with RLS on `club_id`; tenant-scoped repositories with isolation tests.
- Port every page and action to core; fix the cross-club leaks, broken fund writes, non-atomic
  payment confirmation, PII exposure and broadcast notifications.
- VND everywhere, no fake numbers, no emoji icons, uploads through the storage interface.
- Playwright smoke at 390px and 1440px with axe.

Exit: a club can run a season (events, RSVP, attendance, funds, fees, MVP) with data that no other
club can see, and `pnpm verify` + integration + e2e are green.

## Phase 1: Trusted venues

Players search for a pitch, see real information, and trust it.

- Crawler for public venue listings (mini 5-a-side, 7-a-side and 11-a-side pitches) with source attribution and
  freshness; dedupe with PostGIS distance and pg_trgm + unaccent name matching.
- Venue pages: location, pitch types, prices by time slot, photos, contact (Zalo/phone), last
  verified date. Public, fast (public-page budgets), indexed.
- Search by district and distance, filters by pitch size and price.
- Report-wrong-info flow; venue claims come in Phase 3.

Exit: venue pages for at least one city with verified data and LCP <= 2.0 s on mobile.

## Phase 2: Trusted matches

Find an opponent (a match post, "keo" in Vietnamese), agree, and show up.

- Match posts: time, venue, level, cost split; accept/decline; chat link.
- Deposit via VietQR: generated QR per match with a reference code; mark received; refund rules.
- Reputation: show-up rate, cancellations, fair play, from both sides of a match.
- Zalo Mini App client on `apps/api` (auth, match post list, accept, deposit QR, notifications).

Exit: clubs arrange and play matches with deposits held and reputation visible.

## Phase 3: Venue owners + native app

- Venue owner accounts: claim a venue, manage slots and prices, accept bookings.
- Expo (React Native) app on `apps/api` with push notifications.
- Billing model for clubs and venues (decided with the owner before building).

Exit: owners keep their own venue data current; players book and play from the native app.
