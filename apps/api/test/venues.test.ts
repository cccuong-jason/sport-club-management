import {
  ClaimVerificationResponse,
  IngestResponse,
  Problem,
  ResolutionReviewList,
  VenueDetail,
  VenueListResponse,
  VerificationTask,
  VerificationTaskList,
  type VenueCandidate,
} from '@scm/contract'
import { ingestCandidate, type Database } from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'
import { buildDistrictFixture, FIXTURE_CASES, FIXTURE_CENTER } from '@scm/core/venue-fixtures'
import { beforeAll, describe, expect, test } from 'vitest'
import { createApp } from '../src/app'
import {
  authorize,
  internalAuthFromEnv,
  internalAuthFromTokens,
  MIN_TOKEN_LENGTH,
} from '../src/internal-auth'
import { honoPath } from '../src/venues'

const NOW = new Date('2026-12-01T00:00:00Z')
const SERVICE = 's'.repeat(MIN_TOKEN_LENGTH)
const OP_A = 'a'.repeat(MIN_TOKEN_LENGTH)
const OP_B = 'b'.repeat(MIN_TOKEN_LENGTH)

const internalAuth = internalAuthFromTokens([
  { token: SERVICE, principal: { kind: 'service', id: 'ingest' } },
  { token: OP_A, principal: { kind: 'operator', id: 'alice' } },
  { token: OP_B, principal: { kind: 'operator', id: 'bob' } },
])

let db: Database
let app: ReturnType<typeof createApp>
let fixture: VenueCandidate[]
const slugs: string[] = []

const bearer = (token: string) => ({ authorization: `Bearer ${token}` })
const post = (path: string, body: unknown, token?: string) =>
  app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? bearer(token) : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

async function problem(res: Response, status: number, code: string) {
  expect(res.status).toBe(status)
  expect(res.headers.get('content-type')).toBe('application/problem+json')
  expect(Problem.parse(await res.json()).code).toBe(code)
}

beforeAll(async () => {
  db = await createPgliteDatabase('pglite://memory')
  await migratePglite(db)
  fixture = buildDistrictFixture(NOW)
  // The first 12 map listings plus the closure report (a post and the inquiry confirming it).
  const seed = [
    ...fixture.slice(0, 12),
    fixture.find((c) => c.sourceRef.endsWith('/posts/9'))!,
    fixture.find((c) => c.source === 'zalo_inquiry')!,
  ]
  for (const c of seed) {
    const r = await ingestCandidate(db, { kind: 'service', id: 'seed' }, c, { now: NOW })
    if (r.slug) slugs.push(r.slug)
  }
  app = createApp({ db, internalAuth, now: () => NOW })
}, 180_000)

