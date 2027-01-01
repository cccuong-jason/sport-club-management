/**
 * Venue truth against real Postgres (PGlite + PostGIS) with the real migrations, grants
 * and RLS: ingest of the synthetic district, idempotency, entity resolution, computed
 * facts, public reads, the verification queue and the daily recompute.
 */
import type { IngestResponse, PriceValue, VenueCandidate } from '@scm/contract'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { withClub } from '../src/db/client'
import {
  claimVerificationTask,
  completeVerificationTask,
  enqueueVerificationTask,
  getVenueBySlug,
  ingestCandidate,
  listOpenResolutionReviews,
  listVenues,
  listVerificationTasks,
  recomputeVenueTruth,
  venueStatusBySlug,
  venueStatusesById,
  withVenueReader,
  withVenueWriter,
  type VenueActor,
} from '../src/venue-truth'
import {
  buildDistrictFixture,
  FIXTURE_CASES,
  FIXTURE_CENTER,
  FIXTURE_VENUES,
  fixturePrice,
} from '../src/venue-truth/fixtures'
import { createTestDb, ctxOf, seedClub, seedUser, firstRow, type TestDb } from './helpers/db'

const NOW = new Date('2026-12-01T00:00:00Z')
const DAY = 86_400_000
const service: VenueActor = { kind: 'service', id: 'crawler' }
const op1: VenueActor = { kind: 'operator', id: 'op-1' }
const op2: VenueActor = { kind: 'operator', id: 'op-2' }

let t: TestDb
let fixture: VenueCandidate[]
let results: IngestResponse[]

const slugOf = (i: number) => results[i]!.slug!
const venueIdOf = (i: number) => results[i]!.venueId!

async function count(table: string, where = 'true') {
  const r = await t.raw.execute(sql.raw(`select count(*)::int as n from ${table} where ${where}`))
  return firstRow<{ n: number }>(r).n
}

async function factOf(i: number, field: string, key = '') {
  const r = await t.raw.execute(
    sql`select value, confidence, supporting_sources, conflicting from venue_facts
        where venue_id = ${venueIdOf(i)} and field = ${field} and fact_key = ${key}`,
  )
  return firstRow<{
    value: unknown
    confidence: number
    supporting_sources: number
    conflicting: boolean
  }>(r)
}

beforeAll(async () => {
  t = await createTestDb()
  fixture = buildDistrictFixture(NOW)
  results = []
  for (const c of fixture) results.push(await ingestCandidate(t.db, service, c, { now: NOW }))
})

afterAll(async () => {
  await t?.close()
})

