import {
  GeneratedNameLabel,
  type MapPlace,
  type MapPlaceList,
  type MapPlaceQueryParsed,
  type VenueStatus,
} from '@scm/contract'
import { sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import { simplifyText } from '../../venue-truth/domain/normalize'
import { rowsOf } from '../../venue-truth/repository/tx'
import { parseArea, parseLimit, parseSearchText, type LatLngPoint } from '../domain/query'
import { geoPoint, toNum, withDiscoveryReader } from './tx'

const PLACE_LIMIT_MAX = 12
/** Venues are searched this far from the map centre. */
const VENUE_RADIUS_M = 30_000

type WardRow = {
  province_id: string
  ward_slug: string
  ward_name: string
  lat: number | string
  lng: number | string
  venue_count: number | string
}

type VenueRow = {
  venue_id: string
  name: string
  name_label: unknown
  status: VenueStatus
  lat: number | string
  lng: number | string
}

type WardPlace = Extract<MapPlace, { kind: 'ward' }>

const sq = (x: number) => x * x
/** Good enough to rank a handful of names by distance (equirectangular, degrees). */
const near = (a: LatLngPoint, b: LatLngPoint) =>
  sq(a.lat - b.lat) + sq((a.lng - b.lng) * Math.cos((a.lat * Math.PI) / 180))

/** Every ward with placed venues. A few thousand rows at most, so callers filter in code. */
async function wardPlaces(tx: Tx): Promise<WardPlace[]> {
  return rowsOf<WardRow>(
    await tx.execute(sql`
      select province_id, ward_slug, ward_name, centroid_lat as lat, centroid_lng as lng, venue_count
      from seo_areas
      where kind = 'ward' and centroid_lat is not null and centroid_lng is not null`),
  ).map((w) => ({
    kind: 'ward',
    id: `${w.province_id}/${w.ward_slug}`,
    provinceId: w.province_id,
    name: w.ward_name,
    location: { lat: toNum(w.lat), lng: toNum(w.lng) },
    venueCount: toNum(w.venue_count),
  }))
}

/**
 * All areas a player can pick by hand when their position is not shared (ADR 0062). It takes no
 * input, so the server cannot learn which one they picked. Public read model, no club data.
 */
export const listMapWards = (db: Database): Promise<WardPlace[]> =>
  withDiscoveryReader(db, wardPlaces)

/**
 * The Games map's search field (ADR 0055): wards (the ADR 0046 ward list, from the SEO area
 * projection: only wards with placed venues have a centroid) and directory venues whose name
 * contains the text, accent-insensitive. Wards first, nearest the map centre first when one is
 * given; venues only near a centre (within 30 km). Public read models only, no club data.
 */
export async function searchMapPlaces(db: Database, q: MapPlaceQueryParsed): Promise<MapPlaceList> {
  const text = parseSearchText(q.q)!
  const limit = parseLimit(q.limit, PLACE_LIMIT_MAX, 8)
  const area = parseArea(
    { lat: q.lat, lng: q.lng },
    { maxRadiusM: VENUE_RADIUS_M, defaultRadiusM: VENUE_RADIUS_M, optional: true },
  )
  const centre = area?.center ?? null

  return withDiscoveryReader(db, async (tx) => {
    // Names are folded in code like every other search (simplifyText), so the filter runs here.
    const wards = (await wardPlaces(tx))
      .filter((w) => simplifyText(w.name).includes(text))
      .sort((a, b) =>
        centre
          ? near(centre, a.location) - near(centre, b.location)
          : b.venueCount - a.venueCount || (a.id < b.id ? -1 : 1),
      )

    const venues: MapPlace[] = centre
      ? rowsOf<VenueRow>(
          await tx.execute(sql`
            select s.venue_id, s.name, s.name_label, s.status,
              ST_Y(s.location::geometry) as lat, ST_X(s.location::geometry) as lng
            from venue_search s
            where ST_DWithin(s.location, ${geoPoint(centre)}, ${VENUE_RADIUS_M}::float8)
              and (s.name_search like ${`%${text}%`} or ${text} <% s.name_search)
              and s.status <> 'possibly_closed'
            order by ST_Distance(s.location, ${geoPoint(centre)}), s.venue_id
            limit ${limit}`),
        ).map((v) => ({
          kind: 'venue',
          id: v.venue_id,
          name: v.name,
          nameLabel: v.name_label === null ? null : GeneratedNameLabel.parse(v.name_label),
          status: v.status,
          location: { lat: toNum(v.lat), lng: toNum(v.lng) },
        }))
      : []

    // Wards take at most half the list when venues match too.
    const wardShare = venues.length ? Math.max(Math.ceil(limit / 2), limit - venues.length) : limit
    const items = [...wards.slice(0, wardShare), ...venues]
    return { items: items.slice(0, limit) }
  })
}
