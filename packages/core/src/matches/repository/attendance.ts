import {
  MatchAttendanceInput,
  OrganiserNoteInput,
  type MatchAttendanceCounts,
  type MatchSide,
} from '@scm/contract'
import { and, asc, eq } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import { clubMembers, users } from '../../db/schema'
import {
  matchAttendance,
  matchAttendanceLog,
  matchOrganiserNotes,
  type matchPosts,
} from '../../db/schema-matches'
import type { ClubContext } from '../../domain/context'
import { assertId, requireAdmin } from '../../repositories/guards'
import { assertActiveMembers } from '../../repositories/members'
import {
  attendanceCounts,
  attendanceRefusal,
  hasAttendance,
  organiserNoteRefusal,
} from '../domain/attendance'
import { MatchError } from '../domain/errors'
import { goingWithOtherSide, type AttendanceAnswerDto } from './attendance-store'
import { buildView, loadForUpdate, type MatchViewDto } from './matches'
import { withMatchClub } from './tx'

/*
 * Who is coming to a confirmed club match (ADR 0056). The roster is the club's active members;
 * a row exists only for someone who answered. Every change runs under the match row lock and
 * is appended to match_attendance_log in the same transaction.
 */

type PostRow = typeof matchPosts.$inferSelect

export type MatchAttendanceSheetDto = {
  matchId: string
  side: MatchSide
  open: boolean
  closesAt: Date
  counts: MatchAttendanceCounts
  members: ({ userId: string; displayName: string } & AttendanceAnswerDto)[]
}

async function buildSheet(
  tx: Tx,
  ctx: ClubContext,
  match: PostRow,
  side: MatchSide,
  now: Date,
): Promise<MatchAttendanceSheetDto> {
  if (!hasAttendance(match.status)) {
    throw new MatchError(attendanceRefusal(match, now) ?? 'match_not_confirmed')
  }
  const rows = await tx
    .select({
      userId: clubMembers.userId,
      displayName: users.name,
      state: matchAttendance.state,
      answeredAt: matchAttendance.answeredAt,
      answeredBySelf: matchAttendance.answeredBySelf,
    })
    .from(clubMembers)
    .innerJoin(users, eq(users.id, clubMembers.userId))
    .leftJoin(
      matchAttendance,
      and(
        eq(matchAttendance.matchId, match.id),
        eq(matchAttendance.clubId, clubMembers.clubId),
        eq(matchAttendance.userId, clubMembers.userId),
      ),
    )
    .where(and(eq(clubMembers.clubId, ctx.clubId), eq(clubMembers.status, 'active')))
    .orderBy(asc(users.name), asc(users.id))
  const members = rows.map((r) => ({ ...r, state: r.state ?? ('pending' as const) }))
  const n = (state: string) => members.filter((m) => m.state === state).length
  return {
    matchId: match.id,
    side,
    open: attendanceRefusal(match, now) === null,
    closesAt: match.startsAt,
    counts: attendanceCounts(members.length, n('going'), n('absent')),
    members,
  }
}

/** Changes one answer; repeating the current one changes nothing. */
async function answer(
  tx: Tx,
  ctx: ClubContext,
  match: PostRow,
  side: MatchSide,
  userId: string,
  raw: MatchAttendanceInput,
  now: Date,
) {
  const { state } = MatchAttendanceInput.parse(raw)
  const refused = attendanceRefusal(match, now)
  if (refused) throw new MatchError(refused)
  await assertActiveMembers(tx, ctx.clubId, [userId])
  if (state === 'going' && (await goingWithOtherSide(tx, match, side, userId))) {
    throw new MatchError('attendance_on_other_side')
  }
  const key = { matchId: match.id, clubId: ctx.clubId, userId }
  const [current] = await tx
    .select({ state: matchAttendance.state })
    .from(matchAttendance)
    .where(
      and(
        eq(matchAttendance.matchId, key.matchId),
        eq(matchAttendance.clubId, key.clubId),
        eq(matchAttendance.userId, key.userId),
      ),
    )
  const from = current?.state ?? 'pending'
  if (from === state) return
  const parties = { hostClubId: match.clubId, guestClubId: match.guestClubId! }
  const set = {
    state,
    answeredBy: ctx.userId,
    answeredBySelf: ctx.userId === userId,
    answeredAt: now,
  }
  await tx
    .insert(matchAttendance)
    .values({ ...key, ...parties, ...set })
    .onConflictDoUpdate({
      target: [matchAttendance.matchId, matchAttendance.clubId, matchAttendance.userId],
      set,
    })
  await tx.insert(matchAttendanceLog).values({
    ...key,
    ...parties,
    fromState: from,
    toState: state,
    actorUserId: ctx.userId,
    at: now,
  })
}

/** The acting club's own side, person by person: who is going, absent or still pending. */
export async function getMatchAttendance(
  db: Database,
  ctx: ClubContext,
  matchId: string,
  now: Date = new Date(),
): Promise<MatchAttendanceSheetDto> {
  const id = assertId(matchId, 'Match')
  return withMatchClub(db, ctx, async (tx) => {
    const { row, side } = await loadForUpdate(tx, ctx, id, now)
    return buildSheet(tx, ctx, row, side, now)
  })
}

/** The acting player says whether they are coming. */
export async function setMyMatchAttendance(
  db: Database,
  ctx: ClubContext,
  matchId: string,
  raw: MatchAttendanceInput,
  now: Date = new Date(),
): Promise<MatchViewDto> {
  const id = assertId(matchId, 'Match')
  return withMatchClub(db, ctx, async (tx) => {
    const { row, side } = await loadForUpdate(tx, ctx, id, now)
    await answer(tx, ctx, row, side, ctx.userId, raw, now)
    return buildView(tx, ctx, row, now)
  })
}

/** A captain answers for a member of their own club. */
export async function setMemberMatchAttendance(
  db: Database,
  ctx: ClubContext,
  matchId: string,
  userId: string,
  raw: MatchAttendanceInput,
  now: Date = new Date(),
): Promise<MatchAttendanceSheetDto> {
  requireAdmin(ctx)
  const id = assertId(matchId, 'Match')
  const uid = assertId(userId, 'Member')
  return withMatchClub(db, ctx, async (tx) => {
    const { row, side } = await loadForUpdate(tx, ctx, id, now)
    await answer(tx, ctx, row, side, uid, raw, now)
    return buildSheet(tx, ctx, row, side, now)
  })
}

/** The host captain writes, replaces or (empty text) removes the note to both teams. */
export async function setOrganiserNote(
  db: Database,
  ctx: ClubContext,
  matchId: string,
  raw: OrganiserNoteInput,
  now: Date = new Date(),
): Promise<MatchViewDto> {
  requireAdmin(ctx)
  const id = assertId(matchId, 'Match')
  const text = OrganiserNoteInput.parse(raw).text || null
  return withMatchClub(db, ctx, async (tx) => {
    const { row, side } = await loadForUpdate(tx, ctx, id, now)
    if (side !== 'host') throw new MatchError('not_host')
    const refused = organiserNoteRefusal(row, now)
    if (refused) throw new MatchError(refused)
    if (text === null) {
      await tx.delete(matchOrganiserNotes).where(eq(matchOrganiserNotes.matchId, id))
    } else {
      const set = { text, updatedBy: ctx.userId, updatedAt: now }
      await tx
        .insert(matchOrganiserNotes)
        .values({ matchId: id, hostClubId: row.clubId, guestClubId: row.guestClubId!, ...set })
        .onConflictDoUpdate({ target: matchOrganiserNotes.matchId, set })
    }
    return buildView(tx, ctx, row, now)
  })
}
