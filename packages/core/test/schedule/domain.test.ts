import type { MatchStatus, PlaceState } from '@scm/contract'
import { describe, expect, test } from 'vitest'
import {
  gameScheduleStatus,
  matchScheduleStatus,
  scheduleRange,
  startOfVnDay,
} from '../../src/schedule/domain'

const now = new Date('2027-06-01T18:30:00Z') // 01:30 on 2 June in Vietnam
const H = 3_600_000
const later = new Date(now.getTime() + 48 * H)

describe('range', () => {
  test('defaults to seven local days from the start of today', () => {
    expect(startOfVnDay(now).toISOString()).toBe('2027-06-01T17:00:00.000Z')
    const r = scheduleRange({}, now)
    expect(r.from.toISOString()).toBe('2027-06-01T17:00:00.000Z')
    expect(r.to.toISOString()).toBe('2027-06-08T17:00:00.000Z')
  })

  test('refuses an inverted or too long range; the past is fine', () => {
    const bad = { code: 'validation_failed' }
    const at = (d: string) => `2027-05-${d}T00:00:00Z`
    expect(() => scheduleRange({ from: at('02'), to: at('02') }, now)).toThrow(
      expect.objectContaining(bad),
    )
    expect(() => scheduleRange({ from: at('01'), to: '2027-06-02T00:00:00Z' }, now)).toThrow(
      expect.objectContaining(bad),
    )
    expect(scheduleRange({ from: at('01'), to: '2027-06-01T00:00:00Z' }, now).to).toEqual(
      new Date('2027-06-01T00:00:00Z'),
    )
  })
})

describe('match status', () => {
  const m = (status: MatchStatus, depositDueAt: Date | null = null) =>
    matchScheduleStatus(
      {
        status,
        startsAt: later,
        endsAt: new Date(later.getTime() + 2 * H),
        depositAmount: depositDueAt ? 100_000 : 0,
        lateCancelHours: 24,
        depositDueAt,
      },
      now,
    )

  test('posts are not matches yet; every other status has a place', () => {
    expect([m('draft'), m('open')]).toEqual([null, null])
    for (const s of ['confirmed', 'played', 'no_show_host', 'no_show_guest'] as const) {
      expect(m(s)).toBe('confirmed')
    }
    for (const s of ['cancelled_by_host', 'cancelled_by_guest', 'expired', 'voided'] as const) {
      expect(m(s)).toBe('cancelled')
    }
  })

  test('a deposit still due is pending; past its deadline the match is off', () => {
    expect(m('pending_deposit', new Date(now.getTime() + H))).toBe('pending')
    expect(m('pending_deposit', new Date(now.getTime() - H))).toBe('cancelled')
  })
})

describe('game status', () => {
  const g = (
    place: PlaceState | null,
    over: Partial<Parameters<typeof gameScheduleStatus>[0]> = {},
  ) =>
    gameScheduleStatus({ status: 'open', startsAt: later, organiser: false, place, ...over }, now)

  test('held, waited for, gone', () => {
    expect(g('confirmed')).toBe('joined')
    for (const s of ['requested', 'waitlisted', 'offered'] as const) expect(g(s)).toBe('pending')
    for (const s of ['left', 'removed', 'declined', 'lapsed', null] as const) {
      expect(g(s)).toBeNull()
    }
  })

  test('the organiser has it without a place; a cancelled game shows as cancelled', () => {
    expect(g(null, { organiser: true })).toBe('joined')
    expect(g('confirmed', { status: 'cancelled' })).toBe('cancelled')
    expect(g('left', { status: 'cancelled' })).toBeNull()
  })

  test('still waiting at kick-off: not on the schedule any more', () => {
    expect(g('waitlisted', { startsAt: new Date(now.getTime() - H) })).toBeNull()
    expect(g('confirmed', { startsAt: new Date(now.getTime() - H) })).toBe('joined')
  })
})
