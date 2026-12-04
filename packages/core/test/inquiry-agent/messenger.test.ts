import { describe, expect, test } from 'vitest'
import {
  TransportError,
  fakeZaloTransport,
  memoryContactDirectory,
  transportFailure,
  zaloPersonalMessenger,
  type TransportErrorKind,
} from '../../src/inquiry-agent/messenger'
import { DEFAULT_INQUIRY_AGENT_CONFIG as CFG, agentTypingMs } from '../../src/inquiry-agent/domain'
import { VerificationError, type OutboundMessage } from '../../src/venue-verification'

const PHONE = '+84912345678'
const msg = (patch: Partial<OutboundMessage> = {}): OutboundMessage => ({
  channel: 'zalo',
  to: PHONE,
  templateId: 'venue_agent_conversation',
  templateVersion: 1,
  params: {},
  trackingId: 'outbox-1',
  text: 'Hello from the agent',
  ...patch,
})

const setup = (accounts: Record<string, string> = { [PHONE]: 'uid-1' }) => {
  const transport = fakeZaloTransport({ accounts })
  const contacts = memoryContactDirectory()
  const sleeps: number[] = []
  const messenger = zaloPersonalMessenger({
    transport,
    contacts,
    sleep: async (ms) => {
      sleeps.push(ms)
    },
  })
  return { transport, contacts, sleeps, messenger }
}

describe('TransportError and transportFailure', () => {
  test('defaults', () => {
    const e = new TransportError('blocked')
    expect(e).toBeInstanceOf(Error)
    expect(e.name).toBe('TransportError')
    expect(e.message).toBe('blocked')
    expect(e.providerCode).toBeNull()
    expect(new TransportError('transient', 'E1', 'boom').message).toBe('boom')
  })

  test.each<[TransportErrorKind, string | null, object]>([
    ['not_found', null, { reason: 'not_on_channel', providerCode: 'not_found' }],
    ['not_found', '216', { reason: 'not_on_channel', providerCode: '216' }],
    ['blocked', '114', { reason: 'rejected', providerCode: 'blocked' }],
    ['rate_limited', '429', { reason: 'unavailable', providerCode: 'rate_limited' }],
    ['auth_expired', null, { reason: 'unavailable', providerCode: 'auth_expired' }],
    ['transient', null, { reason: 'unavailable', providerCode: 'transient' }],
    ['transient', '503', { reason: 'unavailable', providerCode: '503' }],
  ])('%s (%s)', (kind, code, out) => {
    expect(transportFailure(new TransportError(kind, code))).toEqual({ ok: false, ...out })
  })

  test('anything else is an unknown outage', () => {
    expect(transportFailure(new Error('socket hang up'))).toEqual({
      ok: false,
      reason: 'unavailable',
      providerCode: 'unknown',
    })
    expect(transportFailure('string')).toMatchObject({ providerCode: 'unknown' })
  })
})

