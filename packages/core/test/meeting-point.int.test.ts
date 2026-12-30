/**
 * A fair meeting point (ADR 0075): the longest trip decides, venues the public may not see never
 * appear, the router's work is bounded, and the areas are left nowhere.
 */
import {
  MeetingInput,
  type MeetingStart,
  type VenueCandidate,
  type VenueSport,
} from '@scm/contract'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { replaceMapAreas } from '../src/areas'
import { refreshVenueSearch } from '../src/discovery'
import { createGame, joinGame } from '../src/games'
import { findMeetingPoint, MeetingError } from '../src/meeting-point'
import { ROUTED_VENUES, straightM } from '../src/meeting-point/domain'
import type { TravelTimes } from '../src/routing'
import { ingestCandidate, type VenueActor } from '../src/venue-truth'
import { squareArea } from './helpers/areas'
import { createTestDb, seedUser, type TestDb } from './helpers/db'

let t: TestDb
const NOW = new Date('2027-06-01T01:00:00Z')
const service: VenueActor = { kind: 'service', id: 'crawler' }
const ids: Record<string, string> = {}

async function venue(name: string, lat: number, lng: number, sport: VenueSport = 'badminton') {
  const meta = {
    source: 'google_places' as const,
    sourceRef: name,
    observedAt: new Date(NOW.getTime() - 86_400_000).toISOString(),
    fetchedAt: new Date(NOW.getTime() - 86_400_000).toISOString(),
    evidenceKey: null,
    extractor: 'places-v1',
    extractorConfidence: 1,
  }
  const candidate: VenueCandidate = {
    source: 'google_places',
    sourceRef: name,
    fetchedAt: meta.fetchedAt,
    observations: [
      { field: 'name', value: name, ...meta },
      { field: 'location', value: { lat, lng, accuracyM: 10 }, ...meta },
      { field: 'sport', value: { sport, attr: 'offered', value: true }, ...meta },
    ],
  }
  ids[name] = (await ingestCandidate(t.db, service, candidate, { now: NOW })).venueId!
}

const west: MeetingStart = { lat: 10.75, lng: 106.6 }
const east: MeetingStart = { lat: 10.75, lng: 106.8 }
const ask = (from: MeetingStart[], router: TravelTimes | null = null, sport = 'badminton') =>
  findMeetingPoint(t.db, MeetingInput.parse({ sport, from }), router, NOW)
const names = (v: Awaited<ReturnType<typeof ask>>) => v.proposals.map((p) => p.venue.name)
/** A router whose trips are `seconds(person, venue)`. */
const router = (
  seconds: (person: number, at: { lat: number; lng: number }) => number | null,
): TravelTimes & { times: ReturnType<typeof vi.fn> } => ({
  times: vi.fn<TravelTimes['times']>(async (from, to) =>
    from.map((_, p) =>
      to.map((v) => {
        const s = seconds(p, v)
        return s === null ? null : { metres: s * 6, seconds: s }
      }),
    ),
  ),
})

beforeAll(async () => {
  t = await createTestDb()
  await replaceMapAreas(t.db, {
    version: 'osm-a-f1',
    areas: [
      squareArea('79', { at: [10.7, 106.6], side: 0.3 }),
      squareArea('27000', { at: [10.7, 106.6], notched: true }),
      squareArea('27001', { at: [10.7, 106.7] }),
      { ...squareArea('27628', { at: [0, 0] }), shape: null },
    ],
  })
  await venue('Middle', 10.75, 106.7)
  await venue('Near West', 10.75, 106.65)
  await venue('Near East', 10.75, 106.77)
  await venue('Far North', 10.95, 106.7)
  await venue('Green Field', 10.76, 106.71, 'football')
  for (const hidden of ['Hidden', 'Merged', 'Closed']) await venue(hidden, 10.7502, 106.7003)
  await refreshVenueSearch(t.db, service)
  // Changed after the read model was built: the live row decides.
  await t.raw.execute(sql`update venues set publishable = false where id = ${ids.Hidden}::uuid`)
  await t.raw.execute(
    sql`update venues set merged_into_id = ${ids.Middle}::uuid where id = ${ids.Merged}::uuid`,
  )
  await t.raw.execute(
    sql`update venues set status = 'possibly_closed' where id = ${ids.Closed}::uuid`,
  )
}, 120_000)
afterAll(async () => {
  await t?.close()
})

describe('without a router', () => {
  test('straight distance, no minutes, the fairest first', async () => {
    const v = await ask([west, east])
    expect(v.by).toBe('distance')
    expect(names(v)).toEqual(['Middle', 'Near West', 'Near East'])
    expect(v.starts).toEqual([west, east])
    for (const p of v.proposals) for (const trip of p.trips) expect(trip.minutes).toBeNull()
    expect(v.proposals[0]!.trips[0]!.metres).toBe(
      Math.round(straightM({ lat: 10.75, lng: 106.6 }, { lat: 10.75, lng: 106.7 })),
    )
  })
  test('one that does not answer is the same as none', async () => {
    const down: TravelTimes = { times: async () => 'unavailable' }
    expect((await ask([west, east], down)).by).toBe('distance')
  })
})

