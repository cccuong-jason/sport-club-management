import { describe, expect, test } from 'vitest'
import {
  ESMS_SEND_ENDPOINT,
  esmsPhone,
  esmsProvider,
  fakeSmsProvider,
  isRetryableSmsFailure,
  MIN_SMS_WEBHOOK_TOKEN_LENGTH,
  smsFromEnv,
  smsWebhookToken,
  type SmsSendFailure,
} from '../../src/sms'

const SECRET = 'esms-secret-not-real'
const TO = '+84912345678'
const REQ = { to: TO, text: 'Ma 123456', requestId: '0193a000-0000-7000-8000-000000000001' }

type Call = { url: string; init: RequestInit }

/** A fetch that answers from a script and records what it was sent. */
function scriptedFetch(answer: () => Response | Promise<Response>) {
  const calls: Call[] = []
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} })
    return answer()
  }) as typeof fetch
  return { f, calls }
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })

function provider(answer: () => Response | Promise<Response>, extra: object = {}) {
  const s = scriptedFetch(answer)
  const p = esmsProvider({
    apiKey: SECRET,
    secretKey: SECRET,
    brandname: 'SANCHUAN',
    fetch: s.f,
    ...extra,
  })
  return { p, calls: s.calls }
}

describe('eSMS adapter', () => {
  test('without keys it is not configured and never calls out', async () => {
    const s = scriptedFetch(() => json({}))
    for (const cfg of [{}, { apiKey: 'a' }, { apiKey: 'a', secretKey: 'b' }]) {
      const p = esmsProvider({ ...cfg, fetch: s.f })
      expect(p.configured).toBe(false)
      expect(await p.send(REQ)).toEqual({
        ok: false,
        failure: 'not_configured',
        providerCode: null,
      })
    }
    expect(s.calls).toEqual([])
  })

  test('phone numbers go out in national form; others are refused before a call', async () => {
    expect(esmsPhone('+84912345678')).toBe('0912345678')
    expect(esmsPhone('0912345678')).toBeNull()
    expect(esmsPhone('+1555123456')).toBeNull()
    const { p, calls } = provider(() => json({ CodeResult: '100' }))
    expect(await p.send({ ...REQ, to: '0912' })).toEqual({
      ok: false,
      failure: 'invalid_number',
      providerCode: null,
    })
    expect(calls).toEqual([])
  })

  test('request body: customer-care, plain text, sandbox flag, request id, callback', async () => {
    const { p, calls } = provider(() => json({ CodeResult: '100', SMSID: 'abc-1' }), {
      sandbox: true,
      callbackUrl: 'https://api.example.test/v1/webhooks/sms/esms?token=t',
    })
    expect(await p.send(REQ)).toEqual({ ok: true, providerMessageId: 'abc-1' })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe(ESMS_SEND_ENDPOINT)
    expect(calls[0]!.init.method).toBe('POST')
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      ApiKey: SECRET,
      SecretKey: SECRET,
      Phone: '0912345678',
      Content: 'Ma 123456',
      Brandname: 'SANCHUAN',
      SmsType: '2',
      IsUnicode: '0',
      Sandbox: '1',
      RequestId: REQ.requestId,
      CallbackUrl: 'https://api.example.test/v1/webhooks/sms/esms?token=t',
    })
  })

  test('live mode and no callback: Sandbox 0, no CallbackUrl; a custom endpoint is used', async () => {
    const { p, calls } = provider(() => json({ CodeResult: 100, SMSID: '' }), {
      endpoint: 'https://esms.example.test/send',
    })
    // A numeric code is read as text; an empty SMSID becomes null.
    expect(await p.send(REQ)).toEqual({ ok: true, providerMessageId: null })
    const body = JSON.parse(String(calls[0]!.init.body)) as Record<string, unknown>
    expect(body.Sandbox).toBe('0')
    expect(body).not.toHaveProperty('CallbackUrl')
    expect(calls[0]!.url).toBe('https://esms.example.test/send')
  })

  test.each<[string, SmsSendFailure | 'duplicate']>([
    ['101', 'not_configured'],
    ['102', 'not_configured'],
    ['103', 'insufficient_balance'],
    ['104', 'not_configured'],
    ['108', 'invalid_number'],
    ['118', 'not_configured'],
    ['124', 'duplicate'],
    ['140', 'not_configured'],
    ['143', 'not_configured'],
    ['146', 'template_not_registered'],
    ['177', 'not_configured'],
    ['199', 'duplicate'],
    ['201', 'rejected'],
    ['999', 'rejected'],
  ])('result code %s is %s', async (code, expected) => {
    const { p } = provider(() => json({ CodeResult: code, ErrorMessage: 'x' }))
    const r = await p.send(REQ)
    if (expected === 'duplicate') expect(r).toEqual({ ok: true, providerMessageId: null })
    else expect(r).toEqual({ ok: false, failure: expected, providerCode: code })
  })

  test('HTTP 429 is rate limited with retry-after in ms when given', async () => {
    expect(await provider(() => json({}, 429, { 'retry-after': '30' })).p.send(REQ)).toEqual({
      ok: false,
      failure: 'rate_limited',
      providerCode: 'http_429',
      retryAfterMs: 30_000,
    })
    expect(
      await provider(() => json({}, 429, { 'retry-after': 'soon' })).p.send(REQ),
    ).toMatchObject({
      retryAfterMs: null,
    })
  })

  test('HTTP 5xx is unavailable; other statuses or bodies without a code are rejected', async () => {
    expect(await provider(() => json({}, 503)).p.send(REQ)).toEqual({
      ok: false,
      failure: 'unavailable',
      providerCode: 'http_503',
    })
    expect(await provider(() => json({ CodeResult: '100' }, 400)).p.send(REQ)).toEqual({
      ok: false,
      failure: 'rejected',
      providerCode: '100',
    })
    expect(await provider(() => json({}, 200)).p.send(REQ)).toEqual({
      ok: false,
      failure: 'rejected',
      providerCode: 'http_200',
    })
    expect(await provider(() => new Response('not json', { status: 200 })).p.send(REQ)).toEqual({
      ok: false,
      failure: 'rejected',
      providerCode: 'http_200',
    })
  })

  test('network errors are unavailable, aborts are timeouts', async () => {
    expect(
      await provider(() => {
        throw new TypeError('fetch failed')
      }).p.send(REQ),
    ).toEqual({ ok: false, failure: 'unavailable', providerCode: 'network' })
    expect(
      await provider(() => {
        throw 'odd'
      }).p.send(REQ),
    ).toEqual({ ok: false, failure: 'unavailable', providerCode: 'network' })
    const hanging = esmsProvider({
      apiKey: SECRET,
      secretKey: SECRET,
      brandname: 'B',
      timeoutMs: 5,
      fetch: ((_: unknown, init?: RequestInit) =>
        new Promise((_, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
          )
        })) as typeof fetch,
    })
    expect(await hanging.send(REQ)).toEqual({
      ok: false,
      failure: 'timeout',
      providerCode: 'network',
    })
  })

  test('delivery reports from the GET callback', () => {
    const { p } = provider(() => json({}))
    const r = (query: Record<string, string>) => p.parseReports({ body: null, query })
    expect(r({ SMSID: 'a', SendStatus: '5', SendSuccess: '1', SendFailed: '0' })).toEqual([
      { providerMessageId: 'a', status: 'delivered', providerStatus: '5:1/0' },
    ])
    expect(r({ SMSID: 'a', SendStatus: '5', SendSuccess: '0', SendFailed: '1' })).toEqual([
      { providerMessageId: 'a', status: 'failed', providerStatus: '5:0/1' },
    ])
    expect(r({ SMSID: 'a', SendStatus: '5' })).toEqual([
      { providerMessageId: 'a', status: 'pending', providerStatus: '5:0/0' },
    ])
    expect(r({ SMSID: 'a', SendStatus: '5', SendSuccess: 'x', SendFailed: 'y' })).toEqual([
      { providerMessageId: 'a', status: 'pending', providerStatus: '5:0/0' },
    ])
    expect(r({ SMSID: ' a ', SendStatus: '4' })).toEqual([
      { providerMessageId: 'a', status: 'failed', providerStatus: '4' },
    ])
    for (const s of ['1', '2', '7']) {
      expect(r({ SMSID: 'a', SendStatus: s })).toEqual([
        { providerMessageId: 'a', status: 'pending', providerStatus: s },
      ])
    }
  })

  test('malformed callbacks are null', () => {
    const { p } = provider(() => json({}))
    const r = (query: Record<string, string>) => p.parseReports({ body: null, query })
    expect(r({})).toBeNull()
    expect(r({ SMSID: 'a' })).toBeNull()
    expect(r({ SendStatus: '5' })).toBeNull()
    expect(r({ SMSID: ' ', SendStatus: '5' })).toBeNull()
    expect(r({ SMSID: 'a', SendStatus: 'done' })).toBeNull()
    expect(r({ SMSID: 'a', SendStatus: '1234' })).toBeNull()
    expect(r({ SMSID: 'x'.repeat(101), SendStatus: '5' })).toBeNull()
  })
})