describe('zaloPersonalMessenger', () => {
  test('supports zalo only', () => {
    const { messenger } = setup()
    expect(messenger.id).toBe('zalo-personal')
    expect(messenger.supports('zalo')).toBe(true)
    expect(messenger.supports('sms')).toBe(false)
  })

  test('refuses other channels and template-only messages', async () => {
    const { messenger, transport } = setup()
    for (const m of [msg({ channel: 'sms' }), msg({ text: undefined }), msg({ text: '  ' })]) {
      const e = await messenger.send(m).catch((x: unknown) => x)
      expect(e).toBeInstanceOf(VerificationError)
      expect((e as VerificationError).problemCode).toBe('messenger_not_configured')
    }
    expect(transport.lookups).toEqual([])
    expect(transport.sent).toEqual([])
  })

  test('looks the contact up once, types, waits, sends', async () => {
    const { messenger, transport, contacts, sleeps } = setup()
    expect(await messenger.send(msg())).toEqual({ ok: true, providerMessageId: 'zmsg-1' })
    expect(await messenger.send(msg({ text: 'Second', trackingId: 'outbox-2' }))).toEqual({
      ok: true,
      providerMessageId: 'zmsg-2',
    })
    expect(transport.lookups).toEqual([PHONE])
    expect(contacts.entries.get(PHONE)).toBe('uid-1')
    expect(transport.typing).toEqual(['uid-1', 'uid-1'])
    expect(sleeps).toEqual([
      agentTypingMs('Hello from the agent', 'outbox-1', CFG),
      agentTypingMs('Second', 'outbox-2', CFG),
    ])
    expect(transport.sent).toEqual([
      { providerUserId: 'uid-1', text: 'Hello from the agent', providerMessageId: 'zmsg-1' },
      { providerUserId: 'uid-1', text: 'Second', providerMessageId: 'zmsg-2' },
    ])
  })

  test('a number without an account is not on the channel (remembered)', async () => {
    const { messenger, transport, contacts } = setup({})
    const r = { ok: false, reason: 'not_on_channel', providerCode: 'not_found' }
    expect(await messenger.send(msg())).toEqual(r)
    expect(await messenger.send(msg())).toEqual(r)
    expect(transport.lookups).toEqual([PHONE])
    expect(contacts.entries.has(PHONE)).toBe(true)
    expect(contacts.entries.get(PHONE)).toBeNull()
    expect(transport.typing).toEqual([])
  })

  test('a remembered contact skips the lookup', async () => {
    const { messenger, transport, contacts } = setup({})
    await contacts.remember(PHONE, 'uid-known')
    expect(await messenger.send(msg())).toMatchObject({ ok: true })
    expect(transport.lookups).toEqual([])
    expect(transport.sent[0]!.providerUserId).toBe('uid-known')
  })

  test.each(['find', 'typing', 'send'] as const)('a failure in %s is mapped', async (op) => {
    const { messenger, transport } = setup()
    transport.failNext(op, new TransportError('rate_limited', '429'))
    expect(await messenger.send(msg())).toEqual({
      ok: false,
      reason: 'unavailable',
      providerCode: 'rate_limited',
    })
    // Once only.
    expect(await messenger.send(msg())).toMatchObject({ ok: true })
  })

  test('a plain error is an unknown outage, and nothing is sent', async () => {
    const { messenger, transport } = setup()
    transport.failNext('send', new Error('socket hang up'))
    expect(await messenger.send(msg())).toEqual({
      ok: false,
      reason: 'unavailable',
      providerCode: 'unknown',
    })
    expect(transport.sent).toEqual([])
  })

  test('a block is a rejection', async () => {
    const { messenger, transport } = setup()
    transport.failNext('send', new TransportError('blocked', '114'))
    expect(await messenger.send(msg())).toEqual({
      ok: false,
      reason: 'rejected',
      providerCode: 'blocked',
    })
  })

  test('the real sleep waits for the typing time (config with no typing)', async () => {
    const transport = fakeZaloTransport({ accounts: { [PHONE]: 'u' }, idPrefix: 'p' })
    const messenger = zaloPersonalMessenger({
      transport,
      contacts: memoryContactDirectory(),
      config: { ...CFG, typing: { ...CFG.typing, minMs: 0, maxMs: 0 } },
    })
    expect(await messenger.send(msg())).toEqual({ ok: true, providerMessageId: 'p-1' })
  })
})

describe('fakeZaloTransport and memoryContactDirectory', () => {
  test('defaults', async () => {
    const t = fakeZaloTransport()
    expect(t.id).toBe('zalo_personal')
    expect(await t.findUserByPhone(PHONE)).toBeNull()
    t.accounts.set(PHONE, 'u1')
    expect(await t.findUserByPhone(PHONE)).toEqual({ providerUserId: 'u1' })
    expect(t.lookups).toEqual([PHONE, PHONE])
    t.failNext('find', new Error('x'))
    await expect(t.findUserByPhone(PHONE)).rejects.toThrowError('x')
    expect(await t.findUserByPhone(PHONE)).toEqual({ providerUserId: 'u1' })
  })

  test('the directory remembers found and not found', async () => {
    const d = memoryContactDirectory()
    expect(await d.lookup(PHONE)).toBeNull()
    await d.remember(PHONE, null)
    expect(await d.lookup(PHONE)).toEqual({ providerUserId: null })
    await d.remember(PHONE, 'u2')
    expect(await d.lookup(PHONE)).toEqual({ providerUserId: 'u2' })
  })
})
