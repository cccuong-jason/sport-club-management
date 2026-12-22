import { z } from 'zod'
import { Id } from './common'
import { GamePlayerFormat } from './games'
import { MatchSide } from './match-parties'
import { GameFormat, MatchPitchType, MatchVenue, SportId } from './matches'

/*
 * The viewer's own schedule (ADR 0057): matches of the clubs they are an active member of, and
 * the games they organise or hold a place in, in one list by start time. Home shows seven days.
 */

export const SCHEDULE_LIMITS = { defaultDays: 7, maxDays: 31 } as const

const Instant = z.iso.datetime({ offset: true })

export const ScheduleQuery = z.object({
  /** First instant (inclusive); defaults to the start of today in Vietnam. May be in the past. */
  from: Instant.optional(),
  /** Last instant (exclusive); defaults to `from` + 7 days, at most 31 days after it. */
  to: Instant.optional(),
})
export type ScheduleQuery = z.input<typeof ScheduleQuery>

/**
 * - confirmed: a club match both clubs are committed to (or that was played).
 * - joined: a game the viewer organises or holds a confirmed place in.
 * - pending: not settled yet: a club match waiting for its deposit, or a game where the
 *   viewer's place is requested, waitlisted or offered.
 * - cancelled: called off (kept in the list, so the viewer sees it is not on).
 */
export const ScheduleStatus = z.enum(['confirmed', 'joined', 'pending', 'cancelled'])
export type ScheduleStatus = z.infer<typeof ScheduleStatus>

const common = {
  status: ScheduleStatus,
  sport: SportId,
  startsAt: Instant,
  endsAt: Instant,
  /** With the district label and, when known, the venue's own position (for directions). */
  venue: MatchVenue,
}

export const ScheduleItem = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('match'),
    /** The match id; the match page is the viewer's club's (`clubId`). */
    id: Id,
    ...common,
    format: GameFormat,
    pitchType: MatchPitchType.nullable(),
    /** The viewer's club, and the side it plays. */
    clubId: Id,
    clubName: z.string(),
    side: MatchSide,
    opponentName: z.string(),
  }),
  z.object({
    kind: z.literal('game'),
    /** The game id. */
    id: Id,
    ...common,
    format: GamePlayerFormat,
    role: z.enum(['organiser', 'player']),
    organiserName: z.string(),
  }),
])
export type ScheduleItem = z.infer<typeof ScheduleItem>

export const ScheduleResponse = z.object({
  /** The range answered. The next page starts at `to`. */
  from: Instant,
  to: Instant,
  /** Every item that starts in the range, soonest first. */
  items: z.array(ScheduleItem),
})
export type ScheduleResponse = z.infer<typeof ScheduleResponse>
