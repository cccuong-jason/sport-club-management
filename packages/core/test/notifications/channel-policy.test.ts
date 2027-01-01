import {
  ExternalChannelKind,
  isPreferencePair,
  NotificationCategory,
  type DeliveryStatus,
} from '@scm/contract'
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  ACKNOWLEDGING_CHANNELS,
  CHANNEL_POLICY,
  criticalityOf,
  fallbackDecision,
  inQuietHours,
  policyFor,
  PUSH_TRAITS,
  pushTtlSeconds,
  pushUrgency,
  resolvePreferences,
  routeDeliveries,
  RULE_MESSAGE_KEYS,
  DEFAULT_QUIET_HOURS,
  type PreferenceRow,
  type RouteInput,
} from '../../src/notifications/domain'

const DAY = new Date('2026-12-04T05:00:00Z') // 12:00 local
const NIGHT = new Date('2026-12-04T16:00:00Z') // 23:00 local, inside default quiet hours
const MORNING = new Date('2026-12-05T00:00:00Z') // 07:00 local, end of quiet hours
const MIN = 60_000
const all = new Set<ExternalChannelKind>(['web_push', 'sms', 'email'])
const defaults = resolvePreferences([], null)

const input = (over: Partial<RouteInput> = {}): RouteInput => ({
  messageKey: 'matchCancelled',
  category: 'matches',
  timeCritical: false,
  prefs: defaults,
  reachable: all,
  earliest: DAY,
  expiresAt: null,
  ...over,
})

describe('channel policy table', () => {
  test('every rule message key has a policy, and nothing else does', () => {
    expect(Object.keys(CHANNEL_POLICY).sort()).toEqual([...RULE_MESSAGE_KEYS].sort())
  })

  test('the critical keys are the owner list, each with an SMS fallback after push', () => {
    const critical = Object.entries(CHANNEL_POLICY)
      .filter(([, p]) => p.criticality === 'critical')
      .map(([k]) => k)
      .sort()
    expect(critical).toEqual([
      'matchCancelled',
      'matchDepositDueSoon',
      'matchStartingSoon',
      'matchStartingSoonUnanswered',
    ])
    for (const [key, p] of Object.entries(CHANNEL_POLICY)) {
      expect(Boolean(p.sms), key).toBe(p.criticality === 'critical')
      expect(p.primary.slice(0, 2), key).toEqual(['web_push', 'mobile_push'])
      expect(p.primary, key).not.toContain('sms')
    }
    expect(CHANNEL_POLICY.matchDepositDueSoon.sms).toEqual({
      afterMs: 15 * MIN,
      when: 'unacknowledged',
    })
  })

  test('unknown keys are normal; inherited object keys are not policies', () => {
    expect(policyFor('legacyKey')).toMatchObject({ criticality: 'normal', sms: null })
    expect(criticalityOf('toString')).toBe('normal')
    expect(criticalityOf('matchStartingSoon')).toBe('critical')
    expect(criticalityOf('digest')).toBe('low')
  })

  test('only push acknowledges, in the browser and in the app', () => {
    expect(ACKNOWLEDGING_CHANNELS).toEqual(['web_push', 'mobile_push'])
  })
})

