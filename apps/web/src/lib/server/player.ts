import 'server-only'
import { cache } from 'react'
import {
  DomainError,
  PLAYER_CARD_RULES,
  getClubMatch,
  getEvent,
  getLatestClubResult,
  getMySchedule,
  getOwnPlayerCard,
  getTeamReputation,
  listClubMatches,
  listEvents,
  listMembers,
  listSports,
  venueStatusesById,
  type ClubContext,
  type EventType,
  type MatchViewDto,
  type PlayerCardRules,
  type RsvpStatus,
} from '@scm/core'
import type {
  GamePlayerFormat,
  MatchPitchType,
  MyGameItem,
  OwnPlayerCard,
  PlaceState,
  PostState,
  SportInfo,
  VenueStatus,
} from '@scm/contract'
import { latestResult } from '@/lib/last-match'
import type { Attendance } from '@/components/match/AnswerPanel'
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
  /** Null for a club's event, which has no end. */
  endsAt: Date | null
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
      venueDistrict: string | null
      venueLocation: { lat: number; lng: number } | null
      /** The viewer's answer and how many of each side are going (ADR 0056); null unless confirmed. */
      attendance: Attendance | null
      /** The viewer can still answer and has not. */
      needsAttendance: boolean
      organiserNote: string | null
    }
  | {
      /** A game of individual players the viewer joined or organises (ADR 0053). */
      kind: 'game'
      format: GamePlayerFormat
      hostName: string
      note: string | null
      /** The viewer's place; null when they organise without playing. */
      place: PlaceState | null
      /** Until when a place is held for the viewer. */
      offerUntil: Date | null
      /** VND the viewer has not paid yet for a place they hold (a game's price never changes); 0 when nothing is owed. */
      owed: number
      cancelled: boolean
      capacity: number
      taken: number
      venue: string | null
      venueAddress: string | null
      venueId: string | null
      venueDistrict: string | null
      venueLocation: { lat: number; lng: number } | null
    }
)

const EVENTS_PER_CLUB = 8

type Club = { clubId: string; clubName: string; sport: string }

function matchItem(club: Club, m: MatchViewDto): AgendaItem {
  const side = m.attendance?.[m.viewerSide]
  return {
    ...club,
    key: `match:${m.id}`,
    kind: 'match',
    href: '/games/mine',
    startsAt: m.startsAt,
    endsAt: m.endsAt,
    matchSport: m.sport,
    opponent: m.viewerSide === 'host' ? m.guestClubName : m.hostClubName,
    status: m.status,
    postState: m.postState,
    pitchType: m.pitchType,
    venue: m.venue.name || null,
    venueAddress: m.venue.address,
    venueId: m.venue.venueId,
    venueDistrict: m.venue.district,
    venueLocation: m.venue.location,
    attendance:
      m.attendance && side
        ? {
            clubId: club.clubId,
            matchId: m.id,
            mine: m.attendance.viewer.state,
            going: side.going,
            open: m.attendance.open,
          }
        : null,
    needsAttendance: m.viewerTodo.needsAttendance,
    organiserNote: m.organiserNote?.text ?? null,
  }
}

function gameItem({ game, myPlace }: MyGameItem): AgendaItem {
  return {
    key: `game:${game.id}`,
    clubId: null,
    clubName: null,
    sport: game.sport,
    href: `/games/${game.id}`,
    startsAt: new Date(game.startsAt),
    endsAt: new Date(game.endsAt),
    kind: 'game',
    format: game.format,
    hostName: game.club?.name ?? game.organiserName,
    note: game.note?.trim() || null,
    place: myPlace?.state ?? null,
    offerUntil: myPlace?.offerExpiresAt ? new Date(myPlace.offerExpiresAt) : null,
    owed: myPlace?.state === 'confirmed' && myPlace.paid === false ? game.pricePerPerson : 0,
    cancelled: game.status === 'cancelled',
    capacity: game.capacity,
    taken: game.taken,
    venue: game.venue.name.trim() || null,
    venueAddress: game.venue.address,
    venueId: game.venue.venueId,
    venueDistrict: game.venue.district,
    venueLocation: game.venue.location,
  }
}

