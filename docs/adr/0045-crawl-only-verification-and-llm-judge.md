# 0045. Crawl-only verification: cross-source corroboration, an LLM judge, per-source accuracy

- Status: Accepted (owner direction of 11 Dec 2026; details delegated to Claude where noted)
- Date: 2026-12-11
- Builds on: [0014](0014-venue-truth-model.md) (venue truth, observations, independence),
  [0015](0015-venue-data-access.md) (venue roles), [0028](0028-remote-venue-verification.md) (inquiries,
  parked), [0034](0034-storage-portability-and-crawl-scale.md) (portable SQL, roles registry,
  content store), [0036](0036-crawl-coverage-change-detection-and-social-registry.md) (change
  events), [0040](0040-unnamed-venues-and-closure-hints.md) (two-witness closure rule)

## Context

Venue facts come from crawled sources of uneven quality: OpenStreetMap, directory sites,
venue websites found in Common Crawl, social pages. ADR 0028 planned to confirm facts by
asking venues over Zalo ZNS or SMS. The owner has taken Zalo out of scope for now: no Zalo
calls, messages or inquiries, and verification must come only from analysing what was
crawled, with an LLM as the judge. There is no Anthropic or other LLM key yet, so everything
must work, and be measurable, without one.

Venue truth (ADR 0015) already scores each fact with per-source priors and decay, and counts
independent witnesses (one website, one OSM object, copies of one text = one witness). It
does not say, per field, whether a fact is corroborated, rests on one source, is disputed or
has gone stale; it has no way to learn which sources are right; and nothing reads the stored
snapshots again once a fact disagrees.

## Decision

### 1. No venue contact by default

- A worker flag `VENUE_INQUIRIES` (default off) gates contacting venues. Off, the
  `verification_tick` only expires claims, times out inquiries and reads replies that
  already arrived; it never plans or sends an inquiry and never calls the messenger. The
  worker and the API build the messenger from the ZNS settings only when the flag is on;
  otherwise it is the unconfigured messenger (an operator's inquiry answers 503).
- The parked Zalo code (ZNS messenger, inquiry agent over a personal account, ADR 0032)
  stays as it is; the inquiry agent was already off by default.
- Tests: with the default flag the tick, run directly and through the runtime's queue, never
  calls a spy messenger and queues nothing.

### 2. Deterministic cross-source corroboration (always on)

Per venue and field, from the observations alone (`corroborateVenue`, pure, order
independent):

| Verdict         | Meaning                                                                             |
| --------------- | ----------------------------------------------------------------------------------- |
| `corroborated`  | at least `minFamilies` (2) independent source families state the leading value now  |
| `single_source` | one family states it now, nobody current contradicts it                             |
| `conflicting`   | current independent families state values that do not agree                         |
| `stale`         | nothing current (field window), or the judge found the leading value outdated       |

- Fields: existence (any current listing; `conflicting` when the ADR 0040 closure rule flags
  the venue), status, name, location, phone, pitch sizes, price per slot (one verdict per
  price fact key), opening hours.
- Independence is venue truth's `groupIndependent` (family and evidence hash); a witness says
  what its newest observation says. Agreement is venue truth's `valuesAgree` (name folding,
  pin distance, price tolerance). The leading value: most families, then the judge's
  supported value, then the newest statement, then content order.
- Windows (`staleAfterDays`): existence 365 days, status 90, name 730, location 1825, phone
  365, pitch sizes 730, price 180, opening hours 365.
- Derived sources are never witnesses: the geocoder (a pin computed from another source's
  address) and the LLM judge.
- No verdict is called "confirmed" or "verified". Corroborated identity facts (name,
  location, phone) with two or more families may lift a venue to `multi_source`, as two
  independent identity sources already did.
- Every recompute (ingest, observations, the nightly job, the judge) rewrites the venue's rows
  in `venue_field_verdicts` with the evidence (observation ids, family, role support, rival
  or stale), so operators and the judge read them without recomputing.

### 3. The LLM judge

- **Provider interface** in the crawler (`LlmProvider`): an Anthropic adapter (Messages API,
  structured output from a Zod schema, default model `claude-haiku-5-5`, low effort, cached
  system prompt) and an OpenAI-compatible adapter (`POST {base}/chat/completions`, bearer
  key, `json_schema` strict response format, or `json_object` with the schema in the system
  prompt). Worker env: `LLM_PROVIDER` (`anthropic` default, or `openai_compatible`),
  `ANTHROPIC_API_KEY`, `ANTHROPIC_JUDGE_MODEL`, `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`,
  `LLM_JSON_MODE`. Without a key the provider is disabled with `llm_not_configured`; the judge
  run is logged as `not_configured` and nothing else changes. Tests replay recorded-shape
  responses; no test calls a paid API.
