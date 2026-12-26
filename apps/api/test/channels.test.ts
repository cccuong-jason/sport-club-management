import { createECDH, randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { Problem, PushTestResult, SmsWebhookAck } from '@scm/contract'
import {
  fakeSmsProvider,
  recordSms,
  schema,
  uuidv7,
  withNotifier,
  type Database,
  type FetchLike,
} from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'
import { createApp } from '../src/app'
import type { Authenticator } from '../src/auth'
import { fixedWindowLimiter } from '../src/rate-limit'
import { tokenMatches } from '../src/notifications'

/*
 * Player channel routes (ADR 0030) on PGlite: the test push, push receipts and the SMS
 * delivery report webhook, with every problem code.
 */

let db: Database
const auth: Authenticator = {
  authenticate: async (h) =>
    h?.startsWith('Bearer user:') ? { userId: h.slice('Bearer user:'.length) } : null,
}
const TOKEN = 'sms-webhook-token-for-tests-0123456789abcdef'
const NOW = new Date('2027-05-01T05:00:00Z')

const b64url = (b: Buffer) => b.toString('base64url')
/** Node drops leading zero bytes (1 key in 256); web-push only takes the full 32 bytes. */
const padded = (key: Buffer) => Buffer.concat([Buffer.alloc(32 - key.length), key])
function keyPair() {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  return { pub: b64url(ecdh.getPublicKey()), priv: b64url(padded(ecdh.getPrivateKey())) }
}
const vapid = keyPair()

const pushed: string[] = []
const pushFetch: FetchLike = async (url) => {
  pushed.push(url)
  return {
    status: url.includes('gone') ? 410 : 201,
    headers: { get: () => null },
    text: async () => '',
  }
}

const provider = fakeSmsProvider({ idPrefix: 'api' })
let app: ReturnType<typeof createApp>

type Club = { id: string; admin: string; member: string }
let alpha: Club
let beta: Club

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

async function seedNotification(clubId: string, recipientId: string) {
  const id = uuidv7()
  await db.insert(schema.notifications).values({
    id,
    clubId,
    recipientId,
    messageKey: 'matchCancelled',
    params: { opponent: 'Beta FC', venue: 'Pitch 7' },
    category: 'matches',
  })
  return id
}

function call(
  target: ReturnType<typeof createApp>,
  method: string,
  path: string,
  user?: string,
  body?: unknown,
) {
  return target.request(path, {
    method,
    headers: {
      ...(user ? { authorization: `Bearer user:${user}` } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

async function problem(res: Response, status: number, code: string) {
  expect(res.status).toBe(status)
  expect(res.headers.get('content-type')).toBe('application/problem+json')
  const p = Problem.parse(await res.json())
  expect(p.code).toBe(code)
  return p
}

async function subscribe(user: string, name: string) {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  const res = await call(app, 'POST', '/v1/me/push-subscriptions', user, {
    endpoint: `https://push.example.test/${name}`,
    keys: { p256dh: b64url(ecdh.getPublicKey()), auth: b64url(randomBytes(16)) },
  })
  expect(res.status).toBe(201)
}

beforeAll(async () => {
  db = await createPgliteDatabase('pglite://memory')
  await migratePglite(db)
  alpha = await seedClub('alpha')
  beta = await seedClub('beta')
  app = createApp({
    db,
    auth,
    vapidPublicKey: vapid.pub,
    webPush: {
      publicKey: vapid.pub,
      privateKey: vapid.priv,
      subject: 'mailto:ops@example.test',
      fetch: pushFetch,
    },
    sms: { provider, webhookToken: TOKEN },
    testPushLimiter: fixedWindowLimiter({ limit: 2, windowMs: 600_000 }),
    now: () => NOW,
  })
}, 180_000)

afterAll(async () => {
  await (db as unknown as { $client: { close(): Promise<void> } }).$client.close()
})

describe('test push', () => {
  const path = '/v1/me/push-subscriptions/test'

  test('without a token: 401', async () => {
    await problem(await call(app, 'POST', path), 401, 'unauthenticated')
  })

  test('no subscription: 409 no_push_subscription', async () => {
    await problem(await call(app, 'POST', path, beta.member), 409, 'no_push_subscription')
  })

  test('sends to every browser; a gone one is removed', async () => {
    await subscribe(alpha.admin, 'alpha-phone')
    await subscribe(alpha.admin, 'alpha-gone-laptop')
    const res = await call(app, 'POST', path, alpha.admin)
    expect(res.status).toBe(200)
    expect(PushTestResult.parse(await res.json())).toEqual({ devices: 2, delivered: 1, removed: 1 })
    expect(pushed.sort()).toEqual([
      'https://push.example.test/alpha-gone-laptop',
      'https://push.example.test/alpha-phone',
    ])
  })

  test('rate limited per user: 429 with retry-after', async () => {
    // One test push above; one more is allowed (the gone browser was deleted), the next refused.
    const second = await call(app, 'POST', path, alpha.admin)
    expect(await second.json()).toEqual({ devices: 1, delivered: 1, removed: 0 })
    const res = await call(app, 'POST', path, alpha.admin)
    await problem(res, 429, 'too_many_requests')
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0)
  })

  test('web push not configured: 503 channel_not_configured', async () => {
    const bare = createApp({ db, auth })
    await problem(await call(bare, 'POST', path, alpha.member), 503, 'channel_not_configured')
  })
})

describe('push receipts', () => {
  const receipt = (c: Club, id: string) => `/v1/clubs/${c.id}/notifications/${id}/receipt`

  test('the recipient records a receipt: 204, twice is fine', async () => {
    const id = await seedNotification(alpha.id, alpha.member)
    expect((await call(app, 'POST', receipt(alpha, id), alpha.member)).status).toBe(204)
    expect((await call(app, 'POST', receipt(alpha, id), alpha.member)).status).toBe(204)
    const [n] = await db.select().from(schema.notifications)
    expect(n).toBeDefined()
  })

  test('someone else’s, another club, a non-member: 404; bad id: 400; no token: 401', async () => {
    const id = await seedNotification(alpha.id, alpha.member)
    await problem(await call(app, 'POST', receipt(alpha, id), alpha.admin), 404, 'not_found')
    await problem(await call(app, 'POST', receipt(beta, id), beta.member), 404, 'not_found')
    await problem(await call(app, 'POST', receipt(alpha, id), beta.member), 404, 'not_found')
    await problem(
      await call(app, 'POST', receipt(alpha, 'nope'), alpha.member),
      400,
      'validation_failed',
    )
    await problem(await call(app, 'POST', receipt(alpha, id)), 401, 'unauthenticated')
  })
})

describe('SMS delivery report webhook', () => {
  const hook = (q: Record<string, string>, provider = 'fake') =>
    `/v1/webhooks/sms/${provider}?${new URLSearchParams(q).toString()}`

  test('token checks: missing or wrong is 401, nothing applied', async () => {
    await problem(
      await call(app, 'GET', hook({ id: 'x', status: 'delivered' })),
      401,
      'webhook_unauthorized',
    )
    await problem(
      await call(app, 'GET', hook({ id: 'x', status: 'delivered', token: `${TOKEN}x` })),
      401,
      'webhook_unauthorized',
    )
  })

  test('a known message is delivered once; a replay is counted as a duplicate', async () => {
    const id = uuidv7()
    await withNotifier(db, (tx) =>
      recordSms(tx, {
        id,
        purpose: 'notification',
        messageKey: 'matchCancelled',
        provider: 'fake',
        providerMessageId: 'api-77',
        to: '+84912345678',
        segments: 1,
        at: NOW,
      }),
    )
    const url = hook({ id: 'api-77', status: 'delivered', token: TOKEN })
    const first = await call(app, 'GET', url)
    expect(first.status).toBe(200)
    expect(SmsWebhookAck.parse(await first.json())).toEqual({
      received: 1,
      duplicates: 0,
      unmatched: 0,
    })
    const again = await call(app, 'GET', url)
    expect(await again.json()).toEqual({ received: 0, duplicates: 1, unmatched: 0 })
  })

  test('an unknown message id is acknowledged as unmatched (the provider must not retry)', async () => {
    const res = await call(app, 'GET', hook({ id: 'nobody', status: 'failed', token: TOKEN }))
    expect(await res.json()).toEqual({ received: 1, duplicates: 0, unmatched: 1 })
  })

  test('not a report of this provider: 400 webhook_malformed', async () => {
    await problem(
      await call(app, 'GET', hook({ status: 'lost', token: TOKEN })),
      400,
      'webhook_malformed',
    )
  })

  test('another provider than the configured one: 404; an unknown provider: 400', async () => {
    await problem(await call(app, 'GET', hook({ token: TOKEN }, 'esms')), 404, 'not_found')
    await problem(
      await call(app, 'GET', hook({ token: TOKEN }, 'twilio')),
      400,
      'validation_failed',
    )
  })

  test('SMS not configured, or no webhook token: 503 sms_not_configured', async () => {
    const bare = createApp({ db, auth })
    await problem(await call(bare, 'GET', hook({ token: TOKEN })), 503, 'sms_not_configured')
    const noToken = createApp({ db, auth, sms: { provider, webhookToken: null } })
    await problem(await call(noToken, 'GET', hook({ token: TOKEN })), 503, 'sms_not_configured')
  })

  test('token comparison is exact', () => {
    expect(tokenMatches(TOKEN, TOKEN)).toBe(true)
    expect(tokenMatches(undefined, TOKEN)).toBe(false)
    expect(tokenMatches('', TOKEN)).toBe(false)
    expect(tokenMatches(TOKEN.slice(0, -1), TOKEN)).toBe(false)
  })
})
