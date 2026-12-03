# 0014. Venue truth: observations, decaying confidence, computed facts

- Status: Accepted (Decided by owner, 3 Dec 2026)
- Date: 2026-12-03

## Context

Phase 1 needs venue pages players can trust. Public sources (map listings, OSM, directories,
fan pages, short videos) disagree, copy each other and go stale; prices change every season,
locations almost never. A single "venue row" overwritten by the last crawler run hides all of
that and cannot say how sure we are.

## Decision

- **Observations are the system of record.** Every statement about a venue is an append-only
  row in `observations`: field, value (jsonb, shape fixed per field by the shared ingest
  contract `packages/contract/src/venue-ingest.ts`), source kind, source ref, `observed_at`
  (when the source says it was true), `fetched_at`, evidence key/hash, extractor and its
  confidence, optional reporter, weight. Nothing is updated or deleted (enforced by grants and
  RLS, ADR 0015). Everything else is derived and can be recomputed.
- **Facts are computed** per venue, field and fact key (`venue_facts`). Multi-valued fields get a
  key: a price slot per pitch type, day type and time window; one fact per photo; `''` otherwise.
  `scoreField()` (pure, `packages/core/src/venue-truth/domain/scoring.ts`):
  1. weight = source prior (per kind, optional per-field override) x extractor confidence x
     weight x `0.5 ^ (age / half-life(field))`. Half-lives: price 90 days, status 45, hours 180,
     location 1825, name/address 730, others 365.
  2. Observations that are not independent collapse into one witness: same source family
     (every page of one website, one Facebook page, one player, one place id) or same evidence
     hash (directories copying each other). A witness says what its latest observation says.
  3. Witnesses that agree form a cluster (field tolerances: location within 50 m, price within
     10% or 10,000 VND and same unit, opening hours with >= 80% weekly overlap, phones equal in
     E.164, names after normalization). Cluster support is the noisy-OR of its witnesses.
  4. The strongest cluster wins; confidence = support x (1 - 0.8 x rival support). A rival with
     >= 50% of the winner's support (and >= 0.15) marks the fact `conflicting`.
- **Venue status** (`venues.status`, recomputed with the facts): `possibly_closed` (non-open
  status fact with confidence >= 0.4, three unreachable Zalo inquiries in a row, or nothing
  observed for 365 days) > `owner_claimed` (Phase 3, enum only) > `verified` (a Zalo inquiry,
  player check-in, owner or operator observation within 90 days) > `multi_source` (>= 2
  independent sources agree on the location, or the name without a location) > `unverified`.
  It is a column, not a view, because it depends on `now` and is filtered on; the daily job
  keeps it fresh.
- **Verification priority** = demand weight x (1 - confidence). The venue confidence is the mean
  over key facts (name, location, contact, price, opening hours; missing = 0).
- All numbers live in one `VenueTruthConfig` (`DEFAULT_VENUE_TRUTH_CONFIG`). They are priors to
  be calibrated against verification outcomes later; every function takes a config.
- A **daily recompute** (`recomputeVenueTruth`, `pnpm --filter @scm/core venues:recompute`)
  rescores every venue so confidences decay and statuses lapse without new observations.

## Owner decisions (3 Dec 2026)

- A venue stays `verified` for **90 days** after its last strong observation (a Zalo inquiry,
  player check-in, owner or operator observation): `verifiedWithinDays: 90`.
- A venue becomes `possibly_closed` after **365 days** with no activity (no observation from any
  source): `inactiveAfterDays: 365`.
- The other numbers in `DEFAULT_VENUE_TRUTH_CONFIG` stay starting values to be calibrated.

## Consequences

- Public pages show a value with its confidence, last verification, supporting source count and
  a conflict flag, never raw evidence.
- Recomputing a venue reads all its observations; cheap at venue scale (tens to hundreds of rows).
  If a venue ever collects thousands, add a per-field window or materialize witnesses.
- Price slots are keyed by exact time window; two sources that cut the day differently produce
  separate slots instead of a conflict. Merging overlapping windows is a follow-up.
- Changing priors or tolerances changes facts on the next recompute, with no migration.
