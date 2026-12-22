import 'server-only'
import {
  DISCOVERY_LIMITS,
  GAME_DISCOVERY_LIMITS,
  GamePinQuery,
  OpenGameQuery,
  OpenMatchPinQuery,
  OpenMatchQuery,
  SportId,
  type OpenMatchItem,
  type PlaceState,
  type VenueStatus,
} from '@scm/contract'
import {
  DomainError,
  getTeamReputation,
  getDiscoveryProfile,
  listSports,
  searchOpenGamePins,
  searchOpenGames,
  searchOpenMatchPins,
  searchOpenMatches,
  venueStatusesById,
} from '@scm/core'
import {
  dayWindow,
  HCMC_CENTRE,
  MAP_ZOOM,
  listFacts,
  mergeList,
  mergePins,
  parseDay,
  roundCoord,
  type LatLng,
  type MapBox,
  type MapListItem,
  type MapPin,
} from '@/lib/games-map'
import type { ViewerLevel } from '@/components/match/data'
import type { Captain } from '@/components/match/MatchCard'
import { getDb } from './db'
import { captainOf, loadMyGames, viewerLevel } from './games'
import type { Session } from './session'

/*
 * Data of the map-first Games page (ADR 0055). The URL is the state: `box`, `sport` and `day`.
 * The page renders pins and the list on the server (the list works without JavaScript and uses
 * the match cards of ADR 0051); the map island changes the URL with a soft navigation when the
 * player searches another area or filter, and the page renders again.
 *
 * Two kinds of open game, one at a time (owner rule, card v4): games individual players join
 * (ADR 0053) for everyone, and match posts between teams (ADR 0052) only for a viewer who runs a
 * team, under `for=team`. Someone who captains no team never sees team posts, whatever the URL
 * says. Their pins share the place keys (lib/games-map.ts merges them).
 */

/** The date strip's length: today and the next 13 days (the discovery window is 14 days). */
export const STRIP_DAYS = DISCOVERY_LIMITS.matchDefaultWindowDays

/** Whose games: the viewer's own (games to join) or their team's (match posts, captains only). */
export type GamesFor = 'me' | 'team'

export type GamesMapFilters = { sport: string | null; day: string | null; for: GamesFor }

export type GamesMapData = {
  box: MapBox
  pins: MapPin[]
  /** Games matching the filters that have no position (free-text venue without a pin). */
  unplaced: number
  items: MapListItem[]
  /** The soonest of the games with no position, listed apart (not filtered by the map). */
  elsewhere: MapListItem[]
  /** More games in the box than the list holds (the soonest page is shown). */
  more: boolean
  /** Trust status of the directory venues the listed posts link to. */
  venues: Record<string, VenueStatus>
  /** The viewer's place in each listed game they are in (their own games stay on the map). */
  myPlaces: Record<string, PlaceState | null>
  /** Games the viewer organises: on the map, without a join action on their cards. */
  hosting: string[]
  /** The viewer's settled level, for the games' level fit; null when it is not settled. */
  level: ViewerLevel | null
  /** The team the viewer runs (they see team posts and take one for it), or null. */
  captain: Captain | null
  asOf: string
}

/**
 * Filters from search params; anything unknown is dropped, never an error. `for=team` holds
 * only for a captain (`isCaptain`); anyone else gets the games to join.
 */
export function parseFilters(
  params: { sport?: string | null; day?: string | null; for?: string | null },
  sports: readonly string[],
  now: Date,
  isCaptain: boolean,
): GamesMapFilters {
  const sport = SportId.safeParse(params.sport)
  return {
    sport: sport.success && sports.includes(sport.data) ? sport.data : null,
    day: parseDay(params.day, now, STRIP_DAYS),
    for: isCaptain && params.for === 'team' ? 'team' : 'me',
  }
}

export async function loadGamesMap(
  session: Session,
  box: MapBox,
  filters: GamesMapFilters,
): Promise<GamesMapData> {
  const db = await getDb()
  const filtered = {
    ...(filters.sport ? { sport: filters.sport } : {}),
    ...(filters.day ? dayWindow(filters.day) : {}),
    level: 'any' as const,
  }
  const common = { ...box, ...filtered }
  const captain = captainOf(session)
  const club = filters.for === 'team' ? captain : null
  const games = club ? null : await loadGames(session, common, filtered)
  const matches = club ? await loadMatches(session, club, common, filtered) : null

  const empty = { items: [], more: false }
  const inBox = mergeList(matches?.list ?? empty, games?.list ?? empty, DISCOVERY_LIMITS.pageMax)
  const apart = mergeList(
    matches?.elsewhere ?? empty,
    games?.elsewhere ?? empty,
    DISCOVERY_LIMITS.pageMax,
  )
  const linked = inBox.items.flatMap((i) => {
    const id = listFacts(i).venue.venueId
    return id ? [id] : []
  })
  const venues: Record<string, VenueStatus> = {}
  for (const v of await venueStatusesById(db, linked)) venues[v.venueId] = v.status
  return {
    box,
    pins: mergePins(matches?.pins.pins ?? [], games?.pins.pins ?? []),
    unplaced: (matches?.pins.unplaced ?? 0) + (games?.pins.unplaced ?? 0),
    items: inBox.items,
    elsewhere: apart.items,
    more: inBox.more,
    venues,
    myPlaces: games?.myPlaces ?? {},
    hosting: games?.hosting ?? [],
    level: games?.level ?? null,
    captain: captain && { clubId: captain.clubId, name: captain.name },
    asOf: (matches?.pins ?? games!.pins).asOf,
  }
}

