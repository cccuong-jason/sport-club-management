import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  clip,
  DEFAULT_SMS_CAPS,
  formatSmsTime,
  GSM7_MULTIPART,
  GSM7_SINGLE,
  isGsm7Safe,
  parseSmsTemplates,
  placeholders,
  renderSms,
  SMS_TEMPLATES,
  smsCapRefusal,
  smsCapsFromEnv,
  smsLocalDay,
  smsParamValue,
  smsSegments,
  smsTemplateKeys,
  toSmsText,
} from '../../src/sms/domain'
import { CHANNEL_POLICY } from '../../src/notifications/domain'

/** Vietnamese sample text built from code points (no Vietnamese in code, ADR 0013). */
const cp = (...points: number[]) => String.fromCodePoint(...points)
// "San bong da" with its accents and a lower-case D with stroke.
const SAN_BONG_DA = `S${cp(0xe2)}n b${cp(0xf3)}ng ${cp(0x111)}${cp(0xe1)}`
// Upper-case D with stroke followed by "A" with a hook above and a dot below.
const D_UPPER_WORD = `${cp(0x110)}${cp(0x1ea0)}I`

describe('SMS text', () => {
  test('folds accents, both D-with-stroke cases, and keeps case', () => {
    expect(toSmsText(SAN_BONG_DA)).toBe('San bong da')
    expect(toSmsText(D_UPPER_WORD)).toBe('DAI')
  })

  test('brackets become parentheses; extension and non-GSM characters are dropped', () => {
    expect(toSmsText('[a]{b}')).toBe('(a)(b)')
    expect(toSmsText('a\\b^c~d|e`f')).toBe('abcdef')
    expect(toSmsText(`emoji ${cp(0x26bd)} ok`)).toBe('emoji ok')
  })

  test('whitespace collapses and is trimmed', () => {
    expect(toSmsText('  a \n\t b  ')).toBe('a b')
    expect(toSmsText('')).toBe('')
  })

  test('isGsm7Safe accepts the basic set only', () => {
    expect(isGsm7Safe('Ma 123: ok! (x) @_ #$%&*+,-./;<=>?"\'')).toBe(true)
    expect(isGsm7Safe('')).toBe(true)
    for (const c of ['[', ']', '{', '}', '\\', '^', '~', '|', '`', '\n', cp(0xe2)]) {
      expect(isGsm7Safe(`a${c}`)).toBe(false)
    }
  })

  test('property: folded text is always GSM-7 safe, trimmed and idempotent', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 200 }), (s) => {
        const t = toSmsText(s)
        expect(isGsm7Safe(t)).toBe(true)
        expect(t).toBe(t.trim())
        expect(toSmsText(t)).toBe(t)
      }),
    )
  })

  test('segments: 0, one up to 160, then parts of 153', () => {
    expect(smsSegments('')).toBe(0)
    expect(smsSegments('x')).toBe(1)
    expect(smsSegments('x'.repeat(GSM7_SINGLE))).toBe(1)
    expect(smsSegments('x'.repeat(GSM7_SINGLE + 1))).toBe(2)
    expect(smsSegments('x'.repeat(GSM7_MULTIPART * 2))).toBe(2)
    expect(smsSegments('x'.repeat(GSM7_MULTIPART * 2 + 1))).toBe(3)
  })

  test('clip cuts without a trailing space; non-positive max gives empty', () => {
    expect(clip('abc def', 4)).toBe('abc')
    expect(clip('abc', 3)).toBe('abc')
    expect(clip('abc', 0)).toBe('')
    expect(clip('abc', -1)).toBe('')
  })
})

describe('SMS local time (Asia/Ho_Chi_Minh, UTC+7)', () => {
  test('the local day turns at 17:00 UTC', () => {
    expect(smsLocalDay(new Date('2026-12-04T16:59:59.999Z'))).toBe('2026-12-04')
    expect(smsLocalDay(new Date('2026-12-04T17:00:00.000Z'))).toBe('2026-12-05')
    expect(smsLocalDay(new Date('2026-12-31T17:00:00.000Z'))).toBe('2027-01-01')
  })

  test('formatSmsTime shows local HH:mm dd/MM', () => {
    expect(formatSmsTime(new Date('2026-03-06T11:30:00Z'))).toBe('18:30 06/03')
    expect(formatSmsTime(new Date('2026-12-31T17:05:00Z'))).toBe('00:05 01/01')
  })
})