describe('with our router', () => {
  test('minutes decide, not distance: the longest trip, then the total', async () => {
    const slowMiddle = router((p, at) =>
      Math.abs(at.lng - 106.7) < 0.01 ? 3000 : (at.lng < 106.7 ? [600, 1500] : [1500, 900])[p]!,
    )
    const v = await ask([west, east], slowMiddle)
    expect(v.by).toBe('route')
    expect(names(v).slice(0, 2)).toEqual(['Near West', 'Near East'])
    expect(v.proposals[0]!.trips).toEqual([
      { metres: 3600, minutes: 10 },
      { metres: 9000, minutes: 25 },
    ])
  })
  test('a venue somebody cannot reach is none; when all are, distance says so', async () => {
    const island = router((p, at) => (p === 1 && Math.abs(at.lng - 106.7) < 0.01 ? null : 600))
    expect(names(await ask([west, east], island))).not.toContain('Middle')
    expect(
      (
        await ask(
          [west, east],
          router(() => null),
        )
      ).by,
    ).toBe('distance')
  })
  test('one request, with a bounded number of venues', async () => {
    for (let i = 0; i < 40; i++) await venue(`Crowd ${i}`, 10.76 + i / 1000, 106.7, 'tennis')
    await refreshVenueSearch(t.db, service)
    const r = router(() => 600)
    const v = await ask([west, east, west, east], r, 'tennis')
    expect(r.times).toHaveBeenCalledTimes(1)
    expect(r.times.mock.calls[0]![1]).toHaveLength(ROUTED_VENUES)
    expect(v.proposals).toHaveLength(3)
    expect(v.proposals[0]!.trips).toHaveLength(4)
  })
})

describe('what is proposed', () => {
  test('only the sport asked for, and nothing hidden, merged or closed', async () => {
    expect(names(await ask([west, east], null, 'football'))).toEqual(['Green Field'])
    expect((await ask([west, east], null, 'table_tennis')).proposals).toEqual([])
    const all = names(
      await ask([
        { lat: 10.75, lng: 106.7 },
        { lat: 10.75, lng: 106.7 },
      ]),
    )
    for (const hidden of ['Hidden', 'Merged', 'Closed']) expect(all).not.toContain(hidden)
  })
  test('its ward, and its open public games of the sport with a free place', async () => {
    const org = await seedUser(t, 'Organiser')
    const game = (over: object) =>
      createGame(
        t.db,
        { userId: org },
        {
          sport: 'badminton',
          format: 'open_session',
          venueId: ids.Middle,
          venueName: 'Middle',
          startsAt: new Date(NOW.getTime() + 48 * 3_600_000).toISOString(),
          endsAt: new Date(NOW.getTime() + 50 * 3_600_000).toISOString(),
          capacity: 2,
          ...over,
        },
        NOW,
      )
    await game({ capacity: 6 })
    await game({ capacity: 6, visibility: 'unlisted' })
    await game({ capacity: 6, sport: 'tennis' })
    const full = await game({})
    for (const name of ['One', 'Two'])
      await joinGame(t.db, { userId: await seedUser(t, name) }, full.id, {}, NOW)
    const [best] = (await ask([west, east])).proposals
    expect(best!.venue).toMatchObject({ name: 'Middle', ward: { code: '27001', kind: 'ward' } })
    expect(best!.openGames).toBe(1)
  })
})

describe('where people set out from', () => {
  test('a ward is a point on its land, also when its middle is not', async () => {
    const v = await ask([{ ward: '27000' }, { ward: '27001' }])
    expect(v.starts[1]).toEqual({ lat: expect.closeTo(10.75, 5), lng: expect.closeTo(106.75, 5) })
    const [s] = v.starts
    expect(s!.lat < 10.75 || s!.lng < 106.65).toBe(true)
  })
  test.each([
    ['ward_unplaced', 'not_found', [{ ward: '27628' }, west]],
    ['ward_unplaced', 'not_found', [{ ward: '99999' }, west]],
    ['too_far_apart', 'validation_failed', [{ lat: 21.03, lng: 105.85 }, west]],
  ] as const)('%s', async (problemCode, code, from) => {
    const e: unknown = await ask([...from]).catch((x: unknown) => x)
    expect(e).toBeInstanceOf(MeetingError)
    expect(e).toMatchObject({ problemCode, code, message: problemCode })
  })
  test('finer places, provinces and the wrong number of people are refused', () => {
    const bad = [
      [west],
      [west, west, west, west, west],
      [west, { lat: 10.751, lng: 106.6 }],
      [west, { ward: '79' }],
      [west, { ...east, name: 'Somebody' }],
    ]
    for (const from of bad) {
      expect(MeetingInput.safeParse({ sport: 'badminton', from }).success).toBe(false)
    }
  })
  test('no query names a picked place', async () => {
    // What goes over the wire, inside transactions too, with every parameter.
    if (process.env.TEST_DATABASE_URL) return
    const spy = vi.spyOn(t.client, 'execProtocolRawSync')
    await ask(
      [
        { lat: 10.77, lng: 106.63 },
        { lat: 10.73, lng: 106.79 },
      ],
      router(() => 600),
    )
    const sent = spy.mock.calls.map(([m]) => Buffer.from(m).toString('latin1')).join()
    spy.mockRestore()
    expect(sent).toMatch(/venue_search[^]*badminton/)
    expect(sent).not.toMatch(/10\.77|106\.63|10\.73|106\.79/)
  })
})
