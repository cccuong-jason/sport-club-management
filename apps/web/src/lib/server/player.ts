import 'server-only'
import { cache } from 'react'
import {
  DomainError,
  PLAYER_CARD_RULES,
  getEvent,
  getOwnPlayerCard,
  getTeamReputation,
  listClubMatches,
  listEvents,
  listMembers,
  myOpenDues,
  searchOpenMatches,
  venueStatusesById,
  type ClubContext,
  type EventType,
  type PlayerCardRules,
  type RsvpStatus,
} from '@scm/core'
import {
  OpenMatchQuery,
  type MatchPitchType,
  type OwnPlayerCard,
  type VenueStatus,
} from '@scm/contract'
import { getDb } from './db'
import type { Session } from './session'
import { opsConfig } from './staff'

/*
 * Read models for the player screens (ADR 0051): one player's data across every club they
 * are an active member of. Each club is read with its own ClubContext, so every query stays
 * scoped to one club (CLAUDE.md "Never query without clubId").
 */

const DAY_MS = 86_400_000
const VN_OFFSET_MS = 7 * 3_600_000

/** Midnight today in Vietnam, as an instant (events store their date at midnight). */
export function startOfTodayVn(now: Date): Date {
  const local = now.getTime() + VN_OFFSET_MS
  return new Date(local - (local % DAY_MS) - VN_OFFSET_MS)
}

export type PlayerClub = {
  ctx: ClubContext
  clubName: string
  sport: string
}

/** The clubs where the player is an active member, each with its own context. */
export function activeClubs(session: Session): PlayerClub[] {
  return session.memberships
    .filter((m) => m.status === 'active')
    .map((m) => ({
      ctx: { clubId: m.clubId, userId: session.userId, role: m.role },
      clubName: m.clubName,
      sport: m.sport,
    }))
}

export type AgendaItem = {
  key: string
  clubId: string
  clubName: string
  sport: string
  startsAt: Date
  /** Path inside the item's club. */
  href: string
} & (
  | {
      kind: 'event'
      title: string
      eventType: EventType
      startTime: string | null
      location: string | null
      rsvpOpen: boolean
      myRsvp: RsvpStatus | null
    }
  | {
      kind: 'match'
      opponent: string | null
      status: string
      pitchType: MatchPitchType
      venue: string | null
    }
)

const EVENTS_PER_CLUB = 8

/** Upcoming events and club matches of every club, soonest first, within `days`. */
export const loadAgenda = cache(async (session: Session, days = 14): Promise<AgendaItem[]> => {
  const db = await getDb()
  const now = new Date()
  const from = startOfTodayVn(now)
  const to = new Date(now.getTime() + days * DAY_MS)
  const perClub = await Promise.all(
    activeClubs(session).map(async ({ ctx, clubName, sport }) => {
      const base = { clubId: ctx.clubId, clubName, sport }
      const [events, matches] = await Promise.all([
        listEvents(db, ctx, { from, to, limit: EVENTS_PER_CLUB }),
        listClubMatches(db, ctx, 'active', now),
      ])
      // The RSVP state is per event; a handful of events per club.
      const details = await Promise.all(events.map((e) => getEvent(db, ctx, e.id)))
      const items: AgendaItem[] = details.map((e) => ({
        ...base,
        key: `event:${e.id}`,
        kind: 'event',
        href: `/events/${e.id}`,
        startsAt: e.startsAt,
        title: e.title,
        eventType: e.type,
        startTime: e.startTime,
        location: e.location,
        rsvpOpen: e.rsvpOpen,
        myRsvp: e.myRsvp,
      }))
      for (const m of matches) {
        const startsAt = new Date(m.startsAt)
        if (startsAt < now || startsAt > to) continue
        items.push({
          ...base,
          key: `match:${m.id}`,
          kind: 'match',
          href: '/games/mine',
          startsAt,
          opponent: m.viewerSide === 'host' ? m.guestClubName : m.hostClubName,
          status: m.status,
          pitchType: m.pitchType,
          venue: m.venue.name || null,
        })
      }
      return items
    }),
  )
  return perClub.flat().sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
})

export type DueItem = {
  key: string
  clubId: string
  clubName: string
  title: string
  amount: number
  dueDate: string | null
}

/** Unpaid dues and fines of the player, in every club. */
export const loadDues = cache(async (session: Session): Promise<DueItem[]> => {
  const db = await getDb()
  const perClub = await Promise.all(
    activeClubs(session).map(async ({ ctx, clubName }) =>
      (await myOpenDues(db, ctx)).map((d) => ({
        key: d.recordId,
        clubId: ctx.clubId,
        clubName,
        title: d.title,
        amount: d.amount,
        dueDate: d.dueDate ? String(d.dueDate) : null,
      })),
    ),
  )
  return perClub.flat()
})

export type TeamSummary = {
  clubId: string
  clubName: string
  sport: string
  role: 'admin' | 'member'
  activeMembers: number
  /** Confirmed matches with an outcome (team reputation); null when not readable. */
  matches: number | null
  noShowRate: number | null
}

/** Squad numbers per active club. */
export const loadTeams = cache(async (session: Session): Promise<TeamSummary[]> => {
  const db = await getDb()
  const now = new Date()
  return Promise.all(
    activeClubs(session).map(async ({ ctx, clubName, sport }) => {
      const [members, reputation] = await Promise.all([
        listMembers(db, ctx, { statuses: ['active'] }),
        getTeamReputation(db, { userId: session.userId }, ctx.clubId, now).catch((e: unknown) => {
          if (e instanceof DomainError) return null
          throw e
        }),
      ])
      return {
        clubId: ctx.clubId,
        clubName,
        sport,
        role: ctx.role,
        activeMembers: members.length,
        matches: reputation?.reliability.matches ?? null,
        noShowRate: reputation?.reliability.noShowRate ?? null,
      }
    }),
  )
})

/** Player card rules: the live config store value, or the defaults. */
async function playerCardRules(): Promise<PlayerCardRules> {
  try {
    return (await (await opsConfig()).get('player_card')) ?? PLAYER_CARD_RULES
  } catch {
    return PLAYER_CARD_RULES
  }
}

/** The player's own card, or null before they created one. */
export const loadOwnCard = cache(async (session: Session): Promise<OwnPlayerCard | null> => {
  try {
    return await getOwnPlayerCard(
      await getDb(),
      { userId: session.userId },
      await playerCardRules(),
    )
  } catch (e) {
    if (e instanceof DomainError && e.code === 'not_found') return null
    throw e
  }
})

/**
 * Open games other teams posted, soonest first. Personalised for the active club (its own
 * posts and blocked clubs are left out, level fit is computed); anonymous otherwise.
 */
export async function loadOpenGames(
  session: Session,
  opts: { limit: number; pitchType?: MatchPitchType },
) {
  const db = await getDb()
  const page = await searchOpenMatches(
    db,
    session.ctx,
    OpenMatchQuery.parse({ level: 'any', limit: opts.limit, pitchType: opts.pitchType }),
  )
  // Trust status of the venues posts link to (a free-text venue has none).
  const linked = page.items.flatMap((i) => (i.post.venue.venueId ? [i.post.venue.venueId] : []))
  const venues: Record<string, VenueStatus> = {}
  for (const v of await venueStatusesById(db, linked)) venues[v.venueId] = v.status
  return { ...page, venues }
}

export type OpenGames = Awaited<ReturnType<typeof loadOpenGames>>
