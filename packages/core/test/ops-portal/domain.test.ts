import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  actorName,
  blockedSources,
  blockKindOf,
  clampOpsLimit,
  hasRole,
  htmlToText,
  isOpsPortalError,
  isStaffRole,
  OpsActorError,
  OpsPortalError,
  parseStaffArgs,
  phoneCandidates,
  redactPii,
  snapshotText,
  StaffCliError,
  type RunForBlock,
} from '../../src/ops-portal'
import { decodeCursor, encodeCursor } from '../../src/ops-portal/domain/cursor'

/* Pure parts of the ops portal (ADR 0044). */

describe('roles and actors', () => {
  test('roles are ordered viewer < operator < admin', () => {
    expect(hasRole('admin', 'viewer')).toBe(true)
    expect(hasRole('operator', 'operator')).toBe(true)
    expect(hasRole('viewer', 'operator')).toBe(false)
    expect(hasRole('operator', 'admin')).toBe(false)
    expect(isStaffRole('admin')).toBe(true)
    expect(isStaffRole('owner')).toBe(false)
    expect(isStaffRole(1)).toBe(false)
  })

  test('stored actor names', () => {
    expect(
      actorName({ kind: 'staff', userId: '0193c0de-0000-7000-8000-000000000000', role: 'admin' }),
    ).toBe('staff:0193c0de-0000-7000-8000-000000000000')
    expect(actorName({ kind: 'token', id: 'alice', role: 'operator' })).toBe('token:alice')
    expect(actorName({ kind: 'cli', name: 'owner@host', role: 'admin' })).toBe('cli:owner@host')
    expect(() => actorName({ kind: 'cli', name: 'has space', role: 'admin' })).toThrow(
      OpsActorError,
    )
    expect(() => actorName({ kind: 'token', id: '', role: 'admin' })).toThrow(OpsActorError)
  })

  test('errors carry the generic code that decides the status', () => {
    const cases = [
      ['forbidden', 'forbidden'],
      ['config_invalid', 'validation_failed'],
      ['config_version_conflict', 'conflict'],
      ['run_not_found', 'not_found'],
      ['snapshot_store_unavailable', 'unavailable'],
      ['unknown_area', 'validation_failed'],
    ] as const
    for (const [specific, generic] of cases) {
      const e = new OpsPortalError(specific)
      expect(e.code).toBe(generic)
      expect(e.problemCode).toBe(specific)
      expect(isOpsPortalError(e)).toBe(true)
    }
    expect(
      new OpsPortalError('config_invalid', [{ path: 'a', code: 'too_small', params: {} }]).issues,
    ).toHaveLength(1)
    expect(isOpsPortalError(new Error('x'))).toBe(false)
  })
})

