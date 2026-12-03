import { createECDH, randomBytes } from 'node:crypto'
import { describe, expect, test } from 'vitest'
import {
  channelsFromEnv,
  classifyHttpStatus,
  FakeChannel,
  fakeChannels,
  networkFailure,
  normalizeVnPhone,
  parseZnsTemplates,
  postmarkEmailChannel,
  pushTtlSeconds,
  retryAfterMs,
  webPushChannel,
  zaloZnsChannel,
  type FetchLike,
  type OutboundNotification,
} from '../../src/notifications'

type Call = {
  url: string
  method: string
  headers: Record<string, string>
  body?: string | Uint8Array
}

/** A fetch that records requests and replays scripted responses (fixtures). */
function fixtureFetch(
  ...responses: Array<{ status: number; body?: string; headers?: Record<string, string> } | Error>
) {
  const calls: Call[] = []
  const fn: FetchLike = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body })
    const r = responses.shift() ?? { status: 200, body: '{}' }
    if (r instanceof Error) throw r
    return {
      status: r.status,
      headers: { get: (n: string) => r.headers?.[n.toLowerCase()] ?? null },
      text: async () => r.body ?? '',
    }
  }
  return { fn, calls }
}

const b64url = (b: Buffer) => b.toString('base64url')
function browserKeys() {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  return { p256dh: b64url(ecdh.getPublicKey()), auth: b64url(randomBytes(16)) }
}
function vapidKeys() {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  return { publicKey: b64url(ecdh.getPublicKey()), privateKey: b64url(ecdh.getPrivateKey()) }
}

const msg = (over: Partial<OutboundNotification> = {}): OutboundNotification => ({
  deliveryId: '01a23ce4-7997-7154-b723-ca97fa14a9b7',
  attempt: 1,
  channel: 'web_push',
  clubId: '11111111-1111-4111-8111-111111111111',
  notificationId: '01a23ce4-7997-7154-b723-ca97fa14a9b8',
  category: 'matches',
  messageKey: 'matchAccepted',
  params: { opponent: 'Guest FC', amount: 200000 },
  link: null,
  timeCritical: false,
  expiresAt: null,
  recipient: { userId: 'u1', email: 'a@example.test', phone: '0912 345 678', push: [] },
  ...over,
})

describe('shared helpers', () => {
  test('Retry-After in seconds or as an HTTP date', () => {
    const now = new Date('2027-03-01T00:00:00Z')
    expect(retryAfterMs(null)).toBeNull()
    expect(retryAfterMs('')).toBeNull()
    expect(retryAfterMs('120')).toBe(120_000)
    expect(retryAfterMs('0.5')).toBe(500)
    expect(retryAfterMs('Mon, 01 Mar 2027 00:01:00 GMT', now)).toBe(60_000)
    expect(retryAfterMs('Sun, 28 Feb 2027 00:00:00 GMT', now)).toBe(0)
    expect(retryAfterMs('soon')).toBeNull()
  })

  test('HTTP status classification', () => {
    expect(classifyHttpStatus(201, null)).toEqual({ ok: true })
    expect(classifyHttpStatus(429, 5000)).toEqual({
      ok: false,
      code: 'rate_limited',
      retryAfterMs: 5000,
    })
    expect(classifyHttpStatus(408, null)).toEqual({ ok: false, code: 'timeout' })
    expect(classifyHttpStatus(503, 1000)).toEqual({
      ok: false,
      code: 'provider_unavailable',
      retryAfterMs: 1000,
    })
    expect(classifyHttpStatus(401, null)).toEqual({ ok: false, code: 'channel_not_configured' })
    expect(classifyHttpStatus(403, null)).toEqual({ ok: false, code: 'channel_not_configured' })
    expect(classifyHttpStatus(404, null)).toEqual({ ok: false, code: 'invalid_address' })
    expect(classifyHttpStatus(410, null)).toEqual({ ok: false, code: 'invalid_address' })
    expect(classifyHttpStatus(400, null)).toEqual({ ok: false, code: 'rejected' })
  })

  test('network errors and timeouts', () => {
    const abort = new Error('aborted')
    abort.name = 'AbortError'
    const timeout = new Error('t')
    timeout.name = 'TimeoutError'
    expect(networkFailure(abort)).toEqual({ ok: false, code: 'timeout' })
    expect(networkFailure(timeout)).toEqual({ ok: false, code: 'timeout' })
    expect(networkFailure(new TypeError('fetch failed'))).toEqual({
      ok: false,
      code: 'network_error',
    })
    expect(networkFailure('weird')).toEqual({ ok: false, code: 'network_error' })
  })

  test('push TTL: a day by default, until expiry otherwise, at least a minute', () => {
    const now = new Date('2027-03-01T00:00:00Z')
    expect(pushTtlSeconds(null, now)).toBe(86400)
    expect(pushTtlSeconds(new Date(now.getTime() + 3600_000), now)).toBe(3600)
    expect(pushTtlSeconds(new Date(now.getTime() + 5 * 86400_000), now)).toBe(86400)
    expect(pushTtlSeconds(new Date(now.getTime() - 1000), now)).toBe(60)
  })
})

