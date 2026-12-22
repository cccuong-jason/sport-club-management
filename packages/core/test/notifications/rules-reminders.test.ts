import {
  DomainEventCode,
  DomainEventParams,
  isSilentEventCode,
  SILENT_EVENT_CODES,
} from '@scm/contract'
import { describe, expect, test } from 'vitest'
import {
  fireDecision,
  MUTED_FOR_ABSENT_CODES,
  NOTIFICATION_RULES,
  opponentOf,
  REMINDER_KINDS,
  REMINDER_TIMING,
  reminderChanges,
  ruleFor,
  RULE_MESSAGE_KEYS,
} from '../../src/notifications/domain'
import {
  DEPOSIT,
  ENDS,
  ev,
  GUEST,
  HOST,
  MATCH,
  names,
  NOW,
  parties,
  SAMPLE_PARAMS,
  STARTS,
  USER,
  VENUE,
} from './fixtures'

const H = 3_600_000

describe('rules', () => {
  test('one rule per event code, and no more', () => {
    const notifiable = DomainEventCode.options.filter((c) => !isSilentEventCode(c))
    expect(Object.keys(NOTIFICATION_RULES).sort()).toEqual([...notifiable].sort())
    for (const code of notifiable) expect(ruleFor(code).code).toBe(code)
    // Silent codes (ADR 0043) have no rule at all.
    for (const code of SILENT_EVENT_CODES)
      expect(Object.keys(NOTIFICATION_RULES)).not.toContain(code)
  })

  test('every params schema exists for every code', () => {
    expect(Object.keys(DomainEventParams).sort()).toEqual([...DomainEventCode.options].sort())
  })

  test('opponent as seen from each side', () => {
    expect(opponentOf(parties, HOST)).toBe(GUEST)
    expect(opponentOf(parties, GUEST)).toBe(HOST)
    expect(opponentOf({ hostClubId: HOST, guestClubId: null }, HOST)).toBeNull()
  })

  test('match.accepted: opponent name, deposit flag per side, expires at kick-off', () => {
    const r = ruleFor('match.accepted')
    const p = {
      ...parties,
      venueId: VENUE,
      depositPayerClubIds: [GUEST],
      depositDueAt: NOW.toISOString(),
    }
    expect(r.params(p, HOST, names)).toEqual({
      matchId: MATCH,
      opponent: 'Guest FC',
      venue: 'Pitch 7',
      startsAt: STARTS.toISOString(),
      depositDue: 0,
    })
    expect(r.params(p, GUEST, names)).toMatchObject({ opponent: 'Host FC', depositDue: 1 })
    expect(r.params(p, GUEST, new Map())).toMatchObject({ opponent: '' })
    expect(r.expiresAt(p)).toEqual(STARTS)
    expect(r.messageKey(p, HOST)).toBe('matchAccepted')
    expect(r.timeCritical(p, NOW)).toBe(false)
    expect(r.excludeActor).toBe(true)
  })

  test('match.deposit_paid: payee hears "received", payer hears "confirmed"', () => {
    const r = ruleFor('match.deposit_paid')
    const p = {
      ...parties,
      depositId: DEPOSIT,
      payerClubId: GUEST,
      payeeClubId: HOST,
      paidAt: NOW.toISOString(),
    }
    expect(r.messageKey(p, HOST)).toBe('matchDepositReceived')
    expect(r.messageKey(p, GUEST)).toBe('matchDepositConfirmed')
    expect(r.params(p, HOST, names)).toMatchObject({ depositId: DEPOSIT, opponent: 'Guest FC' })
    expect(r.expiresAt(p)).toBeNull()
    expect(r.recipients).toEqual([{ kind: 'audience', roles: 'admins' }])
  })

  test('match.cancelled: time-critical within 12 h of kick-off, boundary inclusive', () => {
    const r = ruleFor('match.cancelled')
    const p = { ...parties, cancelledByClubId: GUEST, lateCancel: true }
    expect(r.timeCritical(p, new Date(STARTS.getTime() - 12 * H))).toBe(true)
    expect(r.timeCritical(p, new Date(STARTS.getTime() - 12 * H - 1))).toBe(false)
    expect(r.params(p, GUEST, names)).toMatchObject({ byUs: 1, lateCancel: 1 })
    expect(r.params({ ...p, lateCancel: false }, HOST, names)).toMatchObject({
      byUs: 0,
      lateCancel: 0,
    })
  })

  test('match.expired: admins, digestible, works without a guest', () => {
    const r = ruleFor('match.expired')
    const p = { ...parties, guestClubId: null }
    expect(r.params(p, HOST, names)).toMatchObject({ opponent: '' })
    expect(r.digestible).toBe(true)
    expect(r.messageKey(p, HOST)).toBe('matchExpired')
    expect(r.timeCritical(p, NOW)).toBe(false)
    expect(r.expiresAt(p)).toBeNull()
  })

  test('match.result_confirmed: scores and absent side from each point of view', () => {
    const r = ruleFor('match.result_confirmed')
    const played = { ...parties, outcome: 'played' as const, hostScore: 2, guestScore: 5 }
    expect(r.messageKey(played, HOST)).toBe('matchResultConfirmed')
    expect(r.params(played, HOST, names)).toMatchObject({
      ourScore: 2,
      theirScore: 5,
      absentSide: '',
    })
    expect(r.params(played, GUEST, names)).toMatchObject({ ourScore: 5, theirScore: 2 })
    const noShowHost = {
      ...parties,
      outcome: 'no_show_host' as const,
      hostScore: null,
      guestScore: null,
    }
    expect(r.messageKey(noShowHost, HOST)).toBe('matchNoShowConfirmed')
    expect(r.params(noShowHost, HOST, names)).toMatchObject({
      absentSide: 'us',
      ourScore: '',
      theirScore: '',
    })
    expect(r.params(noShowHost, GUEST, names)).toMatchObject({ absentSide: 'them' })
    const noShowGuest = { ...noShowHost, outcome: 'no_show_guest' as const }
    expect(r.params(noShowGuest, HOST, names)).toMatchObject({ absentSide: 'them' })
    expect(r.params(noShowGuest, GUEST, names)).toMatchObject({ absentSide: 'us' })
  })

  test('reminders are time-critical except the result confirmation', () => {
    const due = { ...parties, payerClubId: GUEST, depositDueAt: STARTS.toISOString() }
    expect(ruleFor('match.deposit_due_soon').timeCritical(due, NOW)).toBe(true)
    expect(ruleFor('match.deposit_due_soon').expiresAt(due)).toEqual(STARTS)
    expect(ruleFor('match.deposit_due_soon').params(due, GUEST, names)).toMatchObject({
      depositDueAt: STARTS.toISOString(),
    })
    expect(ruleFor('match.deposit_due_soon').recipients).toEqual([
      { kind: 'club_param', param: 'payerClubId', roles: 'admins' },
    ])
    expect(ruleFor('match.starting_soon').timeCritical(parties, NOW)).toBe(true)
    expect(ruleFor('match.starting_soon').expiresAt(parties)).toEqual(STARTS)
    expect(ruleFor('match.starting_soon').params(parties, HOST, names)).toMatchObject({
      opponent: 'Guest FC',
    })
    expect(ruleFor('match.result_confirmation_due').timeCritical(parties, NOW)).toBe(false)
    expect(ruleFor('match.result_confirmation_due').expiresAt(parties)).toBeNull()
    expect(ruleFor('match.result_confirmation_due').params(parties, GUEST, names)).toMatchObject({
      opponent: 'Host FC',
    })
  })

  test('members who answered absent miss the match and attendance reminders, nothing else', () => {
    expect([...MUTED_FOR_ABSENT_CODES].sort()).toEqual([
      'match.attendance_reminder',
      'match.starting_soon',
    ])
  })

  test('starting soon: a pending member is asked in the same message', () => {
    const r = ruleFor('match.starting_soon')
    expect(r.messageKey(parties, HOST, 'going')).toBe('matchStartingSoon')
    expect(r.messageKey(parties, HOST, 'pending')).toBe('matchStartingSoonUnanswered')
    // No answer can be given (the match is not confirmed): the plain reminder.
    expect(r.messageKey(parties, HOST)).toBe('matchStartingSoon')
  })

  test('the attendance reminder asks pending members the day before, after quiet hours', () => {
    const r = ruleFor('match.attendance_reminder')
    expect(r.recipients).toEqual([{ kind: 'attendance_pending' }])
    expect(r.timeCritical({ ...parties, hoursBefore: 24 }, NOW)).toBe(false)
    expect(r.expiresAt({ ...parties, hoursBefore: 24 })).toEqual(STARTS)
    expect(r.params({ ...parties, hoursBefore: 24 }, HOST, names)).toMatchObject({
      matchId: MATCH,
      opponent: 'Guest FC',
    })
  })

  test('venue and obligation rules', () => {
    const v = {
      venueId: VENUE,
      venueName: 'Pitch 7',
      from: 'verified' as const,
      to: 'possibly_closed' as const,
    }
    expect(ruleFor('venue.status_changed').params(v, HOST, names)).toEqual({
      venueId: VENUE,
      venue: 'Pitch 7',
      from: 'verified',
      to: 'possibly_closed',
    })
    // An unnamed venue (ADR 0040): the label's key and place instead of a name.
    const unnamed = {
      ...v,
      venueName: '',
      nameLabel: { key: 'nearStreet' as const, params: { place: 'Lotus Street' } },
    }
    expect(ruleFor('venue.status_changed').messageKey(unnamed, HOST)).toBe(
      'venueUnnamedStatusChanged',
    )
    expect(ruleFor('venue.status_changed').params(unnamed, HOST, names)).toEqual({
      venueId: VENUE,
      labelKey: 'nearStreet',
      place: 'Lotus Street',
      from: 'verified',
      to: 'possibly_closed',
    })
    expect(ruleFor('venue.status_changed').recipients).toEqual([
      { kind: 'venue_followers', param: 'venueId', roles: 'all' },
    ])
    const o = {
      clubId: HOST,
      obligationId: DEPOSIT,
      userId: USER,
      amount: 150_000,
      dueAt: NOW.toISOString(),
    }
    expect(ruleFor('obligation.overdue').params(o, HOST, names)).toEqual({
      obligationId: DEPOSIT,
      amount: 150_000,
      dueAt: NOW.toISOString(),
    })
    expect(ruleFor('obligation.overdue').recipients).toEqual([
      { kind: 'user_param', clubParam: 'clubId', userParam: 'userId' },
    ])
  })

  test('every message key a rule can produce is listed (messages files are checked against the list)', () => {
    const produced = new Set<string>()
    for (const code of DomainEventCode.options) {
      if (isSilentEventCode(code)) continue
      const r = ruleFor(code)
      if (code === 'venue.status_changed') {
        const base = DomainEventParams[code].parse(SAMPLE_PARAMS[code])
        produced.add(r.messageKey(base as never, HOST))
        produced.add(
          r.messageKey(
            {
              ...base,
              venueName: '',
              nameLabel: { key: 'nearStreet', params: { place: 'X' } },
            } as never,
            HOST,
          ),
        )
        continue
      }
      if (code === 'match.result_dispute_decided') {
        const base = DomainEventParams[code].parse(SAMPLE_PARAMS[code])
        for (const verdict of ['result', 'void'] as const) {
          produced.add(r.messageKey({ ...base, verdict } as never, HOST))
        }
        continue
      }
      if (code === 'match.result_confirmed') {
        for (const outcome of ['played', 'no_show_host'] as const) {
          produced.add(
            r.messageKey({ ...parties, outcome, hostScore: null, guestScore: null } as never, HOST),
          )
        }
        continue
      }
      if (code === 'game.joined' || code === 'game.request_accepted' || code === 'game.removed') {
        const base = DomainEventParams[code].parse(SAMPLE_PARAMS[code])
        const variants =
          code === 'game.joined'
            ? (['confirmed', 'waitlisted', 'requested'] as const).map((outcome) => ({ outcome }))
            : code === 'game.request_accepted'
              ? (['confirmed', 'waitlisted'] as const).map((outcome) => ({ outcome }))
              : [{ wasRequest: true }, { wasRequest: false }]
        for (const v of variants) produced.add(r.messageKey({ ...base, ...v } as never, ''))
        continue
      }
      const p = DomainEventParams[code].parse(SAMPLE_PARAMS[code])
      for (const club of [HOST, GUEST]) {
        for (const answer of ['going', 'pending'] as const)
          produced.add(r.messageKey(p as never, club, answer))
      }
    }
    produced.add('digest')
    expect([...produced].sort()).toEqual([...RULE_MESSAGE_KEYS].sort())
  })
})

