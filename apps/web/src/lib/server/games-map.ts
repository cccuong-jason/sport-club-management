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
import { getDb } from './db'
import type { Session } from './session'

/*
 * Data of the map-first Games page (ADR 0055). The URL is the state: `box`, `sport` and `day`.
 * The page renders pins and the list on the server (the list works without JavaScript and uses
 * the match cards of ADR 0051); the map island changes the URL with a soft navigation when the
 * player searches another area or filter, and the page renders again.
 *
 * Both kinds of open game are on it: team matches (ADR 0052) and games individual players
 * join (ADR 0053). Their pins share the place keys, so a place with both is one pin.
 */

/** The date strip's length: today and the next 13 days (the discovery window is 14 days). */
export const STRIP_DAYS = DISCOVERY_LIMITS.matchDefaultWindowDays

export type GamesMapFilters = { sport: string | null; day: string | null }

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
  asOf: string
}

/** Filters from search params; anything unknown is dropped, never an error. */
export function parseFilters(
  params: { sport?: string | null; day?: string | null },
  sports: readonly string[],
  now: Date,
): GamesMapFilters {
  const sport = SportId.safeParse(params.sport)
  return {
    sport: sport.success && sports.includes(sport.data) ? sport.data : null,
    day: parseDay(params.day, now, STRIP_DAYS),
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
  // The pins are all the places in the box (one page holds the API's maximum); the list is
  // the soonest page. Games are public and read anonymously (ADR 0053).
  const ctx = session.ctx
  const [pins, list, elsewhere, gamePins, gameList, gamesElsewhere, own] = await Promise.all([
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
    // Games with no position (a free-text pitch): no map shows them, the list still does.
    searchOpenMatches(
      db,
      ctx,
      OpenMatchQuery.parse({
        ...filtered,
        placement: 'unplaced',
        limit: DISCOVERY_LIMITS.pageMax,
      }),
    ),
    searchOpenGamePins(
      db,
      GamePinQuery.parse({ ...common, limit: GAME_DISCOVERY_LIMITS.pinPageMax }),
    ),
    searchOpenGames(db, OpenGameQuery.parse({ ...common, limit: DISCOVERY_LIMITS.pageMax })),
    searchOpenGames(
      db,
      OpenGameQuery.parse({ ...filtered, placement: 'unplaced', limit: DISCOVERY_LIMITS.pageMax }),
    ),
    ctx
      ? getTeamReputation(db, { userId: session.userId }, ctx.clubId).catch((e: unknown) => {
          if (e instanceof DomainError) return null
          throw e
        })
      : null,
  ])
  // As on the old list (loadOpenGames): a provisional level spans almost every band, so
  // neither a card nor a pin claims a fit until the viewer's team has a settled level.
  const settled = own !== null && !own.level.provisional
  const strip = (items: OpenMatchItem[]) =>
    settled ? items : items.map((i) => ({ ...i, levelFit: null }))
  const inBox = mergeList(
    { items: strip(list.items), more: list.nextCursor !== null },
    gameList,
    DISCOVERY_LIMITS.pageMax,
  )
  const apart = mergeList(
    { items: strip(elsewhere.items), more: elsewhere.nextCursor !== null },
    gamesElsewhere,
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
    pins: mergePins(
      settled ? pins.pins : pins.pins.map((p) => ({ ...p, fitsLevel: null })),
      gamePins.pins,
    ),
    unplaced: pins.unplaced + gamePins.unplaced,
    items: inBox.items,
    elsewhere: apart.items,
    more: inBox.more,
    venues,
    asOf: pins.asOf,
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
