import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { MeView, PhoneStatusView, Problem } from '@scm/contract'
import {
  deleteOwnAccount,
  createConfigReader,
  DEFAULT_PHONE_VERIFICATION_CONFIG,
  fakeSmsProvider,
  phoneVerificationLimiters,
  publishConfig,
  schema,
  smsOtpSender,
  type Database,
} from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'
import { createApp } from '../src/app'
import {
  clerkAuthenticator,
  sessionAuthenticator,
  type Identity,
  type IdentityDirectory,
} from '../src/auth'

/*
 * The caller over HTTP (ADR 0041): sign-up on the first call (a fake token verifier and
 * identity directory stand in for Clerk) and the phone verification routes (the fake SMS
 * provider).
 */

let db: Database
let clock = new Date('2027-06-01T12:00:00Z')
const sec = (s: number) => new Date(new Date('2027-06-01T12:00:00Z').getTime() + s * 1000)

/** Tokens are "tok:<clerkId>"; anything else is invalid. */
const verify = async (token: string) => (token.startsWith('tok:') ? token.slice(4) : null)

const people = new Map<string, Identity>()
let lookups = 0
let directoryDown = false
const directory: IdentityDirectory = {
  async lookup(clerkId) {
    lookups++
    // Slow enough that concurrent first calls overlap.
    await new Promise((r) => setTimeout(r, 5))
    if (directoryDown) throw new Error('down')
    return people.get(clerkId) ?? null
  },
}
const person = (clerkId: string, over: Partial<Identity> = {}): Identity => {
  const p = {
    clerkId,
    email: `${clerkId}@example.test`,
    emailVerified: true,
    name: clerkId,
    ...over,
  }
  people.set(clerkId, p)
  return p
}

const provider = fakeSmsProvider({ idPrefix: 'api-phone' })
let app: ReturnType<typeof createApp>
let unconfigured: ReturnType<typeof createApp>

function call(
  a: ReturnType<typeof createApp>,
  method: string,
  path: string,
  token?: string,
  body?: unknown,
  ip?: string,
) {
  const headers: Record<string, string> = {}
  if (token) headers.authorization = `Bearer ${token}`
  if (ip) headers['x-forwarded-for'] = ip
  if (body !== undefined) headers['content-type'] = 'application/json'
  return a.request(path, {
    method,
    headers,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })
}

async function ok<T>(res: Response, parse: { parse: (v: unknown) => T }, status = 200) {
  const text = await res.text()
  expect(res.status, text).toBe(status)
  return parse.parse(JSON.parse(text))
}

async function problem(res: Response, status: number, code: string) {
  const text = await res.text()
  expect(res.status, text).toBe(status)
  expect(res.headers.get('content-type')).toBe('application/problem+json')
  const p = Problem.parse(JSON.parse(text))
  expect(p.code).toBe(code)
  return p
}

beforeAll(async () => {
  db = await createPgliteDatabase('pglite://memory')
  await migratePglite(db)
  const auth = sessionAuthenticator(db, { verify, directory })
  app = createApp({
    db,
    auth,
    now: () => clock,
    phone: {
      otp: smsOtpSender({ provider }),
      codeSecret: 'c'.repeat(40),
      limiters: phoneVerificationLimiters(db),
      newCode: () => '424242',
    },
  })
  unconfigured = createApp({ db, auth, now: () => clock })
}, 180_000)

afterAll(async () => {
  await (db as unknown as { $client: { close(): Promise<void> } }).$client.close()
})

