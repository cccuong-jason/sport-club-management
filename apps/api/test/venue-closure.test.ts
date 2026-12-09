import { beforeAll, describe, expect, test } from 'vitest'
import {
  Problem,
  VenueClosureDecisionList,
  type ObservationInput,
  type VenueCandidate,
} from '@scm/contract'
import { evaluateVenueClosures, ingestCandidate, recordRefStates, type Database } from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'
import { createApp } from '../src/app'
import { internalAuthFromTokens, MIN_TOKEN_LENGTH } from '../src/internal-auth'

/* The closure decision trail (ADR 0040) on PGlite: operator only, newest first, paged. */

const T0 = new Date('2026-12-10T00:00:00Z')
const DAY = 86_400_000
const OPERATOR = 'o'.repeat(MIN_TOKEN_LENGTH)
const SERVICE = 's'.repeat(MIN_TOKEN_LENGTH)
const internalAuth = internalAuthFromTokens([
  { token: OPERATOR, principal: { kind: 'operator', id: 'alice' } },
  { token: SERVICE, principal: { kind: 'service', id: 'ingest' } },
])
const MISSING = '01900000-0000-7000-8000-000000000000'
const seed = { kind: 'service' as const, id: 'seed' }
const AT = { lat: 10.75, lng: 106.68 }

let db: Database
let app: ReturnType<typeof createApp>
let venueId: string

const as = (token: string) => ({ headers: { authorization: `Bearer ${token}` } })
const path = (id: string, q = '') => `/internal/venues/${id}/closure-decisions${q}`

async function problem(res: Response, status: number, code: string) {
  expect(res.status).toBe(status)
  expect(res.headers.get('content-type')).toBe('application/problem+json')
  expect(Problem.parse(await res.json()).code).toBe(code)
}

function candidate(
  source: VenueCandidate['source'],
  ref: string,
  at: Date,
  fields: [ObservationInput['field'], unknown][],
): VenueCandidate {
  const meta = {
    source,
    sourceRef: ref,
    observedAt: at.toISOString(),
    fetchedAt: at.toISOString(),
    evidenceKey: null,
    extractor: null,
    extractorConfidence: 0.5,
  }
  return {
    source,
    sourceRef: ref,
    fetchedAt: at.toISOString(),
    observations: fields.map(([field, value]) => ({ field, value, ...meta })) as ObservationInput[],
  }
}

async function post(group: string, n: number, daysAgo: number) {
  const at = new Date(T0.getTime() - daysAgo * DAY)
  const c = candidate('facebook_page', `https://www.facebook.com/groups/${group}/posts/${n}`, at, [
    ['name', 'Lotus Pitch'],
    ['location', { ...AT, accuracyM: 30 }],
    ['status', 'closed'],
  ])
  await ingestCandidate(db, seed, c, { now: at })
  await recordRefStates(db, {
    runId: `0193a0a0-0000-7000-8000-00000000000${n}`,
    sourceId: 'fb_groups',
    areaId: 'ho-chi-minh',
    unitKey: null,
    frontierId: null,
    snapshotSha256: String(n).repeat(64).slice(0, 64),
    observedAt: at.toISOString(),
    candidates: [c],
  })
}

beforeAll(async () => {
  db = await createPgliteDatabase('pglite://memory')
  await migratePglite(db)
  app = createApp({ db, internalAuth, now: () => T0 })
  const first = new Date(T0.getTime() - 90 * DAY)
  const r = await ingestCandidate(
    db,
    seed,
    candidate('osm', 'way/1', first, [
      ['name', 'Lotus Pitch'],
      ['location', { ...AT, accuracyM: 20 }],
    ]),
    { now: first },
  )
  venueId = r.venueId!
  await post('111', 1, 5)
  await post('222', 2, 3)
  await evaluateVenueClosures(db, seed, { now: T0 })
}, 120_000)

describe('GET /internal/venues/{venueId}/closure-decisions', () => {
  test('the operator reads the trail: the flag and its two witnesses', async () => {
    const res = await app.request(path(venueId), as(OPERATOR))
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = VenueClosureDecisionList.parse(await res.json())
    expect(body.nextCursor).toBeNull()
    expect(body.items).toHaveLength(1)
    expect(body.items[0]).toMatchObject({
      venueId,
      outcome: 'possibly_closed',
      reason: 'closure_hints',
      witnessWeight: 2,
      contradiction: null,
    })
    expect(body.items[0]!.witnesses.map((w) => w.family)).toEqual([
      'facebook:group:111',
      'facebook:group:222',
    ])
  })

  test('paging: limit and cursor', async () => {
    const res = await app.request(path(venueId, '?limit=1'), as(OPERATOR))
    const body = VenueClosureDecisionList.parse(await res.json())
    expect(body.items).toHaveLength(1)
    const next = await app.request(path(venueId, `?cursor=${body.items[0]!.id}`), as(OPERATOR))
    expect(VenueClosureDecisionList.parse(await next.json()).items).toEqual([])
  })

  test('validation: a bad venue id, limit or cursor is 400', async () => {
    await problem(await app.request(path('nope'), as(OPERATOR)), 400, 'validation_failed')
    await problem(
      await app.request(path(venueId, '?limit=0'), as(OPERATOR)),
      400,
      'validation_failed',
    )
    await problem(
      await app.request(path(venueId, '?cursor=x'), as(OPERATOR)),
      400,
      'validation_failed',
    )
  })

  test('an unknown venue is 404', async () => {
    await problem(await app.request(path(MISSING), as(OPERATOR)), 404, 'not_found')
  })

  test('no token is 401; a service token is 403', async () => {
    await problem(await app.request(path(venueId)), 401, 'unauthenticated')
    await problem(await app.request(path(venueId), as(SERVICE)), 403, 'forbidden')
  })

  test('without a database it is a 500 problem', async () => {
    const bare = createApp({ db: null, internalAuth, now: () => T0 })
    await problem(await bare.request(path(venueId), as(OPERATOR)), 500, 'internal')
  })
})