describe('SMS templates', () => {
  test('every template, with every param at its maximum, renders as one GSM-7 segment', () => {
    for (const [key, t] of Object.entries(SMS_TEMPLATES.templates)) {
      const params: Record<string, string> = {}
      for (const [name, max] of Object.entries(t.params)) {
        // Wide characters at the maximum; At params take a full instant.
        params[name] = name.endsWith('At') ? '2026-12-31T16:59:00Z' : 'W'.repeat(max + 10)
      }
      const r = renderSms(key, params)
      expect(r, key).toMatchObject({ ok: true, segments: 1 })
      if (r.ok) {
        expect(r.text.length, key).toBeLessThanOrEqual(GSM7_SINGLE)
        expect(isGsm7Safe(r.text), key).toBe(true)
      }
    }
  })

  test('the critical SMS keys of the routing policy and the one-time codes all have templates', () => {
    const critical = Object.entries(CHANNEL_POLICY)
      .filter(([, p]) => p.sms)
      .map(([k]) => k)
    expect(critical.length).toBeGreaterThan(0)
    expect(smsTemplateKeys().sort()).toEqual(
      [...critical, 'VenueClaim.codeMessage.v1', 'PhoneVerification.codeMessage.v1'].sort(),
    )
  })

  test('render: values are folded and clipped, instants shown locally', () => {
    const r = renderSms('matchCancelled', {
      opponent: `FC ${SAN_BONG_DA}`,
      venue: 'X'.repeat(100),
      startsAt: '2026-03-06T11:30:00Z',
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.text).toContain('FC San bong da')
    expect(r.text).toContain(`${'X'.repeat(40)} luc 18:30 06/03`)
    expect(r.text).not.toContain('X'.repeat(41))
  })

  test('render refusals: unknown key, missing param, too long', () => {
    expect(renderSms('nope', {})).toEqual({ ok: false, code: 'template_not_configured' })
    expect(renderSms('toString', {})).toEqual({ ok: false, code: 'template_not_configured' })
    expect(renderSms('matchStartingSoon', { opponent: 'A', venue: 'B' })).toEqual({
      ok: false,
      code: 'missing_param',
    })
    const tight = parseSmsTemplates({
      maxLength: 5,
      templates: { k: { text: 'abc {x}', params: { x: 9 } } },
    })
    expect(renderSms('k', { x: 'yyyy' }, tight)).toEqual({ ok: false, code: 'too_long' })
    expect(renderSms('k', { x: 'y' }, tight)).toEqual({ ok: true, text: 'abc y', segments: 1 })
  })

  test('param values: numbers as text, invalid instants folded as text', () => {
    expect(smsParamValue('minutes', 10)).toBe('10')
    expect(smsParamValue('startsAt', 'soon')).toBe('soon')
    expect(smsParamValue('startsAt', 5)).toBe('5')
  })

  test('placeholders are unique and ordered', () => {
    expect(placeholders('{a} {b} {a}')).toEqual(['a', 'b'])
    expect(placeholders('none')).toEqual([])
  })

  test.each([
    [null, /maxLength must be a positive integer/],
    [{ maxLength: 0, templates: {} }, /maxLength must be a positive integer/],
    [{ maxLength: 1.5, templates: {} }, /maxLength must be a positive integer/],
    [{ maxLength: 161, templates: {} }, /exceeds one segment/],
    [{ maxLength: 160 }, /templates must be an object/],
    [{ maxLength: 160, templates: { k: {} } }, /k: no text/],
    [{ maxLength: 160, templates: { k: { text: '' } } }, /k: no text/],
    [{ maxLength: 160, templates: { k: { text: '{x}' } } }, /param x needs a positive maximum/],
    [{ maxLength: 160, templates: { k: { text: '{x}', params: { x: 0 } } } }, /param x/],
    [{ maxLength: 160, templates: { k: { text: 'a', params: { y: 3 } } } }, /unused param y/],
    [{ maxLength: 160, templates: { k: { text: `caf${cp(0xe9)}` } } }, /not plain GSM-7/],
  ])('parse refuses %j', (raw, message) => {
    expect(() => parseSmsTemplates(raw)).toThrow(message)
  })

  test('a template without params parses', () => {
    expect(parseSmsTemplates({ maxLength: 10, templates: { k: { text: 'hi' } } })).toEqual({
      maxLength: 10,
      templates: { k: { text: 'hi', params: {} } },
    })
  })

  test('property: any params render within the limit or refuse, never over', () => {
    const keys = smsTemplateKeys()
    fc.assert(
      fc.property(
        fc.constantFrom(...keys),
        fc.dictionary(
          fc.constantFrom('venueName', 'code', 'minutes', 'opponent', 'venue', 'startsAt'),
          fc.string({ maxLength: 300 }),
        ),
        (key, params) => {
          const r = renderSms(key, params)
          if (r.ok) {
            expect(r.text.length).toBeLessThanOrEqual(GSM7_SINGLE)
            expect(isGsm7Safe(r.text)).toBe(true)
            expect(r.segments).toBe(1)
          } else {
            expect(r.code).toBe('missing_param')
          }
        },
      ),
    )
  })
})

describe('SMS caps', () => {
  test('global first, then per user; null user means global only', () => {
    const caps = { perUserPerDay: 2, globalPerDay: 10 }
    expect(smsCapRefusal({ userUsed: 0, globalUsed: 0 }, caps)).toBeNull()
    expect(smsCapRefusal({ userUsed: 1, globalUsed: 9 }, caps)).toBeNull()
    expect(smsCapRefusal({ userUsed: 2, globalUsed: 9 }, caps)).toBe('sms_user_cap')
    expect(smsCapRefusal({ userUsed: 2, globalUsed: 10 }, caps)).toBe('sms_budget_exhausted')
    expect(smsCapRefusal({ userUsed: null, globalUsed: 9 }, caps)).toBeNull()
    expect(smsCapRefusal({ userUsed: null, globalUsed: 10 }, caps)).toBe('sms_budget_exhausted')
    expect(smsCapRefusal({ userUsed: 0, globalUsed: 0 })).toBeNull()
  })

  test('zero caps refuse everything', () => {
    expect(
      smsCapRefusal({ userUsed: 0, globalUsed: 0 }, { perUserPerDay: 0, globalPerDay: 5 }),
    ).toBe('sms_user_cap')
    expect(
      smsCapRefusal({ userUsed: null, globalUsed: 0 }, { perUserPerDay: 5, globalPerDay: 0 }),
    ).toBe('sms_budget_exhausted')
  })

  test('from env: missing, blank or invalid keeps defaults; zero is allowed', () => {
    expect(smsCapsFromEnv({})).toEqual(DEFAULT_SMS_CAPS)
    expect(smsCapsFromEnv({ SMS_PER_USER_PER_DAY: ' ', SMS_DAILY_BUDGET: 'x' })).toEqual(
      DEFAULT_SMS_CAPS,
    )
    expect(smsCapsFromEnv({ SMS_PER_USER_PER_DAY: '-1', SMS_DAILY_BUDGET: '1.5' })).toEqual(
      DEFAULT_SMS_CAPS,
    )
    expect(smsCapsFromEnv({ SMS_PER_USER_PER_DAY: '0', SMS_DAILY_BUDGET: '1000' })).toEqual({
      perUserPerDay: 0,
      globalPerDay: 1000,
    })
  })

  test('property: refusal iff a counter reached its cap', () => {
    fc.assert(
      fc.property(fc.nat(20), fc.option(fc.nat(20)), fc.nat(20), fc.nat(20), (g, u, gc, uc) => {
        const r = smsCapRefusal(
          { userUsed: u, globalUsed: g },
          { perUserPerDay: uc, globalPerDay: gc },
        )
        const expected =
          g >= gc ? 'sms_budget_exhausted' : u !== null && u >= uc ? 'sms_user_cap' : null
        expect(r).toBe(expected)
      }),
    )
  })
})
