import { beforeAll, describe, expect, test } from 'vitest'
import {
  CoverageReport,
  CrawlChangeList,
  Problem,
  SocialTargetList,
  SocialTargetView,
} from '@scm/contract'
import {
  ingestCandidate,
  recordRefStates,
  refreshCoverage,
  sourceLabeler,
  syncSocialTargets,
  type Database,
} from '@scm/core'
import { createCrawlRun, syncCrawlSources, type CrawlSourceDefinition } from '@scm/core/crawler'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'
import { createApp } from '../src/app'
import { internalAuthFromTokens, MIN_TOKEN_LENGTH } from '../src/internal-auth'

/* Operator views of the crawler (ADR 0036) on PGlite: coverage, change events, social targets. */

const T0 = new Date('2026-12-08T01:00:00Z')
const OPERATOR = 'o'.repeat(MIN_TOKEN_LENGTH)
const SERVICE = 's'.repeat(MIN_TOKEN_LENGTH)
const internalAuth = internalAuthFromTokens([
  { token: OPERATOR, principal: { kind: 'operator', id: 'alice' } },
  { token: SERVICE, principal: { kind: 'service', id: 'ingest' } },
])

let db: Database
let app: ReturnType<typeof createApp>

const as = (token: string, method = 'GET') => ({
  method,
  headers: { authorization: `Bearer ${token}` },
})

async function problem(res: Response, status: number, code: string) {
  expect(res.status).toBe(status)
  expect(res.headers.get('content-type')).toBe('application/problem+json')
  expect(Problem.parse(await res.json()).code).toBe(code)
}

const def = (id: string, candidateSource: CrawlSourceDefinition['candidateSource']) =>
  ({
    id,
    adapter: 'stub',
    candidateSource,
    description: '',
    baseUrl: null,
    allowedPaths: [],
    rateLimitMs: 2000,
    robotsPolicy: 'respect',
    enabled: true,
    granularity: 'area',
    cellSizeKm: null,
    recrawlDays: 30,
    priority: 50,
    settings: {},
  }) satisfies CrawlSourceDefinition

const meta = (ref: string) => ({
  source: 'osm' as const,
  sourceRef: ref,
  observedAt: T0.toISOString(),
  fetchedAt: T0.toISOString(),
  evidenceKey: null,
  extractor: 'test',
  extractorConfidence: 0.9,
})

beforeAll(async () => {
  db = await createPgliteDatabase('pglite://memory')
  await migratePglite(db)
  app = createApp({ db, internalAuth, now: () => T0 })
  await syncCrawlSources(db, [
    def('osm', 'osm'),
    def('facebook_page', 'facebook_page'),
    def('tiktok', 'tiktok'),
  ])
  await syncSocialTargets(db, [
    {
      id: 'grp-q7',
      platform: 'facebook',
      kind: 'fb_group',
      ref: '123456789',
      areaId: 'hcmc-district-7',
      revisitHours: null,
      enabled: true,
    },
  ])
  await ingestCandidate(
    db,
    { kind: 'service', id: 'test' },
    {
      source: 'osm',
      sourceRef: 'node/1',
      fetchedAt: T0.toISOString(),
      observations: [
        { ...meta('node/1'), field: 'name', value: 'Pitch One' },
        { ...meta('node/1'), field: 'location', value: { lat: 21, lng: 105.8, accuracyM: 10 } },
      ],
    },
    { now: T0 },
  )
  await refreshCoverage(db, {
    classifier: {
      provinceOf: ({ location }) => (location ? { provinceId: 'ha-noi', basis: 'location' } : null),
      labelOf: sourceLabeler(),
    },
    now: T0,
  })
  const run = await createCrawlRun(db, {
    areaId: 'ha-noi',
    source: 'osm',
    sourceId: 'osm',
    trigger: 'cli',
    dryRun: true,
    maxPages: 1,
    maxLlmTokens: 0,
    deadlineAt: new Date(T0.getTime() + 3_600_000),
  })
  for (const [i, status] of (['open', 'closed', 'open'] as const).entries()) {
    await recordRefStates(db, {
      runId: run.id,
      sourceId: 'osm',
      areaId: 'ha-noi',
      unitKey: null,
      frontierId: null,
      snapshotSha256: String(i).repeat(64),
      observedAt: new Date(T0.getTime() + i * 60_000).toISOString(),
      candidates: [
        {
          source: 'osm',
          sourceRef: 'node/1',
          fetchedAt: T0.toISOString(),
          observations: [{ ...meta('node/1'), field: 'status', value: status }],
        },
      ],
    })
  }
}, 180_000)

