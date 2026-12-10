import { beforeAll, describe, expect, test } from 'vitest'
import {
  JudgeBudget,
  JudgeRunList,
  PriorProposalList,
  PriorProposalView,
  Problem,
  SourceAccuracyList,
  VenueVerdicts,
  VerdictDistribution,
} from '@scm/contract'
import {
  createConfigReader,
  DEFAULT_VENUE_TRUTH_TUNABLES,
  ingestCandidate,
  priorOf,
  publishConfig,
  DEFAULT_VENUE_TRUTH_CONFIG,
  recordPriorProposals,
  recordVenueObservations,
  refreshSourceAccuracy,
  runLlmJudge,
  withVenueWriter,
  type Database,
} from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'
import { createApp } from '../src/app'
import { internalAuthFromTokens, MIN_TOKEN_LENGTH } from '../src/internal-auth'

/* Crawl-only verification (ADR 0045), operator routes on PGlite. */

const T0 = new Date('2026-12-10T05:00:00Z')
const OPERATOR = 'o'.repeat(MIN_TOKEN_LENGTH)
const SERVICE = 's'.repeat(MIN_TOKEN_LENGTH)
const internalAuth = internalAuthFromTokens([
  { token: OPERATOR, principal: { kind: 'operator', id: 'alice' } },
  { token: SERVICE, principal: { kind: 'service', id: 'ingest' } },
])
const actor = { kind: 'service' as const, id: 'test' }
const UNKNOWN = '01890000-0000-7000-8000-00000000abcd'

let db: Database
let app: ReturnType<typeof createApp>
let venueId: string
let proposalIds: string[] = []

const as = (token: string, method = 'GET', body?: unknown) => ({
  method,
  headers: {
    authorization: `Bearer ${token}`,
    ...(body === undefined ? {} : { 'content-type': 'application/json' }),
  },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})

async function problem(res: Response, status: number, code: string) {
  expect(res.status).toBe(status)
  expect(res.headers.get('content-type')).toBe('application/problem+json')
  expect(Problem.parse(await res.json()).code).toBe(code)
}

const meta = (source: 'osm' | 'directory_site', ref: string) => ({
  source,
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
  app = createApp({
    db,
    internalAuth,
    now: () => T0,
    // No cache: a published venue_truth version applies to the next decision (ADR 0044).
    config: createConfigReader(db, { ttlMs: 0 }),
  })
  const r = await ingestCandidate(
    db,
    actor,
    {
      source: 'osm',
      sourceRef: 'way/1',
      fetchedAt: T0.toISOString(),
      observations: [
        { ...meta('osm', 'way/1'), field: 'name', value: 'Pitch One' },
        {
          ...meta('osm', 'way/1'),
          field: 'location',
          value: { lat: 21, lng: 105.8, accuracyM: 10 },
        },
        { ...meta('osm', 'way/1'), field: 'phone', value: '+84901234567' },
      ],
    },
    { now: T0 },
  )
  venueId = r.venueId!
  await recordVenueObservations(
    db,
    actor,
    venueId,
    [
      { ...meta('directory_site', 'https://dir.example.vn/1'), field: 'name', value: 'Pitch One' },
      {
        ...meta('directory_site', 'https://dir.example.vn/1'),
        field: 'phone',
        value: '+84907654321',
      },
    ],
    { now: T0 },
  )
  await runLlmJudge(
    db,
    actor,
    { model: null, snapshots: { text: async () => null } },
    { now: () => T0 },
  )
  await refreshSourceAccuracy(db, actor, { now: T0 })
  const current = priorOf(DEFAULT_VENUE_TRUTH_CONFIG, 'directory_site', 'phone')
  await withVenueWriter(db, actor, (tx) =>
    recordPriorProposals(
      tx,
      [
        {
          sourceKind: 'directory_site',
          field: 'phone',
          currentPrior: current,
          proposedPrior: current - 0.05,
          precision: 0.5,
          samples: 40,
        },
        {
          sourceKind: 'osm',
          field: 'phone',
          currentPrior: priorOf(DEFAULT_VENUE_TRUTH_CONFIG, 'osm', 'phone'),
          proposedPrior: 0.5,
          precision: 0.5,
          samples: 40,
        },
      ],
      { periodStart: '2026-12-07', methodVersion: 'loo-v1', now: T0 },
    ),
  )
}, 120_000)

