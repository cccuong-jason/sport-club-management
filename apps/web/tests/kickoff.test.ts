import { describe, expect, test } from 'vitest'
import { dayWord, isSoon, kickoffCountdown } from '@/lib/kickoff'

// Vietnam is UTC+7 all year.
const vn = (iso: string) => new Date(`${iso}+07:00`)

describe('kickoffCountdown', () => {
  const now = vn('2026-12-20T10:00:00')

  test('hours under three hours, rounded up', () => {
    expect(kickoffCountdown(vn('2026-12-20T11:30:00'), now)).toEqual({ key: 'hours', count: 2 })
    expect(kickoffCountdown(vn('2026-12-20T10:01:00'), now)).toEqual({ key: 'hours', count: 1 })
  })

  test('today before 17:00, tonight from 17:00, by Vietnam time', () => {
    expect(kickoffCountdown(vn('2026-12-20T15:00:00'), now)?.key).toBe('today')
    expect(kickoffCountdown(vn('2026-12-20T19:00:00'), now)?.key).toBe('tonight')
  })

  test('tomorrow and days count Vietnam calendar days, not 24h blocks', () => {
    // 23:00 VN is 16:00 UTC: still "tomorrow" for a 06:00 kick-off.
    expect(kickoffCountdown(vn('2026-12-21T06:00:00'), vn('2026-12-20T23:00:00'))).toEqual({
      key: 'tomorrow',
      count: 1,
    })
    expect(kickoffCountdown(vn('2026-12-23T18:00:00'), now)).toEqual({ key: 'days', count: 3 })
  })

  test('null once started; soon is anything before "in N days"', () => {
    expect(kickoffCountdown(vn('2026-12-20T09:00:00'), now)).toBeNull()
    expect(isSoon({ key: 'tomorrow', count: 1 })).toBe(true)
    expect(isSoon({ key: 'days', count: 2 })).toBe(false)
  })
})

describe('dayWord', () => {
  const now = vn('2026-12-20T23:30:00')
  test('today and tomorrow are Vietnam calendar days', () => {
    expect(dayWord(vn('2026-12-20T23:45:00'), now)).toBe('tonight')
    expect(dayWord(vn('2026-12-20T09:00:00'), vn('2026-12-20T07:00:00'))).toBe('today')
    expect(dayWord(vn('2026-12-21T00:15:00'), now)).toBe('tomorrow')
    expect(dayWord(vn('2026-12-21T23:59:00'), now)).toBe('tomorrow')
  })
  test('any other day is null', () => {
    expect(dayWord(vn('2026-12-22T06:00:00'), now)).toBeNull()
    expect(dayWord(vn('2026-12-19T18:00:00'), now)).toBeNull()
  })
})
