import 'server-only'
import {
  DISCOVERY_LIMITS,
  GAME_DISCOVERY_LIMITS,
  GamePinQuery,
  OpenGameQuery,
  OpenMatchPinQuery,
  OpenMatchQuery,
  SportId,
  type GamePlacePin,
  type GamePublic,
  type OpenGameItem,
  type OpenMatchItem,
  type PlaceState,
  type VenueStatus,
} from '@scm/contract'
import {
  DomainError,
  getTeamReputation,
  getDiscoveryProfile,
  listSports,
  pointsInArea,
  searchOpenGamePins,
  searchOpenGames,
  searchOpenMatchPins,
  searchOpenMatches,
  venueStatusesById,
} from '@scm/core'
import {
  dayWindow,
  HCMC_CENTRE,
  inBox,
  MAP_ZOOM,
  listFacts,
  mergeList,
  mergePins,
  parseDay,
  pinKeyOf,
  roundCoord,
  type LatLng,
  type MapBox,
  type MapListItem,
  type MapPin,
} from '@/lib/games-map'
import { bandsOf, parseLevel, type LevelId } from '@/lib/finder'
import { PICK_DAYS } from '@/lib/finder-days'
import type { ViewerLevel } from '@/components/match/data'
import type { Captain } from '@/components/match/MatchCard'
import { getDb } from './db'
import { captainOf, loadMyGames, viewerLevel } from './games'
import { HELD } from './games-feed'
import type { Session } from './session'

/*
 * Data of the map-first Games page (ADR 0055). The URL is the state: `box`, `sport` and `day`.
 * The page renders pins and the list on the server (the list works without JavaScript and uses
 * the match cards of ADR 0051); the map island changes the URL with a soft navigation when the
 * player searches another area or filter, and the page renders again.
 *
 * Two kinds of open game (owner rules, card v4 and 23 Dec 2026): games individual players join
 * (ADR 0053) for everyone, and match posts between teams (ADR 0052) only for a viewer who runs a
 * team. A captain sees both by default and narrows with `for=me` (per person) or `for=team`;
 * someone who captains no team sees games only, whatever the URL says, and gets no switch. Both
 * kinds share the place keys, so a place with both is one pin (lib/games-map.ts merges them).
 *
 * A game the viewer holds a place in stays on the map until kick-off, even once the organiser
 * locks it (owner, 23 Dec 2026; the same rule as #55's Games feed).
 */

/**
 * The date strip's length: today and the next 13 days, which "all days" shows too. A link from the
 * landing may name a later one (`PICK_DAYS`): that day is shown by itself.
 */
export const STRIP_DAYS = DISCOVERY_LIMITS.matchDefaultWindowDays

/**
 * A captain's view: both kinds (the default), games per person, or their team's match posts.
 * null for a viewer who runs no team: games per person, and no switch.
 */
export type GamesFor = 'all' | 'me' | 'team'

export type GamesMapFilters = {
  sport: string | null
  day: string | null
  for: GamesFor | null
  /** The level the landing asked for (ADR 0063): games individual players join only. */
  level?: LevelId | null
}

/** The bands of the asked level, for core's open-game reads. */
const bandsFilter = (level: LevelId | null | undefined) => {
  if (!level) return {}
  const [bandMin, bandMax] = bandsOf(level)
  return { bandMin, bandMax }
}

/** Which games: those in a box of the map, or inside an area's real outline (ADR 0067). */
export type Where = { box: MapBox; area?: undefined } | { area: string; box?: undefined }

const whereQuery = (w: Where) => (w.area === undefined ? w.box : { area: w.area })

/** The games of a list that stand there; the open searches ask the same of the database. */
async function gamesThere(where: Where, games: readonly GamePublic[]): Promise<GamePublic[]> {
  const placed = games.flatMap((g) => (g.venue.location ? [{ g, at: g.venue.location }] : []))
  if (where.area === undefined)
    return placed.filter(({ at }) => inBox(where.box, at)).map(({ g }) => g)
  if (placed.length === 0) return []
  const inside = await pointsInArea(
    await getDb(),
    where.area,
    placed.map(({ at }) => at),
  )
  return placed.filter((_, i) => inside[i]).map(({ g }) => g)
}

/** A place and its games per sport. */
export type PlaceTally = { at: LatLng; sports: { sport: string; count: number }[] }

