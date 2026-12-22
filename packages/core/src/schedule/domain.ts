import {
  SCHEDULE_LIMITS,
  type GameStatus,
  type PlaceState,
  type ScheduleStatus,
} from '@scm/contract'
import { DomainError } from '../domain/context'
import { DAY_MS, MINUTE_MS } from '../matches/domain/rules'
import { dueTimeout, type MatchFacts } from '../matches/domain/state-machine'
import { VN_OFFSET_MINUTES } from '../notifications/domain/time'

const VN_OFFSET_MS = VN_OFFSET_MINUTES * MINUTE_MS

export function startOfVnDay(at: Date): Date {
  return new Date(Math.floor((at.getTime() + VN_OFFSET_MS) / DAY_MS) * DAY_MS - VN_OFFSET_MS)
}

/** The range to answer; refuses an empty, inverted or too long one. */
export function scheduleRange(
  q: { from?: string | undefined; to?: string | undefined },
  now: Date,
): { from: Date; to: Date } {
  const from = q.from ? new Date(q.from) : startOfVnDay(now)
  const to = q.to ? new Date(q.to) : new Date(from.getTime() + SCHEDULE_LIMITS.defaultDays * DAY_MS)
  if (to.getTime() <= from.getTime()) {
    throw new DomainError('validation_failed', '`to` must be after `from`')
  }
  if (to.getTime() - from.getTime() > SCHEDULE_LIMITS.maxDays * DAY_MS) {
    throw new DomainError('validation_failed', `At most ${SCHEDULE_LIMITS.maxDays} days`)
  }
  return { from, to }
}

/**
 * A match with an opponent, as its players see it; null while it is only a post. An unpaid
 * deposit past its deadline reads as cancelled before the sweeper has written it.
 */
export function matchScheduleStatus(m: MatchFacts, now: Date): ScheduleStatus | null {
  switch (m.status) {
    case 'draft':
    case 'open':
      return null
    case 'pending_deposit':
      return dueTimeout(m, now) ? 'cancelled' : 'pending'
    case 'confirmed':
    case 'played':
    case 'no_show_host':
    case 'no_show_guest':
      return 'confirmed'
    case 'cancelled_by_host':
    case 'cancelled_by_guest':
    case 'expired':
    case 'voided':
      return 'cancelled'
  }
}

const HOLDS: readonly PlaceState[] = ['confirmed', 'no_show']
const WAITS: readonly PlaceState[] = ['requested', 'waitlisted', 'offered']

/**
 * A game as its organiser or one player sees it; null when it is no longer theirs (left,
 * removed, turned down, lapsed) or when they were still waiting at kick-off.
 */
export function gameScheduleStatus(
  g: { status: GameStatus; startsAt: Date; organiser: boolean; place: PlaceState | null },
  now: Date,
): ScheduleStatus | null {
  const holds = g.organiser || (g.place !== null && HOLDS.includes(g.place))
  const waits = g.place !== null && WAITS.includes(g.place)
  if (!holds && !(waits && now.getTime() < g.startsAt.getTime())) return null
  if (g.status === 'cancelled') return 'cancelled'
  return holds ? 'joined' : 'pending'
}