describe('ingest of the synthetic district', () => {
  test('creates one venue per map listing', () => {
    expect(results.slice(0, 30).map((r) => r.outcome)).toEqual(Array(30).fill('created'))
    // The numbered sibling "... 2" is a venue of its own (ADR 0037).
    expect(new Set(results.map((r) => r.venueId).filter(Boolean)).size).toBe(31)
  })

  test('links later sources to the venue they describe', () => {
    const extra = results.slice(30)
    const byRef = (ref: string) => extra[fixture.slice(30).findIndex((c) => c.sourceRef === ref)]!
    const dupName = fixture.slice(30).find((c) => c.sourceRef.startsWith('node/9100'))!
    expect(byRef(dupName.sourceRef)).toMatchObject({
      outcome: 'matched',
      venueId: venueIdOf(FIXTURE_CASES.duplicateByName),
    })
    const sibling = fixture.slice(30).find((c) => c.sourceRef.startsWith('node/9200'))!
    expect(byRef(sibling.sourceRef)).toMatchObject({ outcome: 'created' })
    expect(byRef(sibling.sourceRef).venueId).not.toBe(venueIdOf(FIXTURE_CASES.sibling))
    for (const c of fixture.slice(30).filter((c) => c.source === 'directory_site')) {
      expect(byRef(c.sourceRef).venueId).toBe(venueIdOf(FIXTURE_CASES.directoryCopies))
    }
  })

  test('holds the phone-only duplicate for review instead of creating or merging it', async () => {
    const held = results.find((r) => r.outcome === 'ambiguous')!
    expect(held).toMatchObject({ venueId: null, slug: null, insertedObservations: 0 })
    expect(await count('venues')).toBe(31)
    const reviews = await listOpenResolutionReviews(t.db, op1)
    expect(reviews).toHaveLength(1)
    expect(reviews[0]).toMatchObject({
      id: held.reviewId,
      source: 'web_page',
      candidateName: 'Sunday League Ground',
      candidateVenues: [{ venueId: venueIdOf(FIXTURE_CASES.duplicateByPhone), sharedPhone: true }],
    })
    expect(FIXTURE_VENUES[FIXTURE_CASES.duplicateByPhone]!.phone).not.toBeNull()
  })

  test('is idempotent: the same candidates change nothing', async () => {
    const observations = await count('observations')
    const sources = await count('venue_sources')
    const again = []
    for (const c of fixture) again.push(await ingestCandidate(t.db, service, c, { now: NOW }))
    const ambiguous = results.findIndex((r) => r.outcome === 'ambiguous')
    again.forEach((r, i) => {
      if (i === ambiguous)
        expect(r).toMatchObject({ outcome: 'ambiguous', reviewId: results[i]!.reviewId })
      else
        expect(r).toMatchObject({
          outcome: 'unchanged',
          insertedObservations: 0,
          venueId: results[i]!.venueId,
        })
    })
    expect(await count('observations')).toBe(observations)
    expect(await count('venue_sources')).toBe(sources)
    expect(await count('resolution_reviews')).toBe(1)
  })

  test('a new observation from a known reference updates the venue', async () => {
    const base = fixture[0]!
    const at = new Date(NOW.getTime() - DAY).toISOString()
    const r = await ingestCandidate(
      t.db,
      service,
      {
        ...base,
        observations: [
          { ...base.observations[0]!, observedAt: at },
          { ...base.observations[0]!, field: 'parking', value: true, observedAt: at },
        ],
      },
      { now: NOW },
    )
    expect(r).toMatchObject({ outcome: 'updated', venueId: venueIdOf(0), insertedObservations: 2 })
    expect((await factOf(0, 'parking')).value).toBe(true)
  })

  test('rejects invalid candidates with a validation error', async () => {
    await expect(
      ingestCandidate(t.db, service, {
        ...fixture[0]!,
        observations: [fixture[0]!.observations[1]!],
      }),
    ).rejects.toMatchObject({ code: 'validation_failed' })
    await expect(ingestCandidate(t.db, service, { nope: true })).rejects.toMatchObject({
      code: 'validation_failed',
    })
  })
})

describe('computed facts', () => {
  test('price conflict between two sources is flagged', async () => {
    const f = await factOf(FIXTURE_CASES.priceConflict, 'price', '7|weekday|17:00-22:00')
    expect(f.conflicting).toBe(true)
    const base = fixturePrice(FIXTURE_CASES.priceConflict)
    expect([base, base + 150_000]).toContain((f.value as PriceValue).amountVnd)
    expect(f.confidence).toBeLessThan(0.5)
  })

  test('a two-year-old price barely counts against a fresh one', async () => {
    const f = await factOf(FIXTURE_CASES.stalePrice, 'price', '7|weekday|17:00-22:00')
    expect((f.value as PriceValue).amountVnd).toBe(fixturePrice(FIXTURE_CASES.stalePrice))
    expect(f.conflicting).toBe(false)
  })

  test('directory copies count as one source', async () => {
    const phone = await factOf(FIXTURE_CASES.directoryCopies, 'phone')
    expect(phone.supporting_sources).toBe(2) // map listing + one directory family
  })

  test('opening hours that disagree are flagged', async () => {
    expect((await factOf(FIXTURE_CASES.hoursConflict, 'opening_hours')).conflicting).toBe(true)
  })

  test('statuses: multi_source, possibly_closed, unverified', async () => {
    const detail = (i: number) => getVenueBySlug(t.db, slugOf(i))
    expect((await detail(FIXTURE_CASES.duplicateByName)).status).toBe('multi_source')
    expect((await detail(FIXTURE_CASES.directoryCopies)).status).toBe('multi_source')
    expect((await detail(FIXTURE_CASES.closureReport)).status).toBe('possibly_closed')
    expect((await detail(1)).status).toBe('unverified')
  })

  test('the venue row caches name, location and confidence', async () => {
    const r = await t.raw.execute(
      sql`select display_name, name_key, confidence, ST_Y(location::geometry) as lat
          from venues where id = ${venueIdOf(2)}`,
    )
    const row = firstRow<{
      display_name: string
      name_key: string
      confidence: number
      lat: number
    }>(r)
    expect(row).toMatchObject({ display_name: 'Cedar Football Pitch', name_key: 'cedar' })
    expect(row.lat).toBeCloseTo(FIXTURE_VENUES[2]!.lat, 6)
    expect(row.confidence).toBeGreaterThan(0.3)
  })
})

