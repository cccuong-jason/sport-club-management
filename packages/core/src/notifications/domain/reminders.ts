import type { DomainEventCode, DomainEventParamsOf } from '@scm/contract'
import type { StoredEvent } from './types'

/*
 * Reminders are delayed events. Scheduling and cancelling them is driven by
 * domain events (accepted -> schedule; deposit paid, cancelled, expired,
 * result confirmed -> cancel), so a reminder never needs to read another
 * domain's tables. When it fires it publishes an ordinary event into the
 * outbox, and the notification rules take it from there.
 */

export const REMINDER_KINDS = [
  'deposit_due',
  'match_starting',
  'result_confirmation',
  'attendance_24h',
  'attendance_3h',
] as const
export type ReminderKind = (typeof REMINDER_KINDS)[number]

/**
 * No longer scheduled: `match_starting` asks pending members in the same message (ADR 0056).
 * Rows scheduled before that are skipped when due, so nobody gets two messages.
 */
export const RETIRED_REMINDER_KINDS: readonly string[] = ['attendance_3h' satisfies ReminderKind]

const HOUR = 3_600_000

export const REMINDER_TIMING = {
  /** "Deposit due in 2 h". */
  depositDueLeadMs: 2 * HOUR,
  /** "Match starts in 3 h"; members who have not answered are asked in the same message. */
  matchStartingLeadMs: 3 * HOUR,
  /** "Are you coming?", to members who have not answered (ADR 0056). */
  attendanceLeadHours: 24,
  /** "Confirm the result", this long after the match ends... */
  resultConfirmationDelayMs: 1 * HOUR,
  /** ...and pointless after this long (results auto-confirm after 48 h). */
  resultConfirmationTtlMs: 47 * HOUR,
} as const

type ReminderEventCode = Extract<
  DomainEventCode,
  | 'match.deposit_due_soon'
  | 'match.starting_soon'
  | 'match.result_confirmation_due'
  | 'match.attendance_reminder'
>

export type ReminderPlan = {
  [C in ReminderEventCode]: {
    kind: ReminderKind
    subjectId: string
    /** Club the reminder is about when it is about one side (the deposit payer). */
    clubId: string | null
    dedupeKey: string
    fireAt: Date
    /** After this instant firing is pointless (the reminder is skipped). */
    dueAt: Date
    eventCode: C
    params: DomainEventParamsOf<C>
    audienceClubIds: string[]
  }
}[ReminderEventCode]

export type ReminderCancel = {
  subjectId: string
  /** All kinds when omitted. */
  kinds?: ReminderKind[]
  /** Only reminders about this club (one payer's deposit). */
  clubId?: string
}

export type ReminderChanges = { schedule: ReminderPlan[]; cancel: ReminderCancel[] }

const NONE: ReminderChanges = { schedule: [], cancel: [] }

/** Reminders an event schedules or cancels. Only reminders still in the future are scheduled. */
export function reminderChanges(event: StoredEvent, now: Date): ReminderChanges {
  switch (event.code) {
    case 'match.accepted': {
      const p = event.params
      const parties = {
        matchId: p.matchId,
        hostClubId: p.hostClubId,
        guestClubId: p.guestClubId,
        venueName: p.venueName,
        startsAt: p.startsAt,
        endsAt: p.endsAt,
      }
      const audience = [p.hostClubId, p.guestClubId]
      const startsAt = new Date(p.startsAt)
      const endsAt = new Date(p.endsAt)
      const plans: ReminderPlan[] = []
      if (p.depositDueAt) {
        const due = new Date(p.depositDueAt)
        for (const payer of p.depositPayerClubIds) {
          plans.push({
            kind: 'deposit_due',
            subjectId: p.matchId,
            clubId: payer,
            dedupeKey: `deposit_due:${p.matchId}:${payer}:${due.toISOString()}`,
            fireAt: new Date(due.getTime() - REMINDER_TIMING.depositDueLeadMs),
            dueAt: due,
            eventCode: 'match.deposit_due_soon',
            params: { ...parties, payerClubId: payer, depositDueAt: due.toISOString() },
            audienceClubIds: audience,
          })
        }
      }
      plans.push({
        kind: 'match_starting',
        subjectId: p.matchId,
        clubId: null,
        dedupeKey: `match_starting:${p.matchId}:${startsAt.toISOString()}`,
        fireAt: new Date(startsAt.getTime() - REMINDER_TIMING.matchStartingLeadMs),
        dueAt: startsAt,
        eventCode: 'match.starting_soon',
        params: parties,
        audienceClubIds: audience,
      })
      const hoursBefore = REMINDER_TIMING.attendanceLeadHours
      plans.push({
        kind: 'attendance_24h',
        subjectId: p.matchId,
        clubId: null,
        dedupeKey: `attendance_24h:${p.matchId}:${startsAt.toISOString()}`,
        fireAt: new Date(startsAt.getTime() - hoursBefore * HOUR),
        dueAt: startsAt,
        eventCode: 'match.attendance_reminder',
        params: { ...parties, hoursBefore },
        audienceClubIds: audience,
      })
      const confirmAt = new Date(endsAt.getTime() + REMINDER_TIMING.resultConfirmationDelayMs)
      plans.push({
        kind: 'result_confirmation',
        subjectId: p.matchId,
        clubId: null,
        dedupeKey: `result_confirmation:${p.matchId}:${endsAt.toISOString()}`,
        fireAt: confirmAt,
        dueAt: new Date(confirmAt.getTime() + REMINDER_TIMING.resultConfirmationTtlMs),
        eventCode: 'match.result_confirmation_due',
        params: parties,
        audienceClubIds: audience,
      })
      return { schedule: plans.filter((r) => r.fireAt.getTime() > now.getTime()), cancel: [] }
    }
    case 'match.deposit_paid':
      return {
        schedule: [],
        cancel: [
          {
            subjectId: event.params.matchId,
            kinds: ['deposit_due'],
            clubId: event.params.payerClubId,
          },
        ],
      }
    case 'match.cancelled':
    case 'match.expired':
    case 'match.result_confirmed':
      return { schedule: [], cancel: [{ subjectId: event.params.matchId }] }
    default:
      return NONE
  }
}

export type FireDecision = 'fire' | 'skip_due_passed' | 'skip_retired' | 'skip_not_scheduled'

/** A reminder fires once, only while scheduled and before its due instant. */
export function fireDecision(
  r: { kind: string; status: string; dueAt: Date },
  now: Date,
): FireDecision {
  if (r.status !== 'scheduled') return 'skip_not_scheduled'
  if (RETIRED_REMINDER_KINDS.includes(r.kind)) return 'skip_retired'
  if (now.getTime() >= r.dueAt.getTime()) return 'skip_due_passed'
  return 'fire'
}
