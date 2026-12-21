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
  listSports,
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
  type GameFormat,
  type MatchPitchType,
  type OwnPlayerCard,
  type PostState,
  type SportInfo,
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
      /** The match's own sport (the club's sport is `sport`). */
      matchSport: string
      opponent: string | null
      status: string
      postState: PostState
      pitchType: MatchPitchType | null
      venue: string | null
      venueAddress: string | null
      /** The directory venue the post links, for its trust status; null for free text. */
      venueId: string | null
      endsAt: Date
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
      const [events, active, past] = await Promise.all([
        listEvents(db, ctx, { from, to, limit: EVENTS_PER_CLUB }),
        listClubMatches(db, ctx, 'active', now),
        listClubMatches(db, ctx, 'past', now),
      ])
      // A game cancelled before its kick-off still belongs on the agenda, marked cancelled.
      const matches = [
        ...active,
        ...past.filter((m) => m.postState === 'cancelled' && m.startsAt >= now),
      ]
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
          matchSport: m.sport,
          opponent: m.viewerSide === 'host' ? m.guestClubName : m.hostClubName,
          status: m.status,
          postState: m.postState,
          pitchType: m.pitchType,
          venue: m.venue.name || null,
          venueAddress: m.venue.address,
          venueId: m.venue.venueId,
          endsAt: new Date(m.endsAt),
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
  opts: { limit: number; sport?: string; format?: GameFormat },
) {
  const db = await getDb()
  const ctx = session.ctx
  const [page, own] = await Promise.all([
    searchOpenMatches(
      db,
      ctx,
      OpenMatchQuery.parse({
        level: 'any',
        limit: opts.limit,
        sport: opts.sport,
        format: opts.format,
      }),
    ),
    ctx
      ? getTeamReputation(db, { userId: session.userId }, ctx.clubId).catch((e: unknown) => {
          if (e instanceof DomainError) return null
          throw e
        })
      : null,
  ])
  // A provisional level's interval spans almost every band, so it "fits" everything: the card
  // only claims a fit once the viewer's own team has a settled level.
  const settled = own !== null && !own.level.provisional
  const items = settled ? page.items : page.items.map((i) => ({ ...i, levelFit: null }))
  // Trust status of the venues posts link to (a free-text venue has none).
  const linked = page.items.flatMap((i) => (i.post.venue.venueId ? [i.post.venue.venueId] : []))
  const venues: Record<string, VenueStatus> = {}
  for (const v of await venueStatusesById(db, linked)) venues[v.venueId] = v.status
  return { ...page, items, venues }
}

export type OpenGames = Awaited<ReturnType<typeof loadOpenGames>>

/** The sports a game can be for, in display order (core reference data, ADR 0052). */
export const loadSports = cache(async (): Promise<SportInfo[]> => listSports(await getDb()))

/** One directory venue's trust status (the next-match card); null when it has none. */
export async function loadVenueStatus(venueId: string | null): Promise<VenueStatus | null> {
  if (!venueId) return null
  const [v] = await venueStatusesById(await getDb(), [venueId])
  return v?.status ?? null
}
