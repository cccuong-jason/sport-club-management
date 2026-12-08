import { beforeAll, describe, expect, test } from 'vitest'
import {
  Problem,
  VenueMatchDecision,
  VenueMatchPairList,
  VenueSplitResult,
  type ObservationInput,
  type VenueCandidate,
} from '@scm/contract'
import { ingestCandidate, runVenueDedupe, type Database } from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'
import { createApp } from '../src/app'
import { internalAuthFromTokens, MIN_TOKEN_LENGTH } from '../src/internal-auth'

/* The venue match review queue (ADR 0037) on PGlite: list, merge, keep separate, split. */

const T0 = new Date('2026-12-09T00:00:00Z')
const OPERATOR = 'o'.repeat(MIN_TOKEN_LENGTH)
const SERVICE = 's'.repeat(MIN_TOKEN_LENGTH)
const internalAuth = internalAuthFromTokens([
  { token: OPERATOR, principal: { kind: 'operator', id: 'alice' } },
  { token: SERVICE, principal: { kind: 'service', id: 'ingest' } },
])
const MISSING = '01900000-0000-7000-8000-000000000000'

let db: Database
let app: ReturnType<typeof createApp>

const as = (token: string, method = 'GET', body?: unknown) => ({
  method,
  headers: {
    authorization: `Bearer ${token}`,
    ...(body === undefined ? {} : { 'content-type': 'application/json' }),
  },
  ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
})

async function problem(res: Response, status: number, code: string) {
  expect(res.status).toBe(status)
  expect(res.headers.get('content-type')).toBe('application/problem+json')
  expect(Problem.parse(await res.json()).code).toBe(code)
}

function candidate(
  source: VenueCandidate['source'],
  ref: string,
  fields: [ObservationInput['field'], unknown][],
): VenueCandidate {
  const at = '2026-12-01T00:00:00Z'
  const meta = {
    source,
    sourceRef: ref,
    observedAt: at,
    fetchedAt: at,
    evidenceKey: null,
    extractor: null,
    extractorConfidence: null,
  }
  return {
    source,
    sourceRef: ref,
    fetchedAt: at,
    observations: fields.map(([field, value]) => ({ field, value, ...meta })) as ObservationInput[],
  }
}

const seed = { kind: 'service' as const, id: 'seed' }
let pairs: VenueMatchPairList['items']

beforeAll(async () => {
  db = await createPgliteDatabase('pglite://memory')
  await migratePglite(db)
  app = createApp({ db, internalAuth, now: () => T0 })
  // Three name-only listings far from each other's evidence: each pair is a review case.
  const pin = (m: number) => ({ lat: 10.75 + m / 111_195, lng: 106.68, accuracyM: 10 })
  await ingestCandidate(
    db,
    seed,
    candidate('osm', 'node/1', [
      ['name', 'San bong Hoang Long'],
      ['location', pin(0)],
    ]),
    { now: T0 },
  )
  await ingestCandidate(
    db,
    seed,
    candidate('directory_site', 'https://d.example/hl', [['name', 'Hoang Long Arena']]),
    { now: T0 },
  )
  await ingestCandidate(
    db,
    seed,
    candidate('osm', 'node/2', [
      ['name', 'San co Phuong Nam'],
      ['location', pin(9000)],
    ]),
    { now: T0 },
  )
  await ingestCandidate(
    db,
    seed,
    candidate('web_page', 'https://pn.example/', [['name', 'Phuong Nam Sports']]),
    { now: T0 },
  )
  await runVenueDedupe(db, seed, { now: T0 })
  const res = await app.request('/internal/venue-matches', as(OPERATOR))
  pairs = VenueMatchPairList.parse(await res.json()).items
}, 60_000)

