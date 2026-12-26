import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  ClubBlock,
  ClubBlockList,
  DiscoveryProfile,
  MapPlaceList,
  OpenMatchPinResponse,
  OpenMatchResponse,
  OpponentSuggestionList,
  Problem,
  VenueSearchResponse,
  buildOpenApiDocument,
  discoveryRoutes,
  type MatchPostInput,
} from '@scm/contract'
import {
  createMatchPost,
  ingestCandidate,
  openMatchPost,
  refreshVenueSearch,
  schema,
  type Database,
} from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'
import { createApp } from '../src/app'
import type { Authenticator } from '../src/auth'
import { DISCOVERY_LIMITS, defaultDiscoveryLimiters } from '../src/discovery'
import { fixedWindowLimiter, sharedLimiter, type RateLimiter } from '../src/rate-limit'

/*
 * The discovery API end to end on PGlite (real migrations and RLS). A fake
 * authenticator maps "Bearer user:<id>" to that user.
 */

const NOW = new Date('2027-06-01T03:00:00Z')
const H = 3_600_000
const C = { lat: 10.73, lng: 106.72 }
let db: Database
const auth: Authenticator = {
  authenticate: async (h) =>
    h?.startsWith('Bearer user:') ? { userId: h.slice('Bearer user:'.length) } : null,
}
let app: ReturnType<typeof createApp>

type Club = { id: string; admin: string; member: string }
let host: Club
let viewer: Club
let other: Club

async function seedClub(name: string): Promise<Club> {
  const [admin, member] = await db
    .insert(schema.users)
    .values([
      { name: `${name} admin`, email: `${name}.admin@example.test` },
      { name: `${name} member`, email: `${name}.member@example.test` },
    ])
    .returning({ id: schema.users.id })
  const [club] = await db
    .insert(schema.clubs)
    .values({
      name: `${name} FC`,
      sport: 'football',
      inviteCode: `INV${name.toUpperCase()}`,
      createdBy: admin!.id,
    })
    .returning({ id: schema.clubs.id })
  await db.insert(schema.clubMembers).values([
    { clubId: club!.id, userId: admin!.id, role: 'admin', status: 'active' },
    { clubId: club!.id, userId: member!.id, role: 'member', status: 'active' },
  ])
  return { id: club!.id, admin: admin!.id, member: member!.id }
}

const big = () => fixedWindowLimiter({ limit: 10_000, windowMs: 60_000 })
const appWith = (limiters?: { anonymous: RateLimiter; user: RateLimiter }, withDb = true) =>
  createApp({
    db: withDb ? db : null,
    auth,
    now: () => NOW,
    limiters: limiters ?? { anonymous: big(), user: big() },
  })

