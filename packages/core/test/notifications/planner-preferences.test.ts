import { ExternalChannelKind, isPreferencePair, NotificationCategory } from '@scm/contract'
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  applySettingsUpdate,
  DEFAULT_CHANNELS,
  DEFAULT_QUIET_HOURS,
  dedupePreferenceChanges,
  DIGEST_WINDOW_MS,
  inQuietHours,
  planEvent,
  preferencesView,
  resolvePreferences,
  ruleFor,
  selectRecipients,
  type PlanInput,
  type Recipient,
} from '../../src/notifications/domain'
import { ev, GUEST, HOST, names, NOW, parties, STARTS, VENUE } from './fixtures'

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const all = new Set<ExternalChannelKind>(['web_push', 'sms', 'email'])

describe('preferences', () => {
  test('defaults when nothing is stored', () => {
    const r = resolvePreferences([], null)
    expect(r.quiet).toEqual(DEFAULT_QUIET_HOURS)
    expect(r.digest).toBe(true)
    expect(r.version).toBe(0)
    for (const cat of NotificationCategory.options) {
      for (const ch of ExternalChannelKind.options)
        expect(r.enabled(cat, ch)).toBe(isPreferencePair(cat, ch) && DEFAULT_CHANNELS[cat][ch])
    }
  })

  test('stored pairs override defaults; settings with null quiet hours turn them off', () => {
    const r = resolvePreferences([{ category: 'matches', channel: 'email', enabled: true }], {
      quietStartMinute: null,
      quietEndMinute: null,
      digest: false,
      version: 4,
    })
    expect(r.enabled('matches', 'email')).toBe(true)
    expect(r.enabled('venues', 'sms')).toBe(false)
    expect(r.quiet).toBeNull()
    expect(r.digest).toBe(false)
    expect(r.version).toBe(4)
    // One null half is treated as off, too.
    expect(
      resolvePreferences([], {
        quietStartMinute: 60,
        quietEndMinute: null,
        digest: true,
        version: 1,
      }).quiet,
    ).toBeNull()
  })

  test('the view lists every pair once, in a stable order, and formats quiet hours', () => {
    const v = preferencesView(resolvePreferences([], null))
    // Every category x channel pair, except SMS outside matches and reminders (ADR 0030).
    expect(v.channels).toHaveLength(
      NotificationCategory.options.length * ExternalChannelKind.options.length - 3,
    )
    expect(v.channels.filter((c) => c.channel === 'sms').map((c) => c.category)).toEqual([
      'matches',
      'reminders',
    ])
    expect(new Set(v.channels.map((c) => `${c.category}/${c.channel}`)).size).toBe(
      v.channels.length,
    )
    expect(v.quietHours).toEqual({ start: '22:00', end: '07:00' })
    expect(
      preferencesView(
        resolvePreferences([], {
          quietStartMinute: null,
          quietEndMinute: null,
          digest: true,
          version: 1,
        }),
      ).quietHours,
    ).toBeNull()
  })

  test('settings updates keep what is left out', () => {
    const cur = resolvePreferences([], null)
    expect(applySettingsUpdate(cur, {})).toEqual({
      quietStartMinute: 1320,
      quietEndMinute: 420,
      digest: true,
    })
    expect(applySettingsUpdate(cur, { quietHours: null })).toEqual({
      quietStartMinute: null,
      quietEndMinute: null,
      digest: true,
    })
    expect(
      applySettingsUpdate(cur, { quietHours: { start: '23:15', end: '05:45' }, digest: false }),
    ).toEqual({
      quietStartMinute: 1395,
      quietEndMinute: 345,
      digest: false,
    })
  })

  test('duplicate pairs: the last one wins', () => {
    expect(
      dedupePreferenceChanges([
        { category: 'matches', channel: 'sms', enabled: true },
        { category: 'venues', channel: 'email', enabled: true },
        { category: 'matches', channel: 'sms', enabled: false },
      ]),
    ).toEqual([
      { category: 'matches', channel: 'sms', enabled: false },
      { category: 'venues', channel: 'email', enabled: true },
    ])
  })
})

describe('recipient selection', () => {
  const r = (clubId: string, userId: string): Recipient => ({ clubId, userId, role: 'member' })
  test('unique per club and user; the actor is dropped only when the rule says so', () => {
    const list = [r(HOST, A), r(HOST, A), r(GUEST, A), r(HOST, B)]
    expect(selectRecipients(list, null, true)).toEqual([r(HOST, A), r(GUEST, A), r(HOST, B)])
    expect(selectRecipients(list, A, true)).toEqual([r(HOST, B)])
    expect(selectRecipients(list, A, false)).toHaveLength(3)
  })
})

