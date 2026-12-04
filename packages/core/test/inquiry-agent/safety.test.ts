import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  AGENT_DAY_MS,
  AGENT_HOUR_MS,
  AGENT_MINUTE_MS,
  AGENT_PROVIDER_CODES,
  DEFAULT_INQUIRY_AGENT_CONFIG as CFG,
  agentFailureAction,
  agentGapMs,
  agentLocalDayStart,
  agentLocalMinutes,
  agentOpenerDelayMs,
  agentReplyDelayMs,
  agentStaleAt,
  agentTypingMs,
  agentUnit,
  classifyAgentSendFailure,
  effectiveAgentCaps,
  evaluateAgentSend,
  fnv1a,
  isAgentPaused,
  isWithinAgentSendWindow,
  nextAgentSendWindowStart,
  type AgentFailureClass,
  type AgentGateInput,
  type InquiryAgentConfig,
} from '../../src/inquiry-agent/domain'

/** An instant given in Asia/Ho_Chi_Minh local time (UTC+7). */
const vn = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0, ms = 0) =>
  new Date(Date.UTC(y, mo - 1, d, h - 7, mi, s, ms))

const NOW = vn(2026, 12, 4, 10, 0)
const minutes = (n: number) => n * AGENT_MINUTE_MS

describe('local time (Asia/Ho_Chi_Minh)', () => {
  test('minutes after local midnight', () => {
    expect(agentLocalMinutes(vn(2026, 12, 4, 0, 0))).toBe(0)
    expect(agentLocalMinutes(vn(2026, 12, 4, 8, 0))).toBe(480)
    expect(agentLocalMinutes(vn(2026, 12, 4, 23, 59, 59, 999))).toBe(1439)
    // 17:00 UTC is local midnight of the next day.
    expect(agentLocalMinutes(new Date(Date.UTC(2026, 11, 4, 17, 0)))).toBe(0)
    // Before 1970: the modulo stays positive.
    expect(agentLocalMinutes(new Date(-1))).toBe(7 * 60 - 1)
  })

  test('local day start crosses UTC dates', () => {
    // 00:30 local on 5 Dec is 17:30 UTC on 4 Dec; its local day starts at 17:00 UTC on 4 Dec.
    expect(agentLocalDayStart(vn(2026, 12, 5, 0, 30))).toEqual(
      new Date(Date.UTC(2026, 11, 4, 17, 0)),
    )
    expect(agentLocalDayStart(vn(2026, 12, 5, 23, 59))).toEqual(vn(2026, 12, 5))
    expect(agentLocalDayStart(vn(2026, 12, 5))).toEqual(vn(2026, 12, 5))
    expect(agentLocalDayStart(new Date(-1))).toEqual(new Date(-7 * AGENT_HOUR_MS))
  })

  test.each([
    [vn(2026, 12, 4, 7, 59, 59, 999), false],
    [vn(2026, 12, 4, 8, 0), true],
    [vn(2026, 12, 4, 12, 0), true],
    [vn(2026, 12, 4, 20, 29, 59, 999), true],
    [vn(2026, 12, 4, 20, 30), false],
    [vn(2026, 12, 4, 23, 0), false],
    [vn(2026, 12, 5, 0, 0), false],
    // 01:00 UTC is 08:00 local
    [new Date(Date.UTC(2026, 11, 5, 1, 0)), true],
    [new Date(Date.UTC(2026, 11, 5, 0, 59, 59, 999)), false],
  ])('send window at %s -> %s', (at, inside) => {
    expect(isWithinAgentSendWindow(at)).toBe(inside)
    expect(isWithinAgentSendWindow(at, CFG)).toBe(inside)
  })

  test('next send window start', () => {
    const inside = vn(2026, 12, 4, 12, 0)
    expect(nextAgentSendWindowStart(inside)).toBe(inside)
    expect(nextAgentSendWindowStart(vn(2026, 12, 4, 5, 0))).toEqual(vn(2026, 12, 4, 8, 0))
    expect(nextAgentSendWindowStart(vn(2026, 12, 4, 7, 59, 59, 999))).toEqual(vn(2026, 12, 4, 8))
    expect(nextAgentSendWindowStart(vn(2026, 12, 4, 20, 30))).toEqual(vn(2026, 12, 5, 8, 0))
    expect(nextAgentSendWindowStart(vn(2026, 12, 4, 23, 59))).toEqual(vn(2026, 12, 5, 8, 0))
    // Local 06:00 on 5 Dec is 23:00 UTC on 4 Dec.
    expect(nextAgentSendWindowStart(new Date(Date.UTC(2026, 11, 4, 23, 0)))).toEqual(
      new Date(Date.UTC(2026, 11, 5, 1, 0)),
    )
    // New Year's Eve rolls into the next year.
    expect(nextAgentSendWindowStart(vn(2026, 12, 31, 21, 0))).toEqual(vn(2027, 1, 1, 8, 0))
  })

  test('property: the window agrees with a naive local clock', () => {
    fc.assert(
      fc.property(fc.integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2035, 0, 1) }), (t) => {
        const local = new Date(t + 7 * AGENT_HOUR_MS)
        const m = local.getUTCHours() * 60 + local.getUTCMinutes()
        expect(agentLocalMinutes(new Date(t))).toBe(m)
        expect(isWithinAgentSendWindow(new Date(t))).toBe(m >= 480 && m < 1230)
        const next = nextAgentSendWindowStart(new Date(t))
        expect(next.getTime()).toBeGreaterThanOrEqual(t)
        expect(next.getTime() - t).toBeLessThan(AGENT_DAY_MS)
        expect(isWithinAgentSendWindow(next)).toBe(true)
      }),
    )
  })
})

