import { createECDH, randomBytes } from 'node:crypto'
import { WebPushPayload } from '@scm/contract'
import { describe, expect, test } from 'vitest'
import { fakeSmsProvider, parseSmsTemplates } from '../../src/sms'
import {
  channelsFromEnv,
  classifyHttpStatus,
  FakeChannel,
  fakeChannels,
  networkFailure,
  postmarkEmailChannel,
  buildPushPayload,
  fanoutResult,
  MAX_PUSH_PAYLOAD_BYTES,
  pushTopic,
  pushTtlSeconds,
  retryAfterMs,
  smsChannel,
  webPushChannel,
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
/** Node drops leading zero bytes (1 key in 256); web-push only takes the full 32 bytes. */
const padded = (key: Buffer) => Buffer.concat([Buffer.alloc(32 - key.length), key])
function browserKeys() {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  return { p256dh: b64url(ecdh.getPublicKey()), auth: b64url(randomBytes(16)) }
}
function vapidKeys() {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  return {
    publicKey: b64url(ecdh.getPublicKey()),
    privateKey: b64url(padded(ecdh.getPrivateKey())),
  }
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
  criticality: 'normal',
  timeCritical: false,
  expiresAt: null,
  recipient: {
    devices: [],
    userId: 'u1',
    email: 'a@example.test',
    phone: '0912 345 678',
    push: [],
  },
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

  test('push TTL: a day by default, until expiry otherwise, never past it', () => {
    const now = new Date('2027-03-01T00:00:00Z')
    expect(pushTtlSeconds(null, now)).toBe(86400)
    expect(pushTtlSeconds(new Date(now.getTime() + 3600_000), now)).toBe(3600)
    expect(pushTtlSeconds(new Date(now.getTime() + 5 * 86400_000), now)).toBe(86400)
    expect(pushTtlSeconds(new Date(now.getTime() - 1000), now)).toBe(0)
  })
})

describe('fake channels', () => {
  test('record messages and replay scripted outcomes in order', async () => {
    const f = new FakeChannel('sms').respond({ ok: false, code: 'timeout' }, () => ({
      ok: true,
      providerMessageId: 'x',
    }))
    expect(await f.send(msg())).toEqual({ ok: false, code: 'timeout' })
    expect(await f.send(msg())).toEqual({ ok: true, providerMessageId: 'x' })
    expect(await f.send(msg())).toEqual({ ok: true, providerMessageId: 'fake-3' })
    expect(f.sent).toHaveLength(3)
    expect(Object.keys(fakeChannels()).sort()).toEqual(['email', 'mobile_push', 'sms', 'web_push'])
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
        recipient: {
          devices: [],
          userId: 'u',
          email: null,
          phone: null,
          push: [target('s1'), target('s2')],
        },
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
        recipient: {
          devices: [],
          userId: 'u',
          email: null,
          phone: null,
          push: [target('old'), target('new')],
        },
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
        recipient: {
          devices: [],
          userId: 'u',
          email: null,
          phone: null,
          push: [target('a'), target('b')],
        },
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
        recipient: {
          devices: [],
          userId: 'u',
          email: null,
          phone: null,
          push: [target('a'), target('b')],
        },
      }),
    )
    expect(r).toMatchObject({ ok: false, code: 'rate_limited', retryAfterMs: 30_000 })
    const f2 = fixtureFetch({ status: 413 })
    const r2 = await webPushChannel({ ...cfg, fetch: f2.fn }).send(
      msg({
        recipient: { devices: [], userId: 'u', email: null, phone: null, push: [target('a')] },
      }),
    )
    expect(r2).toMatchObject({ ok: false, code: 'payload_too_large' })
    const f3 = fixtureFetch(new TypeError('fetch failed'))
    const r3 = await webPushChannel({ ...cfg, fetch: f3.fn }).send(
      msg({
        recipient: { devices: [], userId: 'u', email: null, phone: null, push: [target('a')] },
      }),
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
      msg({ recipient: { devices: [], userId: 'u', email: null, phone: null, push: [bad] } }),
    )
    expect(r).toMatchObject({ ok: false, code: 'subscription_gone', goneSubscriptionIds: ['bad'] })
    const r2 = await webPushChannel({
      publicKey: 'nope',
      privateKey: 'nope',
      subject: 'mailto:x@y.z',
      fetch: f.fn,
    }).send(
      msg({
        recipient: { devices: [], userId: 'u', email: null, phone: null, push: [target('a')] },
      }),
    )
    expect(r2).toMatchObject({ ok: false, code: 'channel_not_configured' })
    expect(f.calls).toHaveLength(0)
  })
})