- **What is asked**: venues with a `conflicting` or `stale` judged field, then venues whose
  existence rests on a single source (their single-source fields are asked too), least
  recently judged first, at most `maxVenuesPerRun` (200). Location is not asked (text cannot
  settle a pin). Each question lists up to four candidate values that sources stated; the
  model never produces a value of its own.
- **What it reads**: the stored snapshots the candidates cite (at most four per venue), as
  text: HTML reduced to visible text, OSM documents reduced to the one object's tags, then
  the social PII filter (profile links, handles, e-mail addresses), a window of 6,000
  characters around the venue's name or phone, and in core a last filter that masks every
  phone number that is not one of the venue's candidate numbers. Images are not sent.
- **What it answers**, per question: the candidate it judged, `supported`, `contradicted`,
  `outdated` or `not_enough_evidence`, a confidence, and one to three verbatim quotes with the
  snapshot id. Validation rejects, never repairs: unknown question or candidate, duplicate
  answer, confidence outside [0, 1] or below 0.5, missing quotes, a quote shorter than 8
  characters or not an exact substring of the text we sent. Every answer, accepted or
  rejected with its reason, goes into the append-only `llm_judge_verdicts`.
- **What an accepted answer does**: `supported`, `contradicted` and `outdated` answers become
  `llm_assessment` observations (the judged candidate value, the assessment, the confidence,
  the first quoted snapshot as evidence, extractor `judge-<model>@judge-v1`) and the venue is
  recomputed. Their weight is low and they are never a witness:
  - Scoring: only `supported` assessments score, with prior 0.2, and never for status.
  - Corroboration: an assessment newer than every source breaks a tie between equally
    supported values, and an `outdated` assessment of the leading value makes the verdict
    `stale`. It never adds a family, so it never lifts `single_source` to `corroborated`.
  - Status and closure: assessments are not activity, not a status observation that scores,
    and not a closure signal, so the LLM alone can never close a venue or flag it possibly
    closed (the two-witness rule of ADR 0040 holds). A property test checks this for any
    mix of assessments.
  - Ingest refuses `llm_assessment` candidates; a CHECK ties the `assessment` column to that
    source.
- **Costs**: prompts are versioned (`judge-v1`, text preparation `text-v1`). A request is
  cached by a hash of prompt and text versions, model, venue name, questions with their
  candidate values, and each snapshot's sha256 and reference; a venue whose request was
  already judged is skipped as `unchanged`, and a cached answer is replayed without a call.
  Before each call the run reserves its upper bound (prompt estimate plus output cap, priced
  at list price, unknown models at a deliberately high fallback) against the local day's
  budget in one locked row (`llm_judge_budget_days`, Asia/Ho_Chi_Minh): 400,000 tokens and
  $0.50 by default (`LLM_JUDGE_DAILY_TOKENS`, `LLM_JUDGE_DAILY_COST_MICROS`). A reservation
  that does not fit stops the run (`budget_tokens`, `budget_cost`); the call's real usage then
  replaces the reservation. Every run is a row in `llm_judge_runs` (status, stop reason,
  error code, counters, tokens, cost). The Batch API is not used in this version: a daily
  run of at most a few hundred requests does not need it; it is a later cost lever.
- **Schedule**: `crawl_verification_judge`, daily at 04:30 (after the 03:00 recompute),
  `judge --limit <n> [--area <id>]` for a real run now (amendment below), and
  `pnpm --filter @scm/worker crawl ... --dry-run --judge` for a one-off run on an in-memory
  database.

### 4. Per-source accuracy and priors

- Weekly job `source_accuracy_refresh` (Monday 05:00). Leave-one-out per venue and field:
  each current witness is compared with what the others establish without it, either a
  first-hand source (check-in, owner, operator, inquiry, player report; all agreeing) or at
  least two other independent families that all agree. Facts without such a reference are
  skipped. Derived sources are neither rated nor references.
