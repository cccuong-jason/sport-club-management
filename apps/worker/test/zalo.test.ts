import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { ZaloApiError } from 'zca-js'
import { TransportError } from '@scm/core'
import {
  ZaloCredentialsError,
  hasZaloCredentials,
  loadZaloCredentials,
  type CredentialsFs,
} from '../src/zalo/credentials'
import { ZALO_ERROR_RULES, classifyZaloError, closeNeedsPause } from '../src/zalo/errors'
import {
  startZcaListener,
  toInbound,
  zaloPhone,
  zcaTransport,
  type ZcaIncoming,
} from '../src/zalo/transport'
import { writeCredentialsFile } from '../src/zalo-login'
import { fakeZcaSession, zcaFixture } from './zca-fake'

const SECRET_COOKIE = [
  { name: 'zpw_sek', value: 'secret-cookie-value-not-real', domain: '.zalo.me' },
]
const SECRET_IMEI = 'imei-secret-0000-not-real'
const SECRET_UA = 'Mozilla/5.0 (secret user agent not real)'

type SendFixtures = Record<string, { message?: unknown; code?: number }>
const sendFx = () => zcaFixture<SendFixtures>('send-message.json')
const apiError = (f: { message?: unknown; code?: number }) =>
  new ZaloApiError(String(f.message), f.code)

describe('error classification', () => {
  test.each([
    [new ZaloApiError('Not found', 216), 'not_found', 'zalo:216'],
    [new ZaloApiError('Unknown error', 114), 'transient', 'zalo:114'],
    [new ZaloApiError('Request failed with status code 429'), 'rate_limited', 'http:429'],
    [new ZaloApiError('Request failed with status code 401'), 'auth_expired', 'http:401'],
    [new ZaloApiError('Request failed with status code 403'), 'auth_expired', 'http:403'],
    [new ZaloApiError('Request failed with status code 502'), 'transient', 'http:502'],
    [new ZaloApiError('Cookie is not available'), 'auth_expired', 'session'],
    [new ZaloApiError('Invalid context {"secret":1}'), 'auth_expired', 'session'],
    [new TypeError('fetch failed'), 'transient', 'TypeError'],
    ['a string', 'transient', 'unknown'],
  ])('%s -> %s', (e, kind, code) => {
    const r = classifyZaloError(e)
    expect(r).toBeInstanceOf(TransportError)
    expect(r.kind).toBe(kind)
    expect(r.providerCode).toBe(code)
    // The provider message never travels on (it may echo request data).
    expect(r.message).toBe(`zalo_${kind}`)
  })

  test('configured codes map to blocked, rate limited and auth expired', () => {
    const rules = { ...ZALO_ERROR_RULES, blocked: [1], rateLimited: [2], authExpired: [3] }
    expect(classifyZaloError(new ZaloApiError('x', 1), rules).kind).toBe('blocked')
    expect(classifyZaloError(new ZaloApiError('x', 2), rules).kind).toBe('rate_limited')
    expect(classifyZaloError(new ZaloApiError('x', 3), rules).kind).toBe('auth_expired')
  })

  test('a TransportError passes through unchanged', () => {
    const e = new TransportError('blocked', 'x')
    expect(classifyZaloError(e)).toBe(e)
  })

  test('only duplicate and kicked connections pause', () => {
    expect(closeNeedsPause(3000)).toBe(true)
    expect(closeNeedsPause(3003)).toBe(true)
    expect(closeNeedsPause(1006)).toBe(false)
  })
})