function call(
  method: string,
  path: string,
  user?: string,
  body?: unknown,
  headers: Record<string, string> = {},
  target = app,
) {
  return target.request(path, {
    method,
    headers: {
      ...(user ? { authorization: `Bearer user:${user}` } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  })
}

async function problem(res: Response, status: number, code: string) {
  expect(res.status).toBe(status)
  expect(res.headers.get('content-type')).toBe('application/problem+json')
  expect(Problem.parse(await res.json()).code).toBe(code)
}

const qs = (o: Record<string, string | number | boolean>) =>
  new URLSearchParams(
    Object.entries(o).map(([k, v]) => [k, String(v)] as [string, string]),
  ).toString()

const post = (over: Partial<MatchPostInput> = {}): MatchPostInput => ({
  venueId: null,
  venueName: 'Test Pitch',
  venueLocation: { lat: C.lat + 0.005, lng: C.lng },
  startsAt: new Date(NOW.getTime() + 48 * H).toISOString(),
  endsAt: new Date(NOW.getTime() + 49.5 * H).toISOString(),
  pitchType: 'seven_a_side',
  levelMin: 1,
  levelMax: 5,
  feeSplit: 'split_even',
  depositAmount: 0,
  visibility: 'public',
  ...over,
})

let hostPost: string
let viewerPost: string

beforeAll(async () => {
  db = await createPgliteDatabase('pglite://memory')
  await migratePglite(db)
  app = appWith()
  host = await seedClub('host')
  viewer = await seedClub('viewer')
  other = await seedClub('other')
  const service = { kind: 'service' as const, id: 'test' }
  const meta = {
    source: 'google_places' as const,
    sourceRef: 'p-1',
    observedAt: new Date(NOW.getTime() - 5 * 24 * H).toISOString(),
    fetchedAt: new Date(NOW.getTime() - 24 * H).toISOString(),
    evidenceKey: null,
    extractor: null,
    extractorConfidence: null,
  }
  await ingestCandidate(
    db,
    service,
    {
      source: 'google_places',
      sourceRef: 'p-1',
      fetchedAt: meta.fetchedAt,
      observations: [
        { field: 'name', value: 'Alpha Arena', ...meta },
        { field: 'location', value: { ...C, accuracyM: 5 }, ...meta },
        { field: 'pitch_types', value: ['7'], ...meta },
      ],
    },
    { now: NOW },
  )
  await refreshVenueSearch(db, service)
  const h = await createMatchPost(
    db,
    { clubId: host.id, userId: host.admin, role: 'admin' },
    post(),
    NOW,
  )
  await openMatchPost(db, { clubId: host.id, userId: host.admin, role: 'admin' }, h.id, NOW)
  hostPost = h.id
  const v = await createMatchPost(
    db,
    { clubId: viewer.id, userId: viewer.admin, role: 'admin' },
    post(),
    NOW,
  )
  await openMatchPost(db, { clubId: viewer.id, userId: viewer.admin, role: 'admin' }, v.id, NOW)
  viewerPost = v.id
}, 120_000)

afterAll(async () => {
  // PGlite instances close with the process.
})

describe('GET /v1/discovery/venues', () => {
  const path = (o: Record<string, string | number | boolean>) => `/v1/discovery/venues?${qs(o)}`

  test('200 with public caching, an ETag and rate-limit headers', async () => {
    const res = await call('GET', path({ lat: C.lat, lng: C.lng }))
    expect(res.status).toBe(200)
    const body = VenueSearchResponse.parse(await res.json())
    expect(body.items.map((i) => i.name)).toEqual(['Alpha Arena'])
    expect(res.headers.get('cache-control')).toBe(
      'public, max-age=30, s-maxage=60, stale-while-revalidate=120',
    )
    expect(res.headers.get('vary')).toBe('accept-encoding')
    expect(res.headers.get('etag')).toMatch(/^W\/"[\w-]+"$/)
    expect(res.headers.get('ratelimit-limit')).toBe('10000')
    expect(res.headers.get('ratelimit-remaining')).toMatch(/^\d+$/)
  })

  test('304 when the client already has the same body', async () => {
    const first = await call('GET', path({ lat: C.lat, lng: C.lng }))
    const etag = first.headers.get('etag')!
    const again = await call('GET', path({ lat: C.lat, lng: C.lng }), undefined, undefined, {
      'if-none-match': `"x", ${etag}`,
    })
    expect(again.status).toBe(304)
    expect(await again.text()).toBe('')
    const changed = await call(
      'GET',
      path({ lat: C.lat, lng: C.lng, pitchType: '11' }),
      undefined,
      undefined,
      { 'if-none-match': etag },
    )
    expect(changed.status).toBe(200)
  })

  test('each problem code', async () => {
    await problem(await call('GET', path({ lat: C.lat })), 400, 'invalid_location')
    await problem(await call('GET', path({})), 400, 'invalid_location')
    await problem(
      await call('GET', path({ lat: C.lat, lng: C.lng, radiusM: 20_001 })),
      400,
      'radius_too_large',
    )
    await problem(
      await call('GET', path({ minLat: 11, minLng: 106, maxLat: 10, maxLng: 107 })),
      400,
      'invalid_bbox',
    )
    await problem(
      await call('GET', path({ minLat: 10, minLng: 106, maxLat: 11, maxLng: 107 })),
      400,
      'bbox_too_large',
    )
    await problem(
      await call('GET', path({ lat: C.lat, lng: C.lng, priceMinVnd: 9, priceMaxVnd: 1 })),
      400,
      'invalid_price_range',
    )
    await problem(
      await call('GET', path({ lat: C.lat, lng: C.lng, q: 'x' })),
      400,
      'query_too_short',
    )
    await problem(
      await call('GET', path({ lat: C.lat, lng: C.lng, cursor: 'garbage' })),
      400,
      'invalid_cursor',
    )
    await problem(await call('GET', path({ lat: 'north', lng: C.lng })), 400, 'validation_failed')
    await problem(
      await call('GET', path({ lat: C.lat, lng: C.lng, minTrust: 'owner_claimed' })),
      400,
      'validation_failed',
    )
    await problem(
      await call('GET', path({ lat: C.lat, lng: C.lng, openAt: 'tonight' })),
      400,
      'validation_failed',
    )
    await problem(
      await call('GET', path({ lat: C.lat, lng: C.lng, limit: 0 })),
      400,
      'validation_failed',
    )
  })

  test('500 internal without a database', async () => {
    await problem(
      await call(
        'GET',
        path({ lat: C.lat, lng: C.lng }),
        undefined,
        undefined,
        {},
        appWith(undefined, false),
      ),
      500,
      'internal',
    )
  })
})

describe('GET /v1/discovery/matches (anonymous)', () => {
  test('200: open public posts, no personalisation', async () => {
    const res = await call(
      'GET',
      `/v1/discovery/matches?${qs({ lat: C.lat, lng: C.lng, radiusM: 5000 })}`,
    )
    expect(res.status).toBe(200)
    const body = OpenMatchResponse.parse(await res.json())
    expect(body.items.map((i) => i.post.id).sort()).toEqual([hostPost, viewerPost].sort())
    expect(body.viewerLevel).toBeNull()
    expect(res.headers.get('cache-control')).toContain('public')
  })

  test('time window problems', async () => {
    const at = (h: number) => new Date(NOW.getTime() + h * H).toISOString()
    await problem(
      await call('GET', `/v1/discovery/matches?${qs({ from: at(10), to: at(5) })}`),
      400,
      'invalid_time_window',
    )
    await problem(
      await call('GET', `/v1/discovery/matches?${qs({ to: at(24 * 31) })}`),
      400,
      'time_window_too_large',
    )
    await problem(
      await call('GET', `/v1/discovery/matches?${qs({ sort: 'distance' })}`),
      400,
      'invalid_location',
    )
  })
})

describe('map pins (ADR 0055)', () => {
  const box = {
    minLat: C.lat - 0.05,
    minLng: C.lng - 0.05,
    maxLat: C.lat + 0.05,
    maxLng: C.lng + 0.05,
  }

  test('anonymous: one pin per place with the next game, public caching', async () => {
    const res = await call('GET', `/v1/discovery/match-pins?${qs(box)}`)
    expect(res.status).toBe(200)
    const body = OpenMatchPinResponse.parse(await res.json())
    // Both posts are at the same free-text position: one pin, two games.
    expect(body.pins).toHaveLength(1)
    expect(body.pins[0]).toMatchObject({ count: 2, venueId: null, fitsLevel: null })
    expect(body.pins[0]!.sports).toEqual([{ sport: 'football', count: 2 }])
    expect([hostPost, viewerPost]).toContain(body.pins[0]!.next.postId)
    expect(body.unplaced).toBe(0)
    expect(res.headers.get('cache-control')).toContain('public')
    expect(res.headers.get('ratelimit-remaining')).toMatch(/^\d+$/)
  })

  test('the open-match list takes the same box', async () => {
    const res = await call('GET', `/v1/discovery/matches?${qs(box)}`)
    const body = OpenMatchResponse.parse(await res.json())
    expect(body.items.map((i) => i.post.id).sort()).toEqual([hostPost, viewerPost].sort())
    const away = { minLat: 20, minLng: 105, maxLat: 20.1, maxLng: 105.1 }
    const none = OpenMatchResponse.parse(
      await (await call('GET', `/v1/discovery/matches?${qs(away)}`)).json(),
    )
    expect(none.items).toEqual([])
  })

  test('problem codes', async () => {
    const path = (o: Record<string, string | number>) => `/v1/discovery/match-pins?${qs(o)}`
    await problem(await call('GET', path({})), 400, 'invalid_location')
    await problem(await call('GET', path({ minLat: C.lat })), 400, 'invalid_bbox')
    await problem(
      await call('GET', path({ minLat: 11, minLng: 106, maxLat: 10, maxLng: 107 })),
      400,
      'invalid_bbox',
    )
    await problem(
      await call('GET', path({ minLat: 8, minLng: 105, maxLat: 11, maxLng: 107 })),
      400,
      'bbox_too_large',
    )
    await problem(await call('GET', path({ ...box, cursor: 'garbage' })), 400, 'invalid_cursor')
    await problem(await call('GET', path({ ...box, limit: 501 })), 400, 'validation_failed')
    await problem(await call('GET', path({ ...box, minLat: 'north' })), 400, 'validation_failed')
    await problem(
      await call('GET', `/v1/discovery/matches?${qs({ ...box, lat: C.lat, lng: C.lng })}`),
      400,
      'invalid_location',
    )
  })

  test('for a club: its own posts are left out, the fit flag is set, private caching', async () => {
    const path = `/v1/clubs/${viewer.id}/discovery/match-pins?${qs(box)}`
    await problem(await call('GET', path), 401, 'unauthenticated')
    await problem(await call('GET', path, host.member), 404, 'not_found')
    const res = await call('GET', path, viewer.member)
    expect(res.status).toBe(200)
    const body = OpenMatchPinResponse.parse(await res.json())
    expect(body.pins).toHaveLength(1)
    expect(body.pins[0]).toMatchObject({ count: 1, fitsLevel: true })
    expect(body.pins[0]!.next.postId).toBe(hostPost)
    expect(res.headers.get('cache-control')).toBe('private, max-age=15')
  })
})

describe('GET /v1/discovery/places', () => {
  test('venues by name near the map centre; problem codes', async () => {
    const res = await call('GET', `/v1/discovery/places?${qs({ q: 'alpha', ...C })}`)
    expect(res.status).toBe(200)
    const body = MapPlaceList.parse(await res.json())
    expect(body.items).toEqual([expect.objectContaining({ kind: 'venue', name: 'Alpha Arena' })])
    expect(res.headers.get('cache-control')).toContain('public')
    await problem(
      await call('GET', `/v1/discovery/places?${qs({ q: 'a' })}`),
      400,
      'query_too_short',
    )
    await problem(await call('GET', `/v1/discovery/places`), 400, 'validation_failed')
    await problem(
      await call('GET', `/v1/discovery/places?${qs({ q: 'alpha', lat: C.lat })}`),
      400,
      'invalid_location',
    )
  })
})

describe('club discovery routes', () => {
  const base = (c: Club) => `/v1/clubs/${c.id}`

  test('auth: 401 without a token, 404 for a club the caller is not in', async () => {
    await problem(await call('GET', `${base(viewer)}/discovery/matches`), 401, 'unauthenticated')
    await problem(
      await call('GET', `${base(viewer)}/discovery/matches`, host.member),
      404,
      'not_found',
    )
    // A signed-in user with no membership at all.
    await problem(
      await call(
        'GET',
        `${base(viewer)}/discovery-profile`,
        '00000000-0000-4000-8000-000000000001',
      ),
      404,
      'not_found',
    )
  })

  test('open matches for a club exclude its own posts; private caching', async () => {
    const res = await call('GET', `${base(viewer)}/discovery/matches`, viewer.member)
    expect(res.status).toBe(200)
    const body = OpenMatchResponse.parse(await res.json())
    expect(body.items.map((i) => i.post.id)).toEqual([hostPost])
    expect(body.viewerLevel).toMatchObject({ provisional: true })
    expect(res.headers.get('cache-control')).toBe('private, max-age=15')
    expect(res.headers.get('vary')).toBe('authorization')
  })

  test('profile: 404 before, members cannot write, admins can, bad bodies refused', async () => {
    await problem(
      await call('GET', `${base(viewer)}/discovery-profile`, viewer.member),
      404,
      'not_found',
    )
    const input = {
      discoverable: true,
      home: C,
      areaLabel: 'District 7',
      pitchTypes: ['seven_a_side'],
    }
    await problem(
      await call('PUT', `${base(viewer)}/discovery-profile`, viewer.member, input),
      403,
      'forbidden',
    )
    await problem(
      await call('PUT', `${base(viewer)}/discovery-profile`, viewer.admin, {
        ...input,
        home: { lat: 99, lng: 0 },
      }),
      400,
      'validation_failed',
    )
    await problem(
      await call('PUT', `${base(viewer)}/discovery-profile`, viewer.admin, '{not json'),
      400,
      'bad_request',
    )
    const put = await call('PUT', `${base(viewer)}/discovery-profile`, viewer.admin, input)
    expect(put.status).toBe(200)
    expect(put.headers.get('cache-control')).toBe('no-store')
    const saved = DiscoveryProfile.parse(await put.json())
    expect(saved).toMatchObject({
      clubId: viewer.id,
      discoverable: true,
      pitchTypes: ['seven_a_side'],
    })
    // Replaying the same PUT is harmless.
    const replay = DiscoveryProfile.parse(
      await (await call('PUT', `${base(viewer)}/discovery-profile`, viewer.admin, input)).json(),
    )
    expect(replay.home).toEqual(saved.home)
    const got = DiscoveryProfile.parse(
      await (await call('GET', `${base(viewer)}/discovery-profile`, viewer.member)).json(),
    )
    expect(got.home).toEqual(saved.home)
  })

  test('opponents: 409 without a profile, then suggestions with reasons', async () => {
    await problem(
      await call('GET', `${base(host)}/discovery/opponents`, host.member),
      409,
      'discovery_profile_required',
    )
    await call('PUT', `${base(host)}/discovery-profile`, host.admin, {
      discoverable: true,
      home: { lat: C.lat + 0.01, lng: C.lng },
    })
    const res = await call(
      'GET',
      `${base(viewer)}/discovery/opponents?${qs({ radiusM: 5000 })}`,
      viewer.member,
    )
    expect(res.status).toBe(200)
    const body = OpponentSuggestionList.parse(await res.json())
    expect(body.items.map((i) => i.club.id)).toEqual([host.id])
    expect(body.items[0]!.reasons).toContain('nearby')
    expect(body.items[0]!.distanceM % 100).toBe(0)
    await problem(
      await call(
        'GET',
        `${base(viewer)}/discovery/opponents?${qs({ radiusM: 40_000 })}`,
        viewer.member,
      ),
      400,
      'radius_too_large',
    )
    await problem(
      await call('GET', `${base(viewer)}/discovery/opponents?${qs({ limit: 99 })}`, viewer.member),
      400,
      'validation_failed',
    )
  })

  test('blocks: idempotent PUT, list, refusals, idempotent DELETE, and the effect on discovery', async () => {
    const path = `${base(viewer)}/blocks/${host.id}`
    const first = await call('PUT', path, viewer.admin)
    expect(first.status).toBe(200)
    const a = ClubBlock.parse(await first.json())
    const b = ClubBlock.parse(await (await call('PUT', path, viewer.admin)).json())
    expect(b).toEqual(a)
    const list = ClubBlockList.parse(
      await (await call('GET', `${base(viewer)}/blocks`, viewer.admin)).json(),
    )
    expect(list.items.map((i) => i.blockedClubId)).toEqual([host.id])
    const matches = OpenMatchResponse.parse(
      await (await call('GET', `${base(viewer)}/discovery/matches`, viewer.member)).json(),
    )
    expect(matches.items).toEqual([])
    // The blocked club does not see the blocker either.
    const hostView = OpenMatchResponse.parse(
      await (await call('GET', `${base(host)}/discovery/matches`, host.member)).json(),
    )
    expect(hostView.items.map((i) => i.post.id)).not.toContain(viewerPost)

    await problem(
      await call('PUT', `${base(viewer)}/blocks/${viewer.id}`, viewer.admin),
      400,
      'cannot_block_self',
    )
    await problem(await call('PUT', path, viewer.member), 403, 'forbidden')
    await problem(await call('GET', `${base(viewer)}/blocks`, viewer.member), 403, 'forbidden')
    await problem(
      await call('PUT', `${base(viewer)}/blocks/not-a-uuid`, viewer.admin),
      400,
      'validation_failed',
    )
    await problem(
      await call(
        'PUT',
        `${base(viewer)}/blocks/00000000-0000-4000-8000-000000000000`,
        viewer.admin,
      ),
      404,
      'not_found',
    )

    expect((await call('DELETE', path, viewer.admin)).status).toBe(204)
    expect((await call('DELETE', path, viewer.admin)).status).toBe(204)
    await problem(await call('DELETE', path, viewer.member), 403, 'forbidden')
    await problem(
      await call('DELETE', `/v1/clubs/${other.id}/blocks/${host.id}`, viewer.admin),
      404,
      'not_found',
    )
  })
})

describe('rate limits', () => {
  const tiny = () => ({
    anonymous: fixedWindowLimiter({ limit: 2, windowMs: 60_000 }),
    user: fixedWindowLimiter({ limit: 3, windowMs: 60_000 }),
  })
  const venues = `/v1/discovery/venues?${qs({ lat: C.lat, lng: C.lng })}`

  test('anonymous callers are limited per address with 429 rate_limited and Retry-After', async () => {
    const a = appWith(tiny())
    const ip = (x: string) => ({ 'x-forwarded-for': `${x}, 10.0.0.1` })
    expect((await call('GET', venues, undefined, undefined, ip('1.1.1.1'), a)).status).toBe(200)
    expect((await call('GET', venues, undefined, undefined, ip('1.1.1.1'), a)).status).toBe(200)
    const third = await call('GET', venues, undefined, undefined, ip('1.1.1.1'), a)
    await problem(third, 429, 'rate_limited')
    expect(Number(third.headers.get('retry-after'))).toBeGreaterThanOrEqual(1)
    expect(third.headers.get('ratelimit-remaining')).toBe('0')
    expect((await call('GET', venues, undefined, undefined, ip('2.2.2.2'), a)).status).toBe(200)
  })

  test('a signed-in caller has its own budget, shared across discovery routes', async () => {
    const a = appWith(tiny())
    const ip = { 'x-forwarded-for': '3.3.3.3' }
    for (let i = 0; i < 2; i++)
      expect((await call('GET', venues, undefined, undefined, ip, a)).status).toBe(200)
    await problem(await call('GET', venues, undefined, undefined, ip, a), 429, 'rate_limited')
    // Same address, signed in: a separate (user) budget.
    expect((await call('GET', venues, viewer.member, undefined, ip, a)).status).toBe(200)
    expect(
      (
        await call(
          'GET',
          `/v1/clubs/${viewer.id}/discovery/matches`,
          viewer.member,
          undefined,
          ip,
          a,
        )
      ).status,
    ).toBe(200)
    expect(
      (
        await call(
          'GET',
          `/v1/clubs/${viewer.id}/discovery/matches`,
          viewer.member,
          undefined,
          ip,
          a,
        )
      ).status,
    ).toBe(200)
    await problem(
      await call(
        'GET',
        `/v1/clubs/${viewer.id}/discovery/matches`,
        viewer.member,
        undefined,
        ip,
        a,
      ),
      429,
      'rate_limited',
    )
    // Profile and block writes are not counted against the search budget.
    expect(
      (
        await call(
          'GET',
          `/v1/clubs/${viewer.id}/discovery-profile`,
          viewer.member,
          undefined,
          ip,
          a,
        )
      ).status,
    ).toBe(200)
  })
})

describe('shared rate limits', () => {
  const venues = `/v1/discovery/venues?${qs({ lat: C.lat, lng: C.lng })}`
  const shared = () => ({
    anonymous: sharedLimiter(db, { scope: 'test:shared-anon', limit: 2, windowMs: 60_000 }),
    user: sharedLimiter(db, { scope: 'test:shared-user', limit: 2, windowMs: 60_000 }),
  })

  test('two API instances draw from one budget per caller', async () => {
    const one = appWith(shared())
    const two = appWith(shared())
    const ip = { 'x-forwarded-for': '5.5.5.5' }
    const first = await call('GET', venues, undefined, undefined, ip, one)
    expect(first.status).toBe(200)
    expect(first.headers.get('ratelimit-remaining')).toBe('1')
    expect((await call('GET', venues, undefined, undefined, ip, two)).status).toBe(200)
    await problem(await call('GET', venues, undefined, undefined, ip, one), 429, 'rate_limited')
    await problem(await call('GET', venues, undefined, undefined, ip, two), 429, 'rate_limited')
    // Another address is untouched.
    const other = { 'x-forwarded-for': '6.6.6.6' }
    expect((await call('GET', venues, undefined, undefined, other, two)).status).toBe(200)
  })

  test('with a database and no limiters given, the defaults are the shared ones', async () => {
    const a = createApp({ db, auth, now: () => NOW })
    const ip = { 'x-forwarded-for': '7.7.7.7' }
    const res = await call('GET', venues, undefined, undefined, ip, a)
    expect(res.status).toBe(200)
    expect(res.headers.get('ratelimit-limit')).toBe(String(DISCOVERY_LIMITS.anonymous.limit))
    // The same budget, seen from a second set of default limiters (another instance).
    const again = await defaultDiscoveryLimiters(db).anonymous.take('ip:7.7.7.7', NOW.getTime())
    expect(again.remaining).toBe(DISCOVERY_LIMITS.anonymous.limit - 2)
  })
})

test('the OpenAPI document lists every discovery route with its 429', () => {
  const doc = buildOpenApiDocument({ title: 't', version: '0' })
  for (const r of Object.values(discoveryRoutes)) {
    const op = (
      doc.paths[r.path] as Record<
        string,
        { operationId: string; responses: Record<string, unknown> }
      >
    )[r.method]!
    expect(op.operationId).toBe(r.operationId)
  }
  const search = (
    doc.paths['/v1/discovery/venues'] as Record<string, { responses: Record<string, unknown> }>
  ).get!
  expect(search.responses).toHaveProperty('429')
})
