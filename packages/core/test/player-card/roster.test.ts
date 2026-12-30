import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  answerRoster,
  autoConfirmAt,
  autoConfirmDue,
  canSubmit,
  checkRoster,
  playersConfirmedAt,
  ratingClosesAt,
  rosterWindowOpen,
  type RosterEntryDraft,
} from '../../src/player-card/domain/roster'
import { HOUR_MS, PLAYER_CARD_RULES, type MatchFormat } from '../../src/player-card/domain/rules'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const played = (n: number, from = 1): RosterEntryDraft[] =>
  Array.from({ length: n }, (_, i) => ({ userId: id(from + i), attendance: 'played' as const }))
const members = (n: number) => new Set(Array.from({ length: n }, (_, i) => id(i + 1)))
const R = PLAYER_CARD_RULES.roster
const FORMATS: MatchFormat[] = ['five_a_side', 'futsal', 'seven_a_side', 'eleven_a_side']

describe('checkRoster', () => {
  test.each(FORMATS)('%s: accepts from the minimum to the maximum of players', (format) => {
    for (const n of [R.minPlayed[format], R.maxPlayed[format]]) {
      const r = checkRoster(played(n), format, members(40), new Set())
      expect(r).toMatchObject({ ok: true, played: n })
    }
  })

  test.each(FORMATS)('%s: refuses too few and too many players', (format) => {
    expect(checkRoster(played(R.minPlayed[format] - 1), format, members(40), new Set())).toEqual({
      ok: false,
      code: 'roster_too_small',
    })
    expect(checkRoster(played(R.maxPlayed[format] + 1), format, members(40), new Set())).toEqual({
      ok: false,
      code: 'roster_too_large',
    })
  })

  test('other sports have no format: from one player to a squad', () => {
    const { minPlayed, maxPlayed } = R.otherSports
    const check = (n: number) => checkRoster(played(n), null, members(40), new Set())
    expect(check(minPlayed)).toMatchObject({ ok: true, played: minPlayed })
    expect(check(maxPlayed)).toMatchObject({ ok: true })
    expect(check(maxPlayed + 1)).toEqual({ ok: false, code: 'roster_too_large' })
    expect(check(0)).toEqual({ ok: false, code: 'roster_too_small' })
  })

  test('absentees count separately, up to their own cap', () => {
    const base = played(7)
    const absent = (n: number): RosterEntryDraft[] =>
      Array.from({ length: n }, (_, i) => ({
        userId: id(100 + i),
        attendance: i % 2 ? ('no_show' as const) : ('late_cancel' as const),
      }))
    const all = new Set([...members(7), ...absent(20).map((a) => a.userId)])
    expect(checkRoster([...base, ...absent(R.maxAbsent)], 'seven_a_side', all, new Set()).ok).toBe(
      true,
    )
    expect(
      checkRoster([...base, ...absent(R.maxAbsent + 1)], 'seven_a_side', all, new Set()),
    ).toEqual({ ok: false, code: 'roster_too_large' })
    // Absentees never make up for missing players.
    expect(checkRoster([...played(4), ...absent(5)], 'seven_a_side', all, new Set())).toEqual({
      ok: false,
      code: 'roster_too_small',
    })
  })

  test('refuses duplicates, non-members and players of the other side', () => {
    const dup = [...played(5), { userId: id(1), attendance: 'no_show' as const }]
    expect(checkRoster(dup, 'seven_a_side', members(10), new Set())).toEqual({
      ok: false,
      code: 'roster_player_duplicate',
    })
    expect(checkRoster(played(5), 'seven_a_side', members(4), new Set())).toEqual({
      ok: false,
      code: 'roster_player_not_member',
    })
    expect(checkRoster(played(5), 'seven_a_side', members(5), new Set([id(3)]))).toEqual({
      ok: false,
      code: 'roster_player_on_other_side',
    })
  })

  test('the stored order does not depend on the order typed (property)', () => {
    fc.assert(
      fc.property(fc.shuffledSubarray(played(12), { minLength: 5, maxLength: 12 }), (sub) => {
        const a = checkRoster(sub, 'seven_a_side', members(12), new Set())
        const b = checkRoster([...sub].reverse(), 'seven_a_side', members(12), new Set())
        expect(a).toEqual(b)
      }),
    )
  })
})

