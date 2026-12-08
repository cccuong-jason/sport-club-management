import { beforeAll, describe, expect, test } from 'vitest'
import { Problem, SocialSourceList, SocialSourceView } from '@scm/contract'
import { haltSocialSource, takeSocialNavigation, type Database } from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'
import { createApp } from '../src/app'
import { internalAuthFromTokens, MIN_TOKEN_LENGTH } from '../src/internal-auth'

/* Owner controls of the social sources (ADR 0033) on PGlite: list, pause, resume. */

const T0 = new Date('2026-12-05T05:00:00Z') // 12:00 in Ho Chi Minh City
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

beforeAll(async () => {
  db = await createPgliteDatabase('pglite://memory')
  await migratePglite(db)
  app = createApp({ db, internalAuth, now: () => T0 })
}, 180_000)

describe('social sources', () => {
  test('lists both platforms, active, with today navigations; not cached', async () => {
    await takeSocialNavigation(db, {
      platform: 'tiktok',
      localDay: '2026-12-05',
      limit: 30,
      now: T0,
    })
    const res = await app.request('/internal/social/sources', as(OPERATOR))
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = SocialSourceList.parse(await res.json())
    expect(body.asOf).toBe(T0.toISOString())
    expect(body.items.map((i) => [i.platform, i.status, i.navigationsToday])).toEqual([
      ['facebook', 'active', 0],
      ['tiktok', 'active', 1],
    ])
  })

  test('a halt shows with its reason; resume clears it and records the operator', async () => {
    await haltSocialSource(db, { platform: 'facebook', reason: 'captcha', runId: null, now: T0 })
    const list = SocialSourceList.parse(
      await (await app.request('/internal/social/sources', as(OPERATOR))).json(),
    )
    expect(list.items[0]).toMatchObject({
      platform: 'facebook',
      status: 'halted',
      reason: 'captcha',
      lastEvent: { kind: 'halted', reason: 'captcha', actor: 'system' },
    })
    const res = await app.request('/internal/social/sources/facebook/resume', as(OPERATOR, 'POST'))
    expect(res.status).toBe(200)
    expect(SocialSourceView.parse(await res.json())).toMatchObject({
      platform: 'facebook',
      status: 'active',
      reason: null,
      lastEvent: { kind: 'resumed', reason: null, actor: 'operator' },
    })
  })

  test('pause is idempotent; resume of an active platform records nothing', async () => {
    for (let i = 0; i < 2; i++) {
      const res = await app.request('/internal/social/sources/tiktok/pause', as(OPERATOR, 'POST'))
      expect(res.status).toBe(200)
      expect(SocialSourceView.parse(await res.json())).toMatchObject({
        status: 'paused',
        reason: 'owner_paused',
        lastEvent: { kind: 'paused', actor: 'operator' },
      })
    }
    await app.request('/internal/social/sources/tiktok/resume', as(OPERATOR, 'POST'))
    const again = await app.request('/internal/social/sources/tiktok/resume', as(OPERATOR, 'POST'))
    expect(SocialSourceView.parse(await again.json())).toMatchObject({
      status: 'active',
      lastEvent: { kind: 'resumed' },
    })
  })

  test('an unknown platform is a validation failure', async () => {
    await problem(
      await app.request('/internal/social/sources/instagram/pause', as(OPERATOR, 'POST')),
      400,
      'validation_failed',
    )
    await problem(
      await app.request('/internal/social/sources/instagram/resume', as(OPERATOR, 'POST')),
      400,
      'validation_failed',
    )
  })

  test.each([
    ['GET', '/internal/social/sources'],
    ['POST', '/internal/social/sources/facebook/pause'],
    ['POST', '/internal/social/sources/facebook/resume'],
  ])('%s %s: 401 without a token, 403 for the service token', async (method, path) => {
    await problem(await app.request(path, { method }), 401, 'unauthenticated')
    await problem(
      await app.request(path, as('x'.repeat(MIN_TOKEN_LENGTH), method)),
      401,
      'unauthenticated',
    )
    await problem(await app.request(path, as(SERVICE, method)), 403, 'forbidden')
  })

  test('without a database: 500 internal', async () => {
    const bare = createApp({ internalAuth, now: () => T0 })
    await problem(await bare.request('/internal/social/sources', as(OPERATOR)), 500, 'internal')
  })
})