describe('fake channels', () => {
  test('record messages and replay scripted outcomes in order', async () => {
    const f = new FakeChannel('zalo').respond({ ok: false, code: 'timeout' }, () => ({
      ok: true,
      providerMessageId: 'x',
    }))
    expect(await f.send(msg())).toEqual({ ok: false, code: 'timeout' })
    expect(await f.send(msg())).toEqual({ ok: true, providerMessageId: 'x' })
    expect(await f.send(msg())).toEqual({ ok: true, providerMessageId: 'fake-3' })
    expect(f.sent).toHaveLength(3)
    expect(Object.keys(fakeChannels()).sort()).toEqual(['email', 'web_push', 'zalo'])
  })
})

describe('web push', () => {
  const vapid = vapidKeys()
  const cfg = { ...vapid, subject: 'mailto:ops@example.test' }
  const target = (id: string) => ({
    id,
    endpoint: `https://push.example.test/${id}`,
    ...browserKeys(),
  })

  test('without keys: channel_not_configured; without subscriptions: no_address', async () => {
    const c = webPushChannel({})
    expect(c.configured).toBe(false)
    expect(await c.send(msg())).toEqual({ ok: false, code: 'channel_not_configured' })
    expect(await webPushChannel(cfg).send(msg())).toEqual({ ok: false, code: 'no_address' })
  })

  test('sends an encrypted, VAPID-signed request per subscription', async () => {
    const f = fixtureFetch({ status: 201 }, { status: 201 })
    const c = webPushChannel({ ...cfg, fetch: f.fn })
    const r = await c.send(
      msg({
        timeCritical: true,
        expiresAt: new Date(Date.now() + 2 * 3600_000),
        recipient: { userId: 'u', email: null, phone: null, push: [target('s1'), target('s2')] },
      }),
    )
    expect(r).toMatchObject({
      ok: true,
      deliveredSubscriptionIds: ['s1', 's2'],
      goneSubscriptionIds: [],
    })
    expect(f.calls.map((x) => x.url)).toEqual([
      'https://push.example.test/s1',
      'https://push.example.test/s2',
    ])
    const h = f.calls[0]!.headers
    expect(f.calls[0]!.method).toBe('POST')
    expect(h['Content-Encoding']).toBe('aes128gcm')
    expect(h.Urgency).toBe('high')
    expect(Number(h.TTL)).toBeGreaterThan(7000)
    expect(Number(h.TTL)).toBeLessThanOrEqual(7200)
    expect(h.Authorization).toMatch(
      new RegExp(`^vapid t=[\\w-]+\\.[\\w-]+\\.[\\w-]+, k=${vapid.publicKey}$`),
    )
    // The body is ciphertext: the message key never travels in clear.
    const body = Buffer.from(f.calls[0]!.body as Uint8Array).toString('latin1')
    expect(body).not.toContain('matchAccepted')
  })

  test('one browser gone, one fine: success, and the gone one is reported', async () => {
    const f = fixtureFetch({ status: 410 }, { status: 201 })
    const r = await webPushChannel({ ...cfg, fetch: f.fn }).send(
      msg({
        recipient: { userId: 'u', email: null, phone: null, push: [target('old'), target('new')] },
      }),
    )
    expect(r).toMatchObject({
      ok: true,
      goneSubscriptionIds: ['old'],
      deliveredSubscriptionIds: ['new'],
    })
  })

  test('all gone: subscription_gone (permanent)', async () => {
    const f = fixtureFetch({ status: 404 }, { status: 410 })
    const r = await webPushChannel({ ...cfg, fetch: f.fn }).send(
      msg({
        recipient: { userId: 'u', email: null, phone: null, push: [target('a'), target('b')] },
      }),
    )
    expect(r).toMatchObject({
      ok: false,
      code: 'subscription_gone',
      goneSubscriptionIds: ['a', 'b'],
    })
  })

  test('a retryable failure wins over a permanent one; Retry-After is kept', async () => {
    const f = fixtureFetch({ status: 413 }, { status: 429, headers: { 'retry-after': '30' } })
    const r = await webPushChannel({ ...cfg, fetch: f.fn }).send(
      msg({
        recipient: { userId: 'u', email: null, phone: null, push: [target('a'), target('b')] },
      }),
    )
    expect(r).toMatchObject({ ok: false, code: 'rate_limited', retryAfterMs: 30_000 })
    const f2 = fixtureFetch({ status: 413 })
    const r2 = await webPushChannel({ ...cfg, fetch: f2.fn }).send(
      msg({ recipient: { userId: 'u', email: null, phone: null, push: [target('a')] } }),
    )
    expect(r2).toMatchObject({ ok: false, code: 'rejected' })
    const f3 = fixtureFetch(new TypeError('fetch failed'))
    const r3 = await webPushChannel({ ...cfg, fetch: f3.fn }).send(
      msg({ recipient: { userId: 'u', email: null, phone: null, push: [target('a')] } }),
    )
    expect(r3).toMatchObject({ ok: false, code: 'network_error' })
  })

  test('broken subscription keys are treated as gone; broken VAPID keys as not configured', async () => {
    const f = fixtureFetch()
    const bad = {
      id: 'bad',
      endpoint: 'https://push.example.test/bad',
      p256dh: 'AAAA',
      auth: 'AAAA',
    }
    const r = await webPushChannel({ ...cfg, fetch: f.fn }).send(
      msg({ recipient: { userId: 'u', email: null, phone: null, push: [bad] } }),
    )
    expect(r).toMatchObject({ ok: false, code: 'subscription_gone', goneSubscriptionIds: ['bad'] })
    const r2 = await webPushChannel({
      publicKey: 'nope',
      privateKey: 'nope',
      subject: 'mailto:x@y.z',
      fetch: f.fn,
    }).send(msg({ recipient: { userId: 'u', email: null, phone: null, push: [target('a')] } }))
    expect(r2).toEqual({ ok: false, code: 'channel_not_configured' })
    expect(f.calls).toHaveLength(0)
  })
})

