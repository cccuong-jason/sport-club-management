import { z } from 'zod'
import { Id } from './common'
import { MatchSide } from './match-parties'

/*
 * Who is coming to a confirmed club match, and the organiser's note (ADR 0056). A side's roster
 * is the club's active members; everyone starts `pending`. Each club sees its own people; of
 * the other club only the counts.
 */

const TimestampOut = z.iso.datetime({ offset: true })

/** pending: no answer yet, or the answer was withdrawn. */
export const MATCH_ATTENDANCE_STATES = ['pending', 'going', 'absent'] as const
export const MatchAttendanceState = z.enum(MATCH_ATTENDANCE_STATES)
export type MatchAttendanceState = z.infer<typeof MatchAttendanceState>

export const MatchAttendanceInput = z.object({ state: MatchAttendanceState })
export type MatchAttendanceInput = z.infer<typeof MatchAttendanceInput>

export const ORGANISER_NOTE_MAX = 280

/** An empty or null note removes it. */
export const OrganiserNoteInput = z.object({
  text: z.string().trim().max(ORGANISER_NOTE_MAX).nullable(),
})
export type OrganiserNoteInput = z.infer<typeof OrganiserNoteInput>

const Count = z.number().int().nonnegative()

/** `going + absent + pending = rosterSize`. */
export const MatchAttendanceCounts = z.object({
  going: Count,
  absent: Count,
  pending: Count,
  /** Active members of that side's club now. */
  rosterSize: Count,
})
export type MatchAttendanceCounts = z.infer<typeof MatchAttendanceCounts>

export const ViewerAttendance = z.object({
  state: MatchAttendanceState,
  /** Last change; null while the player never answered. */
  answeredAt: TimestampOut.nullable(),
  /** False when a captain answered for the player; null without an answer. */
  answeredBySelf: z.boolean().nullable(),
})
export type ViewerAttendance = z.input<typeof ViewerAttendance>

/** Attendance on a match read: counts for both sides, and the viewer's own answer. */
export const MatchAttendanceSummary = z.object({
  /** Answers can be changed: the match is confirmed and has not kicked off. */
  open: z.boolean(),
  /** Kick-off. */
  closesAt: TimestampOut,
  host: MatchAttendanceCounts,
  guest: MatchAttendanceCounts,
  viewer: ViewerAttendance,
})
export type MatchAttendanceSummary = z.input<typeof MatchAttendanceSummary>

export const OrganiserNoteView = z.object({ text: z.string(), updatedAt: TimestampOut })
export type OrganiserNoteView = z.input<typeof OrganiserNoteView>

/** What the viewer still has to do for the match. */
export const MatchViewerTodo = z.object({
  /** The viewer has not answered and still can. */
  needsAttendance: z.boolean(),
})
export type MatchViewerTodo = z.infer<typeof MatchViewerTodo>

/** The viewer's own side, person by person. */
export const MatchAttendanceSheet = z.object({
  matchId: Id,
  side: MatchSide,
  open: z.boolean(),
  closesAt: TimestampOut,
  counts: MatchAttendanceCounts,
  members: z.array(ViewerAttendance.extend({ userId: Id, displayName: z.string() })),
})
export type MatchAttendanceSheet = z.input<typeof MatchAttendanceSheet>