describe('windows and answers', () => {
  const end = new Date('2027-03-06T12:30:00Z')

  test('the submission window closes after the configured days', () => {
    const last = new Date(end.getTime() + R.submitWindowDays * 24 * HOUR_MS)
    expect(rosterWindowOpen(end, last)).toBe(true)
    expect(rosterWindowOpen(end, new Date(last.getTime() + 1))).toBe(false)
  })

  test('only an unconfirmed roster may be submitted again', () => {
    const at = new Date(0)
    expect(canSubmit(null)).toBeNull()
    expect(canSubmit({ status: 'submitted', version: 1, submittedAt: at })).toBeNull()
    expect(canSubmit({ status: 'disputed', version: 1, submittedAt: at })).toBeNull()
    expect(canSubmit({ status: 'confirmed', version: 1, submittedAt: at })).toBe(
      'roster_already_confirmed',
    )
  })

  test('answers: every state x action', () => {
    const at = new Date(0)
    const sub = { status: 'submitted' as const, version: 2, submittedAt: at }
    const dis = { ...sub, status: 'disputed' as const }
    const con = { ...sub, status: 'confirmed' as const }
    const confirm = { action: 'confirm' as const, version: 2 }
    const dispute = { action: 'dispute' as const, version: 2, reason: 'other' as const }
    expect(answerRoster(null, confirm)).toEqual({ ok: false, code: 'roster_not_submitted' })
    expect(answerRoster(sub, confirm)).toEqual({ ok: true, next: 'confirmed' })
    expect(answerRoster(sub, dispute)).toEqual({ ok: true, next: 'disputed' })
    expect(answerRoster(sub, { ...confirm, version: 1 })).toEqual({
      ok: false,
      code: 'roster_version_changed',
    })
    // A disputed roster may still be confirmed as it stands (the captain was right after all).
    expect(answerRoster(dis, confirm)).toEqual({ ok: true, next: 'confirmed' })
    expect(answerRoster(dis, dispute)).toEqual({ ok: false, code: 'roster_not_disputable' })
    expect(answerRoster(con, confirm)).toEqual({ ok: false, code: 'roster_already_confirmed' })
    expect(answerRoster(con, dispute)).toEqual({ ok: false, code: 'roster_already_confirmed' })
  })

  test('auto-confirmation applies to submitted rosters only, after the configured hours', () => {
    const at = new Date('2027-03-06T13:00:00Z')
    const due = new Date(at.getTime() + R.autoConfirmHours! * HOUR_MS)
    const sub = { status: 'submitted' as const, version: 1, submittedAt: at }
    expect(autoConfirmAt(sub)).toEqual(due)
    expect(autoConfirmDue(sub, new Date(due.getTime() - 1))).toBe(false)
    expect(autoConfirmDue(sub, due)).toBe(true)
    expect(autoConfirmAt({ ...sub, status: 'disputed' })).toBeNull()
    expect(autoConfirmDue({ ...sub, status: 'confirmed' }, due)).toBe(false)
    const off = { ...R, autoConfirmHours: null }
    expect(autoConfirmAt(sub, off)).toBeNull()
    expect(autoConfirmDue(sub, due, off)).toBe(false)
  })

  test('players are confirmed when both rosters are, at the later confirmation', () => {
    const a = new Date('2027-03-07T00:00:00Z')
    const b = new Date('2027-03-08T00:00:00Z')
    expect(playersConfirmedAt([])).toBeNull()
    expect(playersConfirmedAt([{ status: 'confirmed', confirmedAt: a }])).toBeNull()
    expect(
      playersConfirmedAt([
        { status: 'confirmed', confirmedAt: a },
        { status: 'submitted', confirmedAt: null },
      ]),
    ).toBeNull()
    expect(
      playersConfirmedAt([
        { status: 'confirmed', confirmedAt: b },
        { status: 'confirmed', confirmedAt: a },
      ]),
    ).toEqual(b)
    expect(ratingClosesAt(null)).toBeNull()
    expect(ratingClosesAt(b)).toEqual(new Date(b.getTime() + 72 * HOUR_MS))
  })
})