describe('Zalo ZNS', () => {
  const templates = { matchAccepted: '312345' }

  test('Vietnamese mobile numbers to 84xxxxxxxxx', () => {
    expect(normalizeVnPhone('0912345678')).toBe('84912345678')
    expect(normalizeVnPhone('+84 912 345 678')).toBe('84912345678')
    expect(normalizeVnPhone('84-912-345-678')).toBe('84912345678')
    expect(normalizeVnPhone('(091) 234.5678')).toBe('84912345678')
    expect(normalizeVnPhone('0312345678')).toBe('84312345678')
    expect(normalizeVnPhone('0212345678')).toBeNull() // landline prefix
    expect(normalizeVnPhone('091234567')).toBeNull()
    expect(normalizeVnPhone('+1 415 555 0100')).toBeNull()
    expect(normalizeVnPhone(null)).toBeNull()
    expect(normalizeVnPhone('')).toBeNull()
  })

  test('refusals before any request', async () => {
    const f = fixtureFetch()
    expect(await zaloZnsChannel({}).send(msg())).toEqual({
      ok: false,
      code: 'channel_not_configured',
    })
    expect(
      await zaloZnsChannel({ accessToken: async () => null, fetch: f.fn }).send(msg()),
    ).toEqual({
      ok: false,
      code: 'channel_not_configured',
    })
    expect(await zaloZnsChannel({ accessToken: 't', fetch: f.fn }).send(msg())).toEqual({
      ok: false,
      code: 'template_not_configured',
    })
    const c = zaloZnsChannel({ accessToken: 't', templates, fetch: f.fn })
    expect(
      await c.send(msg({ recipient: { userId: 'u', email: null, phone: null, push: [] } })),
    ).toEqual({
      ok: false,
      code: 'no_address',
    })
    expect(
      await c.send(msg({ recipient: { userId: 'u', email: null, phone: '123', push: [] } })),
    ).toEqual({
      ok: false,
      code: 'invalid_address',
    })
    expect(f.calls).toHaveLength(0)
  })

  test('sends the template with string params and the delivery id as tracking id', async () => {
    const f = fixtureFetch({
      status: 200,
      body: JSON.stringify({ error: 0, message: 'Success', data: { msg_id: 'm-1' } }),
    })
    const c = zaloZnsChannel({ accessToken: async () => 'tok', templates, fetch: f.fn })
    expect(c.configured).toBe(true)
    expect(await c.send(msg({ channel: 'zalo' }))).toEqual({ ok: true, providerMessageId: 'm-1' })
    const call = f.calls[0]!
    expect(call.url).toBe('https://business.openapi.zalo.me/message/template')
    expect(call.headers.access_token).toBe('tok')
    expect(JSON.parse(call.body as string)).toEqual({
      phone: '84912345678',
      template_id: '312345',
      template_data: { opponent: 'Guest FC', amount: '200000' },
      tracking_id: '01a23ce4-7997-7154-b723-ca97fa14a9b7',
    })
  })

  test('provider answers are classified', async () => {
    const cases: Array<
      [{ status: number; body?: string; headers?: Record<string, string> }, object]
    > = [
      [
        { status: 200, body: '{"error":0,"data":{}}' },
        { ok: true, providerMessageId: null },
      ],
      [
        { status: 200, body: '{"error":-124}' },
        { ok: false, code: 'channel_not_configured' },
      ],
      [
        { status: 200, body: '{"error":-108}' },
        { ok: false, code: 'invalid_address' },
      ],
      [
        { status: 200, body: '{"error":-118}' },
        { ok: false, code: 'invalid_address' },
      ],
      [
        { status: 200, body: '{"error":-1}' },
        { ok: false, code: 'provider_unavailable' },
      ],
      [
        { status: 200, body: '{"error":-999}' },
        { ok: false, code: 'rejected' },
      ],
      [
        { status: 200, body: '{"message":"?"}' },
        { ok: false, code: 'unknown' },
      ],
      [
        { status: 200, body: 'not json' },
        { ok: false, code: 'unknown' },
      ],
      [{ status: 502 }, { ok: false, code: 'provider_unavailable', retryAfterMs: null }],
      [
        { status: 429, headers: { 'retry-after': '60' } },
        { ok: false, code: 'rate_limited', retryAfterMs: 60_000 },
      ],
    ]
    for (const [res, expected] of cases) {
      const f = fixtureFetch(res)
      expect(
        await zaloZnsChannel({ accessToken: 't', templates, fetch: f.fn }).send(msg()),
      ).toEqual(expected)
    }
    const f = fixtureFetch(new TypeError('fetch failed'))
    expect(await zaloZnsChannel({ accessToken: 't', templates, fetch: f.fn }).send(msg())).toEqual({
      ok: false,
      code: 'network_error',
    })
  })
})

