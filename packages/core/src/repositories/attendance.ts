import { and, asc, desc, eq, sql } from 'drizzle-orm'
import { withClub, type Database, type Tx } from '../db/client'
import { attendance, clubMembers, events, users } from '../db/schema'
import type { ClubContext } from '../domain/context'
import type { AttendanceStatus } from '../domain/scoring'
import { assertId, notFound, requireAdmin } from './guards'
import { activeMemberIds, assertActiveMembers } from './members'

export type AttendanceRow = {
  userId: string
  name: string
  photoKey: string | null
  status: AttendanceStatus | null
}

/**
 * When an event starts. `starts_at` holds its day only (midnight UTC, 07:00 in Vietnam) and `start_time`
 * the hour in Vietnam. Without an hour that can be read, it counts until the day is over.
 */
const eventStart = sql`(
  (${events.startsAt} at time zone 'Asia/Ho_Chi_Minh')::date
  + coalesce(substring(${events.startTime} from '^(?:[01][0-9]|2[0-3]):[0-5][0-9]'), '23:59')::time
) at time zone 'Asia/Ho_Chi_Minh'`

const startedBy = (at: Date) => sql`${eventStart} <= ${at.toISOString()}::timestamptz`
const startsFrom = (at: Date) => sql`${eventStart} >= ${at.toISOString()}::timestamptz`

async function assertEvent(tx: Tx, clubId: string, eventId: string) {
  const [e] = await tx
    .select({ id: events.id })
    .from(events)
    .where(and(eq(events.clubId, clubId), eq(events.id, eventId)))
  if (!e) throw notFound('Event')
}

/** Active members of the club with their mark for this event (null = not marked yet). */
export async function getAttendanceSheet(
  db: Database,
  ctx: ClubContext,
  eventId: string,
): Promise<AttendanceRow[]> {
  const id = assertId(eventId, 'Event')
  return withClub(db, ctx, async (tx) => {
    await assertEvent(tx, ctx.clubId, id)
    return tx
      .select({
        userId: clubMembers.userId,
        name: users.name,
        photoKey: users.photoKey,
        status: attendance.status,
      })
      .from(clubMembers)
      .innerJoin(users, eq(users.id, clubMembers.userId))
      .leftJoin(
        attendance,
        and(
          eq(attendance.clubId, clubMembers.clubId),
          eq(attendance.eventId, id),
          eq(attendance.userId, clubMembers.userId),
        ),
      )
      .where(and(eq(clubMembers.clubId, ctx.clubId), eq(clubMembers.status, 'active')))
      .orderBy(asc(users.name))
  })
}

export async function markAttendance(
  db: Database,
  ctx: ClubContext,
  eventId: string,
  userId: string,
  status: AttendanceStatus,
) {
  requireAdmin(ctx)
  const id = assertId(eventId, 'Event')
  const uid = assertId(userId, 'Member')
  await withClub(db, ctx, async (tx) => {
    await assertEvent(tx, ctx.clubId, id)
    await assertActiveMembers(tx, ctx.clubId, [uid])
    await tx
      .insert(attendance)
      .values({ clubId: ctx.clubId, eventId: id, userId: uid, status, markedBy: ctx.userId })
      .onConflictDoUpdate({
        target: [attendance.eventId, attendance.userId],
        set: { status, markedBy: ctx.userId, updatedAt: sql`now()` },
      })
  })
}

/** Marks every active member of this club (and only them) with one status. */
export async function markAllAttendance(
  db: Database,
  ctx: ClubContext,
  eventId: string,
  status: AttendanceStatus,
): Promise<{ marked: number }> {
  requireAdmin(ctx)
  const id = assertId(eventId, 'Event')
  return withClub(db, ctx, async (tx) => {
    await assertEvent(tx, ctx.clubId, id)
    const members = await activeMemberIds(tx, ctx.clubId)
    if (members.length === 0) return { marked: 0 }
    await tx
      .insert(attendance)
      .values(
        members.map((userId) => ({
          clubId: ctx.clubId,
          eventId: id,
          userId,
          status,
          markedBy: ctx.userId,
        })),
      )
      .onConflictDoUpdate({
        target: [attendance.eventId, attendance.userId],
        set: { status, markedBy: ctx.userId, updatedAt: sql`now()` },
      })
    return { marked: members.length }
  })
}

export type AttendanceReportRow = {
  userId: string
  name: string
  present: number
  absent: number
  unexpected: number
}

/** Per-member counts of the events that start in a range (by their hour), active members only. */
export async function attendanceReport(
  db: Database,
  ctx: ClubContext,
  range: { from?: Date; to?: Date } = {},
): Promise<{ events: number; rows: AttendanceReportRow[] }> {
  return withClub(db, ctx, async (tx) => {
    const inRange = and(
      eq(events.clubId, ctx.clubId),
      range.from ? startsFrom(range.from) : undefined,
      range.to ? startedBy(range.to) : undefined,
    )
    const [{ n } = { n: 0 }] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(events)
      .where(inRange)
    const members = await tx
      .select({ userId: clubMembers.userId, name: users.name })
      .from(clubMembers)
      .innerJoin(users, eq(users.id, clubMembers.userId))
      .where(and(eq(clubMembers.clubId, ctx.clubId), eq(clubMembers.status, 'active')))
      .orderBy(asc(users.name))
    const counts = await tx
      .select({
        userId: attendance.userId,
        present: sql<number>`count(*) filter (where ${attendance.status} = 'present')::int`,
        absent: sql<number>`count(*) filter (where ${attendance.status} = 'absent')::int`,
        unexpected: sql<number>`count(*) filter (where ${attendance.status} = 'unexpected')::int`,
      })
      .from(attendance)
      .innerJoin(
        events,
        and(eq(events.id, attendance.eventId), eq(events.clubId, attendance.clubId)),
      )
      .where(and(eq(attendance.clubId, ctx.clubId), inRange))
      .groupBy(attendance.userId)
    const byUser = new Map(counts.map((c) => [c.userId, c]))
    const rows = members.map((m) => {
      const c = byUser.get(m.userId)
      return {
        ...m,
        present: c?.present ?? 0,
        absent: c?.absent ?? 0,
        unexpected: c?.unexpected ?? 0,
      }
    })
    return { events: n, rows }
  })
}

export type EventAttendance = {
  eventId: string
  title: string
  startsAt: Date
  present: number
  marked: number
}

/** Present/marked counts for the latest events that have started, oldest first. */
export async function recentEventAttendance(
  db: Database,
  ctx: ClubContext,
  opts: { limit?: number; now?: Date } = {},
): Promise<EventAttendance[]> {
  return withClub(db, ctx, async (tx) => {
    const rows = await tx
      .select({
        eventId: events.id,
        title: events.title,
        startsAt: events.startsAt,
        present: sql<number>`count(${attendance.id}) filter (where ${attendance.status} = 'present')::int`,
        marked: sql<number>`count(${attendance.id})::int`,
      })
      .from(events)
      .leftJoin(
        attendance,
        and(eq(attendance.eventId, events.id), eq(attendance.clubId, events.clubId)),
      )
      .where(and(eq(events.clubId, ctx.clubId), startedBy(opts.now ?? new Date())))
      .groupBy(events.id)
      .orderBy(desc(eventStart), desc(events.id))
      .limit(Math.min(opts.limit ?? 5, 20))
    return rows.reverse()
  })
}