describe('public reads', () => {
  test('near a point: sorted by distance, within the radius', async () => {
    const page = await listVenues(t.db, { ...FIXTURE_CENTER, radiusM: 1000, limit: 50 })
    const d = page.items.map((v) => v.distanceM!)
    expect(d.length).toBeGreaterThan(2)
    expect([...d].sort((a, b) => a - b)).toEqual(d)
    expect(Math.max(...d)).toBeLessThanOrEqual(1000)
    expect(page.nextCursor).toBeNull()
  })

  test('keyset pagination visits every venue exactly once', async () => {
    const seen: string[] = []
    let cursor: string | undefined
    for (let i = 0; i < 20; i++) {
      const page = await listVenues(t.db, { ...FIXTURE_CENTER, radiusM: 5000, limit: 7, cursor })
      seen.push(...page.items.map((v) => v.slug))
      if (!page.nextCursor) break
      cursor = page.nextCursor
    }
    expect(seen).toHaveLength(31)
    expect(new Set(seen).size).toBe(31)

    const boxSeen: string[] = []
    cursor = undefined
    const box = { minLat: 10.7, minLng: 106.69, maxLat: 10.76, maxLng: 106.75 }
    for (let i = 0; i < 20; i++) {
      const page = await listVenues(t.db, { ...box, limit: 8, cursor })
      boxSeen.push(...page.items.map((v) => v.slug))
      if (!page.nextCursor) break
      cursor = page.nextCursor
    }
    expect([...boxSeen].sort()).toEqual([...seen].sort())
    expect(boxSeen).toEqual([...boxSeen].sort())
  })

  test('filters: pitch type, status, price range', async () => {
    const all = { ...FIXTURE_CENTER, radiusM: 5000, limit: 50 }
    const five = await listVenues(t.db, { ...all, pitchType: '5' })
    expect(five.items).toHaveLength(10)
    expect(five.items.every((v) => v.pitchTypes.includes('5'))).toBe(true)
    const closed = await listVenues(t.db, { ...all, status: 'possibly_closed' })
    expect(closed.items.map((v) => v.slug)).toEqual([slugOf(FIXTURE_CASES.closureReport)])
    const cheap = await listVenues(t.db, { ...all, priceMaxVnd: 260_000 })
    expect(cheap.items.length).toBeGreaterThan(0)
    expect(cheap.items.every((v) => v.priceFrom!.amountVnd <= 260_000)).toBe(true)
  })

  test('a bad cursor is a validation error', async () => {
    await expect(
      listVenues(t.db, { ...FIXTURE_CENTER, limit: 5, cursor: 'garbage' }),
    ).rejects.toMatchObject({ code: 'validation_failed' })
    const boxCursor = Buffer.from(JSON.stringify({ k: 'box', s: 'a' })).toString('base64url')
    await expect(
      listVenues(t.db, { ...FIXTURE_CENTER, limit: 5, cursor: boxCursor }),
    ).rejects.toMatchObject({ code: 'validation_failed' })
  })

  test('venue page: facts with trust signals and a source summary, never evidence or refs', async () => {
    const v = await getVenueBySlug(t.db, slugOf(FIXTURE_CASES.directoryCopies))
    // Ordered like the sourceKind enum.
    expect(v.sources).toEqual([
      { source: 'google_places', count: 1 },
      { source: 'directory_site', count: 3 },
    ])
    expect(v.facts.find((f) => f.field === 'price')).toMatchObject({ key: '7|weekday|17:00-22:00' })
    expect(v.facts.find((f) => f.field === 'name')).toMatchObject({ key: null })
    const json = JSON.stringify(v)
    for (const secret of [
      'fixtures/',
      'fixture-place',
      'dir-one.example',
      'fixture-listing',
      'evidence',
    ]) {
      expect(json).not.toContain(secret)
    }
  })

  test('statuses by id: known venues only, malformed and unknown ids dropped', async () => {
    const a = venueIdOf(FIXTURE_CASES.directoryCopies)
    const statuses = await venueStatusesById(t.db, [
      a,
      a,
      '00000000-0000-4000-8000-000000000000',
      "x' or 1=1",
    ])
    expect(statuses).toEqual([
      { venueId: a, slug: slugOf(FIXTURE_CASES.directoryCopies), status: expect.any(String) },
    ])
    const detail = await getVenueBySlug(t.db, slugOf(FIXTURE_CASES.directoryCopies))
    expect(statuses[0]!.status).toBe(detail.status)
    expect(await venueStatusesById(t.db, [])).toEqual([])
    // The same by the slug a search result holds.
    expect(await venueStatusBySlug(t.db, slugOf(FIXTURE_CASES.directoryCopies))).toEqual(
      statuses[0],
    )
    expect(await venueStatusBySlug(t.db, 'nowhere')).toBeNull()
    expect(await venueStatusBySlug(t.db, "x' or 1=1")).toBeNull()
  })

  test('unknown and malformed slugs are not found', async () => {
    await expect(getVenueBySlug(t.db, 'no-such-venue')).rejects.toMatchObject({ code: 'not_found' })
    await expect(getVenueBySlug(t.db, "x' or 1=1")).rejects.toMatchObject({ code: 'not_found' })
  })
})