type Window = Record<string, unknown>

/** Games individual players join, read anonymously (ADR 0053), with the viewer's own places. */
async function loadGames(session: Session, common: Window, filtered: Window) {
  const db = await getDb()
  const [pins, list, elsewhere, mine, level] = await Promise.all([
    searchOpenGamePins(
      db,
      GamePinQuery.parse({ ...common, limit: GAME_DISCOVERY_LIMITS.pinPageMax }),
    ),
    searchOpenGames(db, OpenGameQuery.parse({ ...common, limit: DISCOVERY_LIMITS.pageMax })),
    // Games with no position (a free-text pitch): no map shows them, the list still does.
    searchOpenGames(
      db,
      OpenGameQuery.parse({ ...filtered, placement: 'unplaced', limit: DISCOVERY_LIMITS.pageMax }),
    ),
    loadMyGames(session),
    viewerLevel(session),
  ])
  // A game the viewer holds a place in stays in its place, showing that (owner decision, #55).
  const myPlaces: Record<string, PlaceState | null> = {}
  for (const i of mine) myPlaces[i.game.id] = i.myPlace?.state ?? null
  const hosting = mine.filter((i) => i.role === 'organiser').map((i) => i.game.id)
  return { pins, list, elsewhere, myPlaces, hosting, level }
}

/** Match posts the captain's team could take, read for that team (ADR 0052). */
async function loadMatches(
  session: Session,
  captain: NonNullable<ReturnType<typeof captainOf>>,
  common: Window,
  filtered: Window,
) {
  const db = await getDb()
  const ctx = captain.ctx
  const [pins, list, elsewhere, own] = await Promise.all([
    searchOpenMatchPins(
      db,
      ctx,
      OpenMatchPinQuery.parse({ ...common, limit: DISCOVERY_LIMITS.pinPageMax }),
    ),
    searchOpenMatches(
      db,
      ctx,
      OpenMatchQuery.parse({ ...common, limit: DISCOVERY_LIMITS.pageMax }),
    ),
    searchOpenMatches(
      db,
      ctx,
      OpenMatchQuery.parse({ ...filtered, placement: 'unplaced', limit: DISCOVERY_LIMITS.pageMax }),
    ),
    getTeamReputation(db, { userId: session.userId }, captain.clubId).catch((e: unknown) => {
      if (e instanceof DomainError) return null
      throw e
    }),
  ])
  // A provisional level spans almost every band, so neither a card nor a pin claims a fit
  // until the team has a settled level.
  const settled = own !== null && !own.level.provisional
  const strip = (items: OpenMatchItem[]) =>
    settled ? items : items.map((i) => ({ ...i, levelFit: null }))
  return {
    pins: settled ? pins : { ...pins, pins: pins.pins.map((p) => ({ ...p, fitsLevel: null })) },
    list: { items: strip(list.items), more: list.nextCursor !== null },
    elsewhere: { items: strip(elsewhere.items), more: elsewhere.nextCursor !== null },
  }
}

/** `box=minLat,minLng,maxLat,maxLng` from the URL, if it is a box the API accepts. */
export function parseBoxParam(raw: string | null | undefined): MapBox | null {
  const parts = (raw ?? '').split(',').map(Number)
  if (parts.length !== 4 || !parts.every(Number.isFinite)) return null
  const [minLat, minLng, maxLat, maxLng] = parts as [number, number, number, number]
  const max = DISCOVERY_LIMITS.matchMaxBoxDeg
  if (minLat >= maxLat || minLng >= maxLng || maxLat - minLat > max || maxLng - minLng > max) {
    return null
  }
  if (minLat < -90 || maxLat > 90 || minLng < -180 || maxLng > 180) return null
  return { minLat, minLng, maxLat, maxLng }
}

/** The first box around a centre: about a district (the map then fits it). */
export const INITIAL_HALF_DEG = 0.045

export type InitialMapView = { centre: LatLng; zoom: number; origin: 'club' | 'default' }

/**
 * Where the map opens: the active club's home area when it has a discovery profile (rounded to
 * about 1 km: the map needs the area, not the pitch), else central Ho Chi Minh City. The
 * player's own position is never used here: it stays in the browser (ADR 0055).
 */
export async function initialMapView(session: Session): Promise<InitialMapView> {
  if (session.ctx) {
    try {
      const profile = await getDiscoveryProfile(await getDb(), session.ctx)
      return {
        centre: { lat: roundCoord(profile.home.lat, 2), lng: roundCoord(profile.home.lng, 2) },
        zoom: MAP_ZOOM.area,
        origin: 'club',
      }
    } catch (e) {
      if (!(e instanceof DomainError)) throw e
    }
  }
  return { centre: HCMC_CENTRE, zoom: 12, origin: 'default' }
}

export async function loadSportIds(): Promise<string[]> {
  return (await listSports(await getDb())).map((s) => s.id)
}
