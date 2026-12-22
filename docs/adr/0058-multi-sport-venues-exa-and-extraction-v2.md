# 0058. Multi-sport venue facts, Exa discovery with cost caps, extraction prompt v2 for Opus 5.6

- Status: Accepted (owner request CRAWL-MULTI; scope of the first runs decided by the owner 23 Dec 2026)
- Date: 2026-12-23
- Builds on: [0014](0014-venue-truth-model.md), [0018](0018-crawler-pipeline-and-queue.md) to
  [0020](0020-crawl-sources-and-terms.md) (pipeline, legality),
  [0035](0035-crawler-vietnam-scope-and-keyless-sources.md) (Vietnam only, source registry),
  [0036](0036-crawl-coverage-change-detection-and-social-registry.md) (coverage), [0045](0045-crawl-only-verification-and-llm-judge.md)
  and [0048](0048-source-independence-probation-and-matcher-recall.md) (verification, probation),
  [0052](0052-sports-and-game-formats-on-match-posts.md) (sport ids)

## Context

The crawler was built for football pitches: `pitch_types`, `pitch_count` and a price per pitch
type. The product supports eight sports (ADR 0052). Public listings for badminton and pickleball
are plentiful; basketball, volleyball, table tennis and futsal are thin outside multi-sport sites
and OpenStreetMap.

## Decision

### 1. One observation field, `sport`, one fact per attribute

A venue carries facts per sport as observations of a new field `sport` with a value
`{ sport, attr, value }`:

| `attr` | value |
| --- | --- |
| `offered` | `true` |
| `courts` | number of courts |
| `surface` | court surface |
| `cover` | indoor, roofed or outdoor |
| `hours` | opening hours of that sport, when they differ from the venue's |

The fact key is `sport|attr`, so scoring, corroboration, conflicts and the judge work on each
attribute with no new machinery. A price observation may name a `sport`; without one it is a
football price, as before. Football keeps `pitch_types` and `pitch_count`: existing data stays
valid and is not rewritten.

Considered: a `venue_sports` table (a second write path beside the append-only observations) and
one field per attribute (five enum values, each needing the sport in its key anyway).

`venue_search.sports` and `venue_search_prices.sport` carry the projection, so the map and venue
lists filter by sport. Migrations 0061 (schema) and 0062 (RLS).

Normalizers do every conversion. The vocabulary (`packages/crawler/config/vocabulary.vi.json`)
maps Vietnamese and English words to the ADR 0052 ids; words that only look like a sport (the
Vietnamese word for "hotel" contains the one for "pitch") are listed apart. A count is read only
when the text gives one number for that sport.

### 2. Exa as a discovery source with contents

Registry row `exa`, adapter `exa`. One request per sport and locality (three query templates per
sport for a whole province, one per locality), thin sports first. Exa returns the page's text with
the result, so most pages need no second fetch.

- A page goes through the frontier like any other URL and is stored as a snapshot with its
  evidence key and publish date. Deduplication, the page budget, the Vietnam gate and the area
  gate apply unchanged.
- **The page's own site still decides.** robots.txt is checked for every result before its text is
  used, and hosts we may not read (`blockedHosts`) or already read directly (directory rows) are
  excluded in the request. Exa is not a way around a refusal (ADR 0020).
- **Caps** are enforced before the call, in the database (`crawl_api_usage`, no DELETE for the
  crawler role): `EXA_MAX_REQUESTS_PER_RUN` (200) and `EXA_DAILY_COST_MICROS` (2,000,000 = 2 USD,
  Vietnam day). The estimate is reserved, then settled to the cost Exa reports; a call that timed
  out keeps its estimate. A run that hits a cap stops with `budget_requests` or `budget_cost`; the
  units left stay due. The run's reasons carry `exa_requests` and `exa_cost_micros`.
- **A dry run never calls.** `crawl --source exa --dry-run` prints the planned queries with their
  estimated cost and the totals within the caps. It needs no key. It cannot tell which units are
  not due, so it states the most a run would spend.
