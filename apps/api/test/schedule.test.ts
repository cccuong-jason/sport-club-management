import { beforeAll, describe, expect, test } from 'vitest'
import {
  GameView,
  OpenFeedResponse,
  Problem,
  ScheduleResponse,
  buildOpenApiDocument,
} from '@scm/contract'
import { schema, type Database } from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'
import { createApp } from '../src/app'
import type { Authenticator } from '../src/auth'

/* GET /v1/me/schedule and the card fields of the open feed (ADR 0057), end to end on PGlite. */

const NOW = new Date('2027-06-01T03:00:00Z')
const H = 3_600_000
let db: Database
let app: ReturnType<typeof createApp>
let organiser: string
let player: string
let other: string
const auth: Authenticator = {
  authenticate: async (h) =>
    h?.startsWith('Bearer user:') ? { userId: h.slice('Bearer user:'.length) } : null,
}

const call = (method: string, path: string, user?: string, body?: unknown) =>
  app.request(path, {
    method,
    headers: {
      ...(user ? { authorization: `Bearer user:${user}` } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })

async function seedUser(name: string) {
  const [u] = await db
    .insert(schema.users)
    .values({ name, email: `${name.toLowerCase()}@example.test` })
    .returning({ id: schema.users.id })
  return u!.id
}

async function newGame(hours: number) {
  const res = await call('POST', '/v1/games', organiser, {
    sport: 'badminton',
    format: 'open_session',
    venueName: 'Hall 3',
    venueAddress: '3 Hoang Minh Giam, Quan Phu Nhuan, TP.HCM',
    venueLocation: { lat: 10.8, lng: 106.68 },
    startsAt: new Date(NOW.getTime() + hours * H).toISOString(),
    endsAt: new Date(NOW.getTime() + (hours + 2) * H).toISOString(),
    capacity: 4,
  })
  expect(res.status).toBe(201)
  return GameView.parse(await res.json())
}

async function refused(res: Response, status: number, code: string) {
  expect(res.status).toBe(status)
  expect(res.headers.get('content-type')).toBe('application/problem+json')
  expect(Problem.parse(await res.json()).code).toBe(code)
}

beforeAll(async () => {
  db = await createPgliteDatabase('pglite://memory')
  await migratePglite(db)
  app = createApp({ db, auth, now: () => NOW })
  organiser = await seedUser('Organiser')
  player = await seedUser('Player')
  other = await seedUser('Other')
}, 180_000)

describe('GET /v1/me/schedule', () => {
  test('lists my games in the range; another user gets none of them', async () => {
    const soon = await newGame(24)
    const far = await newGame(24 * 10)
    for (const g of [soon, far]) {
      expect((await call('POST', `/v1/games/${g.id}/join`, player)).status).toBe(200)
    }
    const res = await call('GET', '/v1/me/schedule', player)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const week = ScheduleResponse.parse(await res.json())
    expect(week.items).toMatchObject([
      {
        kind: 'game',
        id: soon.id,
        status: 'joined',
        role: 'player',
        venue: { name: 'Hall 3', district: 'Phu Nhuan' },
      },
    ])
    const next = await call('GET', `/v1/me/schedule?from=${encodeURIComponent(week.to)}`, player)
    expect(ScheduleResponse.parse(await next.json()).items.map((i) => i.id)).toEqual([far.id])
    const none = await call('GET', '/v1/me/schedule', other)
    expect(ScheduleResponse.parse(await none.json()).items).toEqual([])
  })

  test('refuses anonymous callers and bad ranges', async () => {
    await refused(await call('GET', '/v1/me/schedule'), 401, 'unauthenticated')
    for (const q of [
      'from=tomorrow',
      'from=2027-06-02T00:00:00Z&to=2027-06-01T00:00:00Z',
      'from=2027-06-01T00:00:00Z&to=2027-08-01T00:00:00Z',
    ]) {
      await refused(await call('GET', `/v1/me/schedule?${q}`, player), 400, 'validation_failed')
    }
  })

  test('is in the OpenAPI document', () => {
    const doc = buildOpenApiDocument({ title: 't', version: '0' }) as {
      paths: Record<string, Record<string, { operationId: string }>>
    }
    expect(doc.paths['/v1/me/schedule']?.get?.operationId).toBe('getMySchedule')
  })
})

test('the open feed filters by date range and carries format, district and host reliability', async () => {
  const from = encodeURIComponent(new Date(NOW.getTime() + 20 * H).toISOString())
  const to = encodeURIComponent(new Date(NOW.getTime() + 30 * H).toISOString())
  const box = 'minLat=10.7&minLng=106.6&maxLat=10.9&maxLng=106.8'
  const res = await call('GET', `/v1/discovery/feed?${box}&from=${from}&to=${to}`)
  expect(res.status).toBe(200)
  const feed = OpenFeedResponse.parse(await res.json())
  expect(feed.items).toMatchObject([
    {
      kind: 'game',
      game: {
        game: {
          format: 'open_session',
          hostReliability: { kind: 'new' },
          venue: { district: 'Phu Nhuan' },
        },
      },
    },
  ])
})