describe('venue match review queue', () => {
  test('lists open review pairs, not cached, with the score explained', async () => {
    expect(pairs.length).toBeGreaterThanOrEqual(2)
    const res = await app.request(
      '/internal/venue-matches?limit=1&band=review&status=open',
      as(OPERATOR),
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const page = VenueMatchPairList.parse(await res.json())
    expect(page.items).toHaveLength(1)
    expect(page.nextCursor).not.toBeNull()
    expect(page.items[0]).toMatchObject({ band: 'review', status: 'open', matcherVersion: 'er-v1' })
    expect(page.items[0]!.contributions.bias).toBe(-4)
  })

  test('auth: no token 401, service token 403', async () => {
    await problem(await app.request('/internal/venue-matches'), 401, 'unauthenticated')
    await problem(await app.request('/internal/venue-matches', as(SERVICE)), 403, 'forbidden')
    await problem(
      await app.request(`/internal/venue-matches/${pairs[0]!.id}/merge`, as(SERVICE, 'POST', {})),
      403,
      'forbidden',
    )
  })

  test('validation: bad query, bad cursor, bad ids and bad bodies are 400', async () => {
    await problem(
      await app.request('/internal/venue-matches?limit=0', as(OPERATOR)),
      400,
      'validation_failed',
    )
    await problem(
      await app.request('/internal/venue-matches?cursor=nope', as(OPERATOR)),
      400,
      'validation_failed',
    )
    await problem(
      await app.request('/internal/venue-matches/x/merge', as(OPERATOR, 'POST', {})),
      400,
      'validation_failed',
    )
    await problem(
      await app.request(
        `/internal/venue-matches/${pairs[0]!.id}/merge`,
        as(OPERATOR, 'POST', '{nope'),
      ),
      400,
      'bad_request',
    )
    await problem(
      await app.request(
        `/internal/venue-matches/${pairs[0]!.id}/keep-separate`,
        as(OPERATOR, 'POST', { note: 'x'.repeat(501) }),
      ),
      400,
      'validation_failed',
    )
  })

  test('merge with a survivor outside the pair is refused with its code', async () => {
    const p = pairs[0]!
    const other = pairs.find(
      (q) => q.venueA.venueId !== p.venueA.venueId && q.venueA.venueId !== p.venueB.venueId,
    )!
    await problem(
      await app.request(
        `/internal/venue-matches/${p.id}/merge`,
        as(OPERATOR, 'POST', { intoVenueId: other.venueA.venueId }),
      ),
      400,
      'venue_match_invalid_survivor',
    )
  })

  test('merge; deciding again is 409 venue_match_decided; unknown pairs 404', async () => {
    const p = pairs.find((q) => q.venueA.slug.includes('hoang') || q.venueB.slug.includes('hoang'))!
    const res = await app.request(
      `/internal/venue-matches/${p.id}/merge`,
      as(OPERATOR, 'POST', { note: 'same pitch' }),
    )
    expect(res.status).toBe(200)
    const d = VenueMatchDecision.parse(await res.json())
    expect(d.pair).toMatchObject({ status: 'merged', decidedBy: 'operator:alice' })
    expect(d.event).toMatchObject({ kind: 'merge', reason: 'operator' })
    await problem(
      await app.request(`/internal/venue-matches/${p.id}/keep-separate`, as(OPERATOR, 'POST')),
      409,
      'venue_match_decided',
    )
    await problem(
      await app.request(`/internal/venue-matches/${MISSING}/merge`, as(OPERATOR, 'POST')),
      404,
      'not_found',
    )
  })

  test('keep separate without a body', async () => {
    const p = pairs.find(
      (q) => q.venueA.slug.includes('phuong') || q.venueB.slug.includes('phuong'),
    )!
    const res = await app.request(
      `/internal/venue-matches/${p.id}/keep-separate`,
      as(OPERATOR, 'POST'),
    )
    expect(res.status).toBe(200)
    expect(VenueMatchDecision.parse(await res.json())).toMatchObject({
      pair: { status: 'kept_separate' },
      event: null,
    })
  })

  test('merged pairs are listed by status; unknown merge events 404, bad ids 400', async () => {
    const p = pairs.find((q) => q.venueA.slug.includes('hoang') || q.venueB.slug.includes('hoang'))!
    const list = VenueMatchPairList.parse(
      await (
        await app.request('/internal/venue-matches?status=merged&band=review', as(OPERATOR))
      ).json(),
    )
    expect(list.items.map((i) => i.id)).toContain(p.id)
    await problem(
      await app.request(`/internal/venue-merges/${MISSING}/split`, as(OPERATOR, 'POST')),
      404,
      'venue_merge_not_found',
    )
    await problem(
      await app.request('/internal/venue-merges/x/split', as(OPERATOR, 'POST')),
      400,
      'validation_failed',
    )
  })
})

describe('split round trip', () => {
  test('merge then split answers with the split event and the pair kept separate', async () => {
    await ingestCandidate(
      db,
      seed,
      candidate('osm', 'node/7', [
        ['name', 'San bong Bao Ngoc'],
        ['location', { lat: 10.9, lng: 106.68, accuracyM: 10 }],
      ]),
      { now: T0 },
    )
    await ingestCandidate(
      db,
      seed,
      candidate('web_page', 'https://bn.example/', [['name', 'Bao Ngoc Sports']]),
      { now: T0 },
    )
    await runVenueDedupe(db, seed, { now: T0 })
    const list = VenueMatchPairList.parse(
      await (await app.request('/internal/venue-matches', as(OPERATOR))).json(),
    )
    const p = list.items.find(
      (q) => q.venueA.slug.includes('bao') || q.venueB.slug.includes('bao'),
    )!
    const d = VenueMatchDecision.parse(
      await (
        await app.request(`/internal/venue-matches/${p.id}/merge`, as(OPERATOR, 'POST'))
      ).json(),
    )
    const res = await app.request(
      `/internal/venue-merges/${d.event!.id}/split`,
      as(OPERATOR, 'POST', { note: 'two pitches' }),
    )
    expect(res.status).toBe(200)
    const s = VenueSplitResult.parse(await res.json())
    expect(s.event).toMatchObject({ kind: 'split', undoesEventId: d.event!.id })
    expect(s.pair).toMatchObject({ id: p.id, status: 'kept_separate' })
    await problem(
      await app.request(`/internal/venue-merges/${d.event!.id}/split`, as(OPERATOR, 'POST')),
      409,
      'venue_merge_already_split',
    )
  })

  test('without a database every route answers 500 internal', async () => {
    const bare = createApp({ db: null, internalAuth, now: () => T0 })
    await problem(await bare.request('/internal/venue-matches', as(OPERATOR)), 500, 'internal')
  })
})