describe('routeDeliveries', () => {
  test('critical with push: push now, SMS fallback after the policy delay', () => {
    expect(routeDeliveries(input())).toEqual([
      { channel: 'web_push', notBefore: DAY, fallbackWhen: null },
      {
        channel: 'sms',
        notBefore: new Date(DAY.getTime() + 10 * MIN),
        fallbackWhen: 'unacknowledged',
      },
    ])
  })

  test('the app counts as push: SMS is the fallback, and someone with both gets both', () => {
    const channels = (reach: ExternalChannelKind[]) =>
      routeDeliveries(input({ reachable: new Set(reach) })).map((d) => [d.channel, d.fallbackWhen])
    expect(channels(['mobile_push', 'sms'])).toEqual([
      ['mobile_push', null],
      ['sms', 'unacknowledged'],
    ])
    expect(channels(['web_push', 'mobile_push'])).toEqual([
      ['web_push', null],
      ['mobile_push', null],
    ])
  })

  test('critical without push: SMS at once, not a fallback', () => {
    const r = routeDeliveries(input({ reachable: new Set(['sms']) }))
    expect(r).toEqual([{ channel: 'sms', notBefore: DAY, fallbackWhen: null }])
  })

  test('critical with push turned off by the user: SMS at once', () => {
    const prefs = resolvePreferences(
      [{ category: 'matches', channel: 'web_push', enabled: false }],
      null,
    )
    expect(routeDeliveries(input({ prefs }))).toEqual([
      { channel: 'sms', notBefore: DAY, fallbackWhen: null },
    ])
  })

  test('email is primary but not acknowledging: SMS goes at once next to it', () => {
    const prefs = resolvePreferences(
      [
        { category: 'matches', channel: 'email', enabled: true },
        { category: 'matches', channel: 'web_push', enabled: false },
      ],
      null,
    )
    expect(routeDeliveries(input({ prefs }))).toEqual([
      { channel: 'email', notBefore: DAY, fallbackWhen: null },
      { channel: 'sms', notBefore: DAY, fallbackWhen: null },
    ])
  })

  test('no SMS when the user turned it off, has no mobile, or the key is not critical', () => {
    const off = resolvePreferences([{ category: 'matches', channel: 'sms', enabled: false }], null)
    expect(routeDeliveries(input({ prefs: off })).map((d) => d.channel)).toEqual(['web_push'])
    expect(
      routeDeliveries(input({ reachable: new Set(['web_push', 'email']) })).map((d) => d.channel),
    ).toEqual(['web_push'])
    expect(routeDeliveries(input({ messageKey: 'matchAccepted' })).map((d) => d.channel)).toEqual([
      'web_push',
    ])
  })

  test('no SMS for a critical key in a category outside the SMS matrix', () => {
    expect(isPreferencePair('payments', 'sms')).toBe(false)
    expect(routeDeliveries(input({ category: 'payments' })).map((d) => d.channel)).toEqual([
      'web_push',
    ])
  })

  test('a policy override is honoured', () => {
    const r = routeDeliveries(
      input({
        messageKey: 'matchAccepted',
        policy: {
          criticality: 'critical',
          primary: ['web_push'],
          sms: { afterMs: MIN, when: 'undelivered' },
        },
      }),
    )
    expect(r[1]).toEqual({
      channel: 'sms',
      notBefore: new Date(DAY.getTime() + MIN),
      fallbackWhen: 'undelivered',
    })
  })

  test('quiet hours hold every channel, the fallback counted from the release', () => {
    expect(routeDeliveries(input({ earliest: NIGHT }))).toEqual([
      { channel: 'web_push', notBefore: MORNING, fallbackWhen: null },
      {
        channel: 'sms',
        notBefore: new Date(MORNING.getTime() + 10 * MIN),
        fallbackWhen: 'unacknowledged',
      },
    ])
  })

  test('a fallback that lands in quiet hours waits for their end', () => {
    // 21:55 local: push at once, the +10 min fallback falls at 22:05 and waits until 07:00.
    const at = new Date('2026-12-04T14:55:00Z')
    const r = routeDeliveries(input({ earliest: at }))
    expect(r).toEqual([
      { channel: 'web_push', notBefore: at, fallbackWhen: null },
      { channel: 'sms', notBefore: MORNING, fallbackWhen: 'unacknowledged' },
    ])
  })

  test('time-critical messages ignore quiet hours', () => {
    expect(routeDeliveries(input({ earliest: NIGHT, timeCritical: true }))).toEqual([
      { channel: 'web_push', notBefore: NIGHT, fallbackWhen: null },
      {
        channel: 'sms',
        notBefore: new Date(NIGHT.getTime() + 10 * MIN),
        fallbackWhen: 'unacknowledged',
      },
    ])
  })

  test('nothing at or after expiry: a late fallback is dropped, push kept', () => {
    const r = routeDeliveries(input({ expiresAt: new Date(DAY.getTime() + 10 * MIN) }))
    expect(r.map((d) => d.channel)).toEqual(['web_push'])
    expect(routeDeliveries(input({ expiresAt: DAY }))).toEqual([])
  })

  const prefRows = fc.array(
    fc.record({
      category: fc.constantFrom(...NotificationCategory.options),
      channel: fc.constantFrom(...ExternalChannelKind.options),
      enabled: fc.boolean(),
    }),
    { maxLength: 8 },
  )

  test('property: routing invariants', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...RULE_MESSAGE_KEYS, 'unknownKey'),
        fc.constantFrom(...NotificationCategory.options),
        fc.boolean(),
        prefRows,
        fc.option(fc.constant(null), { nil: undefined }),
        fc.subarray([...ExternalChannelKind.options]),
        fc.date({
          min: new Date('2026-01-01T00:00:00Z'),
          max: new Date('2027-01-01T00:00:00Z'),
          noInvalidDate: true,
        }),
        fc.option(fc.integer({ min: 0, max: 48 * 60 }), { nil: null }),
        (
          key,
          category,
          timeCritical,
          rows: PreferenceRow[],
          quietOff,
          reach,
          earliest,
          expiresIn,
        ) => {
          const prefs = resolvePreferences(
            rows,
            quietOff === null
              ? { quietStartMinute: null, quietEndMinute: null, digest: true, version: 1 }
              : null,
          )
          const reachable = new Set(reach)
          const expiresAt =
            expiresIn === null ? null : new Date(earliest.getTime() + expiresIn * MIN)
          const out = routeDeliveries({
            messageKey: key,
            category,
            timeCritical,
            prefs,
            reachable,
            earliest,
            expiresAt,
          })
          const channels = out.map((d) => d.channel)
          // Each channel at most once, only reachable and enabled ones.
          expect(new Set(channels).size).toBe(channels.length)
          for (const d of out) {
            expect(reachable.has(d.channel)).toBe(true)
            expect(prefs.enabled(category, d.channel)).toBe(true)
            expect(d.notBefore.getTime()).toBeGreaterThanOrEqual(earliest.getTime())
            if (expiresAt) expect(d.notBefore.getTime()).toBeLessThan(expiresAt.getTime())
            // Quiet hours: nothing starts inside them unless time-critical.
            if (!timeCritical && prefs.quiet)
              expect(inQuietHours(d.notBefore, prefs.quiet)).toBe(false)
          }
          // SMS only for critical keys; a fallback only next to an acknowledging channel.
          const sms = out.find((d) => d.channel === 'sms')
          if (sms) {
            expect(criticalityOf(key)).toBe('critical')
            expect(sms.fallbackWhen !== null).toBe(
              channels.includes('web_push') || channels.includes('mobile_push'),
            )
          }
          for (const d of out) if (d.channel !== 'sms') expect(d.fallbackWhen).toBeNull()
        },
      ),
    )
  })

  test('default quiet hours are 22:00-07:00', () => {
    expect(DEFAULT_QUIET_HOURS).toEqual({ startMinute: 22 * 60, endMinute: 7 * 60 })
  })
})