describe('snapshot text', () => {
  test('html to visible text', () => {
    const html = `<!doctype html><html><head><style>p{}</style><script>alert(1)</script></head>
      <body><!-- hidden --><h1>San&nbsp;A &amp; B</h1><p>Line one<br>Line   two</p>
      <ul><li>x &#x41; &#66; &bogus; &#0;</li></ul><noscript>no</noscript><svg><text>s</text></svg></body></html>`
    expect(htmlToText(html)).toBe('San A & B\n\nLine one\nLine two\n\nx A B &bogus; &#0;')
  })

  test('personal data is masked and counted', () => {
    const r = redactPii(
      [
        'Goi 0912 345 678 hoac +84 28.3822.1234 hoac 84-912-345-679',
        'mail: owner.name+x@gmail.com',
        'cccd 012345678901 cmnd 123456789',
        'fb https://www.facebook.com/profile.php?id=100012345678 and https://facebook.com/people/Some-One/1000',
        'zalo https://zalo.me/0912345678 tiktok https://www.tiktok.com/@someone',
        'page https://facebook.com/sanbongabc stays; price 300000 and year 2026 stay',
      ].join('\n'),
    )
    expect(r.text).toBe(
      [
        'Goi [phone] hoac [phone] hoac [phone]',
        'mail: [email]',
        'cccd [id] cmnd [id]',
        'fb [profile] and [profile]',
        'zalo [profile] tiktok [profile]',
        'page https://facebook.com/sanbongabc stays; price 300000 and year 2026 stay',
      ].join('\n'),
    )
    expect(r.redacted).toEqual({ email: 1, phone: 3, idNumber: 2, profile: 4, venuePhonesShown: 0 })
  })

  test('numbers a venue lists publicly stay visible, in any notation; others are masked', () => {
    const text = 'Venue 0912.345.678 / +84 912 345 678; owner 0987654321; id 012345678912'
    expect(phoneCandidates(text)).toEqual(['+84912345678', '+84987654321'])
    const r = redactPii(text, new Set(['+84912345678']))
    expect(r.text).toBe('Venue 0912.345.678 / +84 912 345 678; owner [phone]; id [id]')
    expect(r.redacted).toEqual({ email: 0, phone: 1, idNumber: 1, profile: 0, venuePhonesShown: 2 })
    // A document that happens to hold the placeholder bytes is left as it is.
    expect(redactPii('a \ue0007\ue000 b').text).toBe('a \ue0007\ue000 b')
    expect(phoneCandidates('no numbers here')).toEqual([])
  })

  test('a visible venue number is never cut into an identity number', () => {
    // Vietnamese mobiles: 0, then 3, 5, 7, 8 or 9, then eight digits.
    const phone = fc
      .tuple(
        fc.constantFrom(3, 5, 7, 8, 9),
        fc.array(fc.integer({ min: 0, max: 9 }), { minLength: 8, maxLength: 8 }),
      )
      .map(([first, d]) => `0${first}${d.join('')}`)
    fc.assert(
      fc.property(phone, (p) => {
        const e164 = `+84${p.slice(1)}`
        expect(redactPii(`call ${p} now`, new Set([e164])).text).toBe(`call ${p} now`)
      }),
    )
  })

  test('masking is idempotent and never leaves a phone number behind', () => {
    const phone = fc
      .tuple(
        fc.constantFrom('0', '+84', '84'),
        fc.array(fc.integer({ min: 0, max: 9 }), { minLength: 9, maxLength: 9 }),
        fc.constantFrom('', ' ', '.', '-'),
      )
      .map(
        ([p, d, sep]) =>
          `${p}${d.slice(0, 3).join('')}${sep}${d.slice(3, 6).join('')}${sep}${d.slice(6).join('')}`,
      )
    fc.assert(
      fc.property(fc.string({ maxLength: 20 }), phone, fc.string({ maxLength: 20 }), (a, p, b) => {
        const once = redactPii(`${a} ${p} ${b}`).text
        expect(once).not.toContain(p)
        expect(redactPii(once).text).toBe(once)
      }),
    )
  })

  const enc = (s: string) => new TextEncoder().encode(s)

  test('content types: html, plain, json as text; images and bad utf-8 as binary; truncation', () => {
    expect(snapshotText(enc('<p>a@b.vn</p>'), 'text/html; charset=utf-8')).toEqual({
      kind: 'text',
      text: '[email]',
      truncated: false,
      redacted: { email: 1, phone: 0, idNumber: 0, profile: 0, venuePhonesShown: 0 },
    })
    expect(snapshotText(enc('{"phone":"0912345678"}'), 'application/json')).toMatchObject({
      text: '{"phone":"[phone]"}',
    })
    expect(snapshotText(enc('abcdef'), 'text/plain', { max: 3 })).toMatchObject({
      text: 'abc',
      truncated: true,
    })
    expect(snapshotText(enc('x'), 'image/jpeg')).toEqual({ kind: 'binary' })
    expect(snapshotText(new Uint8Array([0xff, 0xfe, 0x00]), 'text/plain')).toEqual({
      kind: 'binary',
    })
  })
})

