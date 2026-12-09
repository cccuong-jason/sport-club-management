import type { ObservationInput, PriceValue, SourceKind, VenueCandidate } from '@scm/contract'

/*
 * A synthetic district of 30 football venues for tests, demos and local seeding.
 * Every name, number, reference and coordinate is made up (no scraped data). Venues sit on
 * a 6 x 5 grid 600 m apart so only the deliberate cases interact during entity resolution.
 *
 * Deliberate cases (see FIXTURE_CASES):
 * - price conflict between two sources; a stale price; copies of one directory listing
 * - a duplicate from a second source with a name variant (match), and from a third with only
 *   a shared phone 100 m off (held for review, ADR 0037), a sibling venue "... 2" next door
 *   with its own number (a venue of its own: numbered siblings never merge)
 * - a closure report (possibly_closed), opening hours that disagree, a venue with no phone
 */

export const FIXTURE_CENTER = { lat: 10.73, lng: 106.72 } as const

const WORDS = [
  'Alpha',
  'Bravo',
  'Cedar',
  'Delta',
  'Ember',
  'Falcon',
  'Granite',
  'Harbor',
  'Iris',
  'Juniper',
  'Kestrel',
  'Lotus',
  'Maple',
  'Nova',
  'Orchid',
  'Pioneer',
  'Quartz',
  'Riverside',
  'Sierra',
  'Tango',
  'Union',
  'Violet',
  'Willow',
  'Xenon',
  'Yarrow',
  'Zephyr',
  'Aurora',
  'Beacon',
  'Comet',
  'Dune',
] as const

const M_PER_DEG_LAT = 111_195

export type FixtureVenue = {
  index: number
  name: string
  lat: number
  lng: number
  phone: string | null
  placeId: string
}

const pad = (n: number) => String(n).padStart(2, '0')

/** Offsets a point by metres north/east. */
export function offsetM(p: { lat: number; lng: number }, northM: number, eastM: number) {
  return {
    lat: p.lat + northM / M_PER_DEG_LAT,
    lng: p.lng + eastM / (M_PER_DEG_LAT * Math.cos((p.lat * Math.PI) / 180)),
  }
}

export const FIXTURE_VENUES: readonly FixtureVenue[] = WORDS.map((word, i) => {
  const { lat, lng } = offsetM(FIXTURE_CENTER, (Math.floor(i / 6) - 2) * 600, ((i % 6) - 2.5) * 600)
  return {
    index: i,
    name: `${word} Football Pitch`,
    lat: Math.round(lat * 1e6) / 1e6,
    lng: Math.round(lng * 1e6) / 1e6,
    // Venue 29 has no phone (operator review case).
    phone: i === 29 ? null : `+84999000${pad(i)}0`,
    placeId: `fixture-place-${pad(i)}`,
  }
})

export const FIXTURE_CASES = {
  priceConflict: 3,
  stalePrice: 4,
  closureReport: 5,
  directoryCopies: 7,
  duplicateByName: 9,
  duplicateByPhone: 10,
  sibling: 11,
  hoursConflict: 15,
  noPhone: 29,
} as const

const day = 86_400_000

type Meta = Pick<
  ObservationInput,
  | 'source'
  | 'sourceRef'
  | 'observedAt'
  | 'fetchedAt'
  | 'evidenceKey'
  | 'extractor'
  | 'extractorConfidence'
> & { evidenceHash?: string | null }

function meta(source: SourceKind, sourceRef: string, observedAt: Date, fetchedAt: Date): Meta {
  return {
    source,
    sourceRef,
    observedAt: observedAt.toISOString(),
    fetchedAt: fetchedAt.toISOString(),
    evidenceKey: `fixtures/${source}/${encodeURIComponent(sourceRef)}.json`,
    extractor: `fixture-${source}-v1`,
    extractorConfidence: source === 'facebook_page' || source === 'directory_site' ? 0.8 : null,
  }
}

const weekdayPrice = (amountVnd: number, pitchType: PriceValue['pitchType'] = '7'): PriceValue => ({
  pitchType,
  dayType: 'weekday',
  from: '17:00',
  to: '22:00',
  amountVnd,
  unit: 'hour',
})

const ALL_WEEK = [0, 1, 2, 3, 4, 5, 6]

/** The map listing's weekday price of venue i (integer VND per hour). */
export const fixturePrice = (i: number) => 250_000 + (i % 5) * 50_000

/**
 * Every candidate of the district, in ingest order, with dates relative to `now`.
 * First the map-provider listing of each venue, then the deliberate extra sources.
 */