describe('reminder changes', () => {
  const accepted = (over: Record<string, unknown> = {}) =>
    ev('match.accepted', {
      ...parties,
      venueId: VENUE,
      depositPayerClubIds: [HOST, GUEST],
      depositDueAt: new Date(STARTS.getTime() - 24 * H).toISOString(),
      ...over,
    } as never)

  test('acceptance schedules a deposit reminder per payer, kick-off and result reminders', () => {
    const { schedule, cancel } = reminderChanges(accepted(), NOW)
    expect(cancel).toEqual([])
    expect(schedule.map((r) => `${r.kind}:${r.clubId}`).sort()).toEqual(
      [
        `deposit_due:${HOST}`,
        `deposit_due:${GUEST}`,
        'match_starting:null',
        'attendance_24h:null',
        'result_confirmation:null',
      ].sort(),
    )
    const due = new Date(STARTS.getTime() - 24 * H)
    const dep = schedule.find((r) => r.kind === 'deposit_due' && r.clubId === GUEST)!
    expect(dep.fireAt).toEqual(new Date(due.getTime() - REMINDER_TIMING.depositDueLeadMs))
    expect(dep.dueAt).toEqual(due)
    expect(dep.eventCode).toBe('match.deposit_due_soon')
    expect(dep.params).toMatchObject({
      payerClubId: GUEST,
      depositDueAt: due.toISOString(),
      matchId: MATCH,
    })
    expect(dep.dedupeKey).toBe(`deposit_due:${MATCH}:${GUEST}:${due.toISOString()}`)
    expect(dep.audienceClubIds).toEqual([HOST, GUEST])
    const start = schedule.find((r) => r.kind === 'match_starting')!
    expect(start.fireAt).toEqual(new Date(STARTS.getTime() - 3 * H))
    expect(start.dueAt).toEqual(STARTS)
    const ask = schedule.find((r) => r.kind === 'attendance_24h')!
    expect(ask.fireAt).toEqual(new Date(STARTS.getTime() - 24 * H))
    expect(ask.dueAt).toEqual(STARTS)
    expect(ask.eventCode).toBe('match.attendance_reminder')
    expect(ask.params).toMatchObject({ matchId: MATCH, hoursBefore: 24 })
    const res = schedule.find((r) => r.kind === 'result_confirmation')!
    expect(res.fireAt).toEqual(new Date(ENDS.getTime() + H))
    expect(res.dueAt.getTime() - res.fireAt.getTime()).toBe(REMINDER_TIMING.resultConfirmationTtlMs)
    for (const r of schedule) expect(r.dueAt.getTime()).toBeGreaterThan(r.fireAt.getTime())
  })

  test('no deposit: no deposit reminders', () => {
    const { schedule } = reminderChanges(
      accepted({ depositPayerClubIds: [], depositDueAt: null }),
      NOW,
    )
    expect(schedule.map((r) => r.kind).sort()).toEqual([
      'attendance_24h',
      'match_starting',
      'result_confirmation',
    ])
  })

  test('only reminders strictly in the future are scheduled (boundary: fire time == now)', () => {
    const fireAt = new Date(STARTS.getTime() - 3 * H)
    expect(reminderChanges(accepted(), fireAt).schedule.map((r) => r.kind)).not.toContain(
      'match_starting',
    )
    expect(
      reminderChanges(accepted(), new Date(fireAt.getTime() - 1)).schedule.map((r) => r.kind),
    ).toContain('match_starting')
  })

  test('a paid deposit cancels that payer’s deposit reminder only', () => {
    const e = ev('match.deposit_paid', {
      ...parties,
      depositId: DEPOSIT,
      payerClubId: GUEST,
      payeeClubId: HOST,
      paidAt: NOW.toISOString(),
    })
    expect(reminderChanges(e, NOW)).toEqual({
      schedule: [],
      cancel: [{ subjectId: MATCH, kinds: ['deposit_due'], clubId: GUEST }],
    })
  })

  test('cancelled, expired and confirmed matches cancel everything', () => {
    for (const e of [
      ev('match.cancelled', { ...parties, cancelledByClubId: HOST, lateCancel: false }),
      ev('match.expired', { ...parties, guestClubId: null }),
      ev('match.result_confirmed', { ...parties, outcome: 'played', hostScore: 1, guestScore: 1 }),
    ]) {
      expect(reminderChanges(e, NOW)).toEqual({ schedule: [], cancel: [{ subjectId: MATCH }] })
    }
  })

  test('other events change nothing', () => {
    expect(reminderChanges(ev('match.starting_soon', parties), NOW)).toEqual({
      schedule: [],
      cancel: [],
    })
    expect(
      reminderChanges(
        ev('venue.status_changed', {
          venueId: VENUE,
          venueName: 'x',
          from: 'verified',
          to: 'unverified',
        }),
        NOW,
      ),
    ).toEqual({ schedule: [], cancel: [] })
  })

  test('fire decisions: only scheduled, strictly before due', () => {
    const r = { kind: 'match_starting', status: 'scheduled', dueAt: STARTS }
    expect(fireDecision(r, new Date(STARTS.getTime() - 1))).toBe('fire')
    expect(fireDecision(r, STARTS)).toBe('skip_due_passed')
    for (const status of ['fired', 'cancelled', 'skipped']) {
      expect(fireDecision({ ...r, status }, NOW)).toBe('skip_not_scheduled')
    }
  })

  test('the separate 3 h attendance reminder is retired: old rows never fire', () => {
    for (const kind of REMINDER_KINDS) {
      expect(fireDecision({ kind, status: 'scheduled', dueAt: STARTS }, NOW)).toBe(
        kind === 'attendance_3h' ? 'skip_retired' : 'fire',
      )
    }
  })
})