describe('jitter', () => {
  test('fnv1a test vectors', () => {
    expect(fnv1a('')).toBe(0x811c9dc5)
    expect(fnv1a('a')).toBe(0xe40c292c)
    expect(fnv1a('foobar')).toBe(0xbf9cf968)
  })

  test('units are in [0, 1), deterministic and independent per purpose', () => {
    const a = agentUnit('seed', 'reply')
    expect(a).toBeGreaterThanOrEqual(0)
    expect(a).toBeLessThan(1)
    expect(agentUnit('seed', 'reply')).toBe(a)
    expect(agentUnit('seed', 'typing')).not.toBe(a)
  })

  test('typing time follows the length, clamped', () => {
    expect(agentTypingMs('', 's')).toBe(CFG.typing.minMs)
    expect(agentTypingMs('x'.repeat(2000), 's')).toBe(CFG.typing.maxMs)
    const sixty = agentTypingMs('x'.repeat(60), 's')
    expect(sixty).toBeGreaterThanOrEqual(7_500)
    expect(sixty).toBeLessThanOrEqual(12_500)
    expect(agentTypingMs('x'.repeat(60), 's', CFG)).toBe(sixty)
    // Counted in code points, not UTF-16 units.
    const astral = String.fromCodePoint(0x1f600).repeat(60)
    expect(agentTypingMs(astral, 's')).toBe(sixty)
  })

  test('typing without jitter is exact', () => {
    const cfg: InquiryAgentConfig = { ...CFG, typing: { ...CFG.typing, jitter: 0 } }
    expect(agentTypingMs('x'.repeat(30), 'any', cfg)).toBe(5_000)
  })

  test('reply delay, opener spread and gaps with explicit configs', () => {
    const fixed: InquiryAgentConfig = {
      ...CFG,
      delays: { ...CFG.delays, replyMinSec: 60, replyMaxSec: 60, gapJitter: 0, openerSpreadMin: 0 },
    }
    expect(agentReplyDelayMs('x', fixed)).toBe(60_000)
    expect(agentOpenerDelayMs('x', fixed)).toBe(0)
    expect(agentGapMs(1_000, 'x', 'send-gap', fixed)).toBe(1_000)
  })

  test('property: delays always within their bounds', () => {
    fc.assert(
      fc.property(fc.string(), fc.string({ maxLength: 400 }), (seed, text) => {
        const reply = agentReplyDelayMs(seed)
        expect(reply).toBeGreaterThanOrEqual(CFG.delays.replyMinSec * 1000)
        expect(reply).toBeLessThanOrEqual(CFG.delays.replyMaxSec * 1000)
        const opener = agentOpenerDelayMs(seed)
        expect(opener).toBeGreaterThanOrEqual(0)
        expect(opener).toBeLessThanOrEqual(minutes(CFG.delays.openerSpreadMin))
        const typing = agentTypingMs(text, seed)
        expect(typing).toBeGreaterThanOrEqual(CFG.typing.minMs)
        expect(typing).toBeLessThanOrEqual(CFG.typing.maxMs)
        const gap = agentGapMs(45_000, seed, 'send-gap')
        expect(gap).toBeGreaterThanOrEqual(45_000)
        expect(gap).toBeLessThanOrEqual(45_000 * (1 + CFG.delays.gapJitter))
        expect(agentReplyDelayMs(seed)).toBe(reply)
      }),
    )
  })
})