describe('credentials', () => {
  const file = (content: string, mode = 0o100600): CredentialsFs => ({
    read: () => content,
    mode: () => mode,
  })
  const good = JSON.stringify({ imei: SECRET_IMEI, cookie: SECRET_COOKIE, userAgent: SECRET_UA })

  test('none configured is null', () => {
    expect(loadZaloCredentials({})).toBeNull()
    expect(hasZaloCredentials({})).toBe(false)
  })

  test('from a 0600 file', () => {
    const c = loadZaloCredentials({ ZALO_PERSONAL_CREDENTIALS_FILE: '/x' }, file(good))
    expect(c).toEqual({ imei: SECRET_IMEI, cookie: SECRET_COOKIE, userAgent: SECRET_UA })
  })

  test('the cookie jar form with a url is accepted', () => {
    const jar = JSON.stringify({
      imei: SECRET_IMEI,
      cookie: { url: 'https://chat.zalo.me', cookies: SECRET_COOKIE },
      userAgent: SECRET_UA,
    })
    expect(loadZaloCredentials({ ZALO_PERSONAL_CREDENTIALS_FILE: '/x' }, file(jar))).not.toBeNull()
  })

  test('a file readable by group or others is refused', () => {
    for (const mode of [0o100640, 0o100604, 0o100644]) {
      expect(() =>
        loadZaloCredentials({ ZALO_PERSONAL_CREDENTIALS_FILE: '/x' }, file(good, mode)),
      ).toThrow(new ZaloCredentialsError('zalo_credentials_file_permissions'))
    }
  })

  test('unreadable, not JSON or the wrong shape is invalid, and the error carries no value', () => {
    const missing: CredentialsFs = {
      read: () => {
        throw new Error('ENOENT')
      },
      mode: () => {
        throw new Error('ENOENT')
      },
    }
    const cases: CredentialsFs[] = [
      missing,
      file(`${SECRET_IMEI} not json`),
      file(JSON.stringify({ imei: SECRET_IMEI, cookie: [], userAgent: SECRET_UA })),
      file(JSON.stringify({ imei: 'short', cookie: SECRET_COOKIE, userAgent: SECRET_UA })),
    ]
    for (const fs of cases) {
      let err: unknown
      try {
        loadZaloCredentials({ ZALO_PERSONAL_CREDENTIALS_FILE: '/x' }, fs)
      } catch (e) {
        err = e
      }
      expect(err).toBeInstanceOf(ZaloCredentialsError)
      expect((err as ZaloCredentialsError).code).toBe('zalo_credentials_invalid')
      expect(String((err as Error).message)).not.toContain(SECRET_IMEI)
    }
  })

  test('from three env values; one or two of them is invalid', () => {
    const env = {
      ZALO_PERSONAL_IMEI: SECRET_IMEI,
      ZALO_PERSONAL_COOKIE: JSON.stringify(SECRET_COOKIE),
      ZALO_PERSONAL_USER_AGENT: SECRET_UA,
    }
    expect(hasZaloCredentials(env)).toBe(true)
    expect(loadZaloCredentials(env)?.imei).toBe(SECRET_IMEI)
    expect(() => loadZaloCredentials({ ...env, ZALO_PERSONAL_USER_AGENT: undefined })).toThrow(
      'zalo_credentials_invalid',
    )
    expect(() => loadZaloCredentials({ ...env, ZALO_PERSONAL_COOKIE: 'not json' })).toThrow(
      'zalo_credentials_invalid',
    )
  })

  test('the login CLI writes the session readable by its owner only', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zalo-login-'))
    const path = join(dir, 'nested', 'session.json')
    writeCredentialsFile(path, { imei: SECRET_IMEI, cookie: SECRET_COOKIE, userAgent: SECRET_UA })
    expect(statSync(path).mode & 0o777).toBe(0o600)
    // An existing, too open file is tightened on rewrite.
    writeFileSync(path, '{}', { mode: 0o644 })
    writeCredentialsFile(path, { imei: SECRET_IMEI, cookie: SECRET_COOKIE, userAgent: SECRET_UA })
    expect(statSync(path).mode & 0o777).toBe(0o600)
    const loaded = loadZaloCredentials({ ZALO_PERSONAL_CREDENTIALS_FILE: path })
    expect(loaded?.userAgent).toBe(SECRET_UA)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({ imei: SECRET_IMEI })
  })
})