describe('auth', () => {
  test.each([
    ['GET', `/internal/crawl/verification/venues/${UNKNOWN}`],
    ['GET', '/internal/crawl/verification/distribution'],
    ['GET', '/internal/crawl/verification/judge/runs'],
    ['GET', '/internal/crawl/verification/judge/budget'],
    ['GET', '/internal/crawl/verification/accuracy'],
    ['GET', '/internal/crawl/verification/prior-proposals'],
    ['POST', `/internal/crawl/verification/prior-proposals/${UNKNOWN}/approve`],
    ['POST', `/internal/crawl/verification/prior-proposals/${UNKNOWN}/reject`],
  ])('%s %s: 401 without a token, 403 for a service token', async (method, path) => {
    await problem(await app.request(path, { method }), 401, 'unauthenticated')
    await problem(await app.request(path, as(SERVICE, method)), 403, 'forbidden')
  })
})

describe('verdicts', () => {
  test('a venue: per-field verdicts, no judgements yet', async () => {
    const res = await app.request(`/internal/crawl/verification/venues/${venueId}`, as(OPERATOR))
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = VenueVerdicts.parse(await res.json())
    expect(body.venueId).toBe(venueId)
    const by = Object.fromEntries(body.verdicts.map((v) => [v.field, v]))
    expect(by.name).toMatchObject({ verdict: 'corroborated', families: 2 })
    expect(by.phone).toMatchObject({ verdict: 'conflicting' })
    expect(body.judgements).toEqual([])
  })

  test('400 for a malformed id, 404 venue_not_found for an unknown one', async () => {
    await problem(
      await app.request('/internal/crawl/verification/venues/nope', as(OPERATOR)),
      400,
      'validation_failed',
    )
    await problem(
      await app.request(`/internal/crawl/verification/venues/${UNKNOWN}`, as(OPERATOR)),
      404,
      'venue_not_found',
    )
  })

  test('the distribution', async () => {
    const res = await app.request('/internal/crawl/verification/distribution', as(OPERATOR))
    const body = VerdictDistribution.parse(await res.json())
    expect(body.items).toContainEqual({
      field: 'phone',
      verdict: 'conflicting',
      facts: 1,
      venues: 1,
    })
  })
})

describe('judge', () => {
  test('runs: the not_configured run, paged; bad query is 400', async () => {
    const res = await app.request('/internal/crawl/verification/judge/runs?limit=1', as(OPERATOR))
    const body = JudgeRunList.parse(await res.json())
    expect(body.items[0]).toMatchObject({
      status: 'not_configured',
      errorCode: 'llm_not_configured',
      provider: 'none',
    })
    expect(body.nextCursor).toBeNull()
    await problem(
      await app.request('/internal/crawl/verification/judge/runs?limit=0', as(OPERATOR)),
      400,
      'validation_failed',
    )
    await problem(
      await app.request('/internal/crawl/verification/judge/runs?cursor=x', as(OPERATOR)),
      400,
      'validation_failed',
    )
  })

  test('budget of the local day', async () => {
    const res = await app.request('/internal/crawl/verification/judge/budget', as(OPERATOR))
    const body = JudgeBudget.parse(await res.json())
    expect(body).toMatchObject({
      day: '2026-12-10',
      timezone: 'Asia/Ho_Chi_Minh',
      tokensUsed: 0,
      calls: 0,
      exhausted: false,
    })
  })
})

