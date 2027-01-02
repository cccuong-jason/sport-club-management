/**
 * Multi-sport venues (ADR 0058) on a real Postgres (PGlite): sport facts through ingest, the
 * sport filter of both venue reads, the football area pages left alone, and coverage per sport
 * and province with its roles.
 */
import {
  venueSport,
  VenueListQuery,
  VenueSearchQuery,
  type ObservationInput,
  type VenueCandidate,
} from '@scm/contract'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { getCoverageReport, refreshCoverage, type CoverageClassifier } from '../src/crawl-coverage'
import { withCrawler } from '../src/crawler'
import { refreshVenueSearch, searchVenues } from '../src/discovery'
import { withOpsRole } from '../src/ops/repository/tx'
import { getVenueBySlug, ingestCandidate, listVenues, type VenueActor } from '../src/venue-truth'
import { offsetM } from '../src/venue-truth/fixtures'
import { venueSportsOf } from '../src/venue-truth/domain'
import { sportsSql } from '../src/venue-truth/repository/sports'
import { withVenueWriter } from '../src/venue-truth/repository/tx'
import { createTestDb, type TestDb } from './helpers/db'

const NOW = new Date('2026-12-20T12:00:00Z')
const C = { lat: 10.73, lng: 106.72 }
const service: VenueActor = { kind: 'service', id: 'crawler' }
let t: TestDb
const slugs: Record<string, string> = {}

type Bare = ObservationInput extends infer O
  ? O extends ObservationInput
    ? Pick<O, 'field' | 'value'>
    : never
  : never

function candidate(name: string, eastM: number, facts: Bare[]): VenueCandidate {
  const m = {
    source: 'directory_site' as const,
    sourceRef: `https://example.vn/${name.toLowerCase().replace(/ /g, '-')}`,
    observedAt: NOW.toISOString(),
    fetchedAt: NOW.toISOString(),
    evidenceKey: null,
    extractor: 'test-v1',
    extractorConfidence: 0.9,
  }
  return {
    source: m.source,
    sourceRef: m.sourceRef,
    fetchedAt: m.fetchedAt,
    observations: [
      { field: 'name', value: name, ...m },
      { field: 'location', value: { ...offsetM(C, eastM, 0), accuracyM: 10 }, ...m },
      ...facts.map((f) => ({ ...f, ...m }) as ObservationInput),
    ],
  }
}

const slot = (amountVnd: number, sport?: 'pickleball' | 'tennis') => ({
  field: 'price' as const,
  value: {
    pitchType: sport ? ('other' as const) : ('7' as const),
    dayType: 'any' as const,
    from: '05:00',
    to: '22:00',
    amountVnd,
    unit: 'hour' as const,
    ...(sport ? { sport } : {}),
  },
})

const classifier: CoverageClassifier = {
  provinceOf: ({ location }) =>
    location ? { provinceId: 'ho-chi-minh', basis: 'location' } : null,
  labelOf: (source) => source,
}

beforeAll(async () => {
  t = await createTestDb()
  const cands = {
    legacy: candidate('Old Pitch', 0, [slot(300_000)]),
    multi: candidate('Multi Club', 900, [
      slot(400_000),
      slot(150_000, 'pickleball'),
      { field: 'sport', value: { sport: 'pickleball', attr: 'courts', value: 6 } },
      { field: 'sport', value: { sport: 'pickleball', attr: 'surface', value: 'acrylic' } },
      { field: 'sport', value: { sport: 'pickleball', attr: 'cover', value: 'covered' } },
    ]),
    hall: candidate('Shuttle Hall', 1_800, [
      { field: 'sport', value: { sport: 'badminton', attr: 'offered', value: true } },
      { field: 'phone', value: '+84912345678' },
    ]),
  }
  for (const [key, c] of Object.entries(cands)) {
    const r = await ingestCandidate(t.db, service, c, { now: NOW })
    slugs[key] = r.slug!
  }
  await refreshVenueSearch(t.db, service)
  await refreshCoverage(t.db, { classifier, now: NOW })
}, 120_000)
afterAll(async () => {
  await t.close()
})

