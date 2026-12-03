import { and, asc, count, desc, eq, gte, lte, sql } from 'drizzle-orm'
import { withClub, type Database } from '../db/client'
import { events, rsvps, seasons, users } from '../db/schema'
import { DomainError, type ClubContext } from '../domain/context'
import { buildEventCreateInput, type EventFormInput } from '../domain/events'
import { buildSeasonCreateInput, type SeasonFormInput } from '../domain/seasons'
import { assertId, assertVnd, notFound, requireAdmin } from './guards'

export type EventType = (typeof events.$inferSelect)['type']
export type RsvpStatus = (typeof rsvps.$inferSelect)['status']

export type EventSummary = {
  id: string
  type: EventType
  title: string
  startsAt: Date
  startTime: string | null
  endTime: string | null
  location: string | null
  seasonId: string | null
  rsvpOpen: boolean
  matchFee: number | null
}

export type EventDetail = EventSummary & {
  rsvpCounts: Record<RsvpStatus, number>
  myRsvp: RsvpStatus | null
}

export type Season = { id: string; name: string; startDate: string; endDate: string }

const eventColumns = {
  id: events.id,
  type: events.type,
  title: events.title,
  startsAt: events.startsAt,
  startTime: events.startTime,
  endTime: events.endTime,
  location: events.location,
  seasonId: events.seasonId,
  rsvpOpen: events.rsvpOpen,
  matchFee: events.matchFee,
}

const seasonColumns = {
  id: seasons.id,
  name: seasons.name,
  startDate: seasons.startDate,
  endDate: seasons.endDate,
}

// ---- Seasons ---------------------------------------------------------------

export async function createSeason(
  db: Database,
  ctx: ClubContext,
  input: SeasonFormInput,
): Promise<Season> {
  requireAdmin(ctx)
  const data = buildSeasonCreateInput(input, ctx)
  return withClub(db, ctx, async (tx) => {
    const [row] = await tx
      .insert(seasons)
      .values({
        clubId: ctx.clubId,
        name: data.name,
        startDate: input.startDate.slice(0, 10),
        endDate: input.endDate.slice(0, 10),
        createdBy: ctx.userId,
      })
      .returning(seasonColumns)
    return row!
  })
}

export async function listSeasons(db: Database, ctx: ClubContext): Promise<Season[]> {
  return withClub(db, ctx, (tx) =>
    tx
      .select(seasonColumns)
      .from(seasons)
      .where(eq(seasons.clubId, ctx.clubId))
      .orderBy(desc(seasons.startDate)),
  )
}

export async function getSeason(db: Database, ctx: ClubContext, seasonId: string): Promise<Season> {
  const id = assertId(seasonId, 'Season')
  return withClub(db, ctx, async (tx) => {
    const [row] = await tx
      .select(seasonColumns)
      .from(seasons)
      .where(and(eq(seasons.clubId, ctx.clubId), eq(seasons.id, id)))
    if (!row) throw notFound('Season')
    return row
  })
}

// ---- Events ----------------------------------------------------------------

export async function createEvent(
  db: Database,
  ctx: ClubContext,
  input: EventFormInput & { matchFee?: number | null },
): Promise<EventSummary> {
  requireAdmin(ctx)
  const data = buildEventCreateInput(input, ctx)
  const matchFee = input.matchFee == null ? null : assertVnd(input.matchFee)
  return withClub(db, ctx, async (tx) => {
    if (data.seasonId) {
      const seasonId = assertId(data.seasonId, 'Season')
      const [s] = await tx
        .select({ id: seasons.id })
        .from(seasons)
        .where(and(eq(seasons.clubId, ctx.clubId), eq(seasons.id, seasonId)))
      if (!s) throw notFound('Season')
    }
    const [row] = await tx
      .insert(events)
      .values({
        clubId: ctx.clubId,
        type: data.type,
        title: data.title,
        startsAt: data.date,
        startTime: data.startTime,
        endTime: data.endTime,
        location: data.location,
        seasonId: data.seasonId,
        matchFee: data.type === 'match' ? matchFee : null,
        createdBy: ctx.userId,
      })
      .returning(eventColumns)
    return row!
  })
}