describe('caps and warm-up', () => {
  const start = vn(2026, 12, 1, 9, 0)
  const at = (days: number) => new Date(start.getTime() + days * AGENT_DAY_MS)

  test('an account that never sent is on warm-up day 0', () => {
    expect(effectiveAgentCaps(null, NOW)).toEqual({
      newContactsPerDay: 3,
      newContactsPerHour: 1,
      messagesPerHour: 8,
      warmupDay: 0,
    })
  })

  test('a start date in the future counts as day 0', () => {
    expect(effectiveAgentCaps(at(2), start).warmupDay).toBe(0)
  })

  test.each([
    [0, 3, 0],
    [2.99, 3, 2],
    [3, 6, 3],
    [6.5, 6, 6],
    [7, 10, 7],
    [13.99, 10, 13],
  ])('day %s: %s new contacts a day (warm-up day %s)', (days, perDay, day) => {
    const c = effectiveAgentCaps(start, at(days))
    expect(c.newContactsPerDay).toBe(perDay)
    expect(c.warmupDay).toBe(day)
  })

  test('after the warm-up the full caps apply', () => {
    expect(effectiveAgentCaps(start, at(14))).toEqual({ ...CFG.caps, warmupDay: null })
    expect(effectiveAgentCaps(start, at(400))).toEqual({ ...CFG.caps, warmupDay: null })
  })

  test('without warm-up steps the full caps apply at once', () => {
    const cfg: InquiryAgentConfig = { ...CFG, warmup: { days: 14, steps: [] } }
    expect(effectiveAgentCaps(null, NOW, cfg)).toEqual({ ...CFG.caps, warmupDay: null })
  })

  test('a warm-up step never exceeds the full caps', () => {
    const cfg: InquiryAgentConfig = {
      ...CFG,
      caps: { newContactsPerDay: 2, newContactsPerHour: 1, messagesPerHour: 5 },
    }
    expect(effectiveAgentCaps(null, NOW, cfg)).toEqual({
      newContactsPerDay: 2,
      newContactsPerHour: 1,
      messagesPerHour: 5,
      warmupDay: 0,
    })
  })

  test('property: caps never go down as the account ages', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 40 * 24 }),
        fc.integer({ min: 1, max: 24 * 5 }),
        (h, dh) => {
          const a = effectiveAgentCaps(start, new Date(start.getTime() + h * AGENT_HOUR_MS))
          const b = effectiveAgentCaps(start, new Date(start.getTime() + (h + dh) * AGENT_HOUR_MS))
          expect(b.newContactsPerDay).toBeGreaterThanOrEqual(a.newContactsPerDay)
          expect(b.newContactsPerHour).toBeGreaterThanOrEqual(a.newContactsPerHour)
          expect(b.messagesPerHour).toBeGreaterThanOrEqual(a.messagesPerHour)
          expect(b.newContactsPerDay).toBeLessThanOrEqual(CFG.caps.newContactsPerDay)
        },
      ),
    )
  })
})