describe('reads', () => {
  const find = async (sport?: string) =>
    (
      await searchVenues(t.db, VenueSearchQuery.parse({ ...C, sort: 'distance', sport }), {
        now: NOW,
      })
    ).items

  test('search filters by sport and shows the price of that sport', async () => {
    expect((await find()).map((i) => [i.name, i.sports])).toEqual([
      ['Old Pitch', ['football']],
      ['Multi Club', ['football', 'pickleball']],
      ['Shuttle Hall', ['badminton']],
    ])
    const [multi, ...rest] = await find('pickleball')
    expect(rest).toEqual([])
    expect(multi!.priceFrom).toMatchObject({ amountVnd: 150_000, sport: 'pickleball' })
    const football = await find('football')
    expect(football.map((i) => i.priceFrom?.amountVnd)).toEqual([300_000, 400_000])
    expect(await find('tennis')).toEqual([])
  })

  test('the venue list filters by sport too, and the price range is of that sport', async () => {
    const list = async (q: Record<string, unknown>) =>
      (await listVenues(t.db, VenueListQuery.parse({ ...C, ...q }))).items
    expect((await list({ sport: 'badminton' })).map((i) => i.sports)).toEqual([['badminton']])
    const [multi] = await list({ sport: 'pickleball' })
    expect(multi!.priceFrom?.amountVnd).toBe(150_000)
    expect(await list({ sport: 'football' })).toHaveLength(2)
  })

  test('the venue page lists what is known per sport', async () => {
    const v = await getVenueBySlug(t.db, slugs.multi!)
    expect(v.sports).toEqual([
      { sport: 'football', courts: null, surface: null, cover: null, hours: null },
      { sport: 'pickleball', courts: 6, surface: 'acrylic', cover: 'covered', hours: null },
    ])
  })

  test('sportsSql is venueSportsOf', async () => {
    const rows = await withVenueWriter(t.db, service, async (tx) => {
      const facts = (
        (await tx.execute(
          sql`select venue_id, field::text as field, value from venue_facts`,
        )) as unknown as {
          rows: { venue_id: string; field: string; value: unknown }[]
        }
      ).rows
      const sports = (
        (await tx.execute(
          sql`select * from ${sportsSql(sql`(select id as venue_id from venues) x`)} s`,
        )) as unknown as { rows: { venue_id: string; sport: string }[] }
      ).rows
      return { facts, sports }
    })
    const ids = [...new Set(rows.facts.map((f) => f.venue_id))]
    expect(ids).toHaveLength(3)
    for (const id of ids) {
      expect(
        rows.sports
          .filter((s) => s.venue_id === id)
          .map((s) => s.sport)
          .sort(),
      ).toEqual([...venueSportsOf(rows.facts.filter((f) => f.venue_id === id))].sort())
    }
  })
})

describe('coverage per sport', () => {
  test('counts per province and sport, with the gaps as zeros', async () => {
    const r = await getCoverageReport(t.db)
    const of = (provinceId: string, sport: string) =>
      r.sports.find((s) => s.provinceId === provinceId && s.sport === sport)
    expect(r.sports).toHaveLength(2 * venueSport.options.length)
    for (const p of ['*', 'ho-chi-minh']) {
      expect(of(p, 'football')).toMatchObject({ venues: 2, withPrice: 2, withCourts: 0 })
      expect(of(p, 'pickleball')).toMatchObject({
        venues: 1,
        withPrice: 1,
        withCourts: 1,
        withSurface: 1,
        withCover: 1,
      })
      expect(of(p, 'badminton')).toMatchObject({ venues: 1, withContact: 1, withCourts: 0 })
      expect(of(p, 'volleyball')).toMatchObject({ venues: 0, withPrice: 0 })
    }
    const one = await getCoverageReport(t.db, { provinceId: 'ho-chi-minh' })
    expect(one.sports.every((s) => s.provinceId === 'ho-chi-minh')).toBe(true)
  })

  test('operators read the aggregate and cannot write it; the crawler sees nothing', async () => {
    const denied = async (p: Promise<unknown>) =>
      expect(String(((await p.catch((e: unknown) => e)) as Error).cause)).toMatch(
        /permission denied/,
      )
    await denied(
      withOpsRole(t.db, 'scm_ops_reader', (tx) =>
        tx.execute(sql`delete from coverage_sport_stats`),
      ),
    )
    await denied(withCrawler(t.db, (tx) => tx.execute(sql`select 1 from coverage_sport_stats`)))
  })
})

test('a football venue that also has badminton courts is one venue with both sports', async () => {
  const before = candidate('San bong Hoa Mai', 3_600, [])
  const pitch: VenueCandidate = {
    ...before,
    source: 'osm',
    sourceRef: 'way/77',
    observations: before.observations.map((o) => ({
      ...o,
      source: 'osm' as const,
      sourceRef: 'way/77',
    })),
  }
  const courts = candidate('San cau long Hoa Mai', 3_610, [
    { field: 'sport', value: { sport: 'badminton', attr: 'offered', value: true } },
  ])
  const a = await ingestCandidate(t.db, service, pitch, { now: NOW })
  const b = await ingestCandidate(t.db, service, courts, { now: NOW })
  expect(b.venueId).toBe(a.venueId)
  const v = await getVenueBySlug(t.db, a.slug!)
  expect(v.sports.map((x) => x.sport)).toEqual(['football', 'badminton'])
  // Further off, with no address in common, the same words may be the name of the area (ADR 0089).
  const tennis = candidate('San tennis Hoa Mai', 3_640, [
    { field: 'sport', value: { sport: 'tennis', attr: 'offered', value: true } },
  ])
  const c = await ingestCandidate(t.db, service, tennis, { now: NOW })
  expect(c.venueId).not.toBe(a.venueId)
})
