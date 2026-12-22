import type { MatchAttendanceCounts, MatchProblemCode, MatchStatus } from '@scm/contract'
import { isTerminal } from './state-machine'

/*
 * Attendance rules (ADR 0056), pure. Answers and the organiser's note can change from the
 * moment they make sense until kick-off.
 */

type Facts = { status: MatchStatus; startsAt: Date }

/** Matches whose reads carry attendance: confirmed, and what a confirmed match became. */
const WITH_ATTENDANCE: readonly MatchStatus[] = [
  'confirmed',
  'played',
  'no_show_host',
  'no_show_guest',
]

export const hasAttendance = (status: MatchStatus): boolean => WITH_ATTENDANCE.includes(status)

function refusal(
  m: Facts,
  now: Date,
  allowed: readonly MatchStatus[],
): Extract<
  MatchProblemCode,
  'match_finished' | 'match_not_confirmed' | 'match_already_started'
> | null {
  if (isTerminal(m.status)) return 'match_finished'
  if (!allowed.includes(m.status)) return 'match_not_confirmed'
  return now.getTime() >= m.startsAt.getTime() ? 'match_already_started' : null
}

/** Why an answer cannot change now; null when it can. */
export const attendanceRefusal = (m: Facts, now: Date) => refusal(m, now, ['confirmed'])

/** The note needs both teams to be known, so it opens once a guest accepted. */
export const organiserNoteRefusal = (m: Facts, now: Date) =>
  refusal(m, now, ['pending_deposit', 'confirmed'])

export function attendanceCounts(
  rosterSize: number,
  going: number,
  absent: number,
): MatchAttendanceCounts {
  return { going, absent, pending: rosterSize - going - absent, rosterSize }
}