describe('the send gate', () => {
  const OLD = new Date(NOW.getTime() - 30 * AGENT_DAY_MS)
  const input = (
    patch: {
      killSwitch?: boolean
      now?: Date
      settings?: Partial<AgentGateInput['settings']>
      message?: Partial<AgentGateInput['message']>
      usage?: Partial<AgentGateInput['usage']>
    } = {},
  ): AgentGateInput => ({
    now: patch.now ?? NOW,
    killSwitch: patch.killSwitch ?? false,
    settings: {
      paused: false,
      pausedUntil: null,
      accountStartedAt: OLD,
      lastSentAt: null,
      ...patch.settings,
    },
    message: {
      id: 'msg-1',
      purpose: 'question',
      notBefore: patch.now ?? NOW,
      newContact: false,
      optedOut: false,
      unanswered: 0,
      ...patch.message,
    },
    usage: {
      newContactsToday: 0,
      newContactsLastHour: 0,
      messagesLastHour: 0,
      lastNewContactAt: null,
      ...patch.usage,
    },
  })
  const reason = (i: AgentGateInput) => {
    const d = evaluateAgentSend(i)
    return d.allowed ? 'allowed' : d.reason
  }

  test('a normal message goes out', () => {
    const d = evaluateAgentSend(input())
    expect(d).toEqual({ allowed: true, caps: { ...CFG.caps, warmupDay: null } })
    expect(evaluateAgentSend(input(), CFG)).toEqual(d)
  })

  test('isAgentPaused', () => {
    expect(isAgentPaused({ paused: false, pausedUntil: null }, NOW)).toBe(false)
    expect(isAgentPaused({ paused: true, pausedUntil: null }, NOW)).toBe(true)
    expect(isAgentPaused({ paused: true, pausedUntil: new Date(NOW.getTime() + 1) }, NOW)).toBe(
      true,
    )
    expect(isAgentPaused({ paused: true, pausedUntil: NOW }, NOW)).toBe(false)
  })

  // Everything blocks; removing the blocks one by one walks the order of the checks.
  test('gate order', () => {
    const night = vn(2026, 12, 4, 22, 0)
    const all = {
      killSwitch: true,
      now: night,
      settings: { paused: true, lastSentAt: new Date(night.getTime() - 1_000) },
      message: {
        optedOut: true,
        notBefore: new Date(night.getTime() + 1_000),
        unanswered: 5,
        newContact: true,
      },
      usage: {
        messagesLastHour: 99,
        newContactsToday: 99,
        newContactsLastHour: 99,
        lastNewContactAt: night,
      },
    }
    expect(reason(input(all))).toBe('kill_switch')
    const a = { ...all, killSwitch: false }
    expect(reason(input(a))).toBe('paused')
    const b = { ...a, settings: { ...a.settings, paused: false } }
    expect(reason(input(b))).toBe('do_not_contact')
    const c = { ...b, message: { ...b.message, optedOut: false } }
    expect(reason(input(c))).toBe('not_before')
    const d = { ...c, message: { ...c.message, notBefore: night } }
    expect(reason(input(d))).toBe('outside_send_window')
    const day = vn(2026, 12, 4, 15, 0)
    const e = {
      ...d,
      now: day,
      settings: { ...d.settings, lastSentAt: new Date(day.getTime() - 1_000) },
      message: { ...d.message, notBefore: day },
      usage: { ...d.usage, lastNewContactAt: day },
    }
    expect(reason(input(e))).toBe('unanswered_limit')
    const f = { ...e, message: { ...e.message, unanswered: 0 } }
    expect(reason(input(f))).toBe('messages_per_hour')
    const g = { ...f, usage: { ...f.usage, messagesLastHour: 0 } }
    expect(reason(input(g))).toBe('new_contacts_per_day')
    const h = { ...g, usage: { ...g.usage, newContactsToday: 0 } }
    expect(reason(input(h))).toBe('new_contacts_per_hour')
    const i = { ...h, usage: { ...h.usage, newContactsLastHour: 0 } }
    expect(reason(input(i))).toBe('min_gap')
    const j = { ...i, usage: { ...i.usage, lastNewContactAt: null } }
    expect(reason(input(j))).toBe('min_gap')
    const k = { ...j, settings: { ...j.settings, lastSentAt: null } }
    expect(reason(input(k))).toBe('allowed')
  })

  test('kill switch and owner pause wait for a person', () => {
    expect(evaluateAgentSend(input({ killSwitch: true }))).toMatchObject({ retryAt: null })
    expect(evaluateAgentSend(input({ settings: { paused: true } }))).toMatchObject({
      reason: 'paused',
      retryAt: null,
    })
  })

  test('an automatic pause retries when it ends, and is over after that', () => {
    const until = new Date(NOW.getTime() + minutes(30))
    expect(
      evaluateAgentSend(input({ settings: { paused: true, pausedUntil: until } })),
    ).toMatchObject({ reason: 'paused', retryAt: until })
    const past = new Date(NOW.getTime() - 1)
    expect(reason(input({ settings: { paused: true, pausedUntil: past } }))).toBe('allowed')
  })

  test('an opted-out venue gets the acknowledgement only', () => {
    for (const purpose of [
      'opener',
      'question',
      'closing',
      'offscript',
      'wrong_number_ack',
      'owner',
    ] as const) {
      expect(reason(input({ message: { optedOut: true, purpose } }))).toBe('do_not_contact')
    }
    expect(reason(input({ message: { optedOut: true, purpose: 'opt_out_ack' } }))).toBe('allowed')
  })

  test('not before: retries at the message time', () => {
    const notBefore = new Date(NOW.getTime() + 90_000)
    expect(evaluateAgentSend(input({ message: { notBefore } }))).toMatchObject({
      reason: 'not_before',
      retryAt: notBefore,
    })
  })

  test('outside the window: retries at the next window start', () => {
    expect(evaluateAgentSend(input({ now: vn(2026, 12, 4, 20, 30) }))).toMatchObject({
      reason: 'outside_send_window',
      retryAt: vn(2026, 12, 5, 8, 0),
    })
    expect(reason(input({ now: vn(2026, 12, 4, 20, 29, 59, 999) }))).toBe('allowed')
    expect(evaluateAgentSend(input({ now: vn(2026, 12, 4, 7, 59, 59, 999) }))).toMatchObject({
      reason: 'outside_send_window',
      retryAt: vn(2026, 12, 4, 8, 0),
    })
  })

  test('unanswered limit: acknowledgements are exempt, the limit itself is inclusive', () => {
    expect(reason(input({ message: { unanswered: 1 } }))).toBe('allowed')
    expect(evaluateAgentSend(input({ message: { unanswered: 2 } }))).toMatchObject({
      reason: 'unanswered_limit',
      retryAt: null,
    })
    for (const purpose of ['opener', 'question', 'closing', 'offscript', 'owner'] as const) {
      expect(reason(input({ message: { unanswered: 2, purpose } }))).toBe('unanswered_limit')
    }
    expect(reason(input({ message: { unanswered: 2, purpose: 'opt_out_ack' } }))).toBe('allowed')
    expect(reason(input({ message: { unanswered: 2, purpose: 'wrong_number_ack' } }))).toBe(
      'allowed',
    )
  })

  test('messages per hour: warm-up and full caps', () => {
    expect(reason(input({ usage: { messagesLastHour: 19 } }))).toBe('allowed')
    expect(evaluateAgentSend(input({ usage: { messagesLastHour: 20 } }))).toMatchObject({
      reason: 'messages_per_hour',
      retryAt: new Date(NOW.getTime() + minutes(CFG.delays.capRetryMin)),
    })
    // Day 0 of the warm-up: 8 an hour.
    expect(
      reason(input({ settings: { accountStartedAt: null }, usage: { messagesLastHour: 8 } })),
    ).toBe('messages_per_hour')
  })

  test('new-contact caps apply to new contacts only', () => {
    const full = { newContactsToday: 15, newContactsLastHour: 4 }
    expect(reason(input({ usage: full }))).toBe('allowed')
    expect(evaluateAgentSend(input({ usage: full, message: { newContact: true } }))).toMatchObject({
      reason: 'new_contacts_per_day',
      retryAt: vn(2026, 12, 5, 8, 0),
    })
    expect(
      evaluateAgentSend(
        input({
          usage: { newContactsToday: 14, newContactsLastHour: 4 },
          message: { newContact: true },
        }),
      ),
    ).toMatchObject({
      reason: 'new_contacts_per_hour',
      retryAt: new Date(NOW.getTime() + minutes(CFG.delays.capRetryMin)),
    })
    expect(
      reason(
        input({
          usage: { newContactsToday: 14, newContactsLastHour: 3 },
          message: { newContact: true },
        }),
      ),
    ).toBe('allowed')
  })

  test('warm-up day 0: one new contact an hour, three a day', () => {
    const s = { accountStartedAt: null }
    const m = { newContact: true }
    expect(reason(input({ settings: s, message: m, usage: { newContactsLastHour: 1 } }))).toBe(
      'new_contacts_per_hour',
    )
    expect(reason(input({ settings: s, message: m, usage: { newContactsToday: 3 } }))).toBe(
      'new_contacts_per_day',
    )
    const d = evaluateAgentSend(input({ settings: s, message: m }))
    expect(d).toMatchObject({ allowed: true, caps: { warmupDay: 0, newContactsPerDay: 3 } })
  })

  test('new contacts are spaced out with jitter', () => {
    const last = new Date(NOW.getTime() - minutes(5))
    const d = evaluateAgentSend(
      input({ message: { newContact: true }, usage: { lastNewContactAt: last } }),
    )
    expect(d.allowed).toBe(false)
    if (d.allowed) return
    expect(d.reason).toBe('min_gap')
    const wait = d.retryAt!.getTime() - last.getTime()
    expect(wait).toBeGreaterThanOrEqual(minutes(10))
    expect(wait).toBeLessThanOrEqual(minutes(15))
    const old = new Date(NOW.getTime() - minutes(16))
    expect(reason(input({ message: { newContact: true }, usage: { lastNewContactAt: old } }))).toBe(
      'allowed',
    )
    // A known contact ignores the new-contact gap.
    expect(reason(input({ usage: { lastNewContactAt: last } }))).toBe('allowed')
  })

  test('any two sends are spaced out with jitter', () => {
    const last = new Date(NOW.getTime() - 10_000)
    const d = evaluateAgentSend(input({ settings: { lastSentAt: last } }))
    expect(d.allowed).toBe(false)
    if (d.allowed) return
    expect(d.reason).toBe('min_gap')
    const wait = d.retryAt!.getTime() - last.getTime()
    expect(wait).toBeGreaterThanOrEqual(45_000)
    expect(wait).toBeLessThanOrEqual(67_500)
    expect(reason(input({ settings: { lastSentAt: new Date(NOW.getTime() - 68_000) } }))).toBe(
      'allowed',
    )
  })
})

