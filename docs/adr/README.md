# Architecture Decision Records

One file per decision, numbered, never rewritten. To change a decision, add a new ADR that
supersedes the old one and update the old one's status line.

| #    | Decision                                                                                                                                                  | Status                                            |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| 0001 | [Monorepo: pnpm workspaces + Turborepo](0001-monorepo-pnpm-turborepo.md)                                                                                  | Accepted                                          |
| 0002 | [Web on Next.js 15 + React 19, calling core on the server](0002-web-next15-react19.md)                                                                    | Accepted                                          |
| 0003 | [API: Hono on Node, Zod-parsed bodies, problem+json errors](0003-api-hono-problem-json.md)                                                                | Accepted                                          |
| 0004 | [Contract: Zod schemas are the API, OpenAPI is generated](0004-contract-zod-openapi.md)                                                                   | Accepted                                          |
| 0005 | [Core: domain logic and tenant-scoped repositories](0005-core-tenant-scoped-repositories.md)                                                              | Accepted                                          |
| 0006 | [Database: PostgreSQL + Drizzle, RLS on club_id, money as integer VND](0006-postgres-drizzle-rls.md)                                                      | Accepted                                          |
| 0007 | [Testing: Vitest, real-Postgres integration tests, Playwright + axe](0007-testing-strategy.md)                                                            | Accepted                                          |
| 0008 | [Files: Cloudflare R2 behind a storage interface](0008-file-storage-r2.md)                                                                                | Accepted                                          |
| 0009 | [Auth stays Clerk; remove legacy auth and personal data we do not need](0009-auth-clerk-and-pii.md)                                                       | Accepted                                          |
| 0010 | [Observability: Sentry + PostHog, no-op without keys](0010-observability.md)                                                                              | Accepted                                          |
| 0011 | [Design tokens and performance budgets enforced in CI](0011-tokens-and-budgets.md)                                                                        | Accepted                                          |
| 0012 | [Working product name: San Chuan](0012-working-product-name.md)                                                                                           | Accepted, amended by 0013                         |
| 0013 | [Code is English; Vietnamese lives only in the message catalogs](0013-english-only-code.md)                                                               | Accepted                                          |
| 0014 | [Venue truth: observations, decaying confidence, computed facts](0014-venue-truth-model.md)                                                               | Accepted                                          |
| 0015 | [Venue data access: global tables, a writer role, internal tokens](0015-venue-data-access.md)                                                             | Accepted                                          |
| 0016 | [PostGIS geography for venue locations, in Postgres and PGlite](0016-postgis-geography.md)                                                                | Accepted                                          |
| 0017 | [Venue ingest: idempotent observations and conservative entity resolution](0017-venue-ingest-and-resolution.md)                                           | Accepted                                          |
| 0018 | [Crawler: queue pipeline on pg-boss, run log, idempotency, own role](0018-crawler-pipeline-and-queue.md)                                                  | Accepted                                          |
| 0019 | [LLM extraction: raw strings, deterministic normalizers, cost guard](0019-llm-extraction.md)                                                              | Accepted                                          |
| 0020 | [Crawl sources: what we fetch, how politely, and what we keep](0020-crawl-sources-and-terms.md)                                                           | Accepted                                          |
| 0021 | [Matches: rows shared by exactly two clubs](0021-matches-cross-club-tenancy.md)                                                                           | Accepted                                          |
| 0022 | [Deposits are paid directly to the other side; we only read notifications](0022-deposits-direct-to-payee.md)                                              | Accepted (legal review pending)                   |
| 0023 | [Team reputation: Glicko-2, recency-weighted reliability, Bayesian fair play](0023-team-reputation.md)                                                    | Accepted                                          |
| 0024 | [Match lifecycle: pure state machine, lazy deadlines, two-sided results](0024-match-lifecycle.md)                                                         | Accepted                                          |
| 0025 | [API authentication: Clerk session tokens behind an Authenticator](0025-api-bearer-auth.md)                                                               | Accepted                                          |
| 0026 | [Deposit commitment under Civil Code Art. 328](0026-deposit-commitment-art-328.md)                                                                        | Accepted (legal review pending before real money) |
| 0027 | [Discovery: venue search read model, open-match discovery, opponent suggestions](0027-discovery-read-side.md)                                             | Accepted                                          |
| 0028 | [Remote venue verification: inquiries, owner claims, player reports](0028-remote-venue-verification.md)                                                   | Accepted                                          |
| 0029 | [Domain events and notification delivery](0029-domain-events-and-notification-delivery.md)                                                                | Accepted                                          |
| 0030 | [Player notification channels: web push first, SMS for critical messages and codes](0030-player-channels-webpush-sms.md)                                  | Accepted                                          |
| 0031 | [One scheduler, ops jobs, a shared rate limiter, and result-free pitch fees](0031-scheduler-ops-and-result-free-fees.md)                                  | Accepted                                          |
| 0032 | [Venue inquiry agent over a personal Zalo account](0032-zalo-inquiry-agent.md)                                                                            | Accepted                                          |
| 0033 | [Social sources (Facebook, TikTok) through a headless browser](0033-social-sources-headless-browser.md)                                                   | Accepted                                          |
| 0034 | [Storage portability and crawl data at scale](0034-storage-portability-and-crawl-scale.md)                                                                | Accepted                                          |
| 0035 | [Crawler: Vietnam-only scope, source registry, frontier and keyless sources](0035-crawler-vietnam-scope-and-keyless-sources.md)                           | Accepted                                          |
| 0036 | [Crawl coverage, change detection on re-crawls, and social targets in the registry](0036-crawl-coverage-change-detection-and-social-registry.md)          | Accepted                                          |
| 0037 | [Geocoding without Google, and venue entity resolution with a measured quality bar](0037-geocoding-and-entity-resolution.md)                              | Accepted                                          |
| 0038 | [Dataset sources: OSM from Geofabrik's extract, discovery from Common Crawl](0038-dataset-sources-osm-extract-and-common-crawl.md)                        | Accepted                                          |
| 0039 | [Player card: reputation first, team skill from results, abuse-resistant peer ratings](0039-player-card-and-peer-ratings.md)                              | Accepted                                          |
| 0040 | [Unnamed OSM venues get a generated label; closure hints need two witnesses](0040-unnamed-venues-and-closure-hints.md)                                    | Accepted                                          |
| 0041 | [Disputed results get an operator decision; phones are verified by SMS; the API signs users up](0041-result-disputes-phone-verification-api-sign-up.md)   | Accepted                                          |
| 0042 | [CI quality gates (Lighthouse ratchet, licences, env templates) and a one-VPS deploy for the API and the worker](0042-ci-quality-gates-and-vps-deploy.md) | Accepted                                          |
| 0043 | [SEO data layer: slugs with history, page payloads, indexing policy, sitemaps, on-demand revalidation](0043-seo-venue-page-data.md)                       | Accepted                                          |
| 0044 | [Internal ops portal for crawling, staff roles and a versioned config store](0044-ops-portal-and-config-store.md)                                         | Accepted                                          |
| 0045 | [Crawl-only verification: cross-source corroboration, an LLM judge, per-source accuracy](0045-crawl-only-verification-and-llm-judge.md)                   | Accepted                                          |
| 0046 | [Official ward list for SEO placement, jsonb decoded once, one province rule for pins](0046-ward-gazetteer-jsonb-decoding-and-one-pin-rule.md)            | Accepted                                          |
| 0047 | [Former-ward mapping from the 2025 resolutions, OSM ward outlines for pins](0047-ward-mapping-from-resolutions-and-osm-ward-outlines.md)                  | Accepted                                          |
| 0048 | [Source independence by organisation, sources on probation, OSM to directory matching](0048-source-independence-probation-and-matcher-recall.md)          | Accepted                                          |
| 0049 | [Self-host the whole stack on the owner's own machine](0049-self-host-on-the-owners-machine.md)                                                           | Accepted                                          |
| 0050 | [Ingress without a domain: edge Workers through Workers VPC](0050-ingress-without-a-domain-workers-vpc.md)                                                | Accepted                                          |
| 0051 | [Player-first app shell, information architecture and a multi-sport brand](0051-player-first-shell-and-multi-sport-brand.md)                              | Proposed                                          |
| 0052 | [Sports and game formats on match posts](0052-sports-and-game-formats-on-match-posts.md)                                                                  | Accepted                                          |
| 0053 | [Games individual players join](0053-games-individual-players-join.md)                                                                                    | Accepted                                          |
| 0054 | [Map-first Games page (plan)](0054-map-first-games-page.md)                                                                                               | Proposed                                          |
| 0055 | [Games map: map stack, pins and location privacy](0055-map-stack-and-location-privacy.md)                                                                 | Proposed                                          |
| 0057 | [Host reliability, the viewer's schedule and district labels](0057-host-reliability-schedule-and-district-labels.md)                                      | Accepted                                          |
| 0058 | [Multi-sport venue facts, Exa discovery with cost caps, extraction prompt v2 for Opus 5.6](0058-multi-sport-venues-exa-and-extraction-v2.md)              | Accepted                                          |
| 0059 | [Sport pictures, soft shapes and one card per game (visual system v13)](0059-sport-pictures-and-the-game-card.md)                                         | Proposed                                          |
| 0060 | [Finding a game: piles on the map, one card per game, the map follows](0060-games-one-by-one.md)                                                          | Proposed                                          |
| 0061 | [The invisible player: logo, heroes and Home's bands](0061-the-invisible-player.md)                                                                       | Proposed                                          |
| 0062 | [Home is the player's own page, and how we ask for the location](0062-home-is-the-players-page-and-asking-for-the-location.md)                            | Proposed                                          |
| 0063 | [The landing finds the visitor's game on a drawn city](0063-the-landing-finds-your-game.md)                                                               | Proposed                                          |
| 0064 | [The first questions dress the player](0064-the-first-questions-dress-the-player.md)                                                                      | Proposed                                          |
| 0065 | [A cast of our own: people, things, scenes and icons](0065-a-cast-of-our-own.md)                                                                          | Proposed                                          |
| 0066 | [The ball says how hard: one picker card, and sheets for the answers](0066-ball-force-and-one-picker-card.md)                                             | Proposed                                          |
| 0067 | [One ball through every sport: the sign-in banner](0067-one-ball-through-every-sport.md)                                                                  | Proposed                                          |

Template:

```md
# NNNN. Title

- Status: Proposed | Accepted | Superseded by NNNN
- Date: YYYY-MM-DD

## Context

## Decision

## Consequences
```
