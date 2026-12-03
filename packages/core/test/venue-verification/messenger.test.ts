import { describe, expect, test, vi } from 'vitest'
import {
  ZNS_ENDPOINT,
  claimCodeHasher,
  fakeMessenger,
  generateClaimCode,
  messengerFromEnv,
  routeMessengers,
  unconfiguredMessenger,
  zaloZnsMessenger,
  type OutboundMessage,
} from '../../src/venue-verification'

const msg: OutboundMessage = {
  channel: 'zalo',
  to: '+84912345678',
  templateId: 'venue_confirm_details',
  templateVersion: 1,
  params: { venueName: 'Pitch A' },
  trackingId: 'inq-1',
}
const TOKEN = 'zns-test-token'
const TEMPLATES = { 'venue_confirm_details@v1': '123456' }

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('fake messenger', () => {
  test('records and answers ok by default', async () => {
    const m = fakeMessenger()
    expect(m.supports('zalo')).toBe(true)
    expect(await m.send(msg)).toEqual({ ok: true, providerMessageId: 'fake-1' })
    expect(await m.send(msg)).toEqual({ ok: true, providerMessageId: 'fake-2' })
    expect(m.outbox).toHaveLength(2)
  })
  test('scripted answers and channels', async () => {
    const m = fakeMessenger({
      channels: ['sms'],
      respond: () => ({ ok: false, reason: 'invalid_recipient' }),
    })
    expect(m.supports('zalo')).toBe(false)
    expect(await m.send(msg)).toEqual({ ok: false, reason: 'invalid_recipient' })
  })
})

describe('unconfigured messenger', () => {
  test('refuses with a clear code', async () => {
    expect(unconfiguredMessenger.supports('zalo')).toBe(false)
    await expect(unconfiguredMessenger.send(msg)).rejects.toMatchObject({
      problemCode: 'messenger_not_configured',
    })
  })
})

describe('Zalo ZNS adapter', () => {
  test('no token, other channel, unmapped template: not configured', async () => {
    const fetch = vi.fn()
    await expect(
      zaloZnsMessenger({ accessToken: undefined, templates: TEMPLATES, fetch }).send(msg),
    ).rejects.toMatchObject({
      problemCode: 'messenger_not_configured',
    })
    const m = zaloZnsMessenger({ accessToken: TOKEN, templates: TEMPLATES, fetch })
    expect(m.supports('sms')).toBe(false)
    await expect(m.send({ ...msg, channel: 'sms' })).rejects.toMatchObject({
      problemCode: 'messenger_not_configured',
    })
    await expect(m.send({ ...msg, templateVersion: 2 })).rejects.toMatchObject({
      message: 'No ZNS template for venue_confirm_details@v2',
    })
    expect(fetch).not.toHaveBeenCalled()
  })

  test('sends the request ZNS expects', async () => {
    const fetch = vi.fn(async () =>
      jsonResponse({ error: 0, message: 'Success', data: { msg_id: 'zns-9' } }),
    )
    const m = zaloZnsMessenger({
      accessToken: TOKEN,
      templates: TEMPLATES,
      fetch: fetch as unknown as typeof globalThis.fetch,
    })
    expect(await m.send(msg)).toEqual({ ok: true, providerMessageId: 'zns-9' })
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(ZNS_ENDPOINT)
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>).access_token).toBe(TOKEN)
    expect(JSON.parse(String(init.body))).toEqual({
      phone: '84912345678',
      template_id: '123456',
      template_data: { venueName: 'Pitch A' },
      tracking_id: 'inq-1',
    })
  })

  test('provider error code is rejected; HTTP and network failures are unavailable', async () => {
    const make = (impl: () => Promise<Response>) =>
      zaloZnsMessenger({
        accessToken: TOKEN,
        templates: TEMPLATES,
        fetch: impl as unknown as typeof globalThis.fetch,
      })
    expect(await make(async () => jsonResponse({ error: -108, message: 'x' })).send(msg)).toEqual({
      ok: false,
      reason: 'rejected',
      providerCode: '-108',
    })
    expect(await make(async () => jsonResponse({}, 500)).send(msg)).toEqual({
      ok: false,
      reason: 'unavailable',
      providerCode: 'http_500',
    })
    expect(await make(async () => new Response('not json')).send(msg)).toEqual({
      ok: false,
      reason: 'rejected',
      providerCode: 'malformed',
    })
    expect(await make(async () => jsonResponse({ error: 0, data: {} })).send(msg)).toMatchObject({
      reason: 'rejected',
    })
    expect(
      await make(async () => {
        throw new TypeError('fetch failed')
      }).send(msg),
    ).toEqual({ ok: false, reason: 'unavailable', providerCode: 'network' })
  })

  test('times out', async () => {
    const fetch = (_u: string, init: RequestInit) =>
      new Promise<Response>((_res, rej) =>
        init.signal!.addEventListener('abort', () => rej(new Error('aborted'))),
      )
    const m = zaloZnsMessenger({
      accessToken: TOKEN,
      templates: TEMPLATES,
      fetch: fetch as unknown as typeof globalThis.fetch,
      timeoutMs: 5,
    })
    expect(await m.send(msg)).toEqual({ ok: false, reason: 'unavailable', providerCode: 'network' })
  })
})