describe('fake SMS provider', () => {
  test('accepts by default with numbered ids and records requests', async () => {
    const p = fakeSmsProvider({ idPrefix: 't' })
    expect(p.configured).toBe(true)
    expect(await p.send(REQ)).toEqual({ ok: true, providerMessageId: 't-1' })
    expect(await p.send(REQ)).toEqual({ ok: true, providerMessageId: 't-2' })
    expect(p.sent).toHaveLength(2)
    expect(await fakeSmsProvider().send(REQ)).toEqual({ ok: true, providerMessageId: 'fake-sms-1' })
  })

  test('scripted outcomes, values or functions, then back to accepting', async () => {
    const p = fakeSmsProvider().respond(
      { ok: false, failure: 'timeout', providerCode: null },
      (r) => ({ ok: true, providerMessageId: `echo-${r.requestId}` }),
    )
    expect(await p.send(REQ)).toMatchObject({ ok: false, failure: 'timeout' })
    expect(await p.send(REQ)).toEqual({ ok: true, providerMessageId: `echo-${REQ.requestId}` })
    expect(await p.send(REQ)).toMatchObject({ ok: true })
  })

  test('reports: id and a known status, else null', () => {
    const p = fakeSmsProvider()
    expect(p.parseReports({ body: null, query: { id: 'x', status: 'delivered' } })).toEqual([
      { providerMessageId: 'x', status: 'delivered', providerStatus: 'delivered' },
    ])
    expect(p.parseReports({ body: null, query: { id: 'x', status: 'lost' } })).toBeNull()
    expect(p.parseReports({ body: null, query: { status: 'failed' } })).toBeNull()
  })
})