describe('planning one event', () => {
  let seq = 0
  const newId = () => `00000000-0000-7000-8000-${String(++seq).padStart(12, '0')}`
  const accepted = ev(
    'match.accepted',
    { ...parties, venueId: VENUE, depositPayerClubIds: [GUEST], depositDueAt: NOW.toISOString() },
    { actorUserId: C },
  )
  const recipients: Recipient[] = [
    { clubId: HOST, userId: A, role: 'admin' },
    { clubId: GUEST, userId: B, role: 'member' },
    { clubId: GUEST, userId: C, role: 'admin' },
  ]
  const base = (over: Partial<PlanInput> = {}): PlanInput => ({
    event: accepted,
    rule: ruleFor('match.accepted') as never,
    recipients,
    preferences: new Map(),
    defaults: resolvePreferences([], null),
    reachable: new Map([
      [A, all],
      [B, new Set<ExternalChannelKind>(['sms', 'email'])],
      [C, all],
    ]),
    clubNames: names,
    now: NOW,
    newId,
    ...over,
  })

  test('one in-app notification per recipient (minus the actor) and the external copies prefs allow', () => {
    const plan = planEvent(base())
    expect(plan.notifications.map((n) => n.recipientId)).toEqual([A, B])
    for (const n of plan.notifications) {
      expect(n).toMatchObject({
        eventId: accepted.id,
        category: 'matches',
        type: 'success',
        messageKey: 'matchAccepted',
        dedupeKey: `event:${accepted.dedupeKey}`,
        link: null,
      })
    }
    expect(plan.notifications[0]!.params).toMatchObject({ opponent: 'Guest FC', depositDue: 0 })
    expect(plan.notifications[1]!.params).toMatchObject({ opponent: 'Host FC', depositDue: 1 })
    // An acceptance is not critical: push only (email is off by default), never SMS. B has no
    // push subscription, so B gets the inbox only.
    expect(plan.deliveries.map((d) => `${d.recipientId}/${d.channel}`)).toEqual([`${A}/web_push`])
    for (const d of plan.deliveries) {
      expect(d.notBefore).toEqual(NOW)
      expect(d.expiresAt).toEqual(STARTS)
      expect(d.timeCritical).toBe(false)
      expect(d.digestible).toBe(false)
      expect(
        plan.notifications.some((n) => n.id === d.notificationId && n.clubId === d.clubId),
      ).toBe(true)
    }
  })

  test('nothing for an event that already expired', () => {
    expect(planEvent(base({ now: STARTS }))).toEqual({ notifications: [], deliveries: [] })
  })

  test('at night a non-urgent update waits for the end of quiet hours', () => {
    const night = new Date('2027-03-01T16:00:00Z') // 23:00 local
    const plan = planEvent(base({ now: night }))
    for (const d of plan.deliveries) expect(d.notBefore).toEqual(new Date('2027-03-02T00:00:00Z'))
  })

  test('a time-critical reminder goes out at night', () => {
    const night = new Date('2027-03-05T20:00:00Z') // 03:00 local, 15 h before kick-off
    const e = ev('match.starting_soon', parties)
    const plan = planEvent(
      base({ event: e, rule: ruleFor('match.starting_soon') as never, now: night }),
    )
    expect(plan.deliveries.length).toBeGreaterThan(0)
    for (const d of plan.deliveries) {
      // Push at once; with push, SMS is a fallback 10 minutes later (still inside quiet
      // hours); B has no push subscription, so B's SMS goes at once.
      const fallback = d.channel === 'sms' && d.recipientId !== B
      expect(d.notBefore).toEqual(fallback ? new Date(night.getTime() + 10 * 60_000) : night)
      expect(d.fallbackWhen).toBe(fallback ? 'unacknowledged' : null)
      expect(d.timeCritical).toBe(true)
    }
    expect(plan.deliveries.map((d) => `${d.recipientId}/${d.channel}`)).toEqual([
      `${A}/web_push`,
      `${A}/sms`,
      `${B}/sms`,
      `${C}/web_push`,
      `${C}/sms`,
    ])
  })

  test('a delivery that could only go out after expiry is not planned (the in-app one is)', () => {
    // 22:30 local, kick-off 06:30 next day: quiet hours release at 07:00, after kick-off.
    const e = ev(
      'match.accepted',
      {
        ...parties,
        startsAt: '2027-03-01T23:30:00.000Z',
        endsAt: '2027-03-02T01:00:00.000Z',
        venueId: null,
        depositPayerClubIds: [],
        depositDueAt: null,
      },
      { actorUserId: C },
    )
    const plan = planEvent(base({ event: e, now: new Date('2027-03-01T15:30:00Z') }))
    expect(plan.notifications).toHaveLength(2)
    expect(plan.deliveries).toHaveLength(0)
  })

  test('digestible updates wait for the burst window, unless the user turned digests off', () => {
    const e = ev('venue.status_changed', {
      venueId: VENUE,
      venueName: 'P',
      from: 'verified',
      to: 'unverified',
    })
    const rule = ruleFor('venue.status_changed') as never
    const noQuiet = resolvePreferences([], {
      quietStartMinute: null,
      quietEndMinute: null,
      digest: true,
      version: 1,
    })
    const plan = planEvent(base({ event: e, rule, defaults: noQuiet }))
    for (const d of plan.deliveries) {
      expect(d.digestible).toBe(true)
      expect(d.notBefore).toEqual(new Date(NOW.getTime() + DIGEST_WINDOW_MS))
    }
    const off = resolvePreferences([], {
      quietStartMinute: null,
      quietEndMinute: null,
      digest: false,
      version: 1,
    })
    const plan2 = planEvent(base({ event: e, rule, defaults: off }))
    for (const d of plan2.deliveries) {
      expect(d.digestible).toBe(false)
      expect(d.notBefore).toEqual(NOW)
    }
  })

  test('per-user preferences switch channels off; unknown users get defaults; unreachable users get none', () => {
    const prefs = new Map([
      [A, resolvePreferences([{ category: 'matches', channel: 'email', enabled: true }], null)],
    ])
    const plan = planEvent(base({ preferences: prefs, reachable: new Map([[A, all]]) }))
    expect(plan.deliveries.map((d) => `${d.recipientId}/${d.channel}`)).toEqual([
      `${A}/web_push`,
      `${A}/email`,
    ])
    const off = new Map([
      [A, resolvePreferences([{ category: 'matches', channel: 'web_push', enabled: false }], null)],
    ])
    expect(
      planEvent(base({ preferences: off, reachable: new Map([[A, all]]) })).deliveries,
    ).toEqual([])
  })

  const recipientArb = fc.record({
    clubId: fc.constantFrom(HOST, GUEST),
    userId: fc.constantFrom(A, B, C),
    role: fc.constantFrom('admin' as const, 'member' as const),
  })

  test('property: never two notifications for one (club, user); deliveries point at planned notifications; never in quiet hours unless critical', () => {
    fc.assert(
      fc.property(
        fc.array(recipientArb, { maxLength: 12 }),
        fc.date({
          min: new Date('2027-01-01T00:00:00Z'),
          max: new Date('2027-03-05T00:00:00Z'),
          noInvalidDate: true,
        }),
        fc.option(fc.constantFrom(A, B, C), { nil: null }),
        (rs, now, actor) => {
          const plan = planEvent(
            base({ recipients: rs, now, event: { ...accepted, actorUserId: actor } }),
          )
          const keys = plan.notifications.map((n) => `${n.clubId}/${n.recipientId}`)
          expect(new Set(keys).size).toBe(keys.length)
          if (actor) expect(plan.notifications.some((n) => n.recipientId === actor)).toBe(false)
          const ids = new Set(plan.notifications.map((n) => n.id))
          const pairs = plan.deliveries.map((d) => `${d.notificationId}/${d.channel}`)
          expect(new Set(pairs).size).toBe(pairs.length)
          for (const d of plan.deliveries) {
            expect(ids.has(d.notificationId)).toBe(true)
            expect(d.notBefore.getTime()).toBeGreaterThanOrEqual(now.getTime())
            if (!d.timeCritical) expect(inQuietHours(d.notBefore, DEFAULT_QUIET_HOURS)).toBe(false)
            if (d.expiresAt) expect(d.notBefore.getTime()).toBeLessThan(d.expiresAt.getTime())
          }
        },
      ),
    )
  })

  test('property: planning is deterministic given ids and time (replays plan the same thing)', () => {
    fc.assert(
      fc.property(fc.array(recipientArb, { maxLength: 8 }), (rs) => {
        let a = 0
        let b = 0
        const p1 = planEvent(base({ recipients: rs, newId: () => `id-${++a}` }))
        const p2 = planEvent(base({ recipients: rs, newId: () => `id-${++b}` }))
        expect(p2).toEqual(p1)
      }),
    )
  })
})