describe('routing and env', () => {
  test('routes by channel, unknown channel refuses', async () => {
    const zalo = fakeMessenger({ channels: ['zalo'] })
    const r = routeMessengers(zalo)
    expect(r.id).toBe('fake')
    expect(r.supports('sms')).toBe(false)
    await r.send(msg)
    expect(zalo.outbox).toHaveLength(1)
    await expect(r.send({ ...msg, channel: 'sms' })).rejects.toMatchObject({
      problemCode: 'messenger_not_configured',
    })
    expect(routeMessengers().id).toBe('none')
  })

  test('env: unconfigured without a token; template pairs parsed', async () => {
    expect(messengerFromEnv({}).configured).toEqual([])
    expect(messengerFromEnv({ ZALO_ZNS_ACCESS_TOKEN: '  ' }).messenger.id).toBe('none')
    const fetch = vi.fn(async () => jsonResponse({ error: 0, data: { msg_id: 'm1' } }))
    const { messenger, configured } = messengerFromEnv(
      { ZALO_ZNS_ACCESS_TOKEN: TOKEN, ZALO_ZNS_TEMPLATES: 'venue_confirm_details@v1=111, bad, =x' },
      { fetch: fetch as unknown as typeof globalThis.fetch },
    )
    expect(configured).toEqual(['zalo'])
    expect(await messenger.send(msg)).toEqual({ ok: true, providerMessageId: 'm1' })
    const body = JSON.parse(
      String((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body),
    )
    expect(body.template_id).toBe('111')
  })
})

describe('claim codes', () => {
  const SECRET = 's'.repeat(32)
  test('a short or missing secret is not configured', () => {
    expect(() => claimCodeHasher(undefined)).toThrowError(
      expect.objectContaining({ problemCode: 'claims_not_configured' }),
    )
    expect(() => claimCodeHasher('s'.repeat(31))).toThrowError(
      expect.objectContaining({ problemCode: 'claims_not_configured' }),
    )
  })
  test('hash is keyed and bound to the claim', () => {
    const h = claimCodeHasher(SECRET)
    const stored = h.hash('claim-1', '123456')
    expect(stored).toMatch(/^[0-9a-f]{64}$/)
    expect(stored).not.toContain('123456')
    expect(h.matches('claim-1', '123456', stored)).toBe(true)
    expect(h.matches('claim-1', '123457', stored)).toBe(false)
    expect(h.matches('claim-2', '123456', stored)).toBe(false)
    expect(h.matches('claim-1', '123456', 'abcd')).toBe(false)
    expect(claimCodeHasher('t'.repeat(32)).matches('claim-1', '123456', stored)).toBe(false)
  })
  test('generated codes are six digits', () => {
    for (let i = 0; i < 200; i++) expect(generateClaimCode()).toMatch(/^\d{6}$/)
  })
})