async function eventItems(
  club: PlayerClub,
  from: Date,
  to: Date,
  limit = EVENTS_PER_CLUB,
): Promise<AgendaItem[]> {
  const db = await getDb()
  const events = await listEvents(db, club.ctx, { from, to, limit })
  // The RSVP state is per event; a handful of events per club.
  const details = await Promise.all(events.map((e) => getEvent(db, club.ctx, e.id)))
  return details.map((e) => ({
    clubId: club.ctx.clubId,
    clubName: club.clubName,
    sport: club.sport,
    key: `event:${e.id}`,
    kind: 'event',
    href: `/events/${e.id}`,
    startsAt: e.startsAt,
    endsAt: null,
    title: e.title,
    eventType: e.type,
    startTime: e.startTime,
    location: e.location,
    rsvpOpen: e.rsvpOpen,
    myRsvp: e.myRsvp,
  }))
}

const byStart = (a: AgendaItem, b: AgendaItem) => a.startsAt.getTime() - b.startsAt.getTime()

/** A club plays or trains at most once or twice a day. */
const EVENTS_PER_MONTH = 60

/** Every match of the viewer's clubs, over ones too; read once however many ranges a page asks for. */
const loadAllMatches = cache(async (session: Session): Promise<AgendaItem[]> => {
  const db = await getDb()
  const now = new Date()
  const perClub = await Promise.all(
    activeClubs(session).map(async (c) => {
      const club = { clubId: c.ctx.clubId, clubName: c.clubName, sport: c.sport }
      const lists = await Promise.all([
        listClubMatches(db, c.ctx, 'active', now),
        listClubMatches(db, c.ctx, 'past', now),
      ])
      return lists.flat().map((m) => matchItem(club, m))
    }),
  )
  return perClub.flat()
})

/**
 * The schedule between two instants, soonest first: events and matches of every club of the viewer and
 * their own games, what is over too. Unlike `loadHomeAgenda` it also holds a club's posts that wait
 * for an opponent; one that nobody took is left out once its time has passed.
 */
export async function loadAgendaBetween(
  session: Session,
  from: Date,
  to: Date,
): Promise<AgendaItem[]> {
  const now = new Date()
  const [events, matches, games] = await Promise.all([
    Promise.all(activeClubs(session).map((c) => eventItems(c, from, to, EVENTS_PER_MONTH))),
    loadAllMatches(session),
    loadMyGames(session, 'all'),
  ])
  const within = (i: AgendaItem) => i.startsAt >= from && i.startsAt <= to
  return [
    ...events.flat(),
    ...matches.filter((i) => within(i) && !(i.startsAt < now && i.kind === 'match' && !i.opponent)),
    ...games.map(gameItem).filter(within),
  ].sort(byStart)
}

/**
 * Home: the viewer's own schedule (ADR 0057) from now for `days` days, at most 31, with the
 * events of their clubs. The schedule says what is on; each match is then read once for its
 * attendance and note, and the games for their places.
 */
export const loadHomeAgenda = cache(async (session: Session, days: number) => {
  const db = await getDb()
  const now = new Date()
  const to = new Date(now.getTime() + days * DAY_MS)
  const clubs = activeClubs(session)
  const [{ items }, mine, events] = await Promise.all([
    getMySchedule(
      db,
      { userId: session.userId },
      { from: now.toISOString(), to: to.toISOString() },
      now,
    ),
    loadMyGames(session),
    Promise.all(clubs.map((c) => eventItems(c, startOfTodayVn(now), to))),
  ])
  const games = new Map(mine.map((g) => [g.game.id, g]))
  const own = await Promise.all(
    items.map(async (i): Promise<AgendaItem[]> => {
      if (i.kind === 'game') {
        const g = games.get(i.id)
        return g ? [gameItem(g)] : []
      }
      const c = clubs.find((x) => x.ctx.clubId === i.clubId)
      if (!c) return []
      const club = { clubId: i.clubId, clubName: i.clubName, sport: c.sport }
      return [matchItem(club, await getClubMatch(db, c.ctx, i.id, now))]
    }),
  )
  return [...own.flat(), ...events.flat()].sort(byStart)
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
export async function playerCardRules(): Promise<PlayerCardRules> {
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

/** The latest confirmed result of the player's clubs. */
export const loadLastMatch = cache(async (session: Session) => {
  const db = await getDb()
  const results = await Promise.all(
    activeClubs(session).map(async ({ ctx }) => {
      const r = await getLatestClubResult(db, ctx)
      return r && { ...r, ctx }
    }),
  )
  return latestResult(results)
})

/** The sports a game can be for, in display order (core reference data, ADR 0052). */
export const loadSports = cache(async (): Promise<SportInfo[]> => listSports(await getDb()))

/** One directory venue's trust status (the next-match card); null when it has none. */
export async function loadVenueStatus(venueId: string | null): Promise<VenueStatus | null> {
  if (!venueId) return null
  const [v] = await venueStatusesById(await getDb(), [venueId])
  return v?.status ?? null
}
