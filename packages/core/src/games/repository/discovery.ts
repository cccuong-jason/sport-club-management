import {
  DISCOVERY_LIMITS,
  GAME_DISCOVERY_LIMITS,
  GAME_PLAYER_FORMATS,
  OpenMatchQuery,
  type GamePinQueryParsed,
  type GamePinResponse,
  type GamePlacePin,
  type GamePlayerFormat,
  type GamePublic,
  type OpenFeedItem,
  type OpenGameList,
  type OpenGameQueryParsed,
  type OpenFeedQueryParsed,
  type OpenFeedResponse,
  type OpenGameItem,
  type VenueStatus,
} from '@scm/contract'
import { sql, type SQL } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import type { ClubContext } from '../../domain/context'
import { gameForVisitor, type Audience } from '../../domain/visitor'
import { decodeCursor, encodeCursor, fingerprint } from '../../discovery/domain/cursor'
import { DiscoveryError } from '../../discovery/domain/errors'
import {
  parseArea,
  parseLimit,
  parseTimeWindow,
  type SearchArea,
} from '../../discovery/domain/query'
import { searchOpenMatches } from '../../discovery/repository/open-matches'
import { geoPoint, toDate, toNum, withDiscoveryReader } from '../../discovery/repository/tx'
import { rowsOf } from '../../venue-truth/repository/tx'
import { placeDistricts } from '../../venue-truth/repository/districts'
import { insideArea } from '../../areas/repository'
import { assertId, notFound } from '../../repositories/guards'
import { gameExtras, gamePublicView, type GameRow } from './games'

/*
 * Open games for players looking for one (ADR 0053), the map pins of ADR 0054 and the one feed
 * that lists match posts and games together. Anonymous reads (scm_app without a user): only
 * public open games are visible, the same rule as the open-match feed.
 */

const GAME_GEO = sql`(ST_SetSRID(ST_MakePoint(g.venue_lng, g.venue_lat), 4326)::geography)`
const NIL_ID = '00000000-0000-0000-0000-000000000000'
const MAX_ID = 'ffffffff-ffff-ffff-ffff-ffffffffffff'

type GamePlan = {
  area: SearchArea | null
  window: { from: Date; to: Date }
  sport: string | null
  format: GamePlayerFormat | null
  available: boolean
  /** GSO code: only inside this area's outline (ADR 0067). */
  inside?: string | null
  /** The player's own bands: games whose range meets them. */
  bands?: { min?: number; max?: number }
}

function planArea(q: {
  lat?: number
  lng?: number
  radiusM?: number
  minLat?: number
  minLng?: number
  maxLat?: number
  maxLng?: number
}) {
  return parseArea(q, {
    maxRadiusM: DISCOVERY_LIMITS.matchMaxRadiusM,
    defaultRadiusM: DISCOVERY_LIMITS.matchDefaultRadiusM,
    maxBoxDeg: GAME_DISCOVERY_LIMITS.maxBoxDeg,
    optional: true,
  })
}

function planWindow(q: { from?: string; to?: string }, now: Date) {
  return parseTimeWindow(
    q.from ? new Date(q.from) : undefined,
    q.to ? new Date(q.to) : undefined,
    now,
    {
      defaultDays: DISCOVERY_LIMITS.matchDefaultWindowDays,
      maxDays: DISCOVERY_LIMITS.matchMaxWindowDays,
    },
  )
}

const isPlayerFormat = (f: string | undefined | null): f is GamePlayerFormat =>
  !!f && (GAME_PLAYER_FORMATS as readonly string[]).includes(f)