describe('sign-up on the first call', () => {
  test('creates the user once; later calls do not ask the provider again', async () => {
    person('user_first', { name: 'First Player', email: 'First@Example.test' })
    const me = await ok(await call(app, 'GET', '/v1/me', 'tok:user_first'), MeView)
    expect(me).toMatchObject({
      name: 'First Player',
      email: 'first@example.test',
      phoneNumber: null,
      phoneVerified: false,
    })
    const before = lookups
    expect((await ok(await call(app, 'GET', '/v1/me', 'tok:user_first'), MeView)).id).toBe(me.id)
    expect(lookups).toBe(before)
  })

  test('concurrent first calls create one user', async () => {
    person('user_burst')
    const before = lookups
    const res = await Promise.all(
      Array.from({ length: 10 }, () => call(app, 'GET', '/v1/me', 'tok:user_burst')),
    )
    const ids = await Promise.all(res.map(async (r) => (await ok(r, MeView)).id))
    expect(new Set(ids).size).toBe(1)
    expect(lookups - before).toBe(1)
    expect(
      (await db.select().from(schema.users)).filter((u) => u.clerkId === 'user_burst'),
    ).toHaveLength(1)
  })

  test('two API instances racing create one user too', async () => {
    person('user_two_instances')
    const other = createApp({
      db,
      auth: sessionAuthenticator(db, { verify, directory }),
      now: () => clock,
    })
    const [a, b] = await Promise.all([
      call(app, 'GET', '/v1/me', 'tok:user_two_instances'),
      call(other, 'GET', '/v1/me', 'tok:user_two_instances'),
    ])
    expect((await ok(a, MeView)).id).toBe((await ok(b, MeView)).id)
  })

  test('refusals: no token, a bad token, an unknown identity, unverified email, conflicts, provider down', async () => {
    await problem(await call(app, 'GET', '/v1/me'), 401, 'unauthenticated')
    await problem(await call(app, 'GET', '/v1/me', 'garbage'), 401, 'unauthenticated')
    await problem(await call(app, 'GET', '/v1/me', 'tok:user_nobody'), 401, 'unauthenticated')
    person('user_unverified', { emailVerified: false })
    await problem(
      await call(app, 'GET', '/v1/me', 'tok:user_unverified'),
      403,
      'identity_email_unverified',
    )
    person('user_noemail', { email: null })
    await problem(
      await call(app, 'GET', '/v1/me', 'tok:user_noemail'),
      403,
      'identity_email_unverified',
    )
    person('user_thief', { email: 'first@example.test' })
    await problem(
      await call(app, 'GET', '/v1/me', 'tok:user_thief'),
      409,
      'identity_email_conflict',
    )
    person('user_later')
    directoryDown = true
    try {
      await problem(
        await call(app, 'GET', '/v1/me', 'tok:user_later'),
        503,
        'identity_provider_unavailable',
      )
    } finally {
      directoryDown = false
    }
    // Recovers once the provider is back.
    await ok(await call(app, 'GET', '/v1/me', 'tok:user_later'), MeView)
  })

  test('a deleted account is not made again by a session that still works', async () => {
    person('user_gone')
    const me = await ok(await call(app, 'GET', '/v1/me', 'tok:user_gone'), MeView)
    await deleteOwnAccount(db, { userId: me.id })
    await problem(await call(app, 'GET', '/v1/me', 'tok:user_gone'), 403, 'account_deleted')
    // The same address signs up again under a new identity.
    person('user_back', { email: me.email! })
    expect((await ok(await call(app, 'GET', '/v1/me', 'tok:user_back'), MeView)).id).not.toBe(me.id)
  })

  test('without a directory, unknown identities stay unauthenticated', async () => {
    person('user_nodir')
    const noSignUp = createApp({ db, auth: sessionAuthenticator(db, { verify }), now: () => clock })
    await problem(await call(noSignUp, 'GET', '/v1/me', 'tok:user_nodir'), 401, 'unauthenticated')
  })

  test('the Clerk wiring refuses invalid tokens without calling out', async () => {
    const clerk = clerkAuthenticator(db, { secretKey: 'sk_test_' + 'x'.repeat(40) })
    expect(await clerk.authenticate('Bearer not.a.jwt')).toBeNull()
    expect(await clerk.authenticate(undefined)).toBeNull()
    expect(await clerk.authenticate('Basic abc')).toBeNull()
  })
})

