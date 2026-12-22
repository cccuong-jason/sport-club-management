import { MatchStatus } from '@scm/contract'
import { describe, expect, test } from 'vitest'
import {
  attendanceCounts,
  attendanceRefusal,
  hasAttendance,
  organiserNoteRefusal,
} from '../src/matches/domain'

const startsAt = new Date('2027-03-06T12:00:00Z')
const before = new Date(startsAt.getTime() - 1)
const m = (status: MatchStatus) => ({ status, startsAt })

describe('attendance rules', () => {
  test('answers are open on a confirmed match strictly before kick-off', () => {
    expect(attendanceRefusal(m('confirmed'), before)).toBeNull()
    expect(attendanceRefusal(m('confirmed'), startsAt)).toBe('match_already_started')
  })

  test('every other status refuses with its reason', () => {
    const reasons = Object.fromEntries(
      MatchStatus.options.map((s) => [s, attendanceRefusal(m(s), before)]),
    )
    expect(reasons).toEqual({
      draft: 'match_not_confirmed',
      open: 'match_not_confirmed',
      pending_deposit: 'match_not_confirmed',
      confirmed: null,
      played: 'match_finished',
      cancelled_by_host: 'match_finished',
      cancelled_by_guest: 'match_finished',
      no_show_host: 'match_finished',
      no_show_guest: 'match_finished',
      expired: 'match_finished',
      voided: 'match_finished',
    })
  })

  test('the note opens one step earlier: both teams are known', () => {
    expect(organiserNoteRefusal(m('open'), before)).toBe('match_not_confirmed')
    expect(organiserNoteRefusal(m('pending_deposit'), before)).toBeNull()
    expect(organiserNoteRefusal(m('confirmed'), before)).toBeNull()
    expect(organiserNoteRefusal(m('confirmed'), startsAt)).toBe('match_already_started')
    expect(organiserNoteRefusal(m('cancelled_by_host'), before)).toBe('match_finished')
  })

  test('reads carry attendance from confirmation on, not for a match called off', () => {
    expect(MatchStatus.options.filter(hasAttendance)).toEqual([
      'confirmed',
      'played',
      'no_show_host',
      'no_show_guest',
    ])
  })

  test('pending is what is left of the roster', () => {
    expect(attendanceCounts(7, 5, 1)).toEqual({ going: 5, absent: 1, pending: 1, rosterSize: 7 })
  })
})