describe('GET /venues', () => {
  test('near a point: contract-valid page sorted by distance, cacheable', async () => {
    const res = await app.request(
      `/venues?lat=${FIXTURE_CENTER.lat}&lng=${FIXTURE_CENTER.lng}&radiusM=3000&limit=5`,
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toContain('public')
    const body = VenueListResponse.parse(await res.json())
    expect(body.items).toHaveLength(5)
    expect(body.nextCursor).not.toBeNull()
    const next = await app.request(
      `/venues?lat=${FIXTURE_CENTER.lat}&lng=${FIXTURE_CENTER.lng}&radiusM=3000&limit=5&cursor=${body.nextCursor}`,
    )
    const page2 = VenueListResponse.parse(await next.json())
    expect(page2.items[0]!.distanceM!).toBeGreaterThanOrEqual(body.items[4]!.distanceM!)
  })

  test('status filter', async () => {
    const res = await app.request(
      `/venues?minLat=10.7&minLng=106.69&maxLat=10.76&maxLng=106.75&status=possibly_closed`,
    )
    const body = VenueListResponse.parse(await res.json())
    expect(body.items.map((v) => v.slug)).toEqual([slugs[FIXTURE_CASES.closureReport]])
  })

  test('validation failures answer 400 validation_failed', async () => {
    await problem(await app.request('/venues'), 400, 'validation_failed')
    await problem(await app.request('/venues?lat=1&lng=2&radiusM=1'), 400, 'validation_failed')
    await problem(await app.request('/venues?lat=1&lng=2&cursor=nope'), 400, 'validation_failed')
  })
})

describe('GET /venues/:slug', () => {
  test('facts with trust signals, no evidence keys or source refs', async () => {
    const res = await app.request(`/venues/${slugs[0]}`)
    expect(res.status).toBe(200)
    const raw = await res.text()
    const body = VenueDetail.parse(JSON.parse(raw))
    expect(body.sources).toEqual([{ source: 'google_places', count: 1 }])
    expect(body.facts.map((f) => f.field)).toContain('price')
    expect(raw).not.toMatch(/fixture-place|fixtures\/|evidence|reporter/)
  })

  test('unknown slug is 404, malformed slug is 400', async () => {
    await problem(await app.request('/venues/no-such-venue'), 404, 'not_found')
    await problem(await app.request('/venues/NOT_A_SLUG'), 400, 'validation_failed')
  })
})

describe('POST /internal/ingest', () => {
  const candidate = () => fixture[20]!

  test('needs the service token', async () => {
    await problem(await post('/internal/ingest', candidate()), 401, 'unauthenticated')
    await problem(
      await post('/internal/ingest', candidate(), 'x'.repeat(40)),
      401,
      'unauthenticated',
    )
    await problem(await post('/internal/ingest', candidate(), OP_A), 403, 'forbidden')
  })

  test('creates, then is idempotent', async () => {
    const first = IngestResponse.parse(
      await (await post('/internal/ingest', candidate(), SERVICE)).json(),
    )
    expect(first.outcome).toBe('created')
    const again = IngestResponse.parse(
      await (await post('/internal/ingest', candidate(), SERVICE)).json(),
    )
    expect(again).toMatchObject({
      outcome: 'unchanged',
      venueId: first.venueId,
      insertedObservations: 0,
    })
  })

  test('invalid bodies answer 400', async () => {
    await problem(await post('/internal/ingest', '{not json', SERVICE), 400, 'bad_request')
    const nameless = {
      ...candidate(),
      observations: candidate().observations.filter((o) => o.field !== 'name'),
    }
    await problem(await post('/internal/ingest', nameless, SERVICE), 400, 'validation_failed')
  })
})

describe('verification queue', () => {
  test('operators only', async () => {
    await problem(await app.request('/internal/verify-queue'), 401, 'unauthenticated')
    await problem(
      await app.request('/internal/verify-queue', { headers: bearer(SERVICE) }),
      403,
      'forbidden',
    )
    await problem(await app.request('/internal/resolution-reviews'), 401, 'unauthenticated')
  })

  test('enqueue, claim, complete', async () => {
    const enq = await post(
      '/internal/verify-queue',
      { venueSlug: slugs[1], kind: 'zalo_inquiry' },
      OP_A,
    )
    expect(enq.status).toBe(200)
    const task = VerificationTask.parse(await enq.json())
    expect(task).toMatchObject({ status: 'open', field: null })

    await problem(
      await post('/internal/verify-queue', { venueSlug: 'nope', kind: 'zalo_inquiry' }, OP_A),
      404,
      'not_found',
    )
    await problem(
      await post('/internal/verify-queue', { venueSlug: slugs[1], kind: 'call' }, OP_A),
      400,
      'validation_failed',
    )

    const claim = ClaimVerificationResponse.parse(
      await (await post('/internal/verify-queue/claim', {}, OP_A)).json(),
    )
    expect(claim.task).toMatchObject({ id: task.id, claimedBy: 'operator:alice' })
    const empty = ClaimVerificationResponse.parse(
      await (await post('/internal/verify-queue/claim', {}, OP_B)).json(),
    )
    expect(empty.task).toBeNull()

    const answer = { outcome: 'answered', answers: [{ field: 'status', value: 'open' }] }
    await problem(
      await post(`/internal/verify-queue/${task.id}/complete`, answer, OP_B),
      409,
      'conflict',
    )
    await problem(
      await post(
        `/internal/verify-queue/${task.id}/complete`,
        { outcome: 'answered', answers: [] },
        OP_A,
      ),
      400,
      'validation_failed',
    )
    await problem(
      await post('/internal/verify-queue/not-a-uuid/complete', answer, OP_A),
      400,
      'validation_failed',
    )
    const done = await post(`/internal/verify-queue/${task.id}/complete`, answer, OP_A)
    expect(done.status).toBe(200)
    expect(VerificationTask.parse(await done.json())).toMatchObject({
      status: 'done',
      outcome: 'answered',
    })

    const list = VerificationTaskList.parse(
      await (
        await app.request('/internal/verify-queue?status=done', { headers: bearer(OP_B) })
      ).json(),
    )
    expect(list.items.map((t) => t.id)).toEqual([task.id])
    const venue = VenueDetail.parse(await (await app.request(`/venues/${slugs[1]}`)).json())
    expect(venue.status).toBe('verified')
  })

  test('resolution reviews list', async () => {
    const res = await app.request('/internal/resolution-reviews', { headers: bearer(OP_A) })
    expect(ResolutionReviewList.parse(await res.json()).items).toEqual([])
  })
})

describe('wiring', () => {
  test('without a database, venue routes answer problem+json', async () => {
    await problem(await createApp().request(`/venues/${slugs[0]}`), 500, 'internal')
  })

  test('honoPath converts OpenAPI templates', () => {
    expect(honoPath('/a/{b}/c/{d}')).toBe('/a/:b/c/:d')
  })

  test('internal tokens from env: short or malformed entries are ignored, never echoed', () => {
    const env = {
      INTERNAL_SERVICE_TOKEN: 'short',
      INTERNAL_OPERATOR_TOKENS: `alice:${OP_A}, bad id:${OP_B},bob:tiny,noseparator`,
    }
    const { auth, configured, ignored } = internalAuthFromEnv(env)
    expect(configured).toBe(1)
    expect(auth(OP_A)).toEqual({ kind: 'operator', id: 'alice' })
    expect(auth(OP_B)).toBeNull()
    expect(ignored.join(' ')).not.toMatch(/short|tiny|aaaa|bbbb/)
    const full = internalAuthFromEnv({ INTERNAL_SERVICE_TOKEN: SERVICE })
    expect(full.auth(SERVICE)).toEqual({ kind: 'service', id: 'ingest' })
    expect(internalAuthFromEnv({}).configured).toBe(0)
  })

  test('authorize accepts only "Bearer <token>"', () => {
    const ctx = (h: string) =>
      ({ req: { header: () => h } }) as unknown as Parameters<typeof authorize>[0]
    expect(() => authorize(ctx(`Basic ${OP_A}`), internalAuth, 'operator')).toThrow()
    expect(authorize(ctx(`bearer ${OP_A}`), internalAuth, 'operator').id).toBe('alice')
  })
})