describe('SMS provider helpers', () => {
  test('retryable failures', () => {
    const all: SmsSendFailure[] = [
      'not_configured',
      'invalid_number',
      'template_not_registered',
      'rejected',
      'insufficient_balance',
      'rate_limited',
      'unavailable',
      'timeout',
    ]
    expect(all.filter(isRetryableSmsFailure)).toEqual(['rate_limited', 'unavailable', 'timeout'])
  })

  test('webhook token must be long enough', () => {
    expect(smsWebhookToken({})).toBeNull()
    expect(
      smsWebhookToken({ SMS_WEBHOOK_TOKEN: 'x'.repeat(MIN_SMS_WEBHOOK_TOKEN_LENGTH - 1) }),
    ).toBeNull()
    expect(smsWebhookToken({ SMS_WEBHOOK_TOKEN: ` ${'x'.repeat(32)} ` })).toBe('x'.repeat(32))
  })

  test('from env: off without keys, describe never holds secrets', async () => {
    const off = smsFromEnv({})
    expect(off.provider.configured).toBe(false)
    expect(off.describe).toEqual({
      provider: 'esms',
      configured: false,
      deliveryReports: false,
      perUserPerDay: 4,
      globalPerDay: 300,
    })
    const token = `${SECRET}-0123456789-0123456789`
    const s = scriptedFetch(() => json({ CodeResult: '100', SMSID: 'z' }))
    const on = smsFromEnv(
      {
        ESMS_API_KEY: SECRET,
        ESMS_SECRET_KEY: SECRET,
        ESMS_BRANDNAME: 'SANCHUAN',
        ESMS_SANDBOX: '1',
        SMS_CALLBACK_BASE_URL: 'https://api.example.test/',
        SMS_WEBHOOK_TOKEN: token,
        SMS_DAILY_BUDGET: '10',
      },
      { fetch: s.f },
    )
    expect(on.describe).toEqual({
      provider: 'esms',
      configured: true,
      deliveryReports: true,
      perUserPerDay: 4,
      globalPerDay: 10,
    })
    expect(JSON.stringify(on.describe)).not.toContain(SECRET)
    await on.provider.send(REQ)
    const body = JSON.parse(String(s.calls[0]!.init.body)) as Record<string, string>
    expect(body.Sandbox).toBe('1')
    expect(body.CallbackUrl).toBe(
      `https://api.example.test/v1/webhooks/sms/esms?token=${encodeURIComponent(token)}`,
    )
  })

  test('from env: http base gives no callback; provider none ignores the keys', () => {
    const token = 'y'.repeat(40)
    const http = smsFromEnv({
      ESMS_API_KEY: SECRET,
      ESMS_SECRET_KEY: SECRET,
      ESMS_BRANDNAME: 'B',
      SMS_CALLBACK_BASE_URL: 'http://api.example.test',
      SMS_WEBHOOK_TOKEN: token,
    })
    expect(http.describe.deliveryReports).toBe(false)
    const none = smsFromEnv({
      SMS_PROVIDER: 'none',
      ESMS_API_KEY: SECRET,
      ESMS_SECRET_KEY: SECRET,
      ESMS_BRANDNAME: 'B',
    })
    expect(none.provider.configured).toBe(false)
    expect(none.describe.provider).toBe('none')
    expect(smsFromEnv({ SMS_PROVIDER: ' ' }).describe.provider).toBe('esms')
  })
})