describe('access rules (grants + RLS)', () => {
  test('the public role reads venues but cannot write or see internals', async () => {
    const n = await withVenueReader(t.db, (tx) =>
      tx.execute(sql`select count(*)::int as n from venues`),
    )
    expect(firstRow<{ n: number }>(n).n).toBe(31)
    for (const stmt of [
      sql`insert into venues (slug, display_name) values ('x', 'x')`,
      sql`update venues set display_name = 'x'`,
      sql`delete from venue_facts`,
      sql`select * from observations limit 1`,
      sql`select * from verification_tasks limit 1`,
      sql`select * from resolution_reviews limit 1`,
    ]) {
      await expect(withVenueReader(t.db, (tx) => tx.execute(stmt))).rejects.toThrow()
    }
  })

  test('a club context cannot write venue data either', async () => {
    const admin = await seedUser(t, 'VenueAdmin')
    const club = await seedClub(t, 'Venue FC', admin)
    await expect(
      withClub(t.db, ctxOf(club, admin, 'admin'), (tx) =>
        tx.execute(sql`update venues set display_name = 'hijacked'`),
      ),
    ).rejects.toThrow()
  })

  test('observations are append-only even for the writer role', async () => {
    for (const stmt of [sql`update observations set weight = 0`, sql`delete from observations`]) {
      await expect(withVenueWriter(t.db, service, (tx) => tx.execute(stmt))).rejects.toThrow()
    }
  })
})

