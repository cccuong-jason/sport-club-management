# 0074. Open games listed on other sites: facts only, behind one switch

- Status: Accepted (2 Jan 2027; proposed 31 Dec 2026). Basis: permission stated by the project owner on 2 Jan 2027. We have not seen its text
- Date: 2026-12-31, storage and route 2027-01-02
- Builds on: [0020](0020-crawl-sources-and-terms.md) (identity, pacing, terms),
  [0035](0035-crawler-vietnam-scope-and-keyless-sources.md) (source registry, blocked hosts),
  [0058](0058-multi-sport-venues-exa-and-extraction-v2.md) (sport ids)
- Number 0073 is taken by an open branch.

## Context

A player looking for a game tonight does not care which site lists it. Some sites publish open games on pages anyone can read. Those pages
also hold people: hosts, phone numbers, avatars, notes, and titles with names in them. The first site is vmito.com.

## Decision

### What we read

| Checked on 2026-12-31 | Result |
| --- | --- |
| robots.txt | Allows the pages; refuses `*/guest`, `*/player-status`, `*/join-by-code` and two `*/auth/` pages |
| Terms (last updated 26 Jul 2026) | Say nothing about automated reading. They forbid "unauthorised commercial use" of the platform |
| Listing page | The HTML holds the 12 soonest games. Page, sport and city parameters do not change it |
| The rest of the list | Loaded by the page's scripts from an API nobody documented: not called |

The page gives its games as data for its own scripts, in the same public HTML. The parser reads that data and nothing else.

### What we keep

`ExternalGame` (`packages/contract/src/external-games.ts`) is a strict object: sport, start and end in Vietnam time, venue name and area,
level, price range, free places, source name, source URL. There is no field for a title, a person, a contact, a picture or a note, so an
extra key is an error. The parser names the keys it reads and drops the others before any other code sees them; pages are not stored.

- **Title.** Never read. The label is ours: sport and area (`externalGameLabel`).
- **Source URL.** The site's links contain the title. The same page opens with the game's id, so we keep that URL.
- **Venue name.** Only from the site's venue directory. A place the host typed is free text and is not read. A name with a phone number or
  another contact in it is dropped.
- **Level.** The site sends codes; their names are in the config.
- **Left out:** games that started, are closed, private or need a code, and games the site itself copied from elsewhere (often a social
  network we may not read).

### How we read

`config/game-sources.json` is a file of its own: rows of `config/sources.json` are copied into `crawl_sources` and feed venues. The schema refuses a source faster than one request per 3 seconds or bigger than 60 requests per run.

Requests use the crawler's HTTP client, User-Agent and robots check, behind one more guard: only the source's own host, no blocked host, only
the allowed paths, the refused paths also written in the config, no redirect followed. The first 401, 403, 429, challenge or server failure ends the run.

### Gone and started

A game is dropped when it starts. The list shows only the soonest games, so a missing game is not proof: its own page is asked, and a
missing, moved or closed page drops it. A game we could not ask about is dropped too. The source URL is the identity, so a game counts once.

### Which venue of ours

`matchGameVenue` (core) compares names without sport and unit words, and the area by former district or current ward. A different area is no
match; an unknown area multiplies the confidence by 0.7, and a venue we know
for other sports only by 0.8. Below 0.6 there is no match, and two venues within 0.1 of each other are
`ambiguous`, never a guess. The matcher of ADR 0037 is not used: it needs a pin or a phone, and we take neither.

### The command

    pnpm --filter @scm/worker games --source vmito --dry-run [--previous <file>] [--venues <file or API origin>]

`--dry-run` is required and is the only mode. The command opens no database.

### The switch

One value, `enabled` of the config module `external_games` (ADR 0044), off by default. Off means both: the worker asks the site nothing, and the
route shows no game from its next answer on. The route reads the switch on every request and no cache keeps an answer. A value we cannot read
counts as off. Turned with `external-games on | off | status` (worker image) or on the config page of the ops portal; both are audited.

### Storage

Table `external_games` (migrations 0085 and 0086), one row per source URL. It has a column for each fact above, our venue, the province id for the
filter, and `read_at`: when the source last said the game is open. There is no column for anything else, and the strict schema is checked again
right before the insert. `scm_crawler` (worker only) writes, `scm_app` reads, no other role has a right. Nothing joins it with `games`: a test
fails when other code of core names the table.

### The job

`external_games_refresh`, every 30 minutes. It first deletes the games that are over, then reads when the switch is on.

- **Why 30 minutes.** A run is two requests, plus one for each stored game no longer on the list: about 100 a day, far below the limits. The
  twelve games of 2 Jan reached three days ahead, so the list moves slowly. What changes fast is free places and a game being closed, and half an hour is
  a fair age for those.
- **90 minutes is the limit.** A game is shown until 90 minutes after its last good check, so two runs in a row may fail. Then it is hidden; the
  row stays and comes back with the next good check.
- **What deletes a row.** Its end, or its own page: missing, moved, closed or private. A page we cannot read proves nothing and deletes nothing.
- **Turned away** (401, 403, 429, a challenge, or robots.txt): no request for 24 hours.
- **Trouble there is no failure here.** Such a run succeeds and says so in its counters (`refused`, `paused`, `stopped.<reason>`). A failed job
  turns `/health/jobs` to 503, and the worker's health check and a deploy with it.

### The route

`GET /v1/external-games`: public, read only, the rate limit of the other public searches, cursor pages, filters `sport`, `province`, `from`, `to`. An item
is an `ExternalGame` with `id`, `readAt` and `venueSlug` (a sure match in the same province, else null). Started games are left out. The games are not
in our feed, map pins, calendar or counts, and there is no way to join one: the link goes to the source.

## Consequences

- One run sees at most 12 games. The permission does not change that: we do not call the undocumented API. An official feed would give all games,
  cancellations at once, and a format that does not break with the page.
- **Before switching it on** the owner should have the permission in writing, covering storage and display: the terms forbid unauthorised
  commercial use. How the credit and the link look is decided with the screens, which do not exist yet.
- A changed page ends the run with `page_changed`, not with an empty list.
- A venue can be named after a person. That is the business's public name, and it is kept.