- **Default scope: Ho Chi Minh City and Ha Noi, every sport** (owner decision). Without `--area`
  a run covers `settings.areas` of the registry row. Exa is in no recrawl schedule: every run is
  started by a person.
- **On probation** (ADR 0048): facts only Exa pages state neither publish a venue nor corroborate
  one until a golden-set sample measures the source. Common Crawl pages, also from the open web,
  were wrong 37 times out of 37.

### 3. Extraction model by configuration, prompt v2

- `LLM_EXTRACTION_PROVIDER` is `anthropic` (`ANTHROPIC_MODEL`, for example `claude-opus-5-6`) or
  `openai_compatible` (`LLM_EXTRACTION_MODEL`). `LLM_EXTRACTION_EFFORT` and
  `LLM_EXTRACTION_MAX_OUTPUT_TOKENS` are configurable. The default model stays Haiku; Opus is an
  explicit choice, because of its price (4 / 20 USD per million tokens).
- `prompt-v2.ts` extracts venues of every sport with per-sport facts. It copies text; the
  deterministic normalizers convert it. `prompt-v1.ts` is unchanged and can be selected with
  `CRAWL_EXTRACTION_PROMPT`. Every observation names the pair, for example
  `llm-opus-5.6@prompt-v2`.
- Opus 5.6 always thinks and thinking counts as output, so it needs a higher output cap (12,000).
  It also needs 30-day data retention on the Anthropic account.
- Server-side fallback models are not used: an answer of another model would carry the wrong
  extractor id, and accuracy per extractor could not be measured. A refusal or a schema failure is
  a counted error of that page.
- Token budget per run is unchanged (`CRAWL_MAX_LLM_TOKENS_PER_RUN`, 300,000). Without a key the
  rules extractor reads pages, as today.

### 4. Sport-specific sites

robots.txt and terms were read on 2026-12-23:

| Site | Verdict |
| --- | --- |
| zidosport.com | Enabled: robots allow venue pages, terms do not restrict crawling. Structured data only |
| pickleballplus.vn | Enabled: robots allow venue pages; no terms page was found |
| lool.vn | Disabled, blocked: terms forbid unauthorised scraping |
| racketgo.com | Disabled, blocked: terms forbid copying or using data without consent; phones are behind a login |
| alobo.vn, datlich.alobo.vn | Disabled, blocked: terms forbid robots and data mining |
| courts.thepicklebase.com | Disabled, blocked: robots.txt states its terms forbid scraping and reuse of listings |
| sanbong.vn, thethaophui.com | Disabled, blocked: robots.txt refuses AI crawlers (ADR 0035) |
| thepicklehub.net | Disabled: no venue data in the server's HTML, several countries mixed |
| alosan.vn | Disabled: the server answered 504 twice |

Article sites have no row or parser: Exa and web search reach them, their robots.txt is checked per
page, and the publish date makes old articles decay. Demo and placeholder entries (test names,
sample phone numbers) are dropped by rule. sportsfriends.net is derived from OpenStreetMap, so
our own extract is read instead: it now also yields named courts of the other sports.

### 5. Coverage and verification

- `coverage_sport_stats` counts venues and known facts per sport and province. The ops overview
  shows both grids, zeros included, since a gap is what operators look for.
- Judge prompt `judge-v2` asks about per-sport facts. The golden set gains nine multi-sport
  venues (zidosport.com, seven sports).

## Hard limits (owner policy, unchanged)

Vietnam only. Venue facts only, no people: coaches, owners and reviewers on a page are stripped
before the page is stored. robots.txt and terms are respected. No CAPTCHA solving, proxy rotation,
fingerprint spoofing or fake accounts. No Zalo. Social sources stay as ADR 0033 says.

## Consequences

- A full Exa pass of the two default areas is 632 requests, at most 4.42 USD, so it takes three
  days at the default daily cap.
- Exa venues stay invisible to players until the source leaves probation.
- `blockedHosts` is the one list that keeps refused sites out of every open-web source.
- Google Places keywords and thegioithethao.vn stay football only.
- A venue with no stated sport counts as football, which is what all earlier data is.