describe('email (Postmark templates)', () => {
  const cfg = { serverToken: 'pm-token', from: 'noreply@example.test' }

  test('refusals before any request', async () => {
    expect(await postmarkEmailChannel({}).send(msg())).toEqual({
      ok: false,
      code: 'channel_not_configured',
    })
    expect(await postmarkEmailChannel({ serverToken: 'x' }).send(msg())).toEqual({
      ok: false,
      code: 'channel_not_configured',
    })
    const c = postmarkEmailChannel(cfg)
    expect(
      await c.send(msg({ recipient: { userId: 'u', email: null, phone: null, push: [] } })),
    ).toEqual({
      ok: false,
      code: 'no_address',
    })
    expect(
      await c.send(msg({ recipient: { userId: 'u', email: 'nope', phone: null, push: [] } })),
    ).toEqual({
      ok: false,
      code: 'invalid_address',
    })
  })

  test('sends a template by alias with params, locale and metadata', async () => {
    const f = fixtureFetch({ status: 200, body: '{"ErrorCode":0,"MessageID":"pm-1"}' })
    const r = await postmarkEmailChannel({ ...cfg, fetch: f.fn }).send(
      msg({ channel: 'email', link: '/m/1' }),
    )
    expect(r).toEqual({ ok: true, providerMessageId: 'pm-1' })
    expect(f.calls[0]!.headers['x-postmark-server-token']).toBe('pm-token')
    expect(JSON.parse(f.calls[0]!.body as string)).toEqual({
      From: 'noreply@example.test',
      To: 'a@example.test',
      TemplateAlias: 'scm-matchAccepted',
      TemplateModel: { opponent: 'Guest FC', amount: 200000, locale: 'vi', link: '/m/1' },
      MessageStream: 'outbound',
      Tag: 'matches',
      Metadata: { deliveryId: '01a23ce4-7997-7154-b723-ca97fa14a9b7' },
    })
  })

  test('provider answers are classified', async () => {
    const cases: Array<
      [{ status: number; body?: string; headers?: Record<string, string> }, object]
    > = [
      [
        { status: 200, body: '{"ErrorCode":0}' },
        { ok: true, providerMessageId: null },
      ],
      [
        { status: 422, body: '{"ErrorCode":406}' },
        { ok: false, code: 'invalid_address' },
      ],
      [
        { status: 422, body: '{"ErrorCode":300}' },
        { ok: false, code: 'invalid_address' },
      ],
      [
        { status: 422, body: '{"ErrorCode":1101}' },
        { ok: false, code: 'template_not_configured' },
      ],
      [
        { status: 422, body: '{"ErrorCode":1100}' },
        { ok: false, code: 'template_not_configured' },
      ],
      [
        { status: 422, body: '{"ErrorCode":1}' },
        { ok: false, code: 'rejected' },
      ],
      [
        { status: 401, body: '{"ErrorCode":10}' },
        { ok: false, code: 'channel_not_configured' },
      ],
      [
        { status: 429, headers: { 'retry-after': '5' } },
        { ok: false, code: 'rate_limited', retryAfterMs: 5000 },
      ],
      [
        { status: 503, body: '<html>' },
        { ok: false, code: 'provider_unavailable', retryAfterMs: null },
      ],
      [
        { status: 200, body: '{"ErrorCode":5}' },
        { ok: false, code: 'provider_unavailable', retryAfterMs: null },
      ],
    ]
    for (const [res, expected] of cases) {
      const f = fixtureFetch(res)
      expect(await postmarkEmailChannel({ ...cfg, fetch: f.fn }).send(msg())).toEqual(expected)
    }
    const f = fixtureFetch(new TypeError('fetch failed'))
    expect(await postmarkEmailChannel({ ...cfg, fetch: f.fn }).send(msg())).toEqual({
      ok: false,
      code: 'network_error',
    })
  })
})