describe('verification queue', () => {
  test('enqueue computes priority from demand and confidence and de-duplicates', async () => {
    const a = await enqueueVerificationTask(t.db, op1, {
      venueSlug: slugOf(0),
      kind: 'zalo_inquiry',
      field: null,
    })
    expect(a).toMatchObject({
      status: 'open',
      kind: 'zalo_inquiry',
      field: null,
      venueSlug: slugOf(0),
    })
    expect(a.priority).toBeGreaterThan(0)
    expect(a.priority).toBeLessThan(1)
    const b = await enqueueVerificationTask(t.db, op1, {
      venueSlug: slugOf(0),
      kind: 'zalo_inquiry',
      field: null,
      demandWeight: 50,
    })
    expect(b.id).toBe(a.id)
    expect(b.priority).toBeGreaterThan(a.priority)
    const field = await enqueueVerificationTask(t.db, op1, {
      venueSlug: slugOf(1),
      kind: 'operator_review',
      field: 'surface',
    })
    expect(field.priority).toBe(1) // no surface fact at all: confidence 0
    await expect(
      enqueueVerificationTask(t.db, op1, { venueSlug: 'nope', kind: 'zalo_inquiry', field: null }),
    ).rejects.toMatchObject({ code: 'not_found' })
  })

  test('claim takes the highest priority first and never hands one task to two operators', async () => {
    const first = await claimVerificationTask(t.db, op1, {}, { now: NOW })
    expect(first).toMatchObject({
      venueSlug: slugOf(0),
      status: 'claimed',
      claimedBy: 'operator:op-1',
    })
    const second = await claimVerificationTask(t.db, op2, {}, { now: NOW })
    expect(second).toMatchObject({ venueSlug: slugOf(1), claimedBy: 'operator:op-2' })
    expect(await claimVerificationTask(t.db, op2, {}, { now: NOW })).toBeNull()
    expect(
      await claimVerificationTask(t.db, op2, { kinds: ['checkin_request'] }, { now: NOW }),
    ).toBeNull()
    // An expired claim can be taken over.
    const later = new Date(NOW.getTime() + 31 * 60_000)
    const takeover = await claimVerificationTask(
      t.db,
      op2,
      { kinds: ['zalo_inquiry'] },
      { now: later },
    )
    expect(takeover).toMatchObject({ id: first!.id, claimedBy: 'operator:op-2' })
    const listed = await listVerificationTasks(t.db, op1, { status: 'claimed' })
    expect(listed.map((x) => x.id).sort()).toEqual([first!.id, second!.id].sort())
  })

  test('only the claimer completes, with valid answers', async () => {
    const [task] = await listVerificationTasks(t.db, op1, { kind: 'zalo_inquiry' })
    await expect(
      completeVerificationTask(t.db, op1, task!.id, {
        outcome: 'answered',
        answers: [{ field: 'phone', value: '+84999000000' }],
      }),
    ).rejects.toMatchObject({ code: 'conflict' })
    await expect(
      completeVerificationTask(t.db, op2, task!.id, {
        outcome: 'answered',
        answers: [{ field: 'price', value: { amountVnd: -1 } }],
      }),
    ).rejects.toMatchObject({ code: 'validation_failed' })
    await expect(
      completeVerificationTask(t.db, op2, 'not-a-uuid', { outcome: 'answered', answers: [] }),
    ).rejects.toMatchObject({ code: 'not_found' })
  })

  test('an answered Zalo inquiry becomes observations and verifies the venue', async () => {
    const [task] = await listVerificationTasks(t.db, op2, {
      kind: 'zalo_inquiry',
      status: 'claimed',
    })
    const done = await completeVerificationTask(
      t.db,
      op2,
      task!.id,
      {
        outcome: 'answered',
        answers: [
          {
            field: 'price',
            value: {
              pitchType: '7',
              dayType: 'weekday',
              from: '17:00',
              to: '22:00',
              amountVnd: 260_000,
              unit: 'hour',
            },
          },
          { field: 'status', value: 'open' },
        ],
      },
      { now: NOW },
    )
    expect(done).toMatchObject({ status: 'done', outcome: 'answered' })
    expect(
      await count(
        'observations',
        `source = 'zalo_inquiry' and source_ref = 'verification_task:${task!.id}'`,
      ),
    ).toBe(2)
    const v = await getVenueBySlug(t.db, slugOf(0))
    expect(v.status).toBe('verified')
    expect(v.lastVerifiedAt).toBe(NOW.toISOString())
    const price = v.facts.find((f) => f.field === 'price')!
    expect((price.value as PriceValue).amountVnd).toBe(260_000)
    expect(price.supportingSources).toBe(2)
  })

  test('three unreachable inquiries in a row mark a venue possibly_closed', async () => {
    const slug = slugOf(2)
    for (let i = 0; i < 3; i++) {
      await enqueueVerificationTask(t.db, op1, {
        venueSlug: slug,
        kind: 'zalo_inquiry',
        field: null,
      })
      const task = await claimVerificationTask(t.db, op1, { kinds: ['zalo_inquiry'] }, { now: NOW })
      expect(task!.venueSlug).toBe(slug)
      await completeVerificationTask(
        t.db,
        op1,
        task!.id,
        { outcome: 'unreachable', answers: [] },
        { now: NOW },
      )
    }
    expect((await getVenueBySlug(t.db, slug)).status).toBe('possibly_closed')
  })

  test('a check-in records the player but never shows them publicly', async () => {
    const player = await seedUser(t, 'CheckinPlayer')
    await enqueueVerificationTask(t.db, op1, {
      venueSlug: slugOf(3),
      kind: 'checkin_request',
      field: 'price',
    })
    const task = await claimVerificationTask(
      t.db,
      op1,
      { kinds: ['checkin_request'] },
      { now: NOW },
    )
    await completeVerificationTask(
      t.db,
      op1,
      task!.id,
      {
        outcome: 'answered',
        reporterUserId: player,
        answers: [
          {
            field: 'location',
            value: { lat: FIXTURE_VENUES[3]!.lat, lng: FIXTURE_VENUES[3]!.lng, accuracyM: 8 },
          },
        ],
      },
      { now: NOW },
    )
    expect(
      await count('observations', `source = 'player_checkin' and reporter_user_id = '${player}'`),
    ).toBe(1)
    const v = await getVenueBySlug(t.db, slugOf(3))
    expect(v.status).toBe('verified')
    expect(JSON.stringify(v)).not.toContain(player)
  })

  test('an unknown reporter is a validation error, and the task stays claimed', async () => {
    await enqueueVerificationTask(t.db, op1, {
      venueSlug: slugOf(6),
      kind: 'checkin_request',
      field: null,
    })
    const task = await claimVerificationTask(
      t.db,
      op1,
      { kinds: ['checkin_request'] },
      { now: NOW },
    )
    await expect(
      completeVerificationTask(t.db, op1, task!.id, {
        outcome: 'answered',
        reporterUserId: '00000000-0000-4000-8000-000000000000',
        answers: [{ field: 'lighting', value: true }],
      }),
    ).rejects.toMatchObject({ code: 'validation_failed' })
    const [again] = await listVerificationTasks(t.db, op1, {
      kind: 'checkin_request',
      status: 'claimed',
    })
    expect(again!.id).toBe(task!.id)
  })
})