describe('zca transport (recorded shapes)', () => {
  const users = zcaFixture<{
    found: { uid: string }
    notFoundData: null
    notFoundError: { message: string; code: number }
  }>('find-user.json')

  test('phones go to findUser without the plus', async () => {
    expect(zaloPhone('+84912345678')).toBe('84912345678')
    const f = fakeZcaSession({ findUser: async () => users.found })
    const t = zcaTransport(f.session)
    expect(t.id).toBe('zalo_personal')
    expect(await t.findUserByPhone('+84912345678')).toEqual({
      providerUserId: '7000000000000000001',
    })
    expect(f.calls[0]).toEqual({ op: 'findUser', args: ['84912345678'] })
  })

  test('no account: null data, an empty user and code 216 are all "not found"', async () => {
    for (const findUser of [
      async () => users.notFoundData,
      async () => ({ uid: '' }),
      async () => {
        throw apiError(users.notFoundError)
      },
    ]) {
      expect(
        await zcaTransport(fakeZcaSession({ findUser }).session).findUserByPhone('+84900000001'),
      ).toBeNull()
    }
  })

  test('a lookup failure other than not found is classified and thrown', async () => {
    const t = zcaTransport(
      fakeZcaSession({
        findUser: async () => {
          throw apiError(sendFx().httpRateLimited!)
        },
      }).session,
    )
    await expect(t.findUserByPhone('+84900000001')).rejects.toMatchObject({ kind: 'rate_limited' })
  })

  test('send returns the message id as a string; typing goes to the same thread', async () => {
    const f = fakeZcaSession({
      sendMessage: async () => sendFx().ok as { message: { msgId: number } },
    })
    const t = zcaTransport(f.session)
    await t.sendTyping('u1')
    expect(await t.sendText('u1', 'hello')).toEqual({ providerMessageId: '7300000000001' })
    expect(f.calls.map((c) => c.op)).toEqual(['typing', 'send'])
  })

  test('a send without a message id is a transient failure (never assumed sent)', async () => {
    const t = zcaTransport(
      fakeZcaSession({ sendMessage: async () => sendFx().noMessage as { message: null } }).session,
    )
    await expect(t.sendText('u1', 'x')).rejects.toMatchObject({ kind: 'transient' })
  })

  test.each([
    ['httpRateLimited', 'rate_limited'],
    ['httpUnauthorized', 'auth_expired'],
    ['apiError', 'transient'],
  ])('send failure %s -> %s; typing failures too', async (name, kind) => {
    const fail = async () => {
      throw apiError(sendFx()[name]!)
    }
    const t = zcaTransport(fakeZcaSession({ sendMessage: fail, sendTypingEvent: fail }).session)
    await expect(t.sendText('u1', 'x')).rejects.toMatchObject({ kind })
    await expect(t.sendTyping('u1')).rejects.toMatchObject({ kind })
  })
})

describe('listener', () => {
  const events = zcaFixture<(ZcaIncoming & { label: string })[]>('listener-events.json')
  const byLabel = (l: string) => events.find((e) => e.label === l)!

  test('only 1:1 text messages with an id and a time become inbound messages', () => {
    expect(toInbound(byLabel('venue text'))).toEqual({
      providerMessageId: '7400000000001',
      providerUserId: '7000000000000000001',
      fromSelf: false,
      text: 'yes we are open',
      occurredAt: new Date(1765080000000),
    })
    expect(toInbound(byLabel('owner on the phone'))?.fromSelf).toBe(true)
    for (const l of ['group message', 'sticker', 'blank text', 'bad timestamp']) {
      expect(toInbound(byLabel(l)), l).toBeNull()
    }
    const long = {
      ...byLabel('venue text'),
      data: { ...byLabel('venue text').data, content: 'x'.repeat(5000) },
    }
    expect(toInbound(long)!.text).toHaveLength(4000)
    const noId = { ...byLabel('venue text'), data: { ...byLabel('venue text').data, msgId: '' } }
    expect(toInbound(noId)).toBeNull()
  })

  test('messages are handled one at a time, in order; a failure is logged by name only', async () => {
    const f = fakeZcaSession()
    const seen: string[] = []
    const logs: Record<string, unknown>[] = []
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const l = startZcaListener(f.session, {
      async onInbound(m) {
        if (seen.length === 0) await gate
        seen.push(m.providerMessageId)
        if (m.fromSelf) throw new RangeError('secret text in here')
      },
      onSessionLost: async () => {},
      log: (e) => logs.push(e),
    })
    expect(f.started).toBe(1)
    for (const e of events) f.emit(e)
    expect(seen).toEqual([])
    release()
    await l.drain()
    expect(seen).toEqual(['7400000000001', '7400000000002'])
    expect(logs).toEqual([{ event: 'agent_inbound_failed', name: 'RangeError' }])
    f.error(new Error('ws'))
    expect(logs.at(-1)).toEqual({ event: 'zalo_listener_error', name: 'Error' })
    f.error('x')
    expect(logs.at(-1)).toEqual({ event: 'zalo_listener_error', name: 'unknown' })
    l.stop()
    expect(f.stopped).toBe(1)
  })

  test('a duplicate or kicked connection pauses; a normal close does not', async () => {
    const f = fakeZcaSession()
    const lost: number[] = []
    const logs: Record<string, unknown>[] = []
    const l = startZcaListener(f.session, {
      onInbound: async () => {},
      onSessionLost: async (code) => {
        lost.push(code)
        if (code === 3003) throw new Error('db down')
      },
      log: (e) => logs.push(e),
    })
    f.close(1006)
    f.close(3000)
    f.close(3003)
    await l.drain()
    expect(lost).toEqual([3000, 3003])
    expect(logs).toContainEqual({ event: 'zalo_listener_closed', code: 1006 })
    expect(logs).toContainEqual({ event: 'agent_pause_failed' })
  })
})