export function buildDistrictFixture(now: Date): VenueCandidate[] {
  const ago = (d: number) => new Date(now.getTime() - d * day)
  const out: VenueCandidate[] = []

  for (const v of FIXTURE_VENUES) {
    const m = meta('google_places', v.placeId, ago(20), ago(1))
    const obs: ObservationInput[] = [
      { field: 'name', value: v.name, ...m },
      { field: 'location', value: { lat: v.lat, lng: v.lng, accuracyM: 10 }, ...m },
      { field: 'address', value: `${100 + v.index} Synthetic Road, Fixture Ward`, ...m },
      { field: 'pitch_types', value: v.index % 3 === 0 ? ['5', '7'] : ['7'], ...m },
      {
        field: 'opening_hours',
        value: [{ days: ALL_WEEK, open: '05:00', close: '23:00' }],
        ...m,
      },
      { field: 'price', value: weekdayPrice(fixturePrice(v.index)), ...m },
    ]
    if (v.phone) obs.push({ field: 'phone', value: v.phone, ...m })
    out.push({
      source: 'google_places',
      sourceRef: v.placeId,
      fetchedAt: m.fetchedAt,
      observations: obs,
    })
  }

  const V = (i: number) => FIXTURE_VENUES[i]!
  const candidate = (source: SourceKind, sourceRef: string, observations: ObservationInput[]) =>
    ({ source, sourceRef, fetchedAt: ago(1).toISOString(), observations }) satisfies VenueCandidate

  // Price conflict: a fan page says 150k more than the map listing.
  {
    const v = V(FIXTURE_CASES.priceConflict)
    const m = meta('facebook_page', `https://facebook.example/${v.placeId}/posts/1`, ago(5), ago(1))
    out.push(
      candidate('facebook_page', m.sourceRef, [
        { field: 'name', value: v.name, ...m },
        { field: 'phone', value: v.phone!, ...m },
        { field: 'price', value: weekdayPrice(fixturePrice(v.index) + 150_000), ...m },
      ]),
    )
  }
  // Stale price: a web page from two years ago with a much lower price.
  {
    const v = V(FIXTURE_CASES.stalePrice)
    const m = meta('web_page', `https://blog.example/old-review-${v.index}`, ago(730), ago(1))
    out.push(
      candidate('web_page', m.sourceRef, [
        { field: 'name', value: v.name, ...m },
        { field: 'location', value: { lat: v.lat, lng: v.lng, accuracyM: null }, ...m },
        { field: 'price', value: weekdayPrice(150_000), ...m },
      ]),
    )
  }
  // Closure report: a recent post says the venue closed (one crawled hint, not enough on its
  // own, ADR 0040), and a Zalo inquiry to the venue confirmed it (a verifying source).
  {
    const v = V(FIXTURE_CASES.closureReport)
    const m = meta('facebook_page', `https://facebook.example/${v.placeId}/posts/9`, ago(3), ago(1))
    out.push(
      candidate('facebook_page', m.sourceRef, [
        { field: 'name', value: v.name, ...m },
        { field: 'phone', value: v.phone!, ...m },
        { field: 'status', value: 'closed', ...m },
      ]),
    )
    const q = meta('zalo_inquiry', `inquiry:${v.placeId}`, ago(2), ago(2))
    out.push(
      candidate('zalo_inquiry', q.sourceRef, [
        { field: 'name', value: v.name, ...q },
        { field: 'phone', value: v.phone!, ...q },
        { field: 'status', value: 'closed', ...q },
      ]),
    )
  }
  // Directory copies: three directory sites carry the same listing text (same hash).
  for (const site of ['dir-one', 'dir-two', 'dir-three']) {
    const v = V(FIXTURE_CASES.directoryCopies)
    const m = {
      ...meta('directory_site', `https://${site}.example/venues/${v.index}`, ago(60), ago(1)),
      evidenceHash: `fixture-listing-${v.index}`,
    }
    out.push(
      candidate('directory_site', m.sourceRef, [
        { field: 'name', value: `San bong ${v.name.replace(' Football Pitch', '')}`, ...m },
        { field: 'location', value: { lat: v.lat, lng: v.lng, accuracyM: 30 }, ...m },
        { field: 'phone', value: v.phone!, ...m },
        { field: 'price', value: weekdayPrice(200_000), ...m },
      ]),
    )
  }
  // Duplicate by name: OSM has the venue 35 m off with a name variant.
  {
    const v = V(FIXTURE_CASES.duplicateByName)
    const p = offsetM(v, 35, 0)
    const m = meta('osm', `node/9100${pad(v.index)}`, ago(200), ago(1))
    out.push(
      candidate('osm', m.sourceRef, [
        { field: 'name', value: `San co nhan tao ${v.name.replace(' Football Pitch', '')}`, ...m },
        { field: 'location', value: { lat: p.lat, lng: p.lng, accuracyM: 5 }, ...m },
        { field: 'surface', value: 'artificial_grass', ...m },
      ]),
    )
  }
  // Duplicate by phone: a page with an unrelated name but the same number, 100 m off: likely
  // the same venue, held for review (the matcher never merges on a number alone).
  {
    const v = V(FIXTURE_CASES.duplicateByPhone)
    const p = offsetM(v, 0, 100)
    const m = meta('web_page', `https://club-site.example/pitch-${v.index}`, ago(30), ago(1))
    out.push(
      candidate('web_page', m.sourceRef, [
        { field: 'name', value: 'Sunday League Ground', ...m },
        { field: 'location', value: { lat: p.lat, lng: p.lng, accuracyM: null }, ...m },
        { field: 'phone', value: v.phone!, ...m },
        { field: 'lighting', value: true, ...m },
      ]),
    )
  }
  // Sibling: "<name> 2" 40 m away with its own number: a second pitch (ADR 0037).
  {
    const v = V(FIXTURE_CASES.sibling)
    const p = offsetM(v, 40, 0)
    const m = meta('osm', `node/9200${pad(v.index)}`, ago(100), ago(1))
    out.push(
      candidate('osm', m.sourceRef, [
        { field: 'name', value: `${v.name} 2`, ...m },
        { field: 'location', value: { lat: p.lat, lng: p.lng, accuracyM: 5 }, ...m },
        { field: 'phone', value: `+84999111${pad(v.index)}0`, ...m },
      ]),
    )
  }
  // Hours conflict: a fan page says afternoons only.
  {
    const v = V(FIXTURE_CASES.hoursConflict)
    const m = meta('facebook_page', `https://facebook.example/${v.placeId}/about`, ago(10), ago(1))
    out.push(
      candidate('facebook_page', m.sourceRef, [
        { field: 'name', value: v.name, ...m },
        { field: 'phone', value: v.phone!, ...m },
        {
          field: 'opening_hours',
          value: [{ days: ALL_WEEK, open: '14:00', close: '22:00' }],
          ...m,
        },
      ]),
    )
  }
  return out
}
