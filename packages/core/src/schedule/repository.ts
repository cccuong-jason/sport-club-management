import {
  ScheduleQuery,
  type ScheduleItem,
  type ScheduleQuery as ScheduleQueryInput,
  type ScheduleResponse,
} from '@scm/contract'
import { and, eq, gte, inArray, isNotNull, lt, or, sql } from 'drizzle-orm'
import type { Database } from '../db/client'
import { gamePlaces, games } from '../db/games-schema'
import { matchParticipants, matchPosts } from '../db/schema-matches'
import { DomainError, type ClubContext, type UserContext } from '../domain/context'
import { withGameUser } from '../games/repository/tx'
import { withMatchClub } from '../matches/repository/tx'
import { resolveClubContext } from '../repositories/clubs'
import { placeDistricts } from '../venue-truth/repository/districts'
import { gameScheduleStatus, matchScheduleStatus, scheduleRange } from './domain'

/*
 * The viewer's own schedule (ADR 0057). Club matches are read one club at a time in that
 * club's context, for the clubs the viewer is an active member of; games as the viewer. Read
 * only: due timeouts are shown, not applied.
 */

type Range = { from: Date; to: Date }

const point = (lat: number | null, lng: number | null) =>
  lat !== null && lng !== null ? { lat, lng } : null

async function clubItems(
  db: Database,
  ctx: ClubContext,
  range: Range,
  now: Date,
): Promise<ScheduleItem[]> {
  return withMatchClub(db, ctx, async (tx) => {
    const rows = await tx
      .select()
      .from(matchPosts)
      .where(
        and(
          or(eq(matchPosts.clubId, ctx.clubId), eq(matchPosts.guestClubId, ctx.clubId)),
          isNotNull(matchPosts.guestClubId),
          gte(matchPosts.startsAt, range.from),
          lt(matchPosts.startsAt, range.to),
        ),
      )
    if (rows.length === 0) return []
    const parties = await tx
      .select({
        matchId: matchParticipants.matchId,
        side: matchParticipants.side,
        clubName: matchParticipants.clubName,
      })
      .from(matchParticipants)
      .where(
        inArray(
          matchParticipants.matchId,
          rows.map((r) => r.id),
        ),
      )
    const guests = new Map(
      parties.filter((p) => p.side === 'guest').map((p) => [p.matchId, p.clubName]),
    )
    const districts = await placeDistricts(
      tx,
      rows.map((r) => ({ venueId: r.venueId, address: r.venueAddress })),
    )
    return rows.flatMap((r, i): ScheduleItem[] => {
      const status = matchScheduleStatus(r, now)
      if (!status) return []
      const host = r.clubId === ctx.clubId
      const guestName = guests.get(r.id) ?? ''
      return [
        {
          kind: 'match',
          id: r.id,
          status,
          sport: r.sport,
          format: r.format,
          pitchType: r.pitchType,
          startsAt: r.startsAt.toISOString(),
          endsAt: r.endsAt.toISOString(),
          venue: {
            venueId: r.venueId,
            name: r.venueName,
            address: r.venueAddress,
            district: districts[i] ?? null,
            location: point(r.venueLat, r.venueLng),
          },
          clubId: ctx.clubId,
          clubName: host ? r.hostClubName : guestName,
          side: host ? 'host' : 'guest',
          opponentName: host ? guestName : r.hostClubName,
        },
      ]
    })
  })
}

async function gameItems(
  db: Database,
  user: UserContext,
  range: Range,
  now: Date,
): Promise<ScheduleItem[]> {
  return withGameUser(db, { userId: user.userId }, async (tx) => {
    const rows = await tx
      .select()
      .from(games)
      .where(
        and(
          or(
            eq(games.organiserId, user.userId),
            sql`${user.userId}::uuid = any(${games.memberIds})`,
          ),
          gte(games.startsAt, range.from),
          lt(games.startsAt, range.to),
        ),
      )
    if (rows.length === 0) return []
    // At most one place per game is live or a no-show: earlier ones ended as left or removed.
    const places = await tx
      .select({ gameId: gamePlaces.gameId, state: gamePlaces.state })
      .from(gamePlaces)
      .where(
        and(
          eq(gamePlaces.userId, user.userId),
          inArray(
            gamePlaces.gameId,
            rows.map((g) => g.id),
          ),
          inArray(gamePlaces.state, ['requested', 'confirmed', 'waitlisted', 'offered', 'no_show']),
        ),
      )
    const stateOf = new Map(places.map((p) => [p.gameId, p.state]))
    const districts = await placeDistricts(
      tx,
      rows.map((g) => ({ venueId: g.venueId, address: g.venueAddress })),
    )
    return rows.flatMap((g, i): ScheduleItem[] => {
      const organiser = g.organiserId === user.userId
      const status = gameScheduleStatus(
        { status: g.status, startsAt: g.startsAt, organiser, place: stateOf.get(g.id) ?? null },
        now,
      )
      if (!status) return []
      return [
        {
          kind: 'game',
          id: g.id,
          status,
          sport: g.sport,
          format: g.format,
          startsAt: g.startsAt.toISOString(),
          endsAt: g.endsAt.toISOString(),
          venue: {
            venueId: g.venueId,
            name: g.venueName,
            address: g.venueAddress,
            district: districts[i] ?? null,
            location: point(g.venueLat, g.venueLng),
          },
          role: organiser ? 'organiser' : 'player',
          organiserName: g.organiserName,
        },
      ]
    })
  })
}

/** Everything of the viewer's that starts in the range (default: the next 7 days), soonest first. */
export async function getMySchedule(
  db: Database,
  user: UserContext,
  raw: ScheduleQueryInput = {},
  now: Date = new Date(),
): Promise<ScheduleResponse> {
  const q = ScheduleQuery.safeParse(raw)
  if (!q.success) throw new DomainError('validation_failed', 'Invalid schedule range')
  const range = scheduleRange(q.data, now)
  const { memberships } = await resolveClubContext(db, user)
  const byKey = new Map<string, ScheduleItem>()
  for (const m of memberships) {
    if (m.status !== 'active') continue
    const ctx = { clubId: m.clubId, userId: user.userId, role: m.role }
    for (const item of await clubItems(db, ctx, range, now)) {
      // A viewer in both clubs sees the match once, from the club they joined first.
      if (!byKey.has(item.id)) byKey.set(item.id, item)
    }
  }
  for (const item of await gameItems(db, user, range, now)) byKey.set(item.id, item)
  const items = [...byKey.values()].sort(
    (a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt) || (a.id < b.id ? -1 : 1),
  )
  return { from: range.from.toISOString(), to: range.to.toISOString(), items }
}