describe('auth on every route', () => {
  test.each([
    ['GET', '/internal/crawl/coverage'],
    ['GET', '/internal/crawl/changes'],
    ['GET', '/internal/social/targets'],
    ['POST', '/internal/social/targets/grp-q7/enable'],
    ['POST', '/internal/social/targets/grp-q7/disable'],
  ])('%s %s: 401 without a token, 403 for a service', async (method, path) => {
    await problem(await app.request(path, { method }), 401, 'unauthenticated')
    await problem(await app.request(path, as(SERVICE, method)), 403, 'forbidden')
  })
})

describe('coverage', () => {
  test('nationwide and one province; not cached', async () => {
    const res = await app.request('/internal/crawl/coverage', as(OPERATOR))
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = CoverageReport.parse(await res.json())
    expect(body).toMatchObject({ asOf: T0.toISOString(), provinceId: null })
    expect(body.totals).toMatchObject({ venues: 1, withLocation: 1, locationPrecise: 1 })
    expect(body.sources.map((s) => s.sourceLabel)).toEqual(['osm'])
    expect(body.provinces.map((p) => p.provinceId)).toEqual(['ha-noi'])

    const one = CoverageReport.parse(
      await (await app.request('/internal/crawl/coverage?province=ha-noi', as(OPERATOR))).json(),
    )
    expect(one).toMatchObject({ provinceId: 'ha-noi', provinces: [], totals: { venues: 1 } })
  })

  test('a malformed province is a validation error', async () => {
    await problem(
      await app.request('/internal/crawl/coverage?province=Ha%20Noi', as(OPERATOR)),
      400,
      'validation_failed',
    )
  })
})

describe('change events', () => {
  test('newest first, filtered, paged by cursor', async () => {
    const res = await app.request('/internal/crawl/changes?limit=1', as(OPERATOR))
    expect(res.status).toBe(200)
    const first = CrawlChangeList.parse(await res.json())
    expect(first.items.map((i) => i.kind)).toEqual(['opening_hint'])
    expect(first.next).toBe(first.items[0]!.id)
    const second = CrawlChangeList.parse(
      await (
        await app.request(`/internal/crawl/changes?limit=1&cursor=${first.next}`, as(OPERATOR))
      ).json(),
    )
    expect(second.items.map((i) => i.kind)).toEqual(['closure_hint'])
    expect(second.items[0]).toMatchObject({ before: 'open', after: 'closed', sourceId: 'osm' })
    const hints = CrawlChangeList.parse(
      await (
        await app.request('/internal/crawl/changes?kind=closure_hint&source=osm', as(OPERATOR))
      ).json(),
    )
    expect(hints.items).toHaveLength(1)
    expect(hints.next).toBeNull()
  })

  test.each(['limit=0', 'limit=201', 'kind=renamed', 'cursor=nope', 'source=Bad'])(
    '?%s is a validation error',
    async (q) => {
      await problem(
        await app.request(`/internal/crawl/changes?${q}`, as(OPERATOR)),
        400,
        'validation_failed',
      )
    },
  )
})

describe('social targets', () => {
  test('list, switch off and on', async () => {
    const list = SocialTargetList.parse(
      await (await app.request('/internal/social/targets', as(OPERATOR))).json(),
    )
    expect(list.items).toEqual([
      expect.objectContaining({ id: 'grp-q7', enabled: true, sourceEnabled: true }),
    ])
    const off = await app.request('/internal/social/targets/grp-q7/disable', as(OPERATOR, 'POST'))
    expect(off.status).toBe(200)
    expect(SocialTargetView.parse(await off.json())).toMatchObject({ enabled: false })
    const on = await app.request('/internal/social/targets/grp-q7/enable', as(OPERATOR, 'POST'))
    expect(SocialTargetView.parse(await on.json())).toMatchObject({ enabled: true })
  })

  test('unknown target: 404; malformed id: 400', async () => {
    await problem(
      await app.request('/internal/social/targets/nope/enable', as(OPERATOR, 'POST')),
      404,
      'not_found',
    )
    await problem(
      await app.request('/internal/social/targets/Bad_Id/disable', as(OPERATOR, 'POST')),
      400,
      'validation_failed',
    )
  })
})

describe('without a database', () => {
  test('every route answers 500 internal', async () => {
    const bare = createApp({ db: null, internalAuth, now: () => T0 })
    await problem(await bare.request('/internal/crawl/coverage', as(OPERATOR)), 500, 'internal')
  })
})
