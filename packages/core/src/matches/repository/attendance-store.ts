import type { MatchAttendanceCounts, MatchAttendanceState, MatchSide } from '@scm/contract'
import { and, eq, inArray, or, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { clubMembers } from '../../db/schema'
import { matchAttendance, matchOrganiserNotes, matchPosts } from '../../db/schema-matches'
import type { ClubContext } from '../../domain/context'
import { attendanceCounts, attendanceRefusal, hasAttendance } from '../domain/attendance'
import { asMatchCounts } from './tx'

/*
 * Attendance and the organiser's note inside a match transaction (ADR 0056): what a match read
 * carries, for one match or a whole list in the same three queries.
 */

type PostRow = typeof matchPosts.$inferSelect

export type AttendanceAnswerDto = {
  state: MatchAttendanceState
  answeredAt: Date | null
  answeredBySelf: boolean | null
}

export type MatchAttendanceSummaryDto = {
  open: boolean
  closesAt: Date
  host: MatchAttendanceCounts
  guest: MatchAttendanceCounts
  viewer: AttendanceAnswerDto
}

export type OrganiserNoteDto = { text: string; updatedAt: Date }

/** The parts of a match read this domain adds. */
export type AttendanceParts = {
  attendance: MatchAttendanceSummaryDto | null
  organiserNote: OrganiserNoteDto | null
  viewerTodo: { needsAttendance: boolean }
}

export const NO_ANSWER: AttendanceAnswerDto = {
  state: 'pending',
  answeredAt: null,
  answeredBySelf: null,
}

/** Counts per club of each match, over the members active now (as scm_match_counts). */
async function loadCounts(tx: Tx, matchIds: string[]): Promise<Map<string, MatchAttendanceCounts>> {
  const rows = await asMatchCounts(tx, () =>
    tx
      .select({
        matchId: matchPosts.id,
        clubId: clubMembers.clubId,
        rosterSize: sql<number>`count(*)::int`,
        going: sql<number>`count(*) filter (where ${matchAttendance.state} = 'going')::int`,
        absent: sql<number>`count(*) filter (where ${matchAttendance.state} = 'absent')::int`,
      })
      .from(matchPosts)
      .innerJoin(
        clubMembers,
        and(
          or(
            eq(clubMembers.clubId, matchPosts.clubId),
            eq(clubMembers.clubId, matchPosts.guestClubId),
          ),
          eq(clubMembers.status, 'active'),
        ),
      )
      .leftJoin(
        matchAttendance,
        and(
          eq(matchAttendance.matchId, matchPosts.id),
          eq(matchAttendance.clubId, clubMembers.clubId),
          eq(matchAttendance.userId, clubMembers.userId),
        ),
      )
      .where(inArray(matchPosts.id, matchIds))
      .groupBy(matchPosts.id, clubMembers.clubId),
  )
  return new Map(
    rows.map((r) => [
      `${r.matchId}/${r.clubId}`,
      attendanceCounts(r.rosterSize, r.going, r.absent),
    ]),
  )
}

/** Attendance parts of matches the acting club takes part in, by match id. */
export async function loadAttendanceParts(
  tx: Tx,
  ctx: ClubContext,
  matches: readonly PostRow[],
  now: Date,
): Promise<Map<string, AttendanceParts>> {
  const taken = matches.filter((m) => m.guestClubId !== null).map((m) => m.id)
  const counted = matches.filter((m) => hasAttendance(m.status)).map((m) => m.id)
  const notes = taken.length
    ? await tx.select().from(matchOrganiserNotes).where(inArray(matchOrganiserNotes.matchId, taken))
    : []
  const mine = counted.length
    ? await tx
        .select()
        .from(matchAttendance)
        .where(
          and(
            eq(matchAttendance.clubId, ctx.clubId),
            eq(matchAttendance.userId, ctx.userId),
            inArray(matchAttendance.matchId, counted),
          ),
        )
    : []
  const counts = counted.length ? await loadCounts(tx, counted) : new Map<string, never>()
  const none = attendanceCounts(0, 0, 0)

  return new Map(
    matches.map((m) => {
      const note = notes.find((n) => n.matchId === m.id)
      const answer = mine.find((a) => a.matchId === m.id)
      const attendance: MatchAttendanceSummaryDto | null = hasAttendance(m.status)
        ? {
            open: attendanceRefusal(m, now) === null,
            closesAt: m.startsAt,
            host: counts.get(`${m.id}/${m.clubId}`) ?? none,
            guest: counts.get(`${m.id}/${m.guestClubId}`) ?? none,
            viewer: answer
              ? {
                  state: answer.state,
                  answeredAt: answer.answeredAt,
                  answeredBySelf: answer.answeredBySelf,
                }
              : NO_ANSWER,
          }
        : null
      return [
        m.id,
        {
          attendance,
          organiserNote: note ? { text: note.text, updatedAt: note.updatedAt } : null,
          viewerTodo: {
            needsAttendance:
              attendance !== null && attendance.open && attendance.viewer.state === 'pending',
          },
        },
      ]
    }),
  )
}

/** Whether the person is going with the other club of the match, as an active member there. */
export async function goingWithOtherSide(
  tx: Tx,
  match: PostRow,
  side: MatchSide,
  userId: string,
): Promise<boolean> {
  const otherClub = side === 'host' ? match.guestClubId! : match.clubId
  const rows = await asMatchCounts(tx, () =>
    tx
      .select({ userId: matchAttendance.userId })
      .from(matchAttendance)
      .innerJoin(
        clubMembers,
        and(
          eq(clubMembers.clubId, matchAttendance.clubId),
          eq(clubMembers.userId, matchAttendance.userId),
          eq(clubMembers.status, 'active'),
        ),
      )
      .where(
        and(
          eq(matchAttendance.matchId, match.id),
          eq(matchAttendance.clubId, otherClub),
          eq(matchAttendance.userId, userId),
          eq(matchAttendance.state, 'going'),
        ),
      ),
  )
  return rows.length > 0
}