/** Open, public, not started, in the window, matching the filters and the area. */
function gameConditions(
  plan: GamePlan,
  now: Date,
  opts: { area?: boolean; unplaced?: boolean } = {},
): SQL[] {
  const where: SQL[] = [
    sql`g.status = 'open'`,
    sql`g.visibility = 'public'`,
    sql`g.starts_at > ${now.toISOString()}::timestamptz`,
    sql`g.starts_at >= ${plan.window.from.toISOString()}::timestamptz`,
    sql`g.starts_at < ${plan.window.to.toISOString()}::timestamptz`,
  ]
  if (plan.sport) where.push(sql`g.sport = ${plan.sport}`)
  if (plan.format) where.push(sql`g.format = ${plan.format}`)
  if (plan.available) where.push(sql`g.confirmed_count + g.offered_count < g.capacity`)
  if (plan.bands?.max !== undefined) where.push(sql`g.level_min <= ${plan.bands.max}`)
  if (plan.bands?.min !== undefined) where.push(sql`g.level_max >= ${plan.bands.min}`)
  if (opts.unplaced) where.push(sql`(g.venue_lat is null or g.venue_lng is null)`)
  if (plan.inside && opts.area !== false && !opts.unplaced)
    where.push(insideArea(plan.inside, sql`g.venue_lat`, sql`g.venue_lng`))
  const a = plan.area
  if (a && opts.area !== false && !opts.unplaced) {
    where.push(sql`g.venue_lat is not null and g.venue_lng is not null`)
    if (a.kind === 'point') {
      where.push(sql`ST_DWithin(${GAME_GEO}, ${geoPoint(a.center)}, ${a.radiusM}::float8)`)
    } else {
      where.push(sql`g.venue_lat between ${a.minLat}::float8 and ${a.maxLat}::float8`)
      where.push(sql`g.venue_lng between ${a.minLng}::float8 and ${a.maxLng}::float8`)
    }
  }
  return where
}

/** Columns of `games` as drizzle maps them, read back from raw SQL. */
type RawGame = Record<string, unknown> & { id: string }
type RawHit = RawGame & { dist: number | string | null; k_start: number | string }

function rowOf(r: RawGame): GameRow {
  const arr = <T>(v: unknown): T[] =>
    Array.isArray(v)
      ? (v as T[])
      : (String(v ?? '{}')
          .replace(/^\{|\}$/g, '')
          .split(',')
          .filter(Boolean) as T[])
  const json = <T>(v: unknown): T => (typeof v === 'string' ? (JSON.parse(v) as T) : (v as T))
  const n = (v: unknown) => (v === null || v === undefined ? null : toNum(v))
  return {
    id: r.id,
    organiserId: r.organiser_id as string,
    organiserName: r.organiser_name as string,
    clubId: (r.club_id as string | null) ?? null,
    clubName: (r.club_name as string | null) ?? null,
    status: r.status as GameRow['status'],
    visibility: r.visibility as GameRow['visibility'],
    shareToken: '',
    venueId: (r.venue_id as string | null) ?? null,
    venueName: r.venue_name as string,
    venueAddress: (r.venue_address as string | null) ?? null,
    venueLat: n(r.venue_lat),
    venueLng: n(r.venue_lng),
    startsAt: toDate(r.starts_at)!,
    endsAt: toDate(r.ends_at)!,
    sport: r.sport as string,
    format: r.format as GameRow['format'],
    levelMin: toNum(r.level_min),
    levelMax: toNum(r.level_max),
    genderMix: (r.gender_mix as GameRow['genderMix']) ?? null,
    amenities: arr<GameRow['amenities'][number]>(r.amenities),
    capacity: toNum(r.capacity),
    slots: json(r.slots),
    pricePerPerson: toNum(r.price_per_person),
    joinMode: r.join_mode as GameRow['joinMode'],
    leaveCutoffHours: toNum(r.leave_cutoff_hours),
    note: (r.note as string | null) ?? null,
    payeeBankBin: null,
    payeeAccountNumber: null,
    payeeAccountName: null,
    confirmedCount: toNum(r.confirmed_count),
    offeredCount: toNum(r.offered_count),
    waitlistCount: toNum(r.waitlist_count),
    requestCount: 0,
    slotTaken: json(r.slot_taken),
    memberIds: [],
    reminderAt: null,
    cancelNote: null,
    lockedAt: null,
    cancelledAt: null,
    playedAt: null,
    createdAt: toDate(r.created_at)!,
    updatedAt: toDate(r.created_at)!,
  }
}