export type GamesMapData = {
  pins: MapPin[]
  /** Games per sport at each place whatever the sport filter, for the filter row's counts. */
  tally: PlaceTally[]
  /** A pin read hit its limit: the counts are "at least". */
  capped: boolean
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
 * Filters from search params; anything unknown is dropped, never an error. `for` holds only for
 * a captain (`isCaptain`), who sees both kinds without it; anyone else gets the games to join.
 */
export function parseFilters(
  params: {
    sport?: string | null
    day?: string | null
    for?: string | null
    level?: string | null
  },
  sports: readonly string[],
  now: Date,
  isCaptain: boolean,
): GamesMapFilters {
  const sport = SportId.safeParse(params.sport)
  return {
    sport: sport.success && sports.includes(sport.data) ? sport.data : null,
    day: parseDay(params.day, now, PICK_DAYS),
    for: !isCaptain ? null : params.for === 'team' ? 'team' : params.for === 'me' ? 'me' : 'all',
    level: parseLevel(params.level ?? undefined),
  }
}

export async function loadGamesMap(
  session: Session,
  where: Where,
  filters: GamesMapFilters,
): Promise<GamesMapData> {
  const db = await getDb()
  const filtered = {
    ...(filters.sport ? { sport: filters.sport } : {}),
    ...(filters.day ? dayWindow(filters.day) : {}),
    level: 'any' as const,
  }
  const common = { ...whereQuery(where), ...filtered }
  const captain = captainOf(session)
  const club = teamOf(filters, captain)
  const [games, matches, tally] = await Promise.all([
    filters.for === 'team' ? null : loadGames(session, where, filters, common, filtered),
    club ? loadMatches(session, club, common, filtered) : null,
    filters.sport ? loadTally(session, where, { ...filters, sport: null }, club) : null,
  ])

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
  // A held game's own pin has no trust status yet: the list's lookup has it.
  const pins = mergePins(matches?.pins.pins ?? [], games?.pins.pins ?? []).map((p) =>
    p.venueId && !p.venueStatus && venues[p.venueId]
      ? { ...p, venueStatus: venues[p.venueId]! }
      : p,
  )
  return {
    pins,
    tally: tally?.places ?? pins.map((p) => ({ at: p.location, sports: p.sports })),
    capped:
      (tally?.capped ?? false) ||
      isCapped(games?.pins.pins.length ?? 0, matches?.pins.pins.length ?? 0),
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

/** The team whose match posts show under these filters. */
const teamOf = (filters: GamesMapFilters, captain: ReturnType<typeof captainOf>) =>
  filters.for === 'team' || filters.for === 'all' ? captain : null

/** Places with games in an area, for a page or picker that counts them. */
export const loadPlaces = (session: Session, where: Where, filters: GamesMapFilters) =>
  loadTally(session, where, filters, teamOf(filters, captainOf(session)))

/** Whether a pin read stopped at its limit (core cuts there without a flag). */
const isCapped = (games: number, matches: number) =>
  games >= GAME_DISCOVERY_LIMITS.pinPageMax || matches >= DISCOVERY_LIMITS.pinPageMax

/**
 * Games per sport at each place: what the filter row counts (the pins again without the sport
 * filter, only while one is set), and the areas with games.
 */
async function loadTally(
  session: Session,
  where: Where,
  filters: GamesMapFilters,
  club: ReturnType<typeof captainOf>,
): Promise<{ places: PlaceTally[]; capped: boolean }> {
  const db = await getDb()
  const window = {
    ...whereQuery(where),
    ...(filters.sport ? { sport: filters.sport } : {}),
    ...(filters.day ? dayWindow(filters.day) : {}),
    level: 'any' as const,
  }
  const [games, matches, mine] = await Promise.all([
    filters.for === 'team'
      ? null
      : searchOpenGamePins(
          db,
          GamePinQuery.parse({
            ...window,
            ...bandsFilter(filters.level),
            limit: GAME_DISCOVERY_LIMITS.pinPageMax,
          }),
        ),
    club
      ? searchOpenMatchPins(
          db,
          club.ctx,
          OpenMatchPinQuery.parse({ ...window, limit: DISCOVERY_LIMITS.pinPageMax }),
        )
      : null,
    filters.for === 'team' ? [] : loadMyGames(session),
  ])
  // Held games the open search no longer lists (locked) count too, as they do on the map.
  const held = await gamesThere(
    where,
    heldGames(mine, filters, Date.now()).filter((g) => g.slotState === 'locked'),
  )
  const pins = mergePins(matches?.pins ?? [], withHeld(games?.pins ?? [], held))
  return {
    places: pins.map((p) => ({ at: p.location, sports: p.sports })),
    capped: isCapped(games?.pins.length ?? 0, matches?.pins.length ?? 0),
  }
}

/**
 * The next page of the list, from a kick-off on (that minute included, so nothing at it is
 * skipped; the caller drops what it already has). `more`: the box holds later ones still.
 */
export async function loadMoreItems(
  session: Session,
  where: Where,
  filters: GamesMapFilters,
  from: Date,
): Promise<
  Pick<GamesMapData, 'items' | 'more' | 'venues' | 'myPlaces' | 'hosting' | 'level' | 'captain'>
> {
  const db = await getDb()
  const day = filters.day ? dayWindow(filters.day) : null
  const last = Date.now() + STRIP_DAYS * 86_400_000
  const window = {
    ...whereQuery(where),
    ...(filters.sport ? { sport: filters.sport } : {}),
    from: from.toISOString(),
    to: new Date(day ? Date.parse(day.to) : last).toISOString(),
    level: 'any' as const,
    limit: DISCOVERY_LIMITS.pageMax,
  }
  const captain = captainOf(session)
  // Nothing starts after the window's end (and core refuses an empty window).
  if (window.from >= window.to)
    return {
      items: [],
      more: false,
      venues: {},
      myPlaces: {},
      hosting: [],
      level: await viewerLevel(session),
      captain,
    }
  const club = teamOf(filters, captain)
  const [games, matches, own, mine, level] = await Promise.all([
    filters.for === 'team'
      ? null
      : searchOpenGames(db, OpenGameQuery.parse({ ...window, ...bandsFilter(filters.level) }), {
          audience: 'signed_in',
        }),
    club ? searchOpenMatches(db, club.ctx, OpenMatchQuery.parse(window)) : null,
    club ? ownReputation(session, club) : null,
    loadMyGames(session),
    viewerLevel(session),
  ])
  const listed = new Set(games?.items.map((i) => i.game.id))
  const held =
    filters.for === 'team'
      ? []
      : await gamesThere(
          where,
          heldGames(mine, filters, Date.now()).filter(
            (g) => !listed.has(g.id) && Date.parse(g.startsAt) >= from.getTime(),
          ),
        )
  const settled = own !== null && !own.level.provisional
  const merged = mergeList(
    {
      items: (matches?.items ?? []).map((i) => (settled ? i : { ...i, levelFit: null })),
      more: Boolean(matches?.nextCursor),
    },
    {
      items: [...(games?.items ?? []), ...held.map((game) => ({ game, distanceM: null }))],
      more: games?.more ?? false,
    },
    DISCOVERY_LIMITS.pageMax,
  )
  const venues: Record<string, VenueStatus> = {}
  const linked = merged.items.flatMap((i) => listFacts(i).venue.venueId ?? [])
  for (const v of await venueStatusesById(db, linked)) venues[v.venueId] = v.status
  return {
    ...merged,
    venues,
    myPlaces: Object.fromEntries(mine.map((i) => [i.game.id, i.myPlace?.state ?? null])),
    hosting: mine.filter((i) => i.role === 'organiser').map((i) => i.game.id),
    level,
    captain: captain && { clubId: captain.clubId, name: captain.name },
  }
}

/** The team's own level, or null before it has one. */
const ownReputation = async (session: Session, club: NonNullable<ReturnType<typeof captainOf>>) =>
  getTeamReputation(await getDb(), { userId: session.userId }, club.clubId).catch((e: unknown) => {
    if (e instanceof DomainError) return null
    throw e
  })

/**
 * Games individual players join, read anonymously (ADR 0053), with the viewer's own places, and
 * the games they hold a place in that the open search no longer lists (locked, say).
 */
async function loadGames(
  session: Session,
  where: Where,
  filters: GamesMapFilters,
  common: Window,
  filtered: Window,
) {
  const db = await getDb()
  const bands = bandsFilter(filters.level)
  const [pins, list, elsewhere, mine, level] = await Promise.all([
    searchOpenGamePins(
      db,
      GamePinQuery.parse({ ...bands, ...common, limit: GAME_DISCOVERY_LIMITS.pinPageMax }),
    ),
    searchOpenGames(
      db,
      OpenGameQuery.parse({ ...bands, ...common, limit: DISCOVERY_LIMITS.pageMax }),
      { audience: 'signed_in' },
    ),
    // Games with no position (a free-text pitch): no map shows them, the list still does.
    searchOpenGames(
      db,
      OpenGameQuery.parse({
        ...bands,
        ...filtered,
        placement: 'unplaced',
        limit: DISCOVERY_LIMITS.pageMax,
      }),
      { audience: 'signed_in' },
    ),
    loadMyGames(session),
    viewerLevel(session),
  ])
  // A game the viewer holds a place in stays in its place, showing that (owner decision, #55).
  const myPlaces: Record<string, PlaceState | null> = {}
  for (const i of mine) myPlaces[i.game.id] = i.myPlace?.state ?? null
  const hosting = mine.filter((i) => i.role === 'organiser').map((i) => i.game.id)

  const listed = new Set([...list.items, ...elsewhere.items].map((i) => i.game.id))
  const held = heldGames(mine, filters, Date.now()).filter((g) => !listed.has(g.id))
  const placed = await gamesThere(where, held)
  const item = (game: GamePublic): OpenGameItem => ({ game, distanceM: null })
  return {
    pins: { ...pins, pins: withHeld(pins.pins, placed) },
    // mergeList sorts them in and still stops a cut list at its last kick-off.
    list: { ...list, items: [...list.items, ...placed.map(item)] },
    elsewhere: {
      ...elsewhere,
      items: [...elsewhere.items, ...held.filter((g) => !g.venue.location).map(item)],
    },
    myPlaces,
    hosting,
    level,
  }
}

/**
 * The public games the viewer holds a place in (in, offered, waiting, asked) that have not
 * started, on the chosen day or within the strip: they stay on the map until kick-off.
 */
export function heldGames(
  mine: readonly { game: GamePublic; myPlace: { state: PlaceState } | null }[],
  filters: Pick<GamesMapFilters, 'sport' | 'day'>,
  now: number,
): GamePublic[] {
  const until = now + STRIP_DAYS * 86_400_000
  const day = filters.day ? dayWindow(filters.day) : null
  return mine.flatMap(({ game, myPlace }) => {
    const start = Date.parse(game.startsAt)
    const keep =
      myPlace !== null &&
      HELD.includes(myPlace.state) &&
      game.status !== 'cancelled' &&
      game.visibility === 'public' &&
      start > now &&
      (!filters.sport || game.sport === filters.sport) &&
      (day ? start >= Date.parse(day.from) && start < Date.parse(day.to) : start <= until)
    return keep ? [game] : []
  })
}

/** Held games added to the game pins: one more game at their place, or a pin of their own. */
export function withHeld(pins: readonly GamePlacePin[], held: readonly GamePublic[]) {
  const out = new Map(pins.map((p) => [p.key, p]))
  for (const g of held) {
    const key = pinKeyOf(g.venue)
    if (!key || !g.venue.location) continue
    const next = {
      gameId: g.id,
      startsAt: g.startsAt,
      sport: g.sport,
      format: g.format,
      placesLeft: g.placesLeft,
      pricePerPerson: g.pricePerPerson,
    }
    const p = out.get(key)
    if (!p) {
      out.set(key, {
        key,
        venueId: g.venue.venueId,
        venueStatus: null,
        venueName: g.venue.name,
        district: g.venue.district,
        location: g.venue.location,
        count: 1,
        free: g.placesLeft > 0 ? 1 : 0,
        sports: [{ sport: g.sport, count: 1 }],
        fitsLevel: null,
        next,
      })
      continue
    }
    const sports = new Map(p.sports.map((s) => [s.sport, s.count]))
    sports.set(g.sport, (sports.get(g.sport) ?? 0) + 1)
    out.set(key, {
      ...p,
      count: p.count + 1,
      free: p.free + (g.placesLeft > 0 ? 1 : 0),
      sports: [...sports]
        .map(([sport, count]) => ({ sport, count }))
        .sort((a, b) => b.count - a.count || (a.sport < b.sport ? -1 : 1)),
      next: Date.parse(g.startsAt) < Date.parse(p.next.startsAt) ? next : p.next,
    })
  }
  return [...out.values()]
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
      OpenMatchQuery.parse({
        ...filtered,
        placement: 'unplaced',
        limit: DISCOVERY_LIMITS.pageMax,
      }),
    ),
    ownReputation(session, captain),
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
/**
 * And wider than tall, like the map left clear of the search field, the chips and the sheet
 * (about 2:1 on a desktop, 1.4:1 on a phone): with the margin the server loads around a view,
 * the first view then holds no more than was loaded, so arriving does not search again.
 */
export const INITIAL_ASPECT = 1.6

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
