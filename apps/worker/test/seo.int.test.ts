import type { VenueCandidate } from '@scm/contract'
import { FakeRevalidator, getAreaPage, ingestCandidate, type Database } from '@scm/core'
import { loadWards, type WardBoundaries } from '@scm/crawler'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'
import { beforeAll, describe, expect, test } from 'vitest'
import type { JobContext } from '../src/scheduler'
import {
  seoAreaClassifier,
  seoDryRun,
  seoPagesRefreshHandler,
  seoRevalidateHandler,
  seoTable,
} from '../src/seo'

/*
 * SEO jobs in the worker (ADR 0043) on PGlite: the refresh places venues with the crawler's
 * parser, the revalidate job hands queued page events to a (fake) revalidator, and the crawl
 * CLI's --seo report counts indexable pages per province.
 */

let db: Database
const service = { kind: 'service' as const, id: 'worker-seo-test' }
const ctx = (at: Date): JobContext => ({
  now: () => at,
  signal: new AbortController().signal,
  log: () => {},
})

function osm(
  ref: string,
  name: string | null,
  lat: number,
  lng: number,
  address?: string,
): VenueCandidate {
  const when = new Date().toISOString()
  const meta = {
    source: 'osm' as const,
    sourceRef: ref,
    observedAt: when,
    fetchedAt: when,
    evidenceKey: null,
    extractor: 'test',
    extractorConfidence: 0.9,
  }
  const obs = [
    ...(name ? [{ ...meta, field: 'name', value: name }] : []),
    { ...meta, field: 'location', value: { lat, lng, accuracyM: 10 } },
    ...(address ? [{ ...meta, field: 'address', value: address }] : []),
  ]
  return {
    source: 'osm',
    sourceRef: ref,
    fetchedAt: when,
    observations: obs as VenueCandidate['observations'],
    ...(name
      ? {}
      : { nameLabel: { key: 'nearStreet' as const, params: { place: 'Lotus Street' } } }),
  }
}

beforeAll(async () => {
  db = await createPgliteDatabase('pglite://memory')
  await migratePglite(db)
  const at = new Date()
  for (let i = 0; i < 3; i++) {
    await ingestCandidate(
      db,
      service,
      osm(
        `way/${i}`,
        `Ward Pitch ${i}`,
        10.77 + i * 0.002,
        106.7,
        `${i} Le Loi, Phuong Ben Thanh, Thanh pho Ho Chi Minh`,
      ),
      { now: at },
    )
  }
  await ingestCandidate(db, service, osm('way/9', null, 21.03, 105.85), { now: at })
})

describe('seo jobs', () => {
  test('refresh places venues by address and pin; revalidate drains the queue in one request', async () => {
    const now = new Date(Date.now() + 60_000)
    const refresh = seoPagesRefreshHandler({ db, classifier: seoAreaClassifier() })
    expect(await refresh(ctx(now))).toMatchObject({ placed: 4, areas: 3 })
    const fake = new FakeRevalidator()
    const r = await seoRevalidateHandler({ db, revalidator: fake })(ctx(now))
    expect(r).toMatchObject({ requests: 1, failed: 0 })
    expect(fake.tags).toEqual(
      expect.arrayContaining([
        'sitemap',
        'area:ho-chi-minh-city',
        'area:ho-chi-minh-city:ben-thanh',
        'area:ha-noi',
      ]),
    )
    expect(await seoRevalidateHandler({ db, revalidator: null })(ctx(now))).toMatchObject({
      events: 0,
    })
  })

  test('the --seo report: per province, wards, generated labels, sitemap files', async () => {
    const { report, sitemap } = await seoDryRun(db, seoAreaClassifier())
    expect(report.provinces).toEqual([
      expect.objectContaining({
        provinceId: 'ha-noi',
        venues: 1,
        indexable: 0,
        reasons: { generated_single_source: 1 },
      }),
      expect.objectContaining({
        provinceId: 'ho-chi-minh-city',
        venues: 3,
        indexable: 3,
        withWard: 3,
        wards: 1,
      }),
    ])
    expect(report.areas).toEqual({
      provinces: 2,
      wards: 1,
      indexableProvinces: 1,
      indexableWards: 1,
    })
    expect(report.slugs).toMatchObject({ venues: 4, generatedLabels: 1, history: 4 })
    expect(sitemap.files).toBe(1)
    expect(seoTable(report, sitemap)).toContain('areas: 1/2 provinces and 1/1 wards indexable')
  })

  test('outlines: a new classifier version places every venue once; the ward page carries the OSM notice', async () => {
    const hoanKiem = loadWards().units.find((u) => u.code === '00070')!
    const boundaries: WardBoundaries = {
      size: 1,
      md5: 'd'.repeat(32),
      touches: () => true,
      unitAt: (p) => (p.lat > 21 && p.lat < 21.1 ? hoanKiem : null),
    }
    const now = new Date(Date.now() + 120_000)
    // The loader form the runtime uses (outlines are read on first use).
    const refresh = seoPagesRefreshHandler({
      db,
      classifier: async () => seoAreaClassifier(undefined, { boundaries }),
    })
    expect(await refresh(ctx(now))).toMatchObject({ placed: 4, placementChanged: 1 })
    expect(await refresh(ctx(now))).toMatchObject({ placed: 0 })
    const { report } = await seoDryRun(db, seoAreaClassifier(undefined, { boundaries }))
    expect(report.wardBases).toEqual({ address: 3, boundary: 1, mapping: 0 })
    const page = await getAreaPage(db, {
      locale: 'vi',
      siteUrl: 'https://example.test',
      provinceId: 'ha-noi',
      wardSlug: 'hoan-kiem',
      page: 1,
    })
    expect(page?.boundaries).toEqual({
      venues: 1,
      notice: '\u00a9 OpenStreetMap contributors',
      license: 'ODbL-1.0',
      licenseUrl: 'https://www.openstreetmap.org/copyright',
    })
    const province = await getAreaPage(db, {
      locale: 'vi',
      siteUrl: 'https://example.test',
      provinceId: 'ho-chi-minh-city',
      wardSlug: 'ben-thanh',
      page: 1,
    })
    expect(province?.boundaries).toBeNull()
  })
})