- Precision = agree / (agree + disagree) per source kind and per family (host or social
  target; per-object families such as OSM ids roll up to the kind), stored per local week in
  `source_accuracy` (method `loo-v1`) so it can be read over time.
- Proposals: for kinds with at least 30 comparisons in a field, the measured precision shrunk
  toward the current prior (20 pseudo-samples), a step of at most 0.05, clamped to
  [0.05, 0.95]; changes under 0.01 are not proposed, nor are first-hand and derived kinds.
  Proposals are stored (`source_prior_proposals`) and apply only when an operator approves
  one through the API (`source_prior_decisions`, append-only, one decision per proposal;
  `source_priors_applied` is its projection and can be rebuilt from the log). Approval is
  refused when the proposal was decided or superseded by a newer one (`proposal_not_pending`)
  or when the prior in force changed since it was proposed (`proposal_outdated`). Every
  recompute path loads the defaults with the approved priors laid over them.

### 5. Golden set

- 100 venues sampled (seed 41) from a real dry-run crawl of Hanoi, every value their stored
  snapshot texts state labelled correct, wrong or unknown, and each venue labelled football
  venue or not (`packages/core/config/crawl-verification-golden.json`, method in
  `docs/engineering/crawl-verification-golden-set.md`). Phones are placeholders; the labels
  were made by Claude from the snapshot texts and should be spot-checked by an operator.
- `goldenReport` recomputes the verdicts from the stored observations; the eval test prints
  the tables into the CI log and fails below the floors: 85% for single-source values and for
  single-source existence, 90% for corroborated values once 20 of them are labelled.
- Measured (`golden-v1`):
  - Single-source values: 88.9% right (192 of 216 labelled). Directory listings 131/131,
    OpenStreetMap 61/61 (pins left unknown), web pages from Common Crawl 0/37.
  - Existence: every directory and OpenStreetMap venue in the sample is a football venue
    (83/83); none of the 14 web-page "venues" is.
  - Corroborated: 4 facts, all wrong, from the one corroborated venue (a turf product page
    on two sister sites of one company). Recall 0%: no right value was corroborated, because
    the automatic merges never joined two independent sources (below).
  - Conflicting: none occurred; not measured.
- The judge is not measured on the golden set: there is no key (section 3).

### 6. Internal API (operator token)

| Route                                                         | What                                        |
| ------------------------------------------------------------- | ------------------------------------------- |
| `GET /internal/crawl/verification/venues/{id}`                | verdicts with evidence, latest judge answers |
| `GET /internal/crawl/verification/distribution`               | facts and venues per field and verdict      |
| `GET /internal/crawl/verification/judge/runs`                 | run log, newest first, cursor               |
| `GET /internal/crawl/verification/judge/budget`               | today's budget and use                      |
| `GET /internal/crawl/verification/accuracy`                   | weekly precision per kind or family, field  |
| `GET /internal/crawl/verification/prior-proposals`            | proposals by status, cursor                 |
| `POST /internal/crawl/verification/prior-proposals/{id}/approve` | apply (409 `proposal_not_pending`, `proposal_outdated`) |
| `POST /internal/crawl/verification/prior-proposals/{id}/reject`  | reject with an optional note                |

Errors are problem+json with `venue_not_found`, `proposal_not_found`, `proposal_not_pending`,
`proposal_outdated`, `validation_failed`, `unauthenticated`, `forbidden`.

### 7. Configuration

Tunables are Zod schemas with a defaults constant next to their module, for the configuration
registry to validate overrides: `CorroborationConfig` / `DEFAULT_CORROBORATION_CONFIG`
(venue truth), `LlmJudgeConfig` / `DEFAULT_LLM_JUDGE_CONFIG`, `SourceAccuracyConfig` /
`DEFAULT_SOURCE_ACCURACY_CONFIG` and `CrawlVerificationConfig` (crawl verification).

## Data model

Migrations 0049 (generated) and 0050 (roles, RLS, grants), forward-only and additive.

- `venue_source_kind` gains `llm_assessment`. `observations.assessment` text, CHECK: set
  exactly for `llm_assessment`, in (`supported`, `contradicted`, `outdated`).
- `venue_field_verdicts` (projection, rebuilt by every recompute): PK `(venue_id, field,
  fact_key)`; `verdict`, `field` CHECKs; `families`, `rival_families` >= 0 and rivals only
  when `conflicting`; `value`, `evidence` and `judge` jsonb; `newest_at`, `rule_version`,
  `computed_at`. Index `(verdict, field)` for the judge's selection and the distribution.