const PUBLIC_COLUMNS = sql`g.id, g.organiser_id, g.organiser_name, g.club_id, g.club_name, g.status,
  g.visibility, g.venue_id, g.venue_name, g.venue_address, g.venue_lat, g.venue_lng, g.starts_at,
  g.ends_at, g.sport, g.format, g.level_min, g.level_max, g.gender_mix, g.amenities, g.capacity,
  g.slots, g.price_per_person, g.join_mode, g.leave_cutoff_hours, g.note, g.confirmed_count,
  g.offered_count, g.waitlist_count, g.slot_taken, g.created_at`

const START_KEY = sql`(extract(epoch from g.starts_at) * 1000000)::bigint`

type GameHit = { item: OpenGameItem; kStart: number; id: string }

/** One page of open games, soonest first, strictly after `after` (kick-off micros, id). */
async function openGamesPage(
  tx: Tx,
  plan: GamePlan,
  now: Date,
  limit: number,
  after: { kStart: number; id: string } | null,
  opts: { unplaced?: boolean; audience?: Audience } = {},
): Promise<GameHit[]> {
  const where = gameConditions(plan, now, opts)
  if (after) {
    where.push(
      sql`(${START_KEY} > ${after.kStart}::bigint or (${START_KEY} = ${after.kStart}::bigint and g.id > ${after.id}::uuid))`,
    )
  }
  const dist =
    plan.area && !opts.unplaced
      ? sql`ST_Distance(${GAME_GEO}, ${geoPoint(plan.area.center)})`
      : sql`null::float8`
  const rows = rowsOf<RawHit>(
    await tx.execute(sql`
      select ${PUBLIC_COLUMNS}, ${dist} as dist, ${START_KEY} as k_start
      from games g
      where ${sql.join(where, sql` and `)}
      order by g.starts_at, g.id
      limit ${limit}`),
  )
  const found = rows.map(rowOf)
  const extras = await gameExtras(tx, found)
  const shown = opts.audience === 'signed_in' ? (g: GamePublic) => g : gameForVisitor<GamePublic>
  return rows.map((r, i) => ({
    item: {
      game: shown(gamePublicView(found[i]!, extras[i]!)),
      distanceM: r.dist === null || r.dist === undefined ? null : Math.round(toNum(r.dist)),
    },
    kStart: toNum(r.k_start),
    id: r.id,
  }))
}

/**
 * The open feed (ADR 0053): open match posts (searchOpenMatches, with its own rules for a
 * viewer club) and open public games, soonest kick-off first. Ties at the same minute put games
 * before posts, then go by id. The cursor carries the last item's key; each source is asked
 * for the items after it, so pages never repeat or skip. Without a viewer club it is a visitor's feed
 * (domain/visitor.ts) unless the caller says somebody is signed in.
 */
