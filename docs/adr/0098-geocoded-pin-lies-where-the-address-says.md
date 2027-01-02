# 0098. A geocoded pin must lie where the address says

- Status: Proposed
- Date: 2027-01-03
- Amends: [0037](0037-geocoding-and-entity-resolution.md) (section 1: query ladder, judging,
  storage)
- Builds on: [0014](0014-venue-truth-model.md), [0046](0046-ward-gazetteer-jsonb-decoding-and-one-pin-rule.md),
  [0047](0047-ward-mapping-from-resolutions-and-osm-ward-outlines.md) (former wards), [0067](0067-areas-by-their-real-outline-and-directions-from-our-own-router.md)
  (outlines in `map_areas`)

## Context

The geocoder was switched on for 704 venues without a location. They come from one directory that
still writes former wards and districts. One of the first three exact pins was about 6 km off, and
the geocoder was switched off again.

The address was no. 69 on a road that has the name of its ward, in a former district of Ha Noi. The
answer was no. 69 on another road in another ward. ADR 0037 only lowered the confidence when the
road or the ward differed, and nothing looked at the confidence afterwards.

## Decision

### 1. What an exact pin needs

All of these, else the hit is refused and the walk goes on down the ladder:

| Check | Rule |
| --- | --- |
| Road | The whole name agrees, after marker words, accents and abbreviations (`roadKey`). |
| Number | The house number is the one in the address. |
| Place | At most 100 m outside a present ward that took over land of the ward in the address. |
| Province | The one in the address. |

- **Place.** The former ward is looked up with its district (ADR 0047), split wards included. For a
  numbered or unknown ward it is any ward on the land of the former district
  (`config/former-districts.json`, 694 districts, built from our former names).
- **Outlines decide** (`map_areas`, `distancesToAreas`). If a ward has no outline, the ward named in
  the answer decides, and the job counts it as `placedByName`. If neither is known, no exact pin.
- **The 100 m margin.** Ward borders follow roads and canals. Of 1,044 venues with an address and an
  independent pin, 93.9 % lie inside the ward of the address, 94.8 % within 100 m, 95.5 % within
  200 m and 97.5 % within 500 m. More margin admits neighbours and gains little.

### 2. What can never be exact

Measured on the same addresses, against an OpenStreetMap extract on disk (no requests):

| Kind of answer | Within 500 m | Now |
| --- | --- | --- |
| The road, some piece of it, in the right ward | 52 % of 904 | coarse, radius at least 1.5 km |
| A house on a national road or "road no. 8" | too few, and wrong by up to 3.3 km | refused |
| A house in an alley of an alley (`53/564/32`) | the order of the parts varies | not asked |
| The house at the mouth of an alley | the venue is inside the alley | coarse |
| A sports place of the same name, in the right ward | 17 of 27 | see below |

- **A name alone is no proof.** Many venues carry their ward's name. A name hit is exact only if the
  sport does not differ and it stands on the road of the address. Otherwise it is coarse.
- **An alley** that the address names, or the one at the house, is exact: it is short. Its radius is
  150-300 m.
- A street pin therefore no longer becomes `venues.location`.

### 3. The ladder, at most four requests

1. The venue's name without filler words, in the present ward.
2. House and road, in the present ward (or the former district, if the ward is not one ward today).
3. House and road, in the province. The place check makes this safe.
4. The ward, or the former district.

Earlier queries used the former ward, which OpenStreetMap no longer has, and abbreviations it does
not know. The road alone is not asked for: it cannot give an exact pin.

### 4. Judging again without asking again

- `GEOCODE_JUDGE_VERSION` and `GEOCODE_QUERY_VERSION` are both 2. `venue_geocodes` stores both, and
  the observation in effect (`observation_id`).
- **Observations stay append-only.** A geocoder observation counts only while its venue's row names
  it. `recomputeVenue` leaves the others out; every other source always counts. A location fact with
  nothing left behind it is deleted, because facts are a projection.
- `geocode-rejudge` judges every outcome of an earlier version from `geocode_cache`. It has no
  geocoder, so it cannot send a request, and it works with `GEOCODER=off`. It is idempotent, and has
  `--dry-run`.
- With the geocoder on, each `venue_geocode` tick does the same first, then asks the new queries for
  venues that were only asked the old ones.
- Whoever changes the rules raises the judge version; whoever changes the ladder, the query version.

## Measured

**Live, once: 40 addresses**, 15 s apart, 140 requests, every answer recorded
(`packages/crawler/test/geocode-sample.test.ts`):

| Level | Venues |
| --- | --- |
| Exact | 10 (25 %) |
| Street, coarse | 20 |
| Ward | 6 |
| District | 3 |
| None | 1 |

- Nine of the ten have a pin from another source: eight are within 300 m, one is 720 m off. That is
  89 %, below the 95 % we want, but nine are too few to tell (the 95 % interval is 57-98 %).
- The miss: the address in the listing is an office tower, not the pitch. No rule here sees that.
- In three of the nine the other source is OpenStreetMap itself, and the answer is the same object.
  They show that the search works, not that the pin is right.
- The address of the first wrong pin now gives the campus the venue is named after.

**Offline, 630 addresses** with a house number, whose venue another source has placed. Every house
and alley OpenStreetMap has for them was judged by the real code
(`packages/crawler/test/geocode-accuracy.test.ts`, which fails below 95 %):

| | |
| --- | --- |
| Accepted as exact | 130 (20.6 %) |
| Within 300 m of the independent pin | 92.3 % |
| Within 500 m | 96.9 % |
| In the right ward | all, by the rule |

Limits of this number:
- The rules were chosen on these addresses, so it is somewhat optimistic. With 130 pins, the 95 %
  interval is about 92-99 %.
- It plays the search. Nominatim can return less, or rank differently.
- One pin was left out as wrong: the mapped house and the mapped pitch of that name are 129 m apart,
  and the directory's pin is 1.5 km from both.

## Consequences

- Fewer venues get an exact pin, and those can be trusted. Most of the 704 keep a ward-level pin.
- More exact pins need more mapped houses, or people who place the pin; not looser rules.
- After a change of the ward mapping or the outlines, raise the judge version.

## In production

After deploying this version, once, with `GEOCODER` still off:

```bash
cd ~/scm-prod
export SCM_IMAGE_TAG=$(tail -n 1 .deploy/history)
docker compose run --rm worker geocode-rejudge --dry-run   # counts only
docker compose run --rm worker geocode-rejudge
```

`map_areas` must be filled first (job `area_outlines_refresh`); without it, names decide. Check afterwards
that venue `91a858c0-8047-4f42-9392-260928d74435` has no location.