- `llm_judge_runs` (run log): status CHECK, `finished_at` set exactly when not `running`,
  counters >= 0, `cost_micros` bigint.
- `llm_judge_cache`: `key` (64 hex, CHECK) PK, prompt version, model, `response` jsonb,
  tokens. Holds model output only; no snapshot text.
- `llm_judge_verdicts` (append-only): run FK, venue FK, field, fact key, cache key, candidate
  observation, answer (CHECK), confidence in [0, 1], quotes jsonb, `accepted`,
  `rejection_reason` (set exactly when not accepted, CHECK), `observation_id` FK to the
  observation it became. Indexes `(venue_id, id)` (a venue's trail, the `unchanged` check) and
  `(run_id)`.
- `llm_judge_budget_days`: `day` date PK, tokens, cost micros, calls (>= 0).
- `source_accuracy`: one row per (week, level, subject, field, method version), unique;
  precision in [0, 1] or null; index `(level, subject, period_start)`.
- `source_prior_proposals`: unique per (kind, field, week, method); priors in [0, 1];
  CHECK proposed <> current.
- `source_prior_decisions` (append-only): unique `proposal_id`; decision CHECK; note at most
  500 characters.
- `source_priors_applied` (projection): PK `(source_kind, field)`, prior, proposal FK.
- Roles and RLS on the nine tables: enabled and forced, one policy per role and command.
  - `scm_venue_writer` writes them; on the logs (`llm_judge_verdicts`,
    `source_prior_decisions`, proposals, cache) only SELECT and INSERT.
  - `scm_ops_reader` reads all but the cache.
  - `scm_app` gets nothing (explicit REVOKE).
  - New: `scm_venue_writer` reads `crawl_snapshots` metadata only (column grant: key, source,
    reference, URL, kind, content type, sha256, fetched at) with a read policy. Snapshot bytes
    are read by the worker from the content store.
- Job names `crawl_verification_judge` and `source_accuracy_refresh` join the `job_runs` and
  `scheduled_jobs` CHECKs.

## Consequences

- Real run from the development host (dry run, in-memory database), Hanoi with OpenStreetMap
  (extract of 2026-12-09), thegioithethao, toplist, datsan247 and Common Crawl, 60 pages per
  source and 8 minutes per run, `--dedupe --verify --judge --verify-dump`:
  - 17 min 20 s wall clock, peak RSS 1.49 GB. 122 pages fetched, 719 candidates, 662 venues
    (57 candidates merged into existing ones; thegioithethao and Common Crawl stopped at the
    time cap). Dedupe: 2,363 candidate pairs, 0 automatic merges, 21 held for review.
  - Verdicts (facts): existence 1 corroborated, 656 single source, 5 stale; location 1 / 595
    / 0; name 1 / 203 / 2 stale; phone 1 / 10 / 5 stale; pitch sizes 1 / 627 / 1 stale;
    opening hours 49 single source; price 1 single source; status 3 single source, 1 stale.
    No `conflicting` verdict: 661 of 662 venues rest on one source family.
  - Judge: one run logged `not_configured` (`llm_not_configured`), 0 calls, 0 tokens.
  - The run found a bug that is fixed here: an OpenStreetMap snapshot is one document per
    area, and the text reader looked the venue up by the snapshot's reference, so OSM venues
    got no text (59 of 654 venues had text in the first run, 662 of 662 after the fix).

- The judge is ready but has not run against a real model: there is no key. With a key, the
  first daily run is bounded by the budget (about 400 venues' worth of questions at the
  defaults is well under $0.50 on Haiku 5.5).
- Accuracy needs references: until check-ins, owner edits and player reports accumulate, the
  leave-one-out reference is mostly "two other families agree", which favours sources that
  copy the majority. Proposals need operator approval for exactly this reason.
- `venue_field_verdicts` adds about one row per venue and field (8 to 15 per venue).

## Amendment (2026-12-20): rate limits, free models, a run by hand

Production runs the judge on an OpenRouter free model (`LLM_PROVIDER=openai_compatible`,
`nvidia/nemotron-3.5-super-vl:free`). The free tier allows about 20 requests a minute and 50 a
day (1000 once the account has bought credits) and answers 429 above that. Before this change a
429 skipped the venue and the loop went straight on, so one run burned every remaining venue
as `error:llm_rate_limited`.

- **Pacing**: the run leaves at least `LLM_MIN_CALL_INTERVAL_MS` between the starts of two
  model calls (default 0, Anthropic; 3500 for OpenRouter's free tier). Cache hits and skipped
  venues are not paced.
- **Rate limits**: a 429 is retried on the same venue (paced). After
  `LLM_MAX_CONSECUTIVE_RATE_LIMITS` (default 3) in a row, the run waits once for the
  provider's hint if it is at most 60 s (`Retry-After`, or OpenRouter's `X-RateLimit-Reset`,
  also read from the error body's metadata), and otherwise stops with status `stopped` and
  stop reason `rate_limited`: a daily cap means try again tomorrow. An answer resets the
  streak. A venue whose call never got an answer has no verdict and no cached answer, so the
  next run (never-judged venues first) picks it up again. Runs log `rateLimited` and
  `waitedMs`. Pacing is the provider's property, so it comes from the environment, not the
  config store.
- **Free models**: a model id ending in `:free` costs 0 unless `prices` lists it, so the cost
  stop no longer ends a free run after a handful of calls at the fallback price. The daily
  token budget (400,000 by default, roughly 50 to 80 calls) is the stop that counts.
- **Selection**: a venue whose observations cite no stored snapshot goes last (the judge reads
  snapshot text only). Then, as before, conflicts, stale facts, single sources, never judged
  before judged long ago; among equals named venues before unnamed ones (an unnamed OSM
  pitch's text is a few tags), then more snapshots, then more source families.
- **A run by hand**: `judge --limit <n> [--area <ids>]` (worker image entry point, or
  `pnpm --filter @scm/worker judge`) runs the same handler as the job with trigger `cli`: the
  live config with set `LLM_JUDGE_*` on top, the same budgets and pacing, under the job's lease
  (exit 3 while the scheduled run holds it; the job skips while this one does). `--area` keeps
  the venues placed in those provinces or cities (crawl coverage or SEO placement). Exit 0 also
  when the run stops on a budget or a rate limit.
- **Prove a model before paying** (owner, 2026-12-20): `judge --top <n>` judges the n venues
  with the most evidence (most source families, then snapshots, named first; only venues with
  a snapshot), in Ha Noi and Ho Chi Minh City unless `--area` says otherwise. `judge --golden
  [--limit <n>]` runs the judge on the golden set (section 5) as a dry run: the set holds
  observations and labels, not texts, so each golden venue is found in the live database by its
  sources' references (merges followed; two golden venues merged since are judged once against
  both label sets) and the judge reads that venue's stored snapshots. Nothing is recorded for
  the venue (no verdict, no observation, no recompute); answers are scored per field against
  the labels: supported on a correct value, supported on a wrong value (should have been
  refused), contradicted or outdated on a wrong value (caught) or on a correct one, abstained
  (`not_enough_evidence`), refused by the validator, missing, or unlabelled. Phone placeholders
  are mapped back through the same source's observation. The answer cache, the budget, pacing,
  the rate-limit stop and the lease are the real run's, so a second evaluation replays cached
  answers without calls. The golden set moved to `packages/core/config/` so the worker image
  ships it (the image leaves `test/` out).

## Owner actions and open questions

- Provide an LLM key when ready: `ANTHROPIC_API_KEY` (Claude Haiku 5.5 by default), or an
  OpenAI-compatible endpoint (`LLM_PROVIDER=openai_compatible`, `LLM_BASE_URL`, `LLM_API_KEY`,
  `LLM_MODEL`). Review the daily budget defaults (400,000 tokens, $0.50).
- Keep `VENUE_INQUIRIES` off until Zalo is back in scope.
- Open: corroboration only works once independent sources describe the same venue as one
  venue. Today the matcher holds OpenStreetMap / directory pairs for operator review (ADR
  0037, 0040), so the review queue (`GET /internal/venue-matches`) is what turns single-source
  venues into corroborated ones. Should more of those pairs merge automatically?
- Open: web pages found through Common Crawl were all wrong in the golden set (product pages,
  charity posts, news). Tightening that source's page filter belongs to its owner (ADR 0038);
  until then its venues stay single source.
- Open: two sites of one company count as two families (section 2). A family by registered
  owner or by shared contact details would need data we do not have yet.
- Open: should the judge also read price-board images (a vision call per image is several
  times the text cost)? Not in this version.
