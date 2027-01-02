# 0089. Venues of every sport: sources with permission, one venue per place

- Status: Accepted for the rules; measured on 2 Jan 2027, no new source reached 90%, all stay off
- Date: 2027-01-02
- Builds on: [0020](0020-crawl-sources-and-terms.md),
  [0035](0035-crawler-vietnam-scope-and-keyless-sources.md) (which sites we read),
  [0037](0037-venue-entity-resolution.md) and [0048](0048-source-independence-probation-and-matcher-recall.md)
  (the matcher, probation), [0058](0058-multi-sport-venues-exa-and-extraction-v2.md) (sports)
- Survey: [venue-sources-survey.md](../engineering/venue-sources-survey.md)

## Context

Production holds 2,768 venues, all of them football. The model knows eight sports since ADR 0058.
Most venues of the other sports are in three Vietnamese directories that our own rules kept us from
reading or extending.

## Decision

### 1. Three sources with permission

| Source | Recorded basis |
| --- | --- |
| sporta.vn | permission stated by the project owner on 2 Jan 2027 |
| alodatlich.com | permission stated by the project owner on 2 Jan 2027 |
| thegioithethao.vn | permission stated by the project owner on 2 Jan 2027 |

We have not seen the text of it, so nothing more is claimed here.

- **alodatlich.com is the one exception** to ADR 0035's rule that a site refusing AI crawlers is a
  "no". It is not a change of that rule. Our crawler still obeys its robots.txt: account, booking,
  map and API paths stay closed.
- Permission is not a way around a block. Honest user agent, no sign-in, no challenge solving. A 401
  or 403 stops the source, also when it is the answer to robots.txt: until now a refused robots.txt
  counted as a missing one and allowed everything.
- At most one request every 3 seconds per site (4 in the registry).
- Venue facts only. Phone numbers that a site shows after signing in are not read, even where the
  page leaks them. Photo links of thegioithethao.vn are no longer read.

### 2. One venue per place, with several sports

- The words of every sport are generic in a venue name, as "football pitch" already was: "Hoa Mai
  badminton" and "Hoa Mai football" at one place have the same distinctive name. The matcher's
  version is `er-v3`.
- A listing that names no sport still means football (ADR 0058). That held only while nobody named a
  sport: one badminton fact made the venue stop being a football venue. Now, once any source names a
  sport, every listing with a name and no sport counts as saying "football", as old and as sure as
  its name. It is computed with the facts, not stored as an observation.

- Most venues of the directories have no map pin, and a name alone never merges. The same house
  number, street and province under nearly the same name, or one name inside the other, now counts as being at the same place
  (`er-v4`). Ward and district are left out of that comparison, because sources mix the units of
  before and after July 2025.
- A name inside another counts only when it holds more than words of the address: "41 Phuong Liet" at
  41 Phuong Liet names the door, not the venue behind it.
- Two names that say different sports never merge by themselves when one source lists them apart, or
  when nothing says it is one place: no shared door, no shared contact, pins more than 15 m apart.
  They go to review. Without this, neighbouring courts of one park became one venue.

### 3. The sport comes from evidence

A sport is what the page states: its sport field, its courts or its booking line. The name counts
when it says the sport in words. "Long" bridges (the word for badminton without its marks) are not
badminton when the text has its marks.

### 4. Going live

New sources ship `enabled: false` and on probation, which adds no venue and no fact to the public
product. Each is measured by hand on a random sample against a second public page. Below 90% right it
stays off.

Measured on 2 January 2027 (numbers in the survey): onto.vn 83%, alodatlich.com 75%, thegioithethao.vn
beyond football 50%, sporta.vn 36% confirmed. All stay off, and thegioithethao.vn stays on football.

Open, for the owner: show a new venue only when two independent sources name the same place and
sport. Two sources agree on 1,035 new venues, but many directories copy one origin: 262 have a
source with data of its own. Of 40 checked against a third page, 14 were confirmed, 1 was out of
date and 25 were on no third page. It needs a change of the probation rule, which today lets
sources on probation neither publish nor confirm.

## Consequences

- Observations keep their source, so a source can be taken out again, and OpenStreetMap's share
  stays separable for the ODbL.
- Matching with `er-v3` can merge venues that `er-v2` kept apart. Merges can be undone (ADR 0037).
- A venue that loses a wrong football listing needs a recompute to lose the sport.