describe('web push hardening', () => {
  const vapid = vapidKeys()
  const cfg = { ...vapid, subject: 'mailto:ops@example.test' }
  const NOW = new Date('2026-12-04T05:00:00Z')
  const target = (id: string) => ({
    id,
    endpoint: `https://push.example.test/${id}`,
    ...browserKeys(),
  })
  const base = {
    notificationId: '01a23ce4-7997-7154-b723-ca97fa14a9b8',
    clubId: null,
    category: 'matches' as const,
    messageKey: 'matchAccepted',
    params: { opponent: 'Guest FC' },
    link: '/matches/1',
    receipt: false,
  }

  test('payload: full when it fits, schema-valid, tagged with the notification', () => {
    const p = buildPushPayload(base)
    expect(p?.minimal).toBe(false)
    const parsed = WebPushPayload.parse(JSON.parse(p!.json))
    expect(parsed).toMatchObject({
      v: 1,
      tag: base.notificationId,
      params: base.params,
      link: '/matches/1',
    })
  })

  test('payload: minimal without params or link when the full one is too big; null when even that is', () => {
    const big = { ...base, params: { opponent: 'x'.repeat(MAX_PUSH_PAYLOAD_BYTES) } }
    const p = buildPushPayload(big)
    expect(p?.minimal).toBe(true)
    expect(JSON.parse(p!.json)).toMatchObject({ minimal: true, params: {}, link: null })
    expect(buildPushPayload(base, 50)).toBeNull()
    // Multi-byte characters count as bytes, not characters.
    const wide = { ...base, params: { opponent: String.fromCodePoint(0x1ea0).repeat(1300) } }
    expect(buildPushPayload(wide)?.minimal).toBe(true)
  })

  test('topic: the notification id without dashes, at most 32 base64url characters', () => {
    expect(pushTopic(base.notificationId)).toBe('01a23ce479977154b723ca97fa14a9b8')
    expect(pushTopic('a'.repeat(40))).toHaveLength(32)
    expect(pushTopic('a.b/c')).toBe('abc')
  })

  test('critical: high urgency, 4 h TTL ceiling, a Topic, a receipt request', async () => {
    const f = fixtureFetch({ status: 201 })
    await webPushChannel({ ...cfg, fetch: f.fn, now: () => NOW }).send(
      msg({
        messageKey: 'matchCancelled',
        criticality: 'critical',
        recipient: { devices: [], userId: 'u', email: null, phone: null, push: [target('a')] },
      }),
    )
    const h = f.calls[0]!.headers
    expect(h.Urgency).toBe('high')
    expect(Number(h.TTL)).toBe(4 * 3600)
    expect(h.Topic).toBe('01a23ce479977154b723ca97fa14a9b8')
  })

  test('low: low urgency and a 3-day TTL ceiling; expiry shortens it', async () => {
    const f = fixtureFetch({ status: 201 }, { status: 201 })
    const c = webPushChannel({ ...cfg, fetch: f.fn, now: () => NOW })
    await c.send(
      msg({
        criticality: 'low',
        recipient: { devices: [], userId: 'u', email: null, phone: null, push: [target('a')] },
      }),
    )
    expect(f.calls[0]!.headers).toMatchObject({ Urgency: 'low', TTL: 3 * 24 * 3600 })
    await c.send(
      msg({
        expiresAt: new Date(NOW.getTime() + 600_000),
        recipient: { devices: [], userId: 'u', email: null, phone: null, push: [target('b')] },
      }),
    )
    expect(f.calls[1]!.headers).toMatchObject({ Urgency: 'normal', TTL: 600 })
  })

  test('an oversized notification is not sent at all', async () => {
    const f = fixtureFetch()
    const r = await webPushChannel({ ...cfg, fetch: f.fn }).send(
      msg({
        notificationId: 'n'.repeat(MAX_PUSH_PAYLOAD_BYTES),
        recipient: { devices: [], userId: 'u', email: null, phone: null, push: [target('a')] },
      }),
    )
    expect(r).toEqual({ ok: false, code: 'payload_too_large' })
    expect(f.calls).toEqual([])
  })

  test('fan-out result: delivered wins, then retryable, then the first permanent, then gone', () => {
    const extra = { goneSubscriptionIds: [], deliveredSubscriptionIds: [] }
    expect(fanoutResult({ delivered: [], gone: [], failures: [], misconfigured: true })).toEqual({
      ok: false,
      code: 'channel_not_configured',
      ...extra,
    })
    expect(
      fanoutResult({
        delivered: [],
        gone: [],
        failures: [
          { ok: false, code: 'rejected' },
          { ok: false, code: 'invalid_address' },
        ],
        misconfigured: false,
      }),
    ).toEqual({ ok: false, code: 'rejected', ...extra })
    expect(fanoutResult({ delivered: [], gone: [], failures: [], misconfigured: false })).toEqual({
      ok: false,
      code: 'subscription_gone',
      ...extra,
    })
  })
})

