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
  venueStatusesById,
  type ClubContext,
  type EventType,
  type PlayerCardRules,
  type RsvpStatus,
} from '@scm/core'
import type {
  GamePlayerFormat,
  MatchPitchType,
  OwnPlayerCard,
  PlaceState,
  PostState,
  SportInfo,
  VenueStatus,
} from '@scm/contract'
import { getDb } from './db'
import { loadMyGames } from './games'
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
  /** Null for a game that belongs to a person, not a club. */
  clubId: string | null
  clubName: string | null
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
      venueLocation: { lat: number; lng: number } | null
    }
  | {
      /** A game of individual players the viewer joined or organises (ADR 0053). */
      kind: 'game'
      format: GamePlayerFormat
      hostName: string
      note: string | null
      /** The viewer's place; null when they organise without playing. */
      place: PlaceState | null
      cancelled: boolean
      capacity: number
      taken: number
      venue: string | null
      venueAddress: string | null
      venueId: string | null
      venueLocation: { lat: number; lng: number } | null
    }
)

export const isCancelled = (i: AgendaItem) =>
  i.kind === 'match' ? i.postState === 'cancelled' : i.kind === 'game' && i.cancelled

const EVENTS_PER_CLUB = 8

/** Upcoming events and matches of every club and the player's own games, soonest first. */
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
          venueLocation: m.venue.location,
        })
      }
      return items
    }),
  )
  const games = (await loadMyGames(session)).flatMap(({ game, myPlace }): AgendaItem[] => {
    const startsAt = new Date(game.startsAt)
    if (startsAt < now || startsAt > to) return []
    return [
      {
        key: `game:${game.id}`,
        clubId: null,
        clubName: null,
        sport: game.sport,
        href: '/games/mine',
        startsAt,
        kind: 'game',
        format: game.format,
        hostName: game.club?.name ?? game.organiserName,
        note: game.note?.trim() || null,
        place: myPlace?.state ?? null,
        cancelled: game.status === 'cancelled',
        capacity: game.capacity,
        taken: game.taken,
        venue: game.venue.name.trim() || null,
        venueAddress: game.venue.address,
        venueId: game.venue.venueId,
        venueLocation: game.venue.location,
      },
    ]
  })
  return [...perClub.flat(), ...games].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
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

/** The sports a game can be for, in display order (core reference data, ADR 0052). */
export const loadSports = cache(async (): Promise<SportInfo[]> => listSports(await getDb()))

/** One directory venue's trust status (the next-match card); null when it has none. */
export async function loadVenueStatus(venueId: string | null): Promise<VenueStatus | null> {
  if (!venueId) return null
  const [v] = await venueStatusesById(await getDb(), [venueId])
  return v?.status ?? null
}
