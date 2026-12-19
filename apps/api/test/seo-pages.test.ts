/**
 * Public SEO page routes (ADR 0043): venue page (200, 304 with ETag, 301 for former and
 * merged slugs, 404, 400), province and ward pages (pagination, unknown ward, bad province),
 * cache headers, rate limit (429 rate_limited) and the OpenAPI listing.
 */
import { AreaPage, Problem, VenuePage, VenuePageRedirect, type VenueCandidate } from '@scm/contract'
import {
  ingestCandidate,
  listVenueMatches,
  mergeVenueMatch,
  refreshSeoPages,
  runVenueDedupe,
  type AreaClassifier,
  type Database,
  type VenueActor,
} from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'
import { beforeAll, describe, expect, test } from 'vitest'
import { createApp } from '../src/app'
import { fixedWindowLimiter } from '../src/rate-limit'
import { PAGE_CACHE, REDIRECT_CACHE } from '../src/seo-pages'

// The real time, not a fixed date: the database stamps the slug history with its own clock
// (now(), trigger venues_slug_history), and the rename cooldown compares that stamp with the
// clock these tests pass in. A fixed date drifts away from now() and the cooldown tests expire.
const NOW = new Date()
const SITE = 'https://pages.example'
const service: VenueActor = { kind: 'service', id: 'api-seo-test' }

let db: Database
let app: ReturnType<typeof createApp>

function osm(
  ref: string,
  name: string,
  lat: number,
  lng: number,
  extra: VenueCandidate['observations'] = [],
): VenueCandidate {
  const when = NOW.toISOString()
  const meta = {
    source: 'osm' as const,
    sourceRef: ref,
    observedAt: when,
    fetchedAt: when,
    evidenceKey: null,
    extractor: 'test',
    extractorConfidence: 0.9,
  }
  return {
    source: 'osm',
    sourceRef: ref,
    fetchedAt: when,
    observations: [
      { ...meta, field: 'name', value: name },
      { ...meta, field: 'location', value: { lat, lng, accuracyM: 10 } },
      ...extra.map((o) => ({ ...meta, ...o })),
    ] as VenueCandidate['observations'],
  }
}

const classifier: AreaClassifier = {
  placeOf: ({ address }) => ({
    provinceId: 'da-nang',
    basis: 'address',
    ward: address?.match(/ward:([^,]+)/)?.[1]?.trim() ?? null,
  }),
}

const ids: Record<string, string> = {}
let goneSlug = ''

beforeAll(async () => {
  db = await createPgliteDatabase('pglite://memory')
  await migratePglite(db)
  for (let i = 0; i < 4; i++) {
    const r = await ingestCandidate(
      db,
      service,
      osm(`way/${i}`, `Han Pitch ${i}`, 16.05 + i * 0.003, 108.2, [
        { field: 'address', value: `${i} Bach Dang, ward:Hai Chau, Da Nang` },
      ] as VenueCandidate['observations']),
      { now: NOW },
    )
    ids[r.slug!] = r.venueId!
  }
  // A name-only listing near the first pitch: a review pair, merged into the pitch.
  const gone = await ingestCandidate(
    db,
    service,
    {
      ...osm('https://d.example/hp0', 'Han Pitch 0 Arena', 0, 0),
      source: 'directory_site',
      observations: osm('https://d.example/hp0', 'Han Pitch 0 Arena', 0, 0)
        .observations.filter((o) => o.field === 'name')
        .map((o) => ({ ...o, source: 'directory_site' as const })),
    },
    { now: NOW },
  )
  goneSlug = gone.slug!
  await runVenueDedupe(db, service, { now: NOW })
  const pairs = await listVenueMatches(db, service, { status: 'open', band: 'review', limit: 50 })
  const pair = pairs.items.find((p) => [p.venueA.venueId, p.venueB.venueId].includes(gone.venueId!))
  if (!pair) throw new Error('expected a review pair for the name-only listing')
  await mergeVenueMatch(db, service, pair.id, { intoVenueId: ids['han-pitch-0']! }, { now: NOW })
  await refreshSeoPages(db, { classifier, now: NOW })
  app = createApp({ db, now: () => NOW, siteUrl: SITE })
}, 180_000)

async function problem(res: Response, status: number, code: string) {
  expect(res.status).toBe(status)
  expect(res.headers.get('content-type')).toBe('application/problem+json')
  expect(Problem.parse(await res.json()).code).toBe(code)
}