describe('blocked sources', () => {
  const run = (over: Partial<RunForBlock>): RunForBlock => ({
    sourceId: 'toplist',
    status: 'succeeded',
    stopReason: null,
    lastErrorCode: null,
    reasons: {},
    startedAt: '2026-12-10T00:00:00.000Z',
    ...over,
  })

  test('kinds of codes', () => {
    expect(blockKindOf('robots_disallowed')).toBe('robots')
    expect(blockKindOf('search_challenged')).toBe('checkpoint')
    expect(blockKindOf('upstream_error')).toBe('http_5xx')
    expect(blockKindOf('nothing')).toBeNull()
    expect(blockKindOf(null)).toBeNull()
  })

  test('a source is blocked when its latest run ended on, or mostly hit, a blocking code', () => {
    const out = blockedSources([
      run({
        sourceId: 'a',
        status: 'failed',
        stopReason: 'robots_disallowed',
        startedAt: '2026-12-10T02:00:00.000Z',
      }),
      run({
        sourceId: 'a',
        reasons: { robots_disallowed: 3 },
        startedAt: '2026-12-10T01:00:00.000Z',
      }),
      run({
        sourceId: 'b',
        reasons: { upstream_error: 5, parse_failed: 2 },
        startedAt: '2026-12-10T03:00:00.000Z',
      }),
      run({ sourceId: 'c', reasons: { parse_failed: 9, upstream_error: 1 } }),
      run({
        sourceId: 'd',
        reasons: { upstream_denied: 4 },
        startedAt: '2026-12-09T00:00:00.000Z',
      }),
      run({ sourceId: 'd', startedAt: '2026-12-10T00:00:00.000Z' }),
      run({ sourceId: null, status: 'failed', stopReason: 'robots_disallowed' }),
      run({
        sourceId: 'e',
        status: 'running',
        stopReason: 'robots_disallowed',
        reasons: { robots_disallowed: 0 },
      }),
    ])
    expect(out).toEqual([
      {
        sourceId: 'a',
        kind: 'robots',
        code: 'robots_disallowed',
        count: 3,
        lastSeenAt: '2026-12-10T02:00:00.000Z',
      },
      {
        sourceId: 'b',
        kind: 'http_5xx',
        code: 'upstream_error',
        count: 5,
        lastSeenAt: '2026-12-10T03:00:00.000Z',
      },
    ])
  })

  test('ended on a code with no reason counts: counted once', () => {
    expect(blockedSources([run({ status: 'failed', lastErrorCode: 'network_error' })])).toEqual([
      {
        sourceId: 'toplist',
        kind: 'network',
        code: 'network_error',
        count: 1,
        lastSeenAt: '2026-12-10T00:00:00.000Z',
      },
    ])
  })
})

describe('cursors and limits', () => {
  test('round trip; anything else decodes to null', () => {
    fc.assert(
      fc.property(
        fc.array(fc.oneof(fc.string(), fc.integer()), { minLength: 1, maxLength: 3 }),
        (key) => {
          expect(decodeCursor(encodeCursor(key), key.length)).toEqual(key)
          expect(decodeCursor(encodeCursor(key), key.length + 1)).toBeNull()
        },
      ),
    )
    expect(decodeCursor(undefined, 1)).toBeNull()
    expect(decodeCursor('%%%', 1)).toBeNull()
    expect(decodeCursor(Buffer.from('{"a":1}').toString('base64url'), 1)).toBeNull()
    expect(decodeCursor(Buffer.from('[null]').toString('base64url'), 1)).toBeNull()
    expect(decodeCursor(Buffer.from('not json').toString('base64url'), 1)).toBeNull()
  })

  test('limits are clamped', () => {
    expect(clampOpsLimit(undefined)).toBe(50)
    expect(clampOpsLimit(0)).toBe(1)
    expect(clampOpsLimit(1000)).toBe(100)
    expect(clampOpsLimit(7.9)).toBe(7)
    expect(clampOpsLimit(undefined, 20, 30)).toBe(20)
  })
})

describe('staff CLI arguments', () => {
  test('grant, revoke, list', () => {
    expect(parseStaffArgs(['grant', '--email', ' A@B.vn ', '--role', 'admin'])).toEqual({
      kind: 'grant',
      email: 'a@b.vn',
      role: 'admin',
      as: 'owner',
    })
    expect(parseStaffArgs(['revoke', '--email', 'a@b.vn', '--as', 'jane'])).toEqual({
      kind: 'revoke',
      email: 'a@b.vn',
      as: 'jane',
    })
    expect(parseStaffArgs(['list'])).toEqual({ kind: 'list' })
  })

  test.each([
    [[], 'usage'],
    [['promote'], 'usage'],
    [['grant', '--email', 'a@b.vn'], 'usage'],
    [['grant', '--role', 'admin'], 'usage'],
    [['grant', '--email', 'a@b.vn', '--role', 'owner'], 'invalid_role'],
    [['grant', '--email', 'nope', '--role', 'admin'], 'invalid_email'],
    [['grant', '--email', 'a@b.vn', '--role', 'admin', '--as', 'x y'], 'invalid_name'],
    [['grant', '--email', 'a@b.vn', '--role', 'admin', '--force', 'yes'], 'usage'],
    [['grant', '--email', 'a@b.vn', '--email', 'c@d.vn', '--role', 'admin'], 'usage'],
    [['grant', '--email', '--role', 'admin'], 'usage'],
    [['revoke', 'a@b.vn'], 'usage'],
    [['list', '--all', 'yes'], 'usage'],
  ])('%j -> %s', (argv, code) => {
    const err = (() => {
      try {
        parseStaffArgs(argv)
        return null
      } catch (e) {
        return e
      }
    })()
    expect(err).toBeInstanceOf(StaffCliError)
    expect((err as StaffCliError).code).toBe(code)
  })
})
