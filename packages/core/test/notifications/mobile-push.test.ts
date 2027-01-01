/**
 * Push to the mobile app (ADR 0082) without a database or network: FCM's token request and every
 * answer that matters, the message a phone gets, and the lock-screen texts.
 */
import { createVerify, generateKeyPairSync } from 'node:crypto'
import {
  DomainEventCode,
  DomainEventParams,
  isSilentEventCode,
  MobilePushData,
} from '@scm/contract'
import { describe, expect, test } from 'vitest'
import enJson from '../../config/push-messages.en.json'
import viJson from '../../config/push-messages.vi.json'
import {
  channelsFromEnv,
  fcmClient,
  LOCK_SCREEN_PARAMS,
  mobilePushChannel,
  mobilePushData,
  planEvent,
  PUSH_TEST_MESSAGE_KEY,
  pushTtlSeconds,
  renderPushText,
  resolvePreferences,
  ruleFor,
  RULE_MESSAGE_KEYS,
  type DeviceTarget,
  type FcmMessage,
  type FetchLike,
  type OutboundNotification,
} from '../../src/notifications'
import { ev, GAME, gameRef, GUEST, HOST, names, PLACE, SAMPLE_PARAMS, USER } from './fixtures'

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const ACCOUNT = JSON.stringify({
  type: 'service_account',
  project_id: 'app-test',
  client_email: 'push@app-test.iam.gserviceaccount.com',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
})
const TOKEN_URL = 'https://oauth2.googleapis.com/token'

type Answer = { status: number; body?: unknown; headers?: Record<string, string> } | Error

/** Google as the client sees it: numbered access tokens, and scripted answers to sends. */
function google(opts: { sends?: Answer[]; tokens?: Answer[]; expiresIn?: number } = {}) {
  const tokenRequests: URLSearchParams[] = []
  const sends: { url: string; auth: string; message: FcmMessage }[] = []
  const answer = (a: Answer) => {
    if (a instanceof Error) throw a
    return {
      status: a.status,
      headers: { get: (n: string) => a.headers?.[n.toLowerCase()] ?? null },
      text: async () => (typeof a.body === 'string' ? a.body : JSON.stringify(a.body ?? {})),
    }
  }
  const fetch: FetchLike = async (url, init) => {
    if (url === TOKEN_URL) {
      tokenRequests.push(new URLSearchParams(init.body as string))
      const n = tokenRequests.length
      return answer(
        opts.tokens?.shift() ?? {
          status: 200,
          body: { access_token: `access-${n}`, expires_in: opts.expiresIn ?? 3600 },
        },
      )
    }
    sends.push({
      url,
      auth: init.headers.authorization!,
      message: (JSON.parse(init.body as string) as { message: FcmMessage }).message,
    })
    return answer(
      opts.sends?.shift() ?? {
        status: 200,
        body: { name: `projects/app-test/messages/${sends.length}` },
      },
    )
  }
  return { fetch, tokenRequests, sends }
}