describe('GET /pages/venues/{slug}', () => {
  test('200 with the page, public cache headers and a weak ETag; 304 on If-None-Match', async () => {
    const res = await app.request('/pages/venues/han-pitch-1?locale=en')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe(PAGE_CACHE)
    const etag = res.headers.get('etag')
    expect(etag).toMatch(/^W\/"/)
    const page = VenuePage.parse(await res.json())
    expect(page.seo.canonical).toBe(`${SITE}/en/venues/han-pitch-1`)
    expect(page.breadcrumbs.map((b) => b.slug)).toEqual(['da-nang', 'hai-chau'])
    expect(res.headers.get('ratelimit-limit')).toBe('120')

    const again = await app.request('/pages/venues/han-pitch-1?locale=en', {
      headers: { 'if-none-match': etag! },
    })
    expect(again.status).toBe(304)
    expect(await again.text()).toBe('')
    const other = await app.request('/pages/venues/han-pitch-1?locale=vi', {
      headers: { 'if-none-match': etag! },
    })
    expect(other.status).toBe(200)
  })

  test('301 to the survivor for a merged venue, with Location and the canonical slug', async () => {
    const res = await app.request(`/pages/venues/${goneSlug}`, { redirect: 'manual' })
    expect(res.status).toBe(301)
    expect(res.headers.get('location')).toBe('/vi/venues/han-pitch-0')
    expect(res.headers.get('cache-control')).toBe(REDIRECT_CACHE)
    expect(VenuePageRedirect.parse(await res.json())).toEqual({
      slug: 'han-pitch-0',
      reason: 'merged',
      path: '/vi/venues/han-pitch-0',
    })
  })

  test('301 for a former slug after a rename (past the cooldown)', async () => {
    const later = new Date(NOW.getTime() + 9 * 86_400_000)
    const renamed = osm('way/3', 'Han Field Three', 16.059, 108.2)
    const at = later.toISOString()
    renamed.fetchedAt = at
    renamed.observations = renamed.observations.map((o) => ({
      ...o,
      observedAt: at,
      fetchedAt: at,
    }))
    await ingestCandidate(db, service, renamed, { now: later })
    const res = await app.request('/pages/venues/han-pitch-3?locale=en')
    expect(res.status).toBe(301)
    expect(res.headers.get('location')).toBe('/en/venues/han-field-three')
    expect(VenuePageRedirect.parse(await res.json()).reason).toBe('renamed')
  })

  test('404 not_found for an unknown slug; 400 for a malformed slug or locale', async () => {
    await problem(await app.request('/pages/venues/no-such-pitch'), 404, 'not_found')
    await problem(await app.request('/pages/venues/Bad_Slug'), 400, 'validation_failed')
    await problem(
      await app.request('/pages/venues/han-pitch-1?locale=fr'),
      400,
      'validation_failed',
    )
  })
})

describe('GET /pages/areas/{province}[/{ward}]', () => {
  test('province page: counts, robots, canonical, ETag', async () => {
    const res = await app.request('/pages/areas/da-nang')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe(PAGE_CACHE)
    const page = AreaPage.parse(await res.json())
    expect(page.area).toMatchObject({ kind: 'province', provinceId: 'da-nang', slug: 'da-nang' })
    expect(page.counts.venues).toBe(4)
    expect(page.seo.robots.content).toBe('index,follow')
    expect(page.seo.canonical).toBe(`${SITE}/vi/pitches/da-nang`)
  })

  test('ward page with pagination; past the end is 404', async () => {
    const res = await app.request('/pages/areas/da-nang/hai-chau?locale=en&page=1')
    const page = AreaPage.parse(await res.json())
    expect(page.area).toMatchObject({ kind: 'ward', slug: 'hai-chau', wardName: 'Hai Chau' })
    expect(page.venues.totalItems).toBe(4)
    await problem(await app.request('/pages/areas/da-nang/hai-chau?page=2'), 404, 'not_found')
  })

  test('an empty province answers (noindex); an unknown ward is 404; a bad province is 400', async () => {
    const res = await app.request('/pages/areas/ca-mau')
    const page = AreaPage.parse(await res.json())
    expect(page.seo.robots).toMatchObject({ index: false, reasons: ['too_few_venues'] })
    await problem(await app.request('/pages/areas/da-nang/nowhere'), 404, 'not_found')
    await problem(await app.request('/pages/areas/atlantis'), 400, 'validation_failed')
    await problem(
      await app.request('/pages/areas/da-nang/hai-chau?page=0'),
      400,
      'validation_failed',
    )
  })
})

describe('limits and listing', () => {
  test('429 rate_limited past the per-address budget', async () => {
    const limited = createApp({
      db,
      now: () => NOW,
      siteUrl: SITE,
      seoPageLimiter: fixedWindowLimiter({ limit: 2, windowMs: 60_000 }),
    })
    const headers = { 'x-forwarded-for': '203.0.113.9' }
    expect((await limited.request('/pages/areas/da-nang', { headers })).status).toBe(200)
    expect((await limited.request('/pages/areas/da-nang', { headers })).status).toBe(200)
    const res = await limited.request('/pages/areas/da-nang', { headers })
    await problem(res, 429, 'rate_limited')
    expect(res.headers.get('retry-after')).not.toBeNull()
  })

  test('500 internal without a database', async () => {
    const bare = createApp({ now: () => NOW })
    await problem(await bare.request('/pages/venues/han-pitch-1'), 500, 'internal')
  })

  test('the routes are in the OpenAPI document', async () => {
    const doc = (await (await app.request('/openapi.json')).json()) as {
      paths: Record<string, unknown>
    }
    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining([
        '/pages/venues/{slug}',
        '/pages/areas/{province}',
        '/pages/areas/{province}/{ward}',
      ]),
    )
  })
})