describe('send failures', () => {
  test('classification', () => {
    expect(AGENT_PROVIDER_CODES).toEqual(['blocked', 'rate_limited', 'auth_expired'])
    expect(classifyAgentSendFailure({ reason: 'not_on_channel' })).toBe('not_on_channel')
    expect(classifyAgentSendFailure({ reason: 'invalid_recipient', providerCode: 'blocked' })).toBe(
      'invalid_recipient',
    )
    expect(classifyAgentSendFailure({ reason: 'rejected', providerCode: 'blocked' })).toBe(
      'blocked',
    )
    expect(classifyAgentSendFailure({ reason: 'unavailable', providerCode: 'rate_limited' })).toBe(
      'rate_limited',
    )
    expect(classifyAgentSendFailure({ reason: 'unavailable', providerCode: 'auth_expired' })).toBe(
      'auth_expired',
    )
    expect(classifyAgentSendFailure({ reason: 'unavailable' })).toBe('transient')
    expect(classifyAgentSendFailure({ reason: 'unavailable', providerCode: undefined })).toBe(
      'transient',
    )
    expect(classifyAgentSendFailure({ reason: 'rejected', providerCode: 'E500' })).toBe('transient')
  })

  const fresh = { consecutiveErrors: 0, rateLimitStrikes: 0, attempts: 0 }

  test.each<AgentFailureClass>(['not_on_channel', 'invalid_recipient'])(
    '%s: the session works, the contact is unreachable',
    (cls) => {
      expect(
        agentFailureAction(cls, { consecutiveErrors: 2, rateLimitStrikes: 1, attempts: 4 }, NOW),
      ).toEqual({
        pause: null,
        consecutiveErrors: 0,
        rateLimitStrikes: 1,
        message: 'wrong_number',
      })
    },
  )

  test.each<'blocked' | 'auth_expired'>(['blocked', 'auth_expired'])(
    '%s pauses until the owner resumes',
    (cls) => {
      expect(agentFailureAction(cls, fresh, NOW)).toEqual({
        pause: { reason: cls, until: null },
        consecutiveErrors: 1,
        rateLimitStrikes: 0,
        message: 'retry',
      })
      expect(agentFailureAction(cls, { ...fresh, attempts: 4 }, NOW).message).toBe('failed')
      expect(agentFailureAction(cls, { ...fresh, attempts: 3 }, NOW, CFG).message).toBe('retry')
    },
  )

  test('rate limits back off exponentially, capped', () => {
    const until = (strikes: number) =>
      agentFailureAction(
        'rate_limited',
        { ...fresh, rateLimitStrikes: strikes },
        NOW,
      ).pause!.until!.getTime() - NOW.getTime()
    expect(until(0)).toBe(minutes(60))
    expect(until(1)).toBe(minutes(120))
    expect(until(3)).toBe(minutes(480))
    expect(until(5)).toBe(24 * AGENT_HOUR_MS)
    expect(until(30)).toBe(24 * AGENT_HOUR_MS)
    const a = agentFailureAction(
      'rate_limited',
      { consecutiveErrors: 1, rateLimitStrikes: 2, attempts: 4 },
      NOW,
    )
    expect(a).toMatchObject({
      pause: { reason: 'rate_limited' },
      consecutiveErrors: 2,
      rateLimitStrikes: 3,
      message: 'failed',
    })
  })

  test('transient errors pause after a run of them', () => {
    const t = (errors: number) =>
      agentFailureAction(
        'transient',
        { ...fresh, consecutiveErrors: errors, rateLimitStrikes: 2 },
        NOW,
      )
    expect(t(0)).toEqual({
      pause: null,
      consecutiveErrors: 1,
      rateLimitStrikes: 2,
      message: 'retry',
    })
    expect(t(1).pause).toBeNull()
    expect(t(2)).toMatchObject({
      pause: { reason: 'error_backoff', until: new Date(NOW.getTime() + minutes(15)) },
      consecutiveErrors: 3,
    })
    expect(t(3).pause!.until).toEqual(new Date(NOW.getTime() + minutes(30)))
    expect(t(4).pause!.until).toEqual(new Date(NOW.getTime() + minutes(60)))
    expect(t(20).pause!.until).toEqual(new Date(NOW.getTime() + minutes(240)))
    expect(agentFailureAction('transient', { ...fresh, attempts: 4 }, NOW).message).toBe('failed')
  })

  test('property: a message is never retried past maxSendAttempts', () => {
    const classes: AgentFailureClass[] = ['blocked', 'auth_expired', 'rate_limited', 'transient']
    fc.assert(
      fc.property(
        fc.constantFrom(...classes),
        fc.nat(20),
        fc.nat(10),
        fc.nat(10),
        (cls, attempts, errors, strikes) => {
          const a = agentFailureAction(
            cls,
            { attempts, consecutiveErrors: errors, rateLimitStrikes: strikes },
            NOW,
          )
          expect(a.message).toBe(attempts + 1 >= CFG.backoff.maxSendAttempts ? 'failed' : 'retry')
          if (a.pause?.until) {
            expect(a.pause.until.getTime()).toBeGreaterThan(NOW.getTime())
            expect(a.pause.until.getTime() - NOW.getTime()).toBeLessThanOrEqual(24 * AGENT_HOUR_MS)
          }
        },
      ),
    )
  })

  test('a quiet conversation is stale after 48 hours', () => {
    expect(agentStaleAt(NOW)).toEqual(new Date(NOW.getTime() + 48 * AGENT_HOUR_MS))
    const cfg: InquiryAgentConfig = {
      ...CFG,
      conversation: { ...CFG.conversation, staleReplyHours: 1 },
    }
    expect(agentStaleAt(NOW, cfg)).toEqual(new Date(NOW.getTime() + AGENT_HOUR_MS))
  })
})