describe('registry from the environment', () => {
  test('nothing set: every real adapter exists and reports not configured', async () => {
    const { channels, describe: d } = channelsFromEnv({})
    expect(d).toEqual({
      web_push: false,
      zalo: false,
      zaloTemplates: 0,
      zaloTemplatesInvalid: false,
      email: false,
    })
    for (const c of Object.values(channels)) {
      expect(await c.send(msg())).toEqual({ ok: false, code: 'channel_not_configured' })
    }
  })

  test('everything set: configured, and the summary never contains a secret', () => {
    const v = vapidKeys()
    const env = {
      VAPID_PUBLIC_KEY: v.publicKey,
      VAPID_PRIVATE_KEY: v.privateKey,
      VAPID_SUBJECT: 'mailto:ops@example.test',
      ZALO_ZNS_ACCESS_TOKEN: 'zalo-secret-token',
      ZALO_ZNS_TEMPLATES: 'matchAccepted=1, digest=2,inquiry=9',
      POSTMARK_SERVER_TOKEN: 'postmark-secret',
      NOTIFY_EMAIL_FROM: 'noreply@example.test',
    }
    const { describe: d } = channelsFromEnv(env)
    expect(d).toEqual({
      web_push: true,
      zalo: true,
      zaloTemplates: 2,
      zaloTemplatesInvalid: false,
      email: true,
    })
    const text = JSON.stringify(d)
    for (const secret of [v.privateKey, 'zalo-secret-token', 'postmark-secret'])
      expect(text).not.toContain(secret)
  })

  test('template map parsing', () => {
    expect(parseZnsTemplates(undefined)).toEqual({ templates: {}, invalid: false })
    expect(parseZnsTemplates('  ')).toEqual({ templates: {}, invalid: false })
    expect(parseZnsTemplates('a=1, b = 2,')).toEqual({
      templates: { a: '1', b: '2' },
      invalid: false,
    })
    for (const bad of ['a', 'a=', '=1', 'a=1=2', 'a=1,b', '{"a":"1"}']) {
      expect(parseZnsTemplates(bad)).toEqual({ templates: {}, invalid: true })
    }
  })
})