describe('fallbackDecision', () => {
  const T = new Date('2026-12-04T05:00:00Z')
  test.each<[string, Parameters<typeof fallbackDecision>[0], ReturnType<typeof fallbackDecision>]>([
    [
      'nothing yet',
      { when: 'unacknowledged', readAt: null, acknowledgedAt: null, primaryStatuses: ['sent'] },
      { send: true },
    ],
    [
      'read in the app',
      { when: 'unacknowledged', readAt: T, acknowledgedAt: null, primaryStatuses: [] },
      { send: false, reason: 'acknowledged' },
    ],
    [
      'shown on a device',
      { when: 'undelivered', readAt: null, acknowledgedAt: T, primaryStatuses: [] },
      { send: false, reason: 'acknowledged' },
    ],
    [
      'undelivered: push sent',
      {
        when: 'undelivered',
        readAt: null,
        acknowledgedAt: null,
        primaryStatuses: ['failed', 'sent'],
      },
      { send: false, reason: 'primary_delivered' },
    ],
    [
      'undelivered: push failed',
      {
        when: 'undelivered',
        readAt: null,
        acknowledgedAt: null,
        primaryStatuses: ['failed', 'pending'] as DeliveryStatus[],
      },
      { send: true },
    ],
  ])('%s', (_, args, expected) => {
    expect(fallbackDecision(args)).toEqual(expected)
  })
})

describe('push traits', () => {
  const NOW = new Date('2026-12-04T05:00:00Z')
  test('urgency per criticality, high when time-critical', () => {
    expect(pushUrgency('critical', false)).toBe('high')
    expect(pushUrgency('normal', false)).toBe('normal')
    expect(pushUrgency('low', false)).toBe('low')
    expect(pushUrgency('low', true)).toBe('high')
  })

  test('TTL: the ceiling without expiry, until expiry within it, never past it', () => {
    expect(pushTtlSeconds(null, NOW)).toBe(24 * 3600)
    expect(pushTtlSeconds(null, NOW, 'critical')).toBe(PUSH_TRAITS.critical.maxTtlSeconds)
    expect(pushTtlSeconds(null, NOW, 'low')).toBe(3 * 24 * 3600)
    expect(pushTtlSeconds(new Date(NOW.getTime() + 3600_000), NOW, 'critical')).toBe(3600)
    expect(pushTtlSeconds(new Date(NOW.getTime() + 10 * 3600_000), NOW, 'critical')).toBe(4 * 3600)
    expect(pushTtlSeconds(new Date(NOW.getTime() + 10_000), NOW)).toBe(10)
    expect(pushTtlSeconds(new Date(NOW.getTime() - 10_000), NOW)).toBe(0)
  })
})