describe('daily recompute', () => {
  test('confidence decays and statuses lapse as time passes', async () => {
    const before = await getVenueBySlug(t.db, slugOf(0))
    const in120 = new Date(NOW.getTime() + 120 * DAY)
    const r = await recomputeVenueTruth(t.db, service, { now: in120, batchSize: 7 })
    expect(r.venues).toBe(31)
    expect(r.facts).toBeGreaterThan(150)
    expect(r.statusChanges).toContainEqual({
      venueId: venueIdOf(0),
      from: 'verified',
      to: 'unverified',
    })
    const after = await getVenueBySlug(t.db, slugOf(0))
    expect(after.confidence).toBeLessThan(before.confidence)
    const price = (v: typeof before) => v.facts.find((f) => f.field === 'price')!.confidence
    expect(price(after)).toBeLessThan(price(before))

    const in2y = new Date(NOW.getTime() + 730 * DAY)
    await recomputeVenueTruth(t.db, service, { now: in2y })
    const page = await listVenues(t.db, { ...FIXTURE_CENTER, radiusM: 5000, limit: 50 })
    expect(new Set(page.items.map((v) => v.status))).toEqual(new Set(['possibly_closed']))
  })
})

// Last: adds venues that the counts above do not expect.
describe('jsonb values', () => {
  test('names that read as JSON stay strings ("7", "true", "[1]"; ADR 0046)', async () => {
    const base = fixture[0]!
    for (const [i, name] of ['7', 'true', '[1]'].entries()) {
      const c: VenueCandidate = {
        ...base,
        sourceRef: `json-name-${i}`,
        observations: base.observations
          .filter((o) => o.field === 'name' || o.field === 'location')
          .map((o) =>
            o.field === 'name'
              ? { ...o, sourceRef: `json-name-${i}`, value: name }
              : {
                  ...o,
                  sourceRef: `json-name-${i}`,
                  value: { lat: 9.1 + i * 0.1, lng: 105.1, accuracyM: 10 },
                },
          ) as VenueCandidate['observations'],
      }
      const r = await ingestCandidate(t.db, service, c, { now: NOW })
      expect(r.venueId).not.toBeNull()
      const row = firstRow<{ display_name: string; value: unknown }>(
        await t.raw.execute(sql`
          select v.display_name, f.value from venues v
          join venue_facts f on f.venue_id = v.id and f.field = 'name'
          where v.id = ${r.venueId}`),
      )
      expect(row).toEqual({ display_name: name, value: name })
      const page = await getVenueBySlug(t.db, r.slug!)
      expect(page.name).toBe(name)
    }
  })
})
