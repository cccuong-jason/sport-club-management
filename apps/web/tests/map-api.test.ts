import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/server/db', () => ({ getDb: async () => ({}) }))
const session = vi.hoisted(() => vi.fn())
vi.mock('@/lib/server/session', () => ({ getSession: session }))
const core = vi.hoisted(() => ({
  take: vi.fn(),
  findRoute: vi.fn(),
  findMeetingPoint: vi.fn(),
  getAreaOutline: vi.fn(),
  listAreas: vi.fn(),
}))
vi.mock('@scm/core', async (original) => ({
  ...(await original<object>()),
  pgRateLimiter: () => ({ take: core.take }),
  findRoute: core.findRoute,
  findMeetingPoint: core.findMeetingPoint,
  getAreaOutline: core.getAreaOutline,
  listAreas: core.listAreas,
}))

import { DomainError, MeetingError, RouteError } from '@scm/core'
import { GET as getArea } from '@/app/api/map/areas/[code]/route'
import { GET as getAreas } from '@/app/api/map/areas/route'
import { POST as postMeeting } from '@/app/api/map/meeting-points/route'
import { POST as postRoute } from '@/app/api/map/routes/route'

/* The map's own endpoints of the web app (ADR 0067): open to everybody, with a budget. */

const SITE = 'https://web.test'
const get = (path: string) =>
  new NextRequest(`${SITE}${path}`, { headers: { 'x-forwarded-for': '203.0.113.9' } })
const area = (code: string, query = '') =>
  getArea(get(`/api/map/areas/${code}${query}`), { params: Promise.resolve({ code }) })
const id = '00000000-0000-4000-8000-000000000001'
const route = (body: unknown, origin = SITE) =>
  postRoute(
    new NextRequest(`${SITE}/api/map/routes`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  )
const from = { lat: 10.731, lng: 106.649 }

beforeEach(() => {
  vi.clearAllMocks()
  session.mockResolvedValue(null)
  core.take.mockResolvedValue({ allowed: true, limit: 1, remaining: 1, resetMs: 0 })
  core.getAreaOutline.mockResolvedValue({ code: '27000', version: 'osm-a-f1' })
  core.listAreas.mockResolvedValue({ items: [] })
})

describe('areas', () => {
  test('anybody may ask; the budget is the address, or the person signed in', async () => {
    expect((await getAreas(get('/api/map/areas'))).status).toBe(200)
    expect(core.take).toHaveBeenCalledWith('ip:203.0.113.9', expect.any(Number))
    session.mockResolvedValue({ userId: 'u1' })
    await getAreas(get('/api/map/areas?province=ha-noi'))
    expect(core.take).toHaveBeenLastCalledWith('user:u1', expect.any(Number))
    expect(core.listAreas).toHaveBeenLastCalledWith({}, { province: 'ha-noi' })
  })
  test('kept for good only under the version it is', async () => {
    expect((await area('27000', '?v=osm-a-f1')).headers.get('cache-control')).toContain('immutable')
    expect((await area('27000', '?v=old')).headers.get('cache-control')).not.toContain('immutable')
  })
  test('refuses a wrong code before anything is read; an unknown one is 404', async () => {
    expect((await area('27-1')).status).toBe(400)
    expect((await getAreas(get('/api/map/areas?province=x'))).status).toBe(400)
    expect(core.take).not.toHaveBeenCalled()
    core.getAreaOutline.mockRejectedValue(new DomainError('not_found', 'No such area'))
    expect((await area('99999')).status).toBe(404)
  })
  test('over budget: 429 with when to try again', async () => {
    core.take.mockResolvedValue({ allowed: false, limit: 1, remaining: 0, resetMs: 4200 })
    const res = await area('27000')
    expect(res.status).toBe(429)
    expect(res.headers.get('retry-after')).toBe('5')
  })
})

describe('routes', () => {
  test('answers without a cache keeping it', async () => {
    core.findRoute.mockResolvedValue({ metres: 1 })
    const res = await route({ from, to: { kind: 'game', id } })
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
  })
  test('refuses a finer position, another site, and says nothing of either', async () => {
    const fine = await route({ from: { lat: 10.73123, lng: 106.649 }, to: { kind: 'game', id } })
    expect(fine.status).toBe(400)
    expect(await fine.text()).not.toContain('10.73')
    expect((await route({ from, to: { kind: 'game', id } }, 'https://other.test')).status).toBe(403)
    expect(core.findRoute).not.toHaveBeenCalled()
  })
  test.each([
    ['router_unavailable', 503],
    ['no_route', 404],
    ['destination_unplaced', 404],
    ['not_found', 404],
  ] as const)('%s is %i, never a crash', async (code, status) => {
    core.findRoute.mockRejectedValue(new RouteError(code))
    const res = await route({ from, to: { kind: 'venue', id } })
    expect(res.status).toBe(status)
    expect(await res.json()).toEqual({ status, code })
    expect(res.headers.get('cache-control')).toBe('no-store')
  })
})

test('the server reports no request bodies to Sentry', async () => {
  const init = vi.fn()
  vi.doMock('@sentry/nextjs', () => ({ init }))
  vi.stubEnv('SENTRY_DSN', 'https://k@example.test/1')
  await (await import('@/instrumentation')).register()
  expect(init.mock.calls[0]![0]).toMatchObject({ dataCollection: { httpBodies: [] } })
  vi.unstubAllEnvs()
})

describe('a fair meeting point', () => {
  const meet = (body: unknown, origin = SITE) =>
    postMeeting(
      new NextRequest(`${SITE}/api/map/meeting-points`, {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    )
  const two = { sport: 'football', from: [{ ward: '27001' }, { lat: 10.81, lng: 106.7 }] }

  test('answers for this request only', async () => {
    core.findMeetingPoint.mockResolvedValue({ by: 'distance', proposals: [] })
    const res = await meet(two)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    // No router in this test: core is told so.
    expect(core.findMeetingPoint).toHaveBeenCalledWith({}, two, null, expect.any(Date))
  })
  test('refuses another site, a precise place, one person and a spent budget', async () => {
    expect((await meet(two, 'https://other.test')).status).toBe(403)
    const from = [{ ward: '27001' }, { lat: 10.8123, lng: 106.7 }]
    expect((await meet({ ...two, from })).status).toBe(400)
    expect((await meet({ ...two, from: from.slice(0, 1) })).status).toBe(400)
    core.take.mockResolvedValue({ allowed: false, limit: 1, remaining: 0, resetMs: 5000 })
    expect((await meet(two)).status).toBe(429)
    expect(core.findMeetingPoint).not.toHaveBeenCalled()
  })
  test.each([
    ['too_far_apart', 400],
    ['ward_unplaced', 404],
  ] as const)('%s is a code without the areas', async (code, status) => {
    core.findMeetingPoint.mockRejectedValue(new MeetingError(code))
    const res = await meet(two)
    expect(res.status).toBe(status)
    expect(await res.json()).toEqual({ status, code })
  })
})