export async function listEvents(
  db: Database,
  ctx: ClubContext,
  opts: { from?: Date; to?: Date; type?: EventType; seasonId?: string; limit?: number } = {},
): Promise<EventSummary[]> {
  return withClub(db, ctx, (tx) =>
    tx
      .select(eventColumns)
      .from(events)
      .where(
        and(
          eq(events.clubId, ctx.clubId),
          opts.from ? gte(events.startsAt, opts.from) : undefined,
          opts.to ? lte(events.startsAt, opts.to) : undefined,
          opts.type ? eq(events.type, opts.type) : undefined,
          opts.seasonId ? eq(events.seasonId, assertId(opts.seasonId, 'Season')) : undefined,
        ),
      )
      .orderBy(asc(events.startsAt))
      .limit(Math.min(opts.limit ?? 200, 500)),
  )
}

export async function getEvent(
  db: Database,
  ctx: ClubContext,
  eventId: string,
): Promise<EventDetail> {
  const id = assertId(eventId, 'Event')
  return withClub(db, ctx, async (tx) => {
    const [event] = await tx
      .select(eventColumns)
      .from(events)
      .where(and(eq(events.clubId, ctx.clubId), eq(events.id, id)))
    if (!event) throw notFound('Event')
    const counts = await tx
      .select({ status: rsvps.status, n: count() })
      .from(rsvps)
      .where(and(eq(rsvps.clubId, ctx.clubId), eq(rsvps.eventId, id)))
      .groupBy(rsvps.status)
    const [mine] = await tx
      .select({ status: rsvps.status })
      .from(rsvps)
      .where(and(eq(rsvps.clubId, ctx.clubId), eq(rsvps.eventId, id), eq(rsvps.userId, ctx.userId)))
    const rsvpCounts: Record<RsvpStatus, number> = { yes: 0, no: 0, maybe: 0 }
    for (const c of counts) rsvpCounts[c.status] = c.n
    return { ...event, rsvpCounts, myRsvp: mine?.status ?? null }
  })
}

/** The acting member answers for themselves. */
export async function setRsvp(
  db: Database,
  ctx: ClubContext,
  eventId: string,
  status: RsvpStatus,
  note?: string | null,
) {
  const id = assertId(eventId, 'Event')
  await withClub(db, ctx, async (tx) => {
    const [event] = await tx
      .select({ rsvpOpen: events.rsvpOpen })
      .from(events)
      .where(and(eq(events.clubId, ctx.clubId), eq(events.id, id)))
    if (!event) throw notFound('Event')
    if (!event.rsvpOpen) throw new DomainError('conflict', 'RSVP is closed for this event')
    await tx
      .insert(rsvps)
      .values({ clubId: ctx.clubId, eventId: id, userId: ctx.userId, status, note: note ?? null })
      .onConflictDoUpdate({
        target: [rsvps.eventId, rsvps.userId],
        set: { status, note: note ?? null, updatedAt: sql`now()` },
      })
  })
}

export async function listRsvps(db: Database, ctx: ClubContext, eventId: string) {
  const id = assertId(eventId, 'Event')
  return withClub(db, ctx, (tx) =>
    tx
      .select({ userId: rsvps.userId, name: users.name, status: rsvps.status, note: rsvps.note })
      .from(rsvps)
      .innerJoin(users, eq(users.id, rsvps.userId))
      .where(and(eq(rsvps.clubId, ctx.clubId), eq(rsvps.eventId, id)))
      .orderBy(asc(users.name)),
  )
}

export async function setRsvpOpen(db: Database, ctx: ClubContext, eventId: string, open: boolean) {
  requireAdmin(ctx)
  const id = assertId(eventId, 'Event')
  await withClub(db, ctx, async (tx) => {
    const r = await tx
      .update(events)
      .set({ rsvpOpen: open })
      .where(and(eq(events.clubId, ctx.clubId), eq(events.id, id)))
      .returning({ id: events.id })
    if (r.length === 0) throw notFound('Event')
  })
}