describe('phone verification', () => {
  test('start, cooldown, confirm; status everywhere', async () => {
    person('user_phone')
    const tok = 'tok:user_phone'
    const started = await ok(
      await call(
        app,
        'POST',
        '/v1/me/phone/verification',
        tok,
        { phoneNumber: '0961 111 222' },
        '203.0.113.5',
      ),
      PhoneStatusView,
      202,
    )
    expect(started).toMatchObject({
      verified: false,
      pending: { network: 'viettel', attemptsLeft: 5 },
    })
    expect(JSON.stringify(started)).not.toContain('424242')
    expect(provider.sent.at(-1)!.text).toContain('424242')
    clock = sec(10)
    const p = await problem(
      await call(app, 'POST', '/v1/me/phone/verification', tok, { phoneNumber: '0961111222' }),
      429,
      'phone_resend_cooldown',
    )
    expect(p.status).toBe(429)
    const res = await call(app, 'POST', '/v1/me/phone/verification', tok, {
      phoneNumber: '0961111222',
    })
    expect(Number(res.headers.get('retry-after'))).toBe(50)
    await problem(
      await call(app, 'POST', '/v1/me/phone/verification/confirm', tok, { code: '000000' }),
      400,
      'phone_code_invalid',
    )
    await problem(
      await call(app, 'POST', '/v1/me/phone/verification/confirm', tok, { code: 'abc' }),
      400,
      'validation_failed',
    )
    const done = await ok(
      await call(app, 'POST', '/v1/me/phone/verification/confirm', tok, { code: '424242' }),
      PhoneStatusView,
    )
    expect(done).toMatchObject({ phoneNumber: '+84961111222', verified: true, pending: null })
    expect((await ok(await call(app, 'GET', '/v1/me/phone', tok), PhoneStatusView)).verified).toBe(
      true,
    )
    expect((await ok(await call(app, 'GET', '/v1/me', tok), MeView)).phoneVerified).toBe(true)
    await problem(
      await call(app, 'POST', '/v1/me/phone/verification/confirm', tok, { code: '111111' }),
      409,
      'phone_verification_not_pending',
    )
  })

  test('refusals: not signed in, bad input, not a mobile, not configured', async () => {
    person('user_phone2')
    const tok = 'tok:user_phone2'
    await problem(await call(app, 'GET', '/v1/me/phone'), 401, 'unauthenticated')
    await problem(
      await call(app, 'POST', '/v1/me/phone/verification', undefined, {
        phoneNumber: '0961111333',
      }),
      401,
      'unauthenticated',
    )
    await problem(
      await call(app, 'POST', '/v1/me/phone/verification', tok, '{'),
      400,
      'bad_request',
    )
    await problem(
      await call(app, 'POST', '/v1/me/phone/verification', tok, { phoneNumber: 1 }),
      400,
      'validation_failed',
    )
    await problem(
      await call(app, 'POST', '/v1/me/phone/verification', tok, { phoneNumber: '028 3822 1234' }),
      400,
      'phone_not_mobile',
    )
    await problem(
      await call(unconfigured, 'POST', '/v1/me/phone/verification', tok, {
        phoneNumber: '0961111333',
      }),
      503,
      'phone_verification_not_configured',
    )
    await problem(
      await call(unconfigured, 'POST', '/v1/me/phone/verification/confirm', tok, {
        code: '123456',
      }),
      503,
      'phone_verification_not_configured',
    )
    // Status works without SMS.
    expect(
      (await ok(await call(unconfigured, 'GET', '/v1/me/phone', tok), PhoneStatusView)).verified,
    ).toBe(false)
  })

  test('tunables come from the config store per request (ADR 0044)', async () => {
    const live = createApp({
      db,
      auth: sessionAuthenticator(db, { verify, directory }),
      now: () => clock,
      // No cache: a published version applies to the next request.
      config: createConfigReader(db, { ttlMs: 0 }),
      phone: {
        otp: smsOtpSender({ provider }),
        codeSecret: 'c'.repeat(40),
        newCode: () => '424242',
      },
    })
    person('user_live_phone')
    const tok = 'tok:user_live_phone'
    const admin = { kind: 'cli', name: 'test', role: 'admin' } as const
    const v = await publishConfig(db, admin, 'phone_verification', {
      document: {
        ...DEFAULT_PHONE_VERIFICATION_CONFIG,
        maxAttemptsPerCode: 2,
        resendCooldownSeconds: 15,
      },
      baseVersion: 0,
    })
    clock = sec(1000)
    const started = await ok(
      await call(live, 'POST', '/v1/me/phone/verification', tok, { phoneNumber: '0961 333 444' }),
      PhoneStatusView,
      202,
    )
    expect(started.pending).toMatchObject({ attemptsLeft: 2 })
    // The published 15 s cooldown, not the default 60 s.
    clock = sec(1016)
    await ok(
      await call(live, 'POST', '/v1/me/phone/verification', tok, { phoneNumber: '0961333444' }),
      PhoneStatusView,
      202,
    )
    await publishConfig(db, admin, 'phone_verification', {
      document: DEFAULT_PHONE_VERIFICATION_CONFIG,
      baseVersion: v.version,
    })
  })
})
