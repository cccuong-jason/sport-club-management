import { generateKeyPairSync } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { DeviceView, NotificationPreferences, Problem, PushTestResult } from '@scm/contract'
import { fcmClient, schema, type Database, type FetchLike } from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'
import { createApp } from '../src/app'
import type { Authenticator } from '../src/auth'
import { fixedWindowLimiter } from '../src/rate-limit'

/* The installed app's routes (ADR 0082) on PGlite: register, remove, test push. */

let db: Database
let app: ReturnType<typeof createApp>
let lan: string
let minh: string
const auth: Authenticator = {
  authenticate: async (h) =>
    h?.startsWith('Bearer user:') ? { userId: h.slice('Bearer user:'.length) } : null,
}
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const sent: string[] = []
const fetch: FetchLike = async (url, init) => {
  const oauth = url.includes('oauth2')
  if (!oauth)
    sent.push((JSON.parse(init.body as string) as { message: { token: string } }).message.token)
  return {
    status: 200,
    headers: { get: () => null },
    text: async () =>
      JSON.stringify(oauth ? { access_token: 'a', expires_in: 3600 } : { name: 'm' }),
  }
}
const fcm = fcmClient({
  serviceAccountJson: JSON.stringify({
    project_id: 'p',
    client_email: 'push@p.iam',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  }),
  fetch,
})

const token = (name: string) => `${name}:${'t'.repeat(40)}`
const body = (name: string, over = {}) => ({
  platform: 'android',
  token: token(name),
  locale: 'vi',
  ...over,
})
function call(method: string, path: string, user?: string, json?: unknown, target = app) {
  return target.request(path, {
    method,
    headers: {
      ...(user ? { authorization: `Bearer user:${user}` } : {}),
      ...(json !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: json === undefined ? undefined : JSON.stringify(json),
  })
}
async function problem(res: Response, status: number, code: string) {
  expect(res.status).toBe(status)
  const text = await res.text()
  expect(Problem.parse(JSON.parse(text)).code).toBe(code)
  return text
}

beforeAll(async () => {
  db = await createPgliteDatabase('pglite://memory')
  await migratePglite(db)
  const users = await db
    .insert(schema.users)
    .values(['lan', 'minh'].map((n) => ({ name: n, email: `${n}@example.test` })))
    .returning({ id: schema.users.id })
  lan = users[0]!.id
  minh = users[1]!.id
  app = createApp({
    db,
    auth,
    fcm,
    testPushLimiter: fixedWindowLimiter({ limit: 2, windowMs: 600_000 }),
    now: () => new Date('2027-05-01T05:00:00Z'),
  })
}, 180_000)
afterAll(async () => {
  await (db as unknown as { $client: { close(): Promise<void> } }).$client.close()
})

describe('POST /v1/me/devices', () => {
  test('201 for a new device, 200 for the same one again; the token never comes back', async () => {
    const first = await call('POST', '/v1/me/devices', lan, body('lan'))
    expect(first.status).toBe(201)
    const text = await first.text()
    expect(text).not.toContain(token('lan'))
    const view = DeviceView.parse(JSON.parse(text))
    expect(Object.keys(JSON.parse(text) as object).sort()).toEqual([
      'createdAt',
      'id',
      'locale',
      'platform',
    ])
    const again = await call('POST', '/v1/me/devices', lan, body('lan', { locale: 'en' }))
    expect(again.status).toBe(200)
    expect(await again.json()).toEqual({ ...view, locale: 'en' })
  })

  test('a phone that changes hands: 201 for the next person, 404 for the one before', async () => {
    const mine = DeviceView.parse(
      await (await call('POST', '/v1/me/devices', lan, body('family'))).json(),
    )
    const res = await call('POST', '/v1/me/devices', minh, body('family'))
    expect(res.status).toBe(201)
    const theirs = DeviceView.parse(await res.json())
    await problem(await call('DELETE', `/v1/me/devices/${mine.id}`, lan), 404, 'not_found')
    await problem(await call('DELETE', `/v1/me/devices/${theirs.id}`, lan), 404, 'not_found')
    expect((await call('DELETE', `/v1/me/devices/${theirs.id}`, minh)).status).toBe(204)
    await problem(await call('DELETE', `/v1/me/devices/${theirs.id}`, minh), 404, 'not_found')
  })

  test('refusals: no session, no JSON, and values outside the contract without echoing the token', async () => {
    await problem(
      await call('POST', '/v1/me/devices', undefined, body('x')),
      401,
      'unauthenticated',
    )
    await problem(await call('POST', '/v1/me/devices', lan), 400, 'bad_request')
    for (const bad of [{ platform: 'web' }, { locale: 'fr' }, { token: 'short' }]) {
      const res = await call('POST', '/v1/me/devices', lan, body('bad', bad))
      expect(await problem(res, 400, 'validation_failed')).not.toContain(token('bad'))
    }
    const spaced = `secret token ${'t'.repeat(40)}`
    const res = await call('POST', '/v1/me/devices', lan, body('x', { token: spaced }))
    expect(await problem(res, 400, 'validation_failed')).not.toContain('secret')
    await problem(await call('DELETE', '/v1/me/devices/nope', lan), 400, 'validation_failed')
    await problem(await call('DELETE', `/v1/me/devices/${lan}`), 401, 'unauthenticated')
  })
})

describe('POST /v1/me/devices/test', () => {
  const path = '/v1/me/devices/test'
  test('sends to the caller’s phones only; without one 409; then 429', async () => {
    await problem(await call('POST', path), 401, 'unauthenticated')
    const res = await call('POST', path, lan)
    expect(res.status).toBe(200)
    expect(PushTestResult.parse(await res.json())).toEqual({ devices: 1, delivered: 1, removed: 0 })
    expect(sent).toEqual([token('lan')])
    await problem(await call('POST', path, minh), 409, 'no_push_subscription')
    await call('POST', path, lan)
    const limited = await call('POST', path, lan)
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0)
    await problem(limited, 429, 'too_many_requests')
    // Browsers and phones share the budget.
    await problem(
      await call('POST', '/v1/me/push-subscriptions/test', lan),
      429,
      'too_many_requests',
    )
  })

  test('without a service account, or with an iPhone only: 503 channel_not_configured', async () => {
    const bare = createApp({ db, auth })
    await problem(await call('POST', path, lan, undefined, bare), 503, 'channel_not_configured')
    await call('POST', '/v1/me/devices', minh, body('iphone', { platform: 'ios' }))
    await problem(await call('POST', path, minh), 503, 'channel_not_configured')
  })
})

test('the app’s push is a preference of its own, on like web push until switched off', async () => {
  const path = '/v1/me/notification-preferences'
  const read = async (res: Response) => {
    const p = NotificationPreferences.parse(await res.json())
    const on = (channel: string) =>
      p.channels.filter((c) => c.channel === channel && c.enabled).map((c) => c.category)
    return { web: on('web_push'), app: on('mobile_push') }
  }
  const before = await read(await call('GET', path, lan))
  expect(before.app).toEqual(before.web)
  expect(before.app).toHaveLength(5)
  const channels = [{ category: 'venues', channel: 'mobile_push', enabled: false }]
  const after = await read(await call('PUT', path, lan, { channels }))
  expect(after.web).toHaveLength(5)
  expect(after.app).toHaveLength(4)
})