describe('SMS channel', () => {
  const sms = (over: Partial<OutboundNotification> = {}) =>
    msg({
      channel: 'sms',
      messageKey: 'matchStartingSoon',
      criticality: 'critical',
      params: { opponent: 'Guest FC', venue: 'Pitch 7', startsAt: '2026-12-04T11:30:00Z' },
      ...over,
    })

  test('renders the template and sends to E.164 with the delivery id as request id', async () => {
    const provider = fakeSmsProvider({ idPrefix: 'p' })
    const r = await smsChannel({ provider }).send(sms())
    expect(provider.sent).toEqual([
      {
        to: '+84912345678',
        text: 'Tran voi Guest FC tai Pitch 7 bat dau luc 18:30 04/12. Hay co mat dung gio.',
        requestId: '01a23ce4-7997-7154-b723-ca97fa14a9b7',
      },
    ])
    expect(r).toEqual({
      ok: true,
      providerMessageId: 'p-1',
      sms: {
        id: '01a23ce4-7997-7154-b723-ca97fa14a9b7',
        provider: 'fake',
        providerMessageId: 'p-1',
        segments: 1,
        to: '+84912345678',
      },
    })
  })

  test('refusals before the provider: not configured, no number, landline, no template, bad params', async () => {
    const provider = fakeSmsProvider()
    const c = smsChannel({ provider })
    const off = smsChannel({ provider: { ...provider, configured: false } })
    expect(off.configured).toBe(false)
    expect(await off.send(sms())).toEqual({ ok: false, code: 'channel_not_configured' })
    const who = (phone: string | null) => ({
      userId: 'u',
      email: null,
      phone,
      push: [],
      devices: [],
    })
    expect(await c.send(sms({ recipient: who(null) }))).toEqual({ ok: false, code: 'no_address' })
    expect(await c.send(sms({ recipient: who('028 3822 1234') }))).toEqual({
      ok: false,
      code: 'invalid_address',
    })
    expect(await c.send(sms({ messageKey: 'matchAccepted' }))).toEqual({
      ok: false,
      code: 'template_not_configured',
    })
    expect(await c.send(sms({ params: {} }))).toEqual({ ok: false, code: 'rejected' })
    expect(provider.sent).toEqual([])
  })

  test('custom templates are used', async () => {
    const provider = fakeSmsProvider()
    const templates = parseSmsTemplates({
      maxLength: 160,
      templates: { matchAccepted: { text: 'OK {opponent}', params: { opponent: 5 } } },
    })
    expect(
      await smsChannel({ provider, templates }).send(sms({ messageKey: 'matchAccepted' })),
    ).toMatchObject({ ok: true })
    expect(provider.sent[0]!.text).toBe('OK Guest')
  })

  test.each([
    ['not_configured', 'channel_not_configured'],
    ['invalid_number', 'invalid_address'],
    ['template_not_registered', 'template_not_configured'],
    ['rejected', 'rejected'],
    ['insufficient_balance', 'provider_unavailable'],
    ['rate_limited', 'rate_limited'],
    ['unavailable', 'provider_unavailable'],
    ['timeout', 'timeout'],
  ] as const)('provider failure %s is delivery error %s', async (failure, code) => {
    const provider = fakeSmsProvider().respond({
      ok: false,
      failure,
      providerCode: 'x',
      retryAfterMs: failure === 'rate_limited' ? 5000 : undefined,
    })
    expect(await smsChannel({ provider }).send(sms())).toEqual({
      ok: false,
      code,
      retryAfterMs: failure === 'rate_limited' ? 5000 : null,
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
      await c.send(
        msg({ recipient: { userId: 'u', email: null, phone: null, push: [], devices: [] } }),
      ),
    ).toEqual({
      ok: false,
      code: 'no_address',
    })
    expect(
      await c.send(
        msg({ recipient: { userId: 'u', email: 'nope', phone: null, push: [], devices: [] } }),
      ),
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
    const { channels, describe: d, smsCaps } = channelsFromEnv({})
    expect(d).toEqual({
      web_push: false,
      mobile_push: false,
      sms: false,
      smsDeliveryReports: false,
      smsPerUserPerDay: 4,
      smsDailyBudget: 300,
      email: false,
    })
    expect(smsCaps).toEqual({ perUserPerDay: 4, globalPerDay: 300 })
    expect(Object.keys(channels).sort()).toEqual(['email', 'mobile_push', 'sms', 'web_push'])
    for (const c of Object.values(channels)) {
      expect(await c.send(msg())).toEqual({ ok: false, code: 'channel_not_configured' })
    }
  })

  test('everything set: configured, and the summary never contains a secret', () => {
    const v = vapidKeys()
    const token = 'sms-webhook-secret-token-0123456789abcdef'
    const env = {
      VAPID_PUBLIC_KEY: v.publicKey,
      VAPID_PRIVATE_KEY: v.privateKey,
      VAPID_SUBJECT: 'mailto:ops@example.test',
      ESMS_API_KEY: 'esms-api-key-secret',
      ESMS_SECRET_KEY: 'esms-secret-key-secret',
      ESMS_BRANDNAME: 'SANCHUAN',
      SMS_CALLBACK_BASE_URL: 'https://api.example.test/',
      SMS_WEBHOOK_TOKEN: token,
      SMS_PER_USER_PER_DAY: '2',
      SMS_DAILY_BUDGET: '50',
      POSTMARK_SERVER_TOKEN: 'postmark-secret',
      NOTIFY_EMAIL_FROM: 'noreply@example.test',
    }
    const { describe: d, smsCaps } = channelsFromEnv(env)
    expect(d).toEqual({
      web_push: true,
      mobile_push: false,
      sms: true,
      smsDeliveryReports: true,
      smsPerUserPerDay: 2,
      smsDailyBudget: 50,
      email: true,
    })
    expect(smsCaps).toEqual({ perUserPerDay: 2, globalPerDay: 50 })
    const text = JSON.stringify(d)
    for (const secret of [
      v.privateKey,
      'esms-api-key-secret',
      'esms-secret-key-secret',
      token,
      'postmark-secret',
    ])
      expect(text).not.toContain(secret)
  })
})