describe('accuracy and priors', () => {
  test('accuracy points; bad filters are 400', async () => {
    const res = await app.request(
      '/internal/crawl/verification/accuracy?level=kind&field=phone',
      as(OPERATOR),
    )
    SourceAccuracyList.parse(await res.json())
    await problem(
      await app.request('/internal/crawl/verification/accuracy?level=host', as(OPERATOR)),
      400,
      'validation_failed',
    )
    await problem(
      await app.request('/internal/crawl/verification/accuracy?from=yesterday', as(OPERATOR)),
      400,
      'validation_failed',
    )
  })

  test('pending proposals; approve applies, a second decision is 409, reject with a note', async () => {
    const res = await app.request(
      '/internal/crawl/verification/prior-proposals?status=pending',
      as(OPERATOR),
    )
    const body = PriorProposalList.parse(await res.json())
    expect(body.items).toHaveLength(2)
    proposalIds = body.items.map((p) => p.id)
    const [first, second] = proposalIds as [string, string]

    const ok = await app.request(
      `/internal/crawl/verification/prior-proposals/${first}/approve`,
      as(OPERATOR, 'POST', {}),
    )
    expect(ok.status).toBe(200)
    expect(PriorProposalView.parse(await ok.json())).toMatchObject({
      status: 'approved',
      decidedBy: 'operator:alice',
    })
    await problem(
      await app.request(
        `/internal/crawl/verification/prior-proposals/${first}/reject`,
        as(OPERATOR, 'POST'),
      ),
      409,
      'proposal_not_pending',
    )

    const no = await app.request(
      `/internal/crawl/verification/prior-proposals/${second}/reject`,
      as(OPERATOR, 'POST', { note: 'too few samples' }),
    )
    expect(PriorProposalView.parse(await no.json())).toMatchObject({
      status: 'rejected',
      note: 'too few samples',
    })
  })

  test('approval compares with the priors in force in the config store (ADR 0044)', async () => {
    const current = priorOf(DEFAULT_VENUE_TRUTH_CONFIG, 'web_page', 'price')
    const [id] = await withVenueWriter(db, actor, (tx) =>
      recordPriorProposals(
        tx,
        [
          {
            sourceKind: 'web_page',
            field: 'price',
            currentPrior: current,
            proposedPrior: current - 0.05,
            precision: 0.5,
            samples: 40,
          },
        ],
        { periodStart: '2026-12-07', methodVersion: 'loo-v1', now: T0 },
      ),
    )
    // An operator moved the web_page prior in the store since the job proposed this step.
    await publishConfig(db, { kind: 'cli', name: 'test', role: 'admin' }, 'venue_truth', {
      document: {
        ...DEFAULT_VENUE_TRUTH_TUNABLES,
        sourcePriors: { ...DEFAULT_VENUE_TRUTH_TUNABLES.sourcePriors, web_page: current + 0.1 },
      },
      baseVersion: 0,
    })
    await problem(
      await app.request(
        `/internal/crawl/verification/prior-proposals/${id}/approve`,
        as(OPERATOR, 'POST', {}),
      ),
      409,
      'proposal_outdated',
    )
  })

  test('404 proposal_not_found, 400 for a malformed id or note', async () => {
    await problem(
      await app.request(
        `/internal/crawl/verification/prior-proposals/${UNKNOWN}/approve`,
        as(OPERATOR, 'POST'),
      ),
      404,
      'proposal_not_found',
    )
    await problem(
      await app.request(
        '/internal/crawl/verification/prior-proposals/x/approve',
        as(OPERATOR, 'POST'),
      ),
      400,
      'validation_failed',
    )
    await problem(
      await app.request(
        `/internal/crawl/verification/prior-proposals/${UNKNOWN}/approve`,
        as(OPERATOR, 'POST', { note: 'x'.repeat(501) }),
      ),
      400,
      'validation_failed',
    )
    await problem(
      await app.request('/internal/crawl/verification/prior-proposals?status=done', as(OPERATOR)),
      400,
      'validation_failed',
    )
  })
})
