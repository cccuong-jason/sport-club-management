# 0017. Venue ingest: idempotent observations and conservative entity resolution

- Status: Accepted; entity resolution superseded by [0037](0037-geocoding-and-entity-resolution.md)
- Date: 2026-12-03

## Context

The crawler (a parallel task) sends `venueCandidate`s from many sources, repeatedly. The same
pitch appears under different names ("San bong X", "X Football", "San co nhan tao X"), with
coordinates tens of metres apart, sometimes only a shared phone in common. Two pitches of one
complex ("X 1", "X 2") sit next to each other. A wrong merge corrupts two venues; a missed merge
leaves a duplicate.

## Decision

- `ingestCandidate(db, actor, candidate)` runs in one writer transaction, serialized per
  `(source, sourceRef)` with an advisory lock:
  1. If any reference of the candidate is already in `venue_sources`, that is the venue.
  2. Otherwise `matchCandidate()` (pure) compares it with venues within 500 m or sharing a phone:
     - **match** when exactly one venue is clearly the same: shared phone nearby (or no
       coordinates), strongly similar name (>= 0.7) within 150 m, or loosely similar name (>= 0.35)
       within 40 m;
     - **ambiguous** when something is plausible but not clear (similar name nearby, shared phone
       far away, strong name 150-400 m away, nameless candidate nearby, several clear matches) or
       when the names carry different numbers (siblings);
     - **new** otherwise.
     Ambiguous candidates are stored whole in `resolution_reviews` (one open review per
     reference) and **no venue is created**: nothing public changes until someone decides.
     A `ResolutionJudge` interface (operator screen or LLM judge with evidence) is defined; the
     default judge never decides.
  3. Every reference is linked in `venue_sources` (unique `(source, source_ref)`).
  4. Observations are appended with `ON CONFLICT DO NOTHING` on
     `(source, source_ref, field, observed_at, value_hash)`, where `value_hash` is SHA-256 of the
     canonical JSON of the normalized value (E.164 phones, sorted sets, trimmed text).
  5. Facts of the touched fields, the status and the confidence are recomputed (ADR 0014).
- Name similarity: accent-folded (including the d with stroke), generic pitch words and district
  names removed, then pg_trgm-style trigram similarity. The stop lists (generic pitch words, place
  names, administrative unit words, address noise) are accent-folded matching data, not
  user-facing text. They live in `packages/core/config/venue-name-matching.vi.json`, loaded and
  checked (folded ASCII only) by `normalize.ts`, so no Vietnamese words sit in code.
- Verification answers enter through the same observation path with source `zalo_inquiry`,
  `player_checkin` or `operator` and `sourceRef = verification_task:<id>`.

## Consequences

- Re-sending a candidate is free (`outcome: unchanged`). The crawler can retry blindly.
- Sibling pitches and moved venues wait for a human instead of merging silently; the review
  queue is the price.
- Two different references for one new venue ingested concurrently can still create a duplicate
  (the lock is per reference). Rare; a later merge tool handles it with a `merged_into` link on
  `venues` (observations stay append-only and are never re-pointed).