export async function searchOpenFeed(
  db: Database,
  viewer: ClubContext | null,
  q: OpenFeedQueryParsed,
  opts: { now?: Date; audience?: Audience } = {},
): Promise<OpenFeedResponse> {
  const audience = viewer ? 'signed_in' : (opts.audience ?? 'visitor')
  const fp = fingerprint({
    feed: 1,
    ...q,
    cursor: undefined,
    limit: undefined,
    viewer: viewer?.clubId,
  })
  // k[0] = kick-off micros * 2 + (1 for a match post), so (key, id) orders the merged feed.
  const cursor = q.cursor ? decodeCursor(q.cursor, fp, 'number') : null
  const now = cursor ? new Date(cursor.a) : (opts.now ?? new Date())
  const limit = parseLimit(q.limit, DISCOVERY_LIMITS.pageMax, DISCOVERY_LIMITS.pageDefault)
  const area = planArea(q)
  const window = planWindow(q, now)
  const last = cursor
    ? {
        kStart: Math.floor(Number(cursor.k[0]) / 2),
        match: Number(cursor.k[0]) % 2 === 1,
        id: cursor.k[1],
      }
    : null

  const wantGames = !q.format || isPlayerFormat(q.format)
  const wantMatches = !q.format || q.format === 'team_match'

  const gameHits = wantGames
    ? await withDiscoveryReader(db, (tx) =>
        openGamesPage(
          tx,
          {
            area,
            window,
            sport: q.sport ?? null,
            format: isPlayerFormat(q.format) ? q.format : null,
            available: q.places === 'available',
          },
          now,
          limit + 1,
          last ? { kStart: last.kStart, id: last.match ? MAX_ID : last.id } : null,
          { audience },
        ),
      )
    : []

  let matchHits: { item: OpenFeedItem; kStart: number; id: string; hidden: boolean }[] = []
  let viewerLevel: OpenFeedResponse['viewerLevel'] = null
  if (wantMatches) {
    // Match posts take a point; a map box is searched around its centre, then cut to the box.
    const box = area?.kind === 'box' ? area : null
    const mq = OpenMatchQuery.parse({
      ...(area
        ? {
            lat: area.center.lat,
            lng: area.center.lng,
            radiusM:
              area.kind === 'point'
                ? area.radiusM
                : Math.min(DISCOVERY_LIMITS.matchMaxRadiusM, halfDiagonalM(area)),
          }
        : {}),
      from: window.from.toISOString(),
      to: window.to.toISOString(),
      sport: q.sport,
      format: q.format === 'team_match' ? 'team_match' : undefined,
      level: q.level,
      sort: 'soonest',
      limit: Math.min(limit + 1, DISCOVERY_LIMITS.pageMax),
    })
    const matchFp = fingerprint({
      ...mq,
      cursor: undefined,
      limit: undefined,
      viewer: viewer?.clubId,
    })
    const after = last
      ? encodeCursor({
          f: matchFp,
          a: now.getTime(),
          k: [last.kStart, last.match ? last.id : NIL_ID],
        })
      : undefined
    const res = await searchOpenMatches(db, viewer, { ...mq, cursor: after }, { now, audience })
    viewerLevel = res.viewerLevel
    // Posts outside the box still advance the cursor, so no page skips a post.
    matchHits = res.items.map((m) => {
      const loc = m.post.venue.location
      const inBox =
        !box ||
        (!!loc &&
          loc.lat >= box.minLat &&
          loc.lat <= box.maxLat &&
          loc.lng >= box.minLng &&
          loc.lng <= box.maxLng)
      return {
        item: { kind: 'match' as const, match: m },
        kStart: Date.parse(m.post.startsAt) * 1000,
        id: m.post.id,
        hidden: !inBox,
      }
    })
  }

  const merged = [
    ...gameHits.map((h) => ({
      item: { kind: 'game' as const, game: h.item } as OpenFeedItem,
      key: h.kStart * 2,
      id: h.id,
      hidden: false,
    })),
    ...matchHits.map((h) => ({ item: h.item, key: h.kStart * 2 + 1, id: h.id, hidden: h.hidden })),
  ].sort((a, b) => a.key - b.key || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const page = merged.slice(0, limit)
  const tail = page[page.length - 1]
  return {
    items: page.filter((p) => !p.hidden).map((p) => p.item),
    nextCursor:
      merged.length > limit && tail
        ? encodeCursor({ f: fp, a: now.getTime(), k: [tail.key, tail.id] })
        : null,
    asOf: now.toISOString(),
    viewerLevel,
  }
}

/**
 * Open games for the Games map's list (ADR 0055), soonest first: the ones in a map box, or the
 * ones with no position (`placement: 'unplaced'`, which no map can show). One page: the map's
 * pins come from searchOpenGamePins, so the list does not page.
 */
export async function searchOpenGames(
  db: Database,
  q: OpenGameQueryParsed,
  opts: { now?: Date; audience?: Audience } = {},
): Promise<OpenGameList> {
  const now = opts.now ?? new Date()
  const unplaced = q.placement === 'unplaced'
  const area = unplaced ? null : planArea(q)
  if (!unplaced && (area ? area.kind !== 'box' : !q.area)) {
    throw new DiscoveryError('invalid_location', 'A map list needs a map box')
  }
  const limit = parseLimit(q.limit, DISCOVERY_LIMITS.pageMax, DISCOVERY_LIMITS.pageDefault)
  const plan: GamePlan = {
    area,
    window: planWindow(q, now),
    sport: q.sport ?? null,
    format: q.format ?? null,
    available: false,
    inside: q.area ?? null,
    bands: { min: q.bandMin, max: q.bandMax },
  }
  const hits = await withDiscoveryReader(db, (tx) =>
    openGamesPage(tx, plan, now, limit + 1, null, { unplaced, audience: opts.audience }),
  )
  return {
    items: hits.slice(0, limit).map((h) => h.item),
    more: hits.length > limit,
    asOf: now.toISOString(),
  }
}

/**
 * One public game in any status, as the feed shows it to a visitor. Nobody is acting, so an unlisted game is as unknown as
 * one that does not exist, also to its own organiser.
 */
export async function getPublicGame(db: Database, gameId: string): Promise<GamePublic> {
  const id = assertId(gameId, 'Game')
  return withDiscoveryReader(db, async (tx) => {
    const [row] = rowsOf<RawGame>(
      await tx.execute(sql`
        select ${PUBLIC_COLUMNS} from games g where g.id = ${id}::uuid and g.visibility = 'public'`),
    )
    if (!row) throw notFound('Game')
    const game = rowOf(row)
    const [extras] = await gameExtras(tx, [game])
    return gameForVisitor(gamePublicView(game, extras!))
  })
}

function halfDiagonalM(b: { minLat: number; minLng: number; maxLat: number; maxLng: number }) {
  const dLat = ((b.maxLat - b.minLat) / 2) * 111_320
  const midLat = ((b.minLat + b.maxLat) / 2) * (Math.PI / 180)
  const dLng = ((b.maxLng - b.minLng) / 2) * 111_320 * Math.cos(midLat)
  return Math.ceil(Math.sqrt(dLat * dLat + dLng * dLng))
}

/**
 * The place a game is pinned at: its directory venue, else its own position rounded to 4
 * decimals (about 11 m). Same keys as the match-post pins (ADR 0054/0055), so the map can add
 * both counts into one pin.
 */
const PLACE_KEY = sql`(case when g.venue_id is not null then 'v:' || g.venue_id::text
  else 'p:' || to_char(round(g.venue_lat::numeric, 4), 'FM990.0000') || ','
    || to_char(round(g.venue_lng::numeric, 4), 'FM990.0000') end)`

type PinRow = {
  key: string
  n: number | string
  free: number | string
  lat: number | string
  lng: number | string
  k_start: number | string
  sports: unknown
  id: string
  venue_id: string | null
  venue_name: string
  venue_address: string | null
  venue_status: VenueStatus | null
  starts_at: Date | string
  sport: string
  format: GamePlayerFormat
  capacity: number | string
  taken: number | string
  price_per_person: number | string
}

/**
 * Open games in a map box, one pin per place (ADR 0054): count, count per sport, and the
 * soonest game there. Keyset pages on (next kick-off, next game id); `unplaced` counts the
 * matching games without a position.
 */
export async function searchOpenGamePins(
  db: Database,
  q: GamePinQueryParsed,
  opts: { now?: Date } = {},
): Promise<GamePinResponse> {
  const fp = fingerprint({ pins: 1, ...q, cursor: undefined, limit: undefined })
  const cursor = q.cursor ? decodeCursor(q.cursor, fp, 'number') : null
  const now = cursor ? new Date(cursor.a) : (opts.now ?? new Date())
  const area = planArea(q)
  if (area ? area.kind !== 'box' : !q.area) {
    throw new DiscoveryError('invalid_location', 'A pin search needs a map box')
  }
  const limit = parseLimit(
    q.limit,
    GAME_DISCOVERY_LIMITS.pinPageMax,
    GAME_DISCOVERY_LIMITS.pinPageDefault,
  )
  const plan: GamePlan = {
    area,
    window: planWindow(q, now),
    sport: q.sport ?? null,
    format: q.format ?? null,
    available: false,
    inside: q.area ?? null,
    bands: { min: q.bandMin, max: q.bandMax },
  }
  return withDiscoveryReader(db, async (tx) => {
    const after: SQL = cursor
      ? sql`where (p.k_start > ${cursor.k[0]}::bigint or (p.k_start = ${cursor.k[0]}::bigint and p.next_id > ${cursor.k[1]}::uuid))`
      : sql``
    const rows = rowsOf<PinRow>(
      await tx.execute(sql`
        with s as (
          select g.id, g.venue_id, g.venue_name, g.venue_address, g.venue_lat, g.venue_lng, g.starts_at, g.sport,
            g.format, g.capacity, g.confirmed_count + g.offered_count as taken, g.price_per_person,
            ${PLACE_KEY} as key
          from games g
          where ${sql.join(gameConditions(plan, now), sql` and `)}
        ), nx as (
          select distinct on (s.key) s.key, s.id as next_id,
            (extract(epoch from s.starts_at) * 1000000)::bigint as k_start
          from s order by s.key, s.starts_at, s.id
        ), p as (
          select nx.key, nx.next_id, nx.k_start, count(*) as n,
            count(*) filter (where s.taken < s.capacity) as free, avg(s.venue_lat) as lat,
            avg(s.venue_lng) as lng
          from nx join s on s.key = nx.key
          group by nx.key, nx.next_id, nx.k_start
        ), page as (
          select * from p ${after} order by p.k_start, p.next_id limit ${limit + 1}
        )
        select page.key, page.n, page.free, page.lat, page.lng, page.k_start,
          (select json_agg(json_build_object('sport', x.sport, 'count', x.c) order by x.c desc, x.sport)
             from (select s.sport, count(*)::int as c from s where s.key = page.key group by s.sport) x
          ) as sports,
          s.id, s.venue_id, s.venue_name, s.venue_address, vs.status as venue_status, s.starts_at, s.sport, s.format,
          s.capacity, s.taken, s.price_per_person
        from page join s on s.id = page.next_id
        left join venue_search vs on vs.venue_id = s.venue_id
        order by page.k_start, page.next_id`),
    )
    const [unplaced] = rowsOf<{ n: number | string }>(
      await tx.execute(sql`
        select count(*) as n from games g
        where ${sql.join(gameConditions(plan, now, { area: false }), sql` and `)}
          and (g.venue_lat is null or g.venue_lng is null)`),
    )
    const page = rows.slice(0, limit)
    const lastRow = page[page.length - 1]
    const districts = await placeDistricts(
      tx,
      page.map((r) => ({ venueId: r.venue_id, address: r.venue_address })),
    )
    return {
      pins: page.map((r, i) => toPin(r, districts[i] ?? null)),
      nextCursor:
        rows.length > limit && lastRow
          ? encodeCursor({ f: fp, a: now.getTime(), k: [toNum(lastRow.k_start), lastRow.id] })
          : null,
      asOf: now.toISOString(),
      unplaced: unplaced ? toNum(unplaced.n) : 0,
    }
  })
}

const round6 = (v: number) => Math.round(v * 1e6) / 1e6

function toPin(r: PinRow, district: string | null): GamePlacePin {
  const sports = (typeof r.sports === 'string' ? JSON.parse(r.sports) : r.sports) as {
    sport: string
    count: number
  }[]
  return {
    key: r.key,
    venueId: r.venue_id,
    venueStatus: r.venue_id ? r.venue_status : null,
    venueName: r.venue_name,
    district,
    location: { lat: round6(toNum(r.lat)), lng: round6(toNum(r.lng)) },
    count: toNum(r.n),
    free: toNum(r.free),
    sports: sports.map((s) => ({ sport: s.sport, count: toNum(s.count) })),
    fitsLevel: null,
    next: {
      gameId: r.id,
      startsAt: toDate(r.starts_at)!.toISOString(),
      sport: r.sport,
      format: r.format,
      placesLeft: Math.max(0, toNum(r.capacity) - toNum(r.taken)),
      pricePerPerson: toNum(r.price_per_person),
    },
  }
}