const fcmError = (status: number, errorCode: string, extra: Record<string, unknown> = {}) => ({
  status,
  body: {
    error: {
      code: status,
      message: 'Refused',
      details: [{ '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode }],
      ...extra,
    },
  },
})

const NOW = new Date('2027-03-01T03:00:00Z')
const message = (token = 'device-token'): FcmMessage => ({
  token,
  notification: { title: 'T', body: 'B' },
  data: {},
  android: { priority: 'HIGH', ttl: '60s', notification: { channel_id: 'games', tag: 'n' } },
})
const client = (g: ReturnType<typeof google>, now = () => NOW) =>
  fcmClient({ serviceAccountJson: ACCOUNT, fetch: g.fetch, now })

describe('FCM access token', () => {
  test('a signed assertion with the messaging scope; one token serves many sends', async () => {
    const g = google()
    const c = client(g)
    expect(await c.send(message())).toEqual({
      ok: true,
      providerMessageId: 'projects/app-test/messages/1',
    })
    await Promise.all([c.send(message()), c.send(message())])
    expect(g.tokenRequests).toHaveLength(1)
    expect(g.sends.map((s) => s.auth)).toEqual(Array(3).fill('Bearer access-1'))
    expect(g.sends[0]!.url).toBe('https://fcm.googleapis.com/v1/projects/app-test/messages:send')

    const [head, claims, signature] = g.tokenRequests[0]!.get('assertion')!.split('.')
    expect(
      createVerify('RSA-SHA256')
        .update(`${head}.${claims}`)
        .verify(publicKey, signature!, 'base64url'),
    ).toBe(true)
    const iat = NOW.getTime() / 1000
    expect(JSON.parse(Buffer.from(claims!, 'base64url').toString())).toEqual({
      iss: 'push@app-test.iam.gserviceaccount.com',
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: TOKEN_URL,
      iat,
      exp: iat + 3600,
    })
  })

  test('first sends at the same time ask once; a token is renewed before it ends', async () => {
    const g = google({ expiresIn: 600 })
    let now = NOW
    const c = client(g, () => now)
    await Promise.all([c.send(message()), c.send(message()), c.send(message())])
    expect(g.tokenRequests).toHaveLength(1)
    now = new Date(NOW.getTime() + 539_000)
    await c.send(message())
    expect(g.tokenRequests).toHaveLength(1)
    now = new Date(NOW.getTime() + 541_000)
    await c.send(message())
    expect(g.sends.at(-1)!.auth).toBe('Bearer access-2')
  })

  test('a revoked token is replaced once; a refusal that stays is our configuration', async () => {
    const once = google({ sends: [{ status: 401 }] })
    expect(await client(once).send(message())).toMatchObject({ ok: true })
    expect(once.sends.map((s) => s.auth)).toEqual(['Bearer access-1', 'Bearer access-2'])
    const always = google({ sends: [{ status: 401 }, { status: 401 }] })
    expect(await client(always).send(message())).toEqual({
      ok: false,
      code: 'channel_not_configured',
    })
    expect(always.sends).toHaveLength(2)
  })

  test('a failed token request sends nothing, and the next send asks again', async () => {
    const g = google({
      tokens: [
        { status: 400, body: { error: 'invalid_grant' } },
        { status: 503, headers: { 'retry-after': '7' } },
        new TypeError('fetch failed'),
      ],
    })
    const c = client(g)
    expect(await c.send(message())).toEqual({ ok: false, code: 'channel_not_configured' })
    expect(await c.send(message())).toEqual({
      ok: false,
      code: 'provider_unavailable',
      retryAfterMs: 7000,
    })
    expect(await c.send(message())).toEqual({ ok: false, code: 'network_error' })
    expect(g.sends).toHaveLength(0)
    expect(await c.send(message())).toMatchObject({ ok: true })
  })

  test('no account, or one that is not usable: not configured, and no request', async () => {
    const broken = ['', '  ', 'not json', '{}', ACCOUNT.replace('BEGIN PRIVATE KEY', 'BEGIN')]
    for (const serviceAccountJson of [undefined, ...broken]) {
      const g = google()
      const c = fcmClient({ serviceAccountJson, fetch: g.fetch })
      expect(c.configured).toBe(false)
      expect(await c.send(message())).toEqual({ ok: false, code: 'channel_not_configured' })
      expect(g.tokenRequests).toHaveLength(0)
    }
    expect(channelsFromEnv({}).describe.mobile_push).toBe(false)
    const set = channelsFromEnv({ FCM_SERVICE_ACCOUNT_JSON: ACCOUNT })
    expect(set.describe.mobile_push).toBe(true)
    expect(JSON.stringify(set.describe)).not.toContain('app-test')
  })
})

describe('FCM errors', () => {
  const violation = (field: string) => ({
    details: [
      {
        '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError',
        errorCode: 'INVALID_ARGUMENT',
      },
      { '@type': 'type.googleapis.com/google.rpc.BadRequest', fieldViolations: [{ field }] },
    ],
  })
  test.each<[string, Answer, unknown]>([
    ['UNREGISTERED: the device is gone', fcmError(404, 'UNREGISTERED'), { ok: false, gone: true }],
    [
      'INVALID_ARGUMENT about the token: gone',
      fcmError(400, 'INVALID_ARGUMENT', violation('message.token')),
      { ok: false, gone: true },
    ],
    [
      'INVALID_ARGUMENT that names the token in words only: gone',
      fcmError(400, 'INVALID_ARGUMENT', {
        message: 'The registration token is not a valid FCM registration token',
      }),
      { ok: false, gone: true },
    ],
    [
      'INVALID_ARGUMENT about anything else: our mistake, the device stays',
      fcmError(400, 'INVALID_ARGUMENT', violation('message.android.ttl')),
      { ok: false, code: 'rejected' },
    ],
    [
      'a project that does not exist: configuration, the device stays',
      { status: 404, body: { error: { code: 404, message: 'Requested entity was not found.' } } },
      { ok: false, code: 'channel_not_configured' },
    ],
    [
      'SENDER_ID_MISMATCH: another project’s key, the device stays',
      fcmError(403, 'SENDER_ID_MISMATCH'),
      { ok: false, code: 'channel_not_configured' },
    ],
    [
      'QUOTA_EXCEEDED: later, as long as FCM says',
      { ...fcmError(429, 'QUOTA_EXCEEDED'), headers: { 'retry-after': '90' } },
      { ok: false, code: 'rate_limited', retryAfterMs: 90_000 },
    ],
    [
      'UNAVAILABLE: later',
      { ...fcmError(503, 'UNAVAILABLE'), headers: { 'retry-after': '30' } },
      { ok: false, code: 'provider_unavailable', retryAfterMs: 30_000 },
    ],
    [
      'INTERNAL, not as JSON',
      { status: 500, body: '<html>' },
      { ok: false, code: 'provider_unavailable', retryAfterMs: null },
    ],
    ['the network', new TypeError('fetch failed'), { ok: false, code: 'network_error' }],
  ])('%s', async (_, answer, expected) => {
    expect(await client(google({ sends: [answer] })).send(message())).toEqual(expected)
  })
})

const device = (id: string, over: Partial<DeviceTarget> = {}): DeviceTarget => ({
  id,
  platform: 'android',
  token: `token-${id}`,
  locale: 'vi',
  ...over,
})
const msg = (over: Partial<OutboundNotification> = {}): OutboundNotification => ({
  deliveryId: 'd1',
  attempt: 1,
  channel: 'mobile_push',
  clubId: null,
  notificationId: '01a23ce4-7997-7154-b723-ca97fa14a9b8',
  category: 'matches',
  messageKey: 'gameWaitlistMovedUp',
  params: {
    ...gameRef,
    userIds: '',
    venue: 'Hall 3',
    confirmBy: '2027-03-01T05:00:00.000Z',
  } as OutboundNotification['params'],
  link: null,
  criticality: 'normal',
  timeCritical: true,
  expiresAt: new Date('2027-03-01T05:00:00Z'),
  recipient: { userId: USER, email: null, phone: null, push: [], devices: [device('a')] },
  ...over,
})
const to = (...devices: DeviceTarget[]) => ({ ...msg().recipient, devices })
const channel = (g: ReturnType<typeof google>) => mobilePushChannel(client(g), () => NOW)

describe('the message a phone gets', () => {
  test('finished text in the phone’s language, the data, the channel and the offer’s own end', async () => {
    const g = google()
    const r = await channel(g).send(
      msg({ recipient: to(device('a'), device('b', { locale: 'en' })) }),
    )
    expect(r).toMatchObject({ ok: true, deliveredSubscriptionIds: ['a', 'b'] })
    const [vi, en] = g.sends.map((s) => s.message)
    expect(en!.notification).toEqual({
      title: 'A place opened up for you',
      body: 'Game at Hall 3. Confirm before 12:00 01/03',
    })
    expect(vi!.notification.title).toBe(viJson.messages.gameWaitlistMovedUp.title)
    expect(vi!.notification.body).toContain('12:00 01/03')
    const { notification: _, ...rest } = en!
    expect(rest).toEqual({
      token: 'token-b',
      data: {
        type: 'gameWaitlistMovedUp',
        gameId: GAME,
        notificationId: '01a23ce4-7997-7154-b723-ca97fa14a9b8',
      },
      android: {
        priority: 'HIGH',
        ttl: '7200s',
        notification: { channel_id: 'games', tag: '01a23ce4-7997-7154-b723-ca97fa14a9b8' },
      },
    })
    expect(MobilePushData.parse(en!.data)).toEqual(en!.data)
  })

  test('a club’s message names the club for its receipt; not urgent: normal priority', async () => {
    const g = google()
    await channel(g).send(
      msg({
        messageKey: 'matchAccepted',
        clubId: HOST,
        params: { opponent: 'Guest FC', venue: 'Pitch 7', startsAt: '2027-03-06T11:00:00Z' },
        timeCritical: false,
        expiresAt: null,
      }),
    )
    const m = g.sends[0]!.message
    expect(m.data).toMatchObject({ type: 'matchAccepted', clubId: HOST })
    expect(m.data).not.toHaveProperty('gameId')
    expect(m.android).toMatchObject({ priority: 'NORMAL', ttl: '86400s' })
  })

  test('one phone is enough; gone phones are reported; a retry only when none was reached', async () => {
    const mixed = google({ sends: [fcmError(404, 'UNREGISTERED'), { status: 200 }] })
    expect(
      await channel(mixed).send(msg({ recipient: to(device('a'), device('b')) })),
    ).toMatchObject({ ok: true, goneSubscriptionIds: ['a'], deliveredSubscriptionIds: ['b'] })
    const gone = google({ sends: [fcmError(404, 'UNREGISTERED')] })
    expect(await channel(gone).send(msg())).toMatchObject({
      ok: false,
      code: 'subscription_gone',
      goneSubscriptionIds: ['a'],
    })
    // The iPhone cannot be reached at all, the Android phone can be in a while: try again.
    const later = google({ sends: [fcmError(503, 'UNAVAILABLE')] })
    expect(
      await channel(later).send(
        msg({ recipient: to(device('i', { platform: 'ios' }), device('a')) }),
      ),
    ).toMatchObject({ ok: false, code: 'provider_unavailable' })
  })

  test('iOS has no push service yet: channel_not_configured, and nothing is sent', async () => {
    const g = google()
    expect(
      await channel(g).send(msg({ recipient: to(device('i', { platform: 'ios' })) })),
    ).toMatchObject({ ok: false, code: 'channel_not_configured' })
    expect(g.tokenRequests).toHaveLength(0)
    expect(await channel(g).send(msg({ recipient: to() }))).toEqual({
      ok: false,
      code: 'no_address',
    })
    expect(await mobilePushChannel(fcmClient({})).send(msg())).toEqual({
      ok: false,
      code: 'channel_not_configured',
    })
  })
})

describe('a place held for a short time', () => {
  // 23:30 local, inside the default quiet hours; the place is held for half an hour.
  const night = new Date('2027-03-01T16:30:00Z')
  const confirmBy = new Date(night.getTime() + 30 * 60_000)

  test('quiet hours do not hold the offer on either push channel, and it ends at confirmBy', () => {
    const event = ev(
      'game.waitlist_moved_up',
      { ...gameRef, placeId: PLACE, confirmBy: confirmBy.toISOString() },
      { subjectType: 'game', subjectId: GAME, audienceClubIds: [] },
    )
    const plan = planEvent({
      event,
      rule: ruleFor('game.waitlist_moved_up') as never,
      recipients: [{ clubId: null, userId: USER, role: 'member' }],
      preferences: new Map(),
      defaults: resolvePreferences([], null),
      reachable: new Map([[USER, new Set(['web_push', 'mobile_push', 'sms'] as const)]]),
      clubNames: names,
      now: night,
      newId: () => '01a23ce4-7997-7154-b723-ca97fa14a9b9',
    })
    expect(plan.deliveries.map((d) => [d.channel, d.notBefore, d.expiresAt, d.digestible])).toEqual(
      [
        ['web_push', night, confirmBy, false],
        ['mobile_push', night, confirmBy, false],
      ],
    )
  })

  test('the push service drops it at confirmBy, also in the last minute', () => {
    for (const left of [1800, 59, 1, 0]) {
      const now = new Date(confirmBy.getTime() - left * 1000)
      expect(pushTtlSeconds(confirmBy, now)).toBe(left)
    }
  })
})

describe('lock-screen texts', () => {
  const PRIVATE = {
    amount: 123_456,
    paymentRef: 'GP7K3M9QXA5',
    player: 'Nguyen Van Lan',
    email: 'lan@example.test',
    phone: '0912345678',
  }

  test('both languages have a title and a text for every message a rule can produce', () => {
    const keys = [...RULE_MESSAGE_KEYS, PUSH_TEST_MESSAGE_KEY, 'other'].sort()
    expect(Object.keys(viJson.messages).sort()).toEqual(keys)
    expect(Object.keys(enJson.messages).sort()).toEqual(keys)
  })

  test('every rule’s message renders in both languages, and never shows private data', () => {
    for (const code of DomainEventCode.options) {
      if (isSilentEventCode(code)) continue
      const p = DomainEventParams[code].parse(SAMPLE_PARAMS[code]) as never
      const rule = ruleFor(code)
      for (const club of [HOST, GUEST]) {
        for (const attendance of ['going', 'pending'] as const) {
          const key = rule.messageKey(p, club, attendance)
          const params = { ...rule.params(p, club, names), ...PRIVATE }
          const data = mobilePushData({
            messageKey: key,
            notificationId: PLACE,
            params,
            clubId: club,
          })
          // Strict: no key beyond the contract's (never `body`), strings only, real ids.
          expect(MobilePushData.strict().parse(data), key).toEqual(data)
          if (code.startsWith('game.')) expect(data.gameId, key).toBeDefined()
          for (const [locale, other] of [
            ['vi', viJson.messages.other],
            ['en', enJson.messages.other],
          ] as const) {
            const t = renderPushText(key, params, locale)
            const shown = `${t.title} ${t.body}`
            // The neutral text would mean that a param is missing.
            expect(t, `${locale}.${key}`).not.toEqual(other)
            expect(shown, key).not.toMatch(/[{}]|undefined|T\d\d:\d\d/)
            for (const secret of [...Object.values(PRIVATE), '123.456', '123,456', 'Lan'])
              expect(shown, key).not.toContain(String(secret))
          }
        }
      }
    }
  })

  test('nobody’s name, money or contact is among the params a text can use', () => {
    for (const p of ['player', 'playerName', 'amount', 'paymentRef', 'email', 'phone', 'club'])
      expect(LOCK_SCREEN_PARAMS).not.toContain(p)
  })

  test('a name with a phone number in it, a missing value or an unknown message: the neutral text', () => {
    const neutral = enJson.messages.other
    const params = { venue: 'Hall 3', startsAt: '2027-03-06T11:00:00Z' }
    expect(renderPushText('gameCancelled', params, 'en').body).toBe('At Hall 3, 18:00 06/03')
    for (const venue of ['Hall 3 call 0912 345 678', 'Hall 3 zalo.me/abc'])
      expect(renderPushText('gameCancelled', { ...params, venue }, 'en')).toEqual(neutral)
    expect(renderPushText('gameCancelled', { venue: 'Hall 3' }, 'en')).toEqual(neutral)
    expect(renderPushText('gameCancelled', { ...params, startsAt: 'soon' }, 'en')).toEqual(neutral)
    expect(renderPushText('fundsReminder', PRIVATE, 'en')).toEqual(neutral)
    expect(renderPushText('toString', {}, 'en')).toEqual(neutral)
  })

  test('a long name is cut, and braces in it are just text', () => {
    const startsAt = '2027-03-06T11:00:00Z'
    const long = renderPushText('gameCancelled', { venue: 'x'.repeat(300), startsAt }, 'en').body
    expect(long.length).toBeLessThan(90)
    expect(
      renderPushText('gameCancelled', { venue: 'Hall {time}', startsAt }, 'en').body,
    ).toContain('Hall {time}')
  })
})
